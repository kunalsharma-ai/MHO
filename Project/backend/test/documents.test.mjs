// Issue #75: the profile Document question accepts PDF, Word (.doc, .docx) and images (JPG, PNG, WEBP). The API keeps
// the files (lib/documents.js, GridFS) and answers { status, message, data: [{ url, name, type, size }] }.
//
//   MONGO_URL=mongodb://127.0.0.1:27017 node --test --test-force-exit test/documents.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import mongoose from "mongoose";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4000 + Math.floor(Math.random() * 900) + 50;
const HOST = `127.0.0.1:${PORT}`;
const BASE = `http://${HOST}/api/v1`;
const DB = `${process.env.MONGO_URL || "mongodb://127.0.0.1:27017"}/mho_documents_${Date.now()}`;
const API_DIR = process.env.API_DIR || path.resolve(here, "..");
let server;
let db;

async function call(method, url, body, token) {
    const res = await fetch(`${BASE}${url}`, {
        method,
        headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    let json = null;
    try { json = await res.json(); } catch {}
    return { status: res.status, body: json };
}
const captcha = async () => {
    const r = await call("GET", "/account/captcha");
    return { id: r.body.data.id, answer: r.body.data.testAnswer };
};
const outbox = async (to) => (await call("GET", `/account/__test/outbox?to=${encodeURIComponent(to)}`)).body.data;
let n = 0;
const email = (tag) => `${tag}.${Date.now()}.${n++}@example.com`;
const PASSWORD = "Sunrise-Clinic-42";
async function member(over = {}) {
    const p = { firstName: "Asha", dob: "1990-04-12", email: email("asha"), phone: "+91 98765 43210", phoneCountry: "IN", country: "IN", state: "DL", city: "New Delhi", postalCode: "110001", segment: "patient", ...over };
    const r = await call("POST", "/account/register", { ...p, captcha: await captcha() });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const mail = (await outbox(p.email)).find((m) => m.template === "respondent");
    const s = await call("POST", "/account/set-password", { user: mail.data.user._id, code: mail.data.otp.code, password: PASSWORD, confirmPassword: PASSWORD });
    assert.equal(s.status, 200, JSON.stringify(s.body));
    const l = await call("POST", "/account/login", { email: p.email, password: PASSWORD, captcha: await captcha() });
    assert.equal(l.status, 200, JSON.stringify(l.body));
    return { p, token: l.body.token, id: mail.data.user._id };
}
const points = async (token) => {
    const r = await call("GET", "/me/points", null, token);
    assert.equal(r.status, 200, JSON.stringify(r.body));
    return r.body.data;
};

before(async () => {
    db = (await mongoose.createConnection(DB).asPromise()).db;
    const meta = { origin: HOST, isActive: true, isDeleted: false };
    // "basic": one required question, one optional in the bank, one optional per the patient package (website).
    // "links": only optional questions (social media, optional per the patient package).
    await db.collection("Profile").insertMany([
        { name: "basic", slug: "basic", category: "patient", pages: [["Page 1", "fav-colour", "nickname", "website"]], ...meta },
        { name: "links", slug: "links", category: "patient", pages: [["Page 1", "social-media-x", "social-media-linkedin"]], ...meta },
    ]);
    await db.collection("Question").insertMany([
        { name: "fav-colour", label: "Favourite colour", type: "text", ...meta },
        { name: "nickname", label: "Nickname", type: "text", isRequired: false, ...meta },
        { name: "website", label: "Website", type: "url", ...meta },
        { name: "social-media-x", label: "X", type: "url", ...meta },
        { name: "social-media-linkedin", label: "LinkedIn", type: "url", ...meta },
    ]);
    await db.collection("Category").insertMany([{ name: "patient", age: { min: 18, max: 110 }, terms: [], ...meta }]);
    server = spawn(process.execPath, ["app/server.js"], {
        cwd: API_DIR,
        env: { ...process.env, NODE_ENV: "test", MAIL_MX_CHECK: "false", JWT_SECRET: "points-test-secret", mongodb: DB, port: String(PORT), MHO_RATE_LIMIT_SCALE: "20" },
        stdio: ["ignore", "pipe", "pipe"],
    });
    let log = "";
    server.stdout.on("data", (d) => (log += d));
    server.stderr.on("data", (d) => (log += d));
    for (let i = 0; i < 100; i++) {
        try { if ((await fetch(`${BASE}/account/location/countries`)).ok) return; } catch {}
        await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`API did not start:\n${log}`);
});
after(async () => {
    server?.kill();
    await db?.dropDatabase();
    await mongoose.disconnect();
    process.exit(0);
});



const PDF = Buffer.from("%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n");
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(40, 2)]);
const DOC = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(40, 3)]);
const DOCX = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(20), Buffer.from("word/document.xml"), Buffer.alloc(20)]);

async function upload(token, name, bytes, type = "application/octet-stream") {
    const form = new FormData();
    form.append("file", new Blob([bytes], { type }), name);
    const res = await fetch(`${BASE}/documents`, { method: "POST", headers: token ? { authorization: `Bearer ${token}` } : {}, body: form });
    return { status: res.status, body: await res.json() };
}

test("PDF, Word and image files are accepted and can be opened from their link", async () => {
    const { token } = await member();
    for (const [name, bytes, type] of [["licence.pdf", PDF, "application/pdf"], ["licence.png", PNG, "image/png"], ["photo.JPG", JPG, "image/jpeg"],
        ["cv.doc", DOC, "application/msword"], ["cv.docx", DOCX, "application/vnd.openxmlformats-officedocument.wordprocessingml.document"]]) {
        const r = await upload(token, name, bytes);
        assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
        assert.deepEqual(Object.keys(r.body).sort(), ["data", "message", "status"]);
        assert.ok(Array.isArray(r.body.data) && r.body.data.length === 1);
        const d = r.body.data[0];
        assert.equal(d.type, type, name);
        assert.match(d.url, /\/api\/v1\/documents\/[a-f0-9]{32}\//);
        const got = await fetch(`http://${HOST}${new URL(d.url).pathname}`);
        assert.equal(got.status, 200, name);
        assert.equal(got.headers.get("content-type"), type);
        assert.ok(Buffer.from(await got.arrayBuffer()).equals(bytes), `${name} comes back unchanged`);
        assert.match(got.headers.get("content-disposition"), type.includes("word") || type.includes("msword") ? /^attachment/ : /^inline/);
    }
});

test("other files, renamed files and visitors without a sign-in are refused", async () => {
    const { token } = await member();
    let r = await upload(token, "notes.txt", Buffer.from("hello there, plain text file"));
    assert.equal(r.status, 415, JSON.stringify(r.body));
    assert.deepEqual(r.body.data, []);
    r = await upload(token, "fake.pdf", Buffer.from("<html><script>alert(1)</script></html>"));
    assert.equal(r.status, 415, "an HTML file named .pdf is refused");
    r = await upload(token, "image.png", PDF);
    assert.equal(r.status, 415, "the name and the content must agree");
    r = await upload(null, "licence.pdf", PDF);
    assert.equal(r.status, 401);
    const missing = await fetch(`${BASE}/documents/${"0".repeat(32)}/x.pdf`);
    assert.equal(missing.status, 404);
});
