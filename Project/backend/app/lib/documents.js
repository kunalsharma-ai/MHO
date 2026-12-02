// Files members attach to a profile "Document" question (issue #75): PDF, Word (.doc, .docx) and images (JPG, PNG,
// WEBP). The storage service's /api/v1/upload/pdf takes PDFs only and /upload/image only images, so a licence photo or
// a Word file was refused with "Only PDF documents are allowed". The API keeps these files itself, in MongoDB (GridFS
// bucket "documents"), so no new service, volume or gateway route is needed: /api/v1/ already reaches the API.
//
// The type is read from the file's first bytes, never from the name or the browser's claim alone. Each file gets an
// unguessable key; GET /api/v1/documents/<key>/<name> serves it to whoever has the link (as the storage service's
// links work), only on the brand (origin) it was uploaded to.
import crypto from "node:crypto";
import mongoose from "mongoose";

export const MAX_MB = Number(process.env.MHO_DOCUMENT_MAX_MB) > 0 ? Number(process.env.MHO_DOCUMENT_MAX_MB) : 10;

const TYPES = [
    { ext: ["pdf"], mime: "application/pdf", inline: true, magic: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
    { ext: ["jpg", "jpeg"], mime: "image/jpeg", inline: true, magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
    { ext: ["png"], mime: "image/png", inline: true, magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
    { ext: ["webp"], mime: "image/webp", inline: true, magic: (b) => b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP" },
    // Word 97-2003: an OLE compound file
    { ext: ["doc"], mime: "application/msword", inline: false, magic: (b) => b.subarray(0, 8).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) },
    // Word 2007+: a zip that holds word/document.xml
    { ext: ["docx"], mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", inline: false, magic: (b) => b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04 && b.includes(Buffer.from("word/")) },
];
export const ACCEPTED = "PDF, Word (DOC, DOCX), JPG, PNG or WEBP";

export class DocumentError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

const bucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: "documents" });

/** The accepted type of these bytes with this file name, or null. Both the extension and the content must agree. */
export function typeOf(name, data) {
    const ext = String(name || "").split(".").pop().toLowerCase();
    const t = TYPES.find((x) => x.ext.includes(ext));
    return t && Buffer.isBuffer(data) && data.length > 8 && t.magic(data) ? t : null;
}

const safeName = (name, t) => {
    const base = String(name || "document").split(/[\\/]/).pop().replace(/\.[^.]*$/, "")
        .normalize("NFKD").replace(/[^\w.-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80) || "document";
    const ext = String(name).split(".").pop().toLowerCase();
    return `${base}.${t.ext.includes(ext) ? ext : t.ext[0]}`;
};

/** Stores one uploaded file (express-fileupload's req.files.file). Resolves to { key, name, type, size }. */
export async function saveDocument(file, { user, origin }) {
    if (!file || Array.isArray(file)) throw new DocumentError("Please choose one file to upload.");
    if (file.truncated || file.size > MAX_MB * 1024 * 1024) throw new DocumentError(`The file is larger than ${MAX_MB} MB.`, 413);
    const t = typeOf(file.name, file.data);
    if (!t) throw new DocumentError(`Please upload a ${ACCEPTED} file.`, 415);
    const key = crypto.randomBytes(16).toString("hex");
    const name = safeName(file.name, t);
    await new Promise((resolve, reject) => {
        const up = bucket().openUploadStream(name, { metadata: { key, origin, user: String(user), type: t.mime, original: String(file.name).slice(0, 200) } });
        up.on("error", reject).on("finish", resolve);
        up.end(file.data);
    });
    return { key, name, type: t.mime, size: file.size };
}

/** The stored file for this key on this brand, or null. */
export async function findDocument(key, origin) {
    if (!/^[a-f0-9]{32}$/.test(String(key || ""))) return null;
    const [f] = await bucket().find({ "metadata.key": key, "metadata.origin": origin }).limit(1).toArray();
    if (!f) return null;
    const t = TYPES.find((x) => x.mime === f.metadata?.type);
    return { id: f._id, name: f.filename, type: f.metadata?.type || "application/octet-stream", size: f.length, inline: Boolean(t?.inline) };
}

export const openDocument = (id) => bucket().openDownloadStream(id);
