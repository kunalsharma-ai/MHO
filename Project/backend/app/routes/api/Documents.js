// Profile "Document" question files (issue #75): PDF, Word and images, kept by the API (lib/documents.js).
//   POST /api/v1/documents              signed-in member, multipart field "file"
//                                       → { status, message, data: [{ url, name, type, size }] }
//   GET  /api/v1/documents/<key>/<name> the file, for whoever has the link, on the brand it was uploaded to
import express from "express";
import { isAuthenticated, fsLogger } from "../../utils/index.js";
import { limit } from "../../utils/security.js";
import { saveDocument, findDocument, openDocument, DocumentError } from "../../lib/documents.js";

const router = express.Router();

// the address the member's browser used, so the saved link opens from the member area, MADP and the admin pages
function linkBase(req) {
    const host = String(req.headers["x-forwarded-host"] || req.headers.host || "").split(",")[0].trim();
    const local = /^(localhost|127\.|\[::1\])/.test(host) || /\.localhost(:\d+)?$/.test(host);
    const proto = local ? (String(req.headers["x-forwarded-proto"] || req.protocol || "http").split(",")[0].trim()) : "https";
    return `${proto}://${host}`;
}

router.post("/", limit(30, 10), isAuthenticated, async (req, res) => {
    try {
        if (req.user?.isApp) throw new DocumentError("Only members upload documents.", 403);
        const doc = await saveDocument(req.files?.file, { user: req.user._id, origin: req.origin });
        const url = `${linkBase(req)}/api/v1/documents/${doc.key}/${encodeURIComponent(doc.name)}`;
        res.json({ status: "success", message: "File uploaded.", data: [{ url, name: doc.name, type: doc.type, size: doc.size }] });
    } catch (e) {
        if (e instanceof DocumentError) return res.status(e.status).json({ status: "error", message: e.message, data: [] });
        fsLogger.Log(`documents upload failed: ${e?.message}`);
        res.status(500).json({ status: "error", message: "The file was not uploaded. Please try again.", data: [] });
    }
});

router.get("/:key/:name?", async (req, res) => {
    try {
        const doc = await findDocument(req.params.key, req.origin);
        if (!doc) return res.status(404).json({ status: "error", message: "Not found", data: [] });
        res.set({
            "Content-Type": doc.type,
            "Content-Length": String(doc.size),
            "Content-Disposition": `${doc.inline ? "inline" : "attachment"}; filename="${doc.name.replace(/"/g, "")}"`,
            "Cache-Control": "private, max-age=86400",
            "X-Frame-Options": "SAMEORIGIN",
            "Cross-Origin-Resource-Policy": "cross-origin",
        });
        openDocument(doc.id).on("error", () => res.destroy()).pipe(res);
    } catch (e) {
        fsLogger.Log(`documents read failed: ${e?.message}`);
        res.status(500).json({ status: "error", message: "Something went wrong.", data: [] });
    }
});

export default router;
