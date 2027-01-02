// Automated support tickets with MADP (contract 1.6.0): the member snapshot and the approved actions MADP's rule
// engine calls (admin.support.status, admin.support.actions), and the member help desk that sends tickets to MADP's
// signed Ticket API (member/helpdesk.js). The MADP side is a local fake that checks the signature the way MADP does.
// Needs a MongoDB: MONGO_TEST_URL, default mongodb://127.0.0.1:27017. Skips the database parts when none is reachable.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import express from "express";
import mongoose from "mongoose";

process.env.NODE_ENV = "test"; // mail goes to lib/mail.js testOutbox
process.env.JWT_SECRET ||= "test-secret-for-the-madp-admin-api-0123456789";
const BASE = process.env.MONGO_TEST_URL || "mongodb://127.0.0.1:27017";
const DB = `madp_support_test_${process.pid}_${Date.now()}`;
const ORIGIN = "www.myhealthopinions.com";
const MADP_A = "11111111-1111-4111-8111-111111111111";
const KEY = "a".repeat(64);

let up = false, server, url, token, models, mail, S, H, ids = {};
let madpServer, madpUrl, madpSeen = [];

before(async () => {
    S = await import("../app/admin/support.js");
    H = await import("../app/member/helpdesk.js");
    // A fake MADP intake: verifies the signature exactly like MADP (canonical string over the raw body).
    const nonces = new Set();
    madpServer = http.createServer((req, res) => {
        let raw = "";
        req.on("data", (c) => (raw += c));
        req.on("end", () => {
            const h = req.headers;
            const body = crypto.createHash("sha256").update(raw).digest("hex");
            const canon = `${h["x-madp-timestamp"]}\n${h["x-madp-nonce"]}\n${req.method}\n${req.url}\n${h["x-madp-origin"]}\n${h["x-madp-actor"]}\n${body}`;
            const want = crypto.createHmac("sha256", KEY).update(canon).digest("hex");
            const reply = (status, json) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(json)); };
            if (want !== h["x-madp-signature"] || h["x-madp-origin"] !== "mho") return reply(401, { error: "UNAUTHORIZED", message: "The request signature is not valid" });
            if (nonces.has(h["x-madp-nonce"])) return reply(409, { error: "UNAUTHORIZED", message: "replayed" });
            nonces.add(h["x-madp-nonce"]);
            madpSeen.push({ method: req.method, url: req.url, body: raw ? JSON.parse(raw) : null, idem: h["idempotency-key"] });
            if (req.url.startsWith("/api/v1/support/intake/tickets") && req.method === "POST" && req.url.endsWith("/tickets")) return reply(201, { ticket_no: "MHO-2612-00001", status: "Sent" });
            if (req.url.startsWith("/api/v1/support/intake/tickets/MHO-2612-00001/attachments/")) { res.writeHead(200, { "content-type": "image/png" }); return res.end(Buffer.from([137, 80, 78, 71])); }
            if (req.url.startsWith("/api/v1/support/intake/tickets/NOPE")) return reply(404, { error: "NOT_FOUND", message: "No such ticket" });
            if (req.url.startsWith("/api/v1/support/intake/topics")) return reply(200, { topics: [{ category: "Points", sub_categories: [] }] });
            return reply(200, { ok: true, url: req.url });
        });
    });
    await new Promise((r) => madpServer.listen(0, r));
    madpUrl = `http://127.0.0.1:${madpServer.address().port}`;

    try {
        await mongoose.connect(`${BASE}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    models = await import("../app/model/index.js");
    mail = await import("../app/lib/mail.js");
    const { generate } = await import("../utils/token.js");
    const { default: adminRouter } = await import("../app/admin/routes.js");
    const col = models.User.collection;
    const admin = await col.insertOne({ origin: ORIGIN, role: "admin", name: { first: "Ada" }, mail: "ada@example.invalid", category: "patient", isDeleted: false });
    const mina = await col.insertOne({ origin: ORIGIN, role: "respondent", name: { first: "Mina", last: "Member" }, mail: "mina@example.invalid", category: "patient", accountStatus: "active", isVerified: { email: "verified" }, marketingOptIn: true, address: [{ country: "in" }], isDeleted: false });
    const teen = await col.insertOne({ origin: ORIGIN, role: "respondent", name: { first: "Tia" }, mail: "tia@example.invalid", category: "minor patient", accountStatus: "active", isDeleted: false });
    const other = await col.insertOne({ origin: "www.other.example", role: "respondent", name: { first: "Other" }, mail: "o@example.invalid", category: "patient", isDeleted: false });
    Object.assign(ids, { admin: String(admin.insertedId), mina: String(mina.insertedId), teen: String(teen.insertedId), other: String(other.insertedId) });
    await models.Survey.collection.insertMany([
        { origin: ORIGIN, slug: "diabetes-care", name: "Diabetes care study", category: "patient", source: "x", points: 300, status: "active", loi: 10, isDeleted: false },
        { origin: ORIGIN, slug: "s-term", name: "Screened survey", category: "patient", source: "x", points: 100, status: "active", loi: 10, isDeleted: false },
    ]);
    const now = new Date();
    const r = await models.Response.collection.insertMany([
        { origin: ORIGIN, user: mina.insertedId, survey: { slug: "diabetes-care", name: "Diabetes care study" }, status: "complete", points: 300, timeline: { end: now }, createdAt: now, updatedAt: now, isDeleted: false },
        { origin: ORIGIN, user: mina.insertedId, survey: { slug: "s-term", name: "Screened survey" }, status: "terminate", points: 0, createdAt: now, updatedAt: now, isDeleted: false },
    ]);
    Object.assign(ids, { done: String(r.insertedIds[0]), term: String(r.insertedIds[1]) });
    // an earlier approved credit of 500 points, so the member has a balance
    await models.Reward.credit({ user: mina.insertedId, origin: ORIGIN, activity: "Profile completed: Basic", reward: 500, reference: { id: new mongoose.Types.ObjectId(), source: "Profile" }, status: "Approved", isActive: true, isDeleted: false });
    token = generate({ _id: ids.admin, origin: ORIGIN, role: "admin" });
    const app = express();
    app.use((req, res, next) => { req.origin = req.headers.host; next(); });
    app.use("/api/v1/admin", adminRouter);
    server = app.listen(0);
    url = `http://127.0.0.1:${server.address().port}/api/v1/admin`;
});

after(async () => {
    madpServer?.closeAllConnections?.();
    madpServer?.close();
    if (!up) return;
    server?.closeAllConnections?.();
    server?.close();
    await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const call = (path, { method = "GET", body } = {}) =>
    fetch(`${url}${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, "x-madp-origin": ORIGIN, "x-madp-actor": MADP_A, "content-type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
    }).then(async (r) => ({ status: r.status, body: await r.json() }));
const act = (code, extra = {}) => call("/support/actions", { method: "POST", body: { action_code: code, member_id: ids.mina, ref: "", value: null, reason: "test", ticket_no: "MHO-2612-00001", idempotency_key: `k-${code}-${Math.random()}`, ...extra } });

test("survey statuses in the words of MADP's rules", () => {
    assert.equal(S.surveyStatus("complete"), "complete");
    assert.equal(S.surveyStatus("terminate"), "screened_out");
    assert.equal(S.surveyStatus("overquota"), "over_quota");
    assert.equal(S.surveyStatus("dropout"), "incomplete");
    assert.equal(S.surveyStatus("invited"), "invited");
});

test("the contract declares both support capabilities", async () => {
    const { CAPABILITIES, CONTRACT_VERSION } = await import("../app/utils/madpContract.js");
    const { ADMIN_CAPABILITIES } = await import("../app/admin/routes.js");
    assert.ok(["1.11.0", "1.12.0", "1.14.0", "1.15.0", "1.16.0", "1.18.0", "1.19.0", "1.20.0", "1.21.0", "1.22.0", "1.23.0", "1.24.0", "1.25.0", "1.26.0"].includes(CONTRACT_VERSION));
    for (const c of ["admin.support.status", "admin.support.actions", "admin.support.link"]) {
        assert.ok(CAPABILITIES.includes(c), c);
        assert.ok(ADMIN_CAPABILITIES.includes(c), c);
    }
});

test("snapshot: masked contact, points, threshold and the chosen survey, never its name", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const r = await call(`/support/members/${ids.mina}/snapshot?survey_ref=${ids.done}`);
    assert.equal(r.status, 200);
    const s = r.body.data;
    assert.equal(s.member_id, ids.mina);
    assert.equal(s.email_masked, "m***@example.invalid");
    assert.ok(!JSON.stringify(s).includes("mina@example.invalid"));
    assert.ok(!/diabetes/i.test(JSON.stringify(s)), "no survey topic leaves the panel");
    assert.equal(s.account_status, "active");
    assert.equal(s.points_balance, 500);
    assert.equal(s.redeem_threshold, 20000, "a patient needs 20,000 points ($20)");
    assert.equal(s.min_redemption, 20000);
    assert.equal(s.redemption, null);
    assert.equal(s.survey.survey_ref, ids.done);
    assert.equal(s.survey.status, "complete");
    assert.equal(s.survey.points_expected, 300);
    assert.equal(s.survey.points_credited, 0);
    assert.equal(s.ledger_90d[0].reason_code, "profile");
    assert.equal(s.ledger_90d[0].reason, null);
    assert.equal((await call(`/support/members/${ids.mina}/snapshot?survey_ref=${ids.term}`)).body.data.survey.status, "screened_out");
    assert.equal((await call(`/support/members/${ids.mina}/snapshot?survey_ref=diabetes-care`)).body.data.survey, null);
});

test("snapshot of a member of another brand or an unknown id is not found", async (t) => {
    if (!up) return t.skip("no MongoDB");
    assert.equal((await call(`/support/members/${ids.other}/snapshot`)).status, 404);
    assert.equal((await call(`/support/members/nope/snapshot`)).status, 404);
});

test("CREDIT_POINTS writes the usual Pending survey credit once, and only with a completion record", async (t) => {
    if (!up) return t.skip("no MongoDB");
    const key = "MHO-2612-00001:CREDIT_POINTS:x";
    const first = await act("CREDIT_POINTS", { ref: ids.done, value: 300, idempotency_key: key });
    assert.equal(first.status, 200);
    assert.deepEqual(first.body.data, { ok: true, detail: "Added 300 survey points, waiting for the usual approval", value: 300 });
    const again = await act("CREDIT_POINTS", { ref: ids.done, value: 300, idempotency_key: key });
    assert.equal(again.body.data.repeated, true);
    assert.equal((await act("CREDIT_POINTS", { ref: ids.done, value: 300 })).body.data.ok, false, "already in the ledger");
    assert.equal((await act("CREDIT_POINTS", { ref: ids.term, value: 100 })).body.data.ok, false, "screened out: no completion");
    const rows = await models.Reward.collection.find({ user: new mongoose.Types.ObjectId(ids.mina), "reference.source": "Response" }).toArray();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].status, "Pending");
    assert.equal((await call(`/support/members/${ids.mina}/snapshot?survey_ref=${ids.done}`)).body.data.survey.status, "pending_validation");
});

test("actions this panel has no feature for answer ok:false with the reason; unknown codes are refused", async (t) => {
    if (!up) return t.skip("no MongoDB");
    for (const code of ["RESEND_VOUCHER", "REOPEN_REDEMPTION", "SEND_FRESH_SURVEY_LINK", "SEND_CHANGE_CONTACT_LINK"]) {
        const r = await act(code);
        assert.equal(r.status, 200);
        assert.equal(r.body.data.ok, false, code);
        assert.ok(r.body.data.detail);
    }
    assert.equal((await act("DELETE_ACCOUNT")).status, 422);
    assert.equal((await act("CREDIT_BONUS", { value: null })).status, 422);
    assert.equal((await act("CREDIT_BONUS", { value: 50 })).body.data.ok, false, "no profile is owed");
    assert.equal((await act("CREDIT_POINTS", { member_id: ids.other, value: 5 })).status, 404);
});

test("reset e-mails go to adults only; unsubscribe switches marketing off", async (t) => {
    if (!up) return t.skip("no MongoDB");
    mail.testOutbox.length = 0;
    const reset = await act("SEND_RESET_LINK");
    assert.deepEqual(reset.body.data, { ok: true, detail: "Password reset link sent" });
    assert.equal(mail.testOutbox.length, 1);
    assert.equal(mail.testOutbox[0].to, "mina@example.invalid");
    assert.equal(mail.testOutbox[0].template, "forgot-password");
    assert.equal((await act("RESEND_OTP")).body.data.ok, false, "already verified");
    assert.equal((await act("SEND_RESET_LINK", { member_id: ids.teen })).body.data.ok, false);
    assert.equal(mail.testOutbox.length, 1);
    assert.equal((await act("UNSUBSCRIBE_EMAILS")).body.data.ok, true);
    const u = await models.User.collection.findOne({ _id: new mongoose.Types.ObjectId(ids.mina) });
    assert.equal(u.marketingOptIn, false);
});

// ---- the member help desk -------------------------------------------------------------------------------------

const memberReq = (extra = {}) => ({ user: { _id: ids.mina || "65a000000000000000000001" }, origin: ORIGIN, query: {}, params: {}, body: {}, headers: {}, ...extra });
const withMadp = async (fn) => {
    const keep = { ...process.env };
    Object.assign(process.env, { MADP_SUPPORT_URL: madpUrl, MADP_SUPPORT_KEY: KEY, MADP_SUPPORT_PANEL: "mho" });
    try { return await fn(); } finally { for (const k of ["MADP_SUPPORT_URL", "MADP_SUPPORT_KEY", "MADP_SUPPORT_PANEL"]) if (keep[k] === undefined) delete process.env[k]; else process.env[k] = keep[k]; }
};

test("the help desk is off until MADP's address and the ticket key are set", async () => {
    delete process.env.MADP_SUPPORT_URL;
    delete process.env.MADP_SUPPORT_KEY;
    assert.deepEqual(await H.status(memberReq()), { enabled: false });
    await assert.rejects(H.topics(memberReq()), { status: 503, code: "not_configured" });
    await withMadp(async () => assert.deepEqual(await H.status(memberReq()), { enabled: true }));
});

test("signing matches the Panel API Contract's canonical string", () => {
    const h = H.signedHeaders(KEY, { method: "post", path: "/api/v1/support/intake/tickets", origin: "mho", actor: "panel", body: "{}", now: 1_700_000_000_000, nonce: "0".repeat(32) });
    const want = crypto.createHmac("sha256", KEY).update(`1700000000\n${"0".repeat(32)}\nPOST\n/api/v1/support/intake/tickets\nmho\npanel\n${crypto.createHash("sha256").update("{}").digest("hex")}`).digest("hex");
    assert.equal(h["x-madp-signature"], want);
    assert.equal(h["x-madp-origin"], "mho");
});

test("raising a ticket adds the signed-in member's id and e-mail; the browser can't choose another member", async (t) => {
    if (!up) return t.skip("no MongoDB");
    await withMadp(async () => {
        madpSeen = [];
        const png = Buffer.from([137, 80, 78, 71]).toString("base64");
        const r = await H.createTicket(memberReq({ headers: { "idempotency-key": "form-12345678" }, body: { member_id: ids.other, member_email: "evil@example.invalid", category: "Points", sub_category: "Missing points", survey_ref: ids.done || null, message: "Points missing", attachment: { name: "shot.png", type: "image/png", data: png } } }));
        assert.deepEqual(r, { ticket_no: "MHO-2612-00001", status: "Sent" });
        const seen = madpSeen[0];
        assert.equal(seen.url, "/api/v1/support/intake/tickets");
        assert.equal(seen.idem, "form-12345678");
        assert.equal(seen.body.member_id, ids.mina);
        assert.equal(seen.body.member_email, "mina@example.invalid");
        assert.equal(seen.body.member_first_name, "Mina");
        assert.equal(seen.body.survey_ref, ids.done);
        assert.equal(seen.body.attachment.type, "image/png");
        await assert.rejects(H.createTicket(memberReq({ body: { category: "Points", attachment: { name: "x.gif", type: "image/gif", data: png } } })), { status: 422 });
        await assert.rejects(H.createTicket(memberReq({ body: {} })), { status: 422 });
    });
});

test("my tickets, a thread, replies, feedback and clarify go to MADP for the signed-in member only", async () => {
    await withMadp(async () => {
        madpSeen = [];
        const me = ids.mina || "65a000000000000000000001";
        await H.listTickets(memberReq());
        await H.unread(memberReq());
        await H.thread(memberReq({ params: { no: "mho-2612-00001" } }));
        await H.reply(memberReq({ params: { no: "MHO-2612-00001" }, body: { message: "Still missing", member_id: "someone-else" } }));
        await H.feedback(memberReq({ params: { no: "MHO-2612-00001" }, body: { solved: false } }));
        await H.clarify(memberReq({ params: { no: "MHO-2612-00001" }, body: { intent_code: "OTHER", about: "points", recent: true } }));
        assert.deepEqual(madpSeen.map((s) => `${s.method} ${s.url}`), [
            `GET /api/v1/support/intake/members/${me}/tickets`,
            `GET /api/v1/support/intake/members/${me}/unread`,
            `GET /api/v1/support/intake/tickets/MHO-2612-00001?member_id=${me}`,
            "POST /api/v1/support/intake/tickets/MHO-2612-00001/messages",
            "POST /api/v1/support/intake/tickets/MHO-2612-00001/feedback",
            "POST /api/v1/support/intake/tickets/MHO-2612-00001/clarify",
        ]);
        assert.equal(madpSeen[3].body.member_id, me);
        assert.deepEqual(madpSeen[5].body, { member_id: me, intent_code: "OTHER", about: "points", recent: true });
        const img = await H.screenshot(memberReq({ params: { no: "MHO-2612-00001", id: "3f2b8c1e-1d2a-4b3c-9d4e-5f6a7b8c9d0e" } }));
        assert.equal(img.type, "image/png");
        await assert.rejects(H.thread(memberReq({ params: { no: "../../admin" } })), { status: 404 });
        await assert.rejects(H.thread(memberReq({ params: { no: "NOPE-1" } })), { status: 404 });
        await assert.rejects(H.feedback(memberReq({ params: { no: "MHO-2612-00001" }, body: { solved: "yes" } })), { status: 422 });
    });
});

test("app tokens and a wrong key never reach MADP as a member", async () => {
    await withMadp(async () => {
        await assert.rejects(H.listTickets({ user: { _id: "x", isApp: true }, origin: ORIGIN, query: {}, params: {} }), { status: 403 });
        process.env.MADP_SUPPORT_KEY = "b".repeat(64);
        await assert.rejects(H.topics(memberReq()), { status: 503, code: "not_connected" });
    });
});

// ---- the help desk link over the panel token (contract 1.8.0, admin.support.link) ------------------------------

test("MADP's address is https, or http to a local or internal name, and never has a path", async () => {
    const L = await import("../app/admin/supportLink.js");
    assert.equal(L.madpUrl("https://madp.example.com/"), "https://madp.example.com");
    assert.equal(L.madpUrl("http://madp-api:4000"), "http://madp-api:4000");
    assert.equal(L.madpUrl("http://127.0.0.1:9"), "http://127.0.0.1:9");
    for (const bad of ["http://madp.example.com", "https://madp.example.com/api", "https://u:p@madp.example.com", "ftp://x", "nonsense", ""])
        assert.throws(() => L.madpUrl(bad), { code: "invalid" }, bad);
});

test("MADP links the help desk over the panel token: no environment values needed", async (t) => {
    if (!up) return t.skip("no MongoDB");
    delete process.env.MADP_SUPPORT_URL;
    delete process.env.MADP_SUPPORT_KEY;
    H.forget();
    let r = await call("/support/link");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.data, { linked: false, source: null, madp_url: null, panel_code: null, key_last4: null, linked_at: null });
    // the old way still shows, so MADP can tell it apart
    await withMadp(async () => {
        const e = await call("/support/link");
        assert.equal(e.body.data.source, "env");
        assert.equal(e.body.data.key_last4, "aaaa");
    });
    for (const body of [{ madp_url: "http://madp.example.com", panel_code: "mho", key: KEY }, { madp_url: madpUrl, panel_code: "T 2", key: KEY }, { madp_url: madpUrl, panel_code: "mho", key: "short" }]) {
        const bad = await call("/support/link", { method: "PUT", body });
        assert.equal(bad.status, 400, JSON.stringify(body));
        assert.equal(bad.body.code, "invalid");
    }
    r = await call("/support/link", { method: "PUT", body: { madp_url: `${madpUrl}/`, panel_code: "mho", key: KEY } });
    assert.equal(r.status, 200);
    assert.equal(r.body.data.linked, true);
    assert.equal(r.body.data.source, "madp");
    assert.equal(r.body.data.madp_url, madpUrl);
    assert.equal(r.body.data.key_last4, "aaaa");
    assert.ok(!JSON.stringify(r.body).includes(KEY), "the key is never sent back");
    // the help desk now works with nothing in the environment
    assert.deepEqual(await H.status(memberReq()), { enabled: true });
    madpSeen = [];
    const topics = await H.topics(memberReq());
    assert.deepEqual(topics, { topics: [{ category: "Points", sub_categories: [] }] });
    assert.equal(madpSeen.length, 1);
    // another brand on the same backend is not linked by it
    assert.deepEqual(await H.status({ ...memberReq(), origin: "www.other.example" }), { enabled: false });
    // the link wins over stale environment values (an old key in .env no longer matters)
    process.env.MADP_SUPPORT_URL = "http://127.0.0.1:1";
    process.env.MADP_SUPPORT_KEY = "b".repeat(64);
    await H.topics(memberReq());
    delete process.env.MADP_SUPPORT_URL;
    delete process.env.MADP_SUPPORT_KEY;
    // a new key from MADP is used at once on this replica
    r = await call("/support/link", { method: "PUT", body: { madp_url: madpUrl, panel_code: "mho", key: "c".repeat(64) } });
    assert.equal(r.body.data.key_last4, "cccc");
    await assert.rejects(H.topics(memberReq()), { status: 503, code: "not_connected" });
    await models.SupportLink.deleteMany({});
    H.forget();
});
