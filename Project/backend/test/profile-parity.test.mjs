// Issues #83 and #85: the backend's profile completion (lib/profileStatus.js + lib/sectionRules.json) must agree with
// what the caregiver and patient questionnaires actually ask.
//
//   #85  a member who answers every question the questionnaire shows has every profile complete: questions it hides
//        (a gated follow-up, a job title without a department, a city list that is empty for the state, area types or
//        income bands missing for the country) are not required.
//   #83  the questionnaire's own "Additional Details" profile is counted, so the header shows the same number of
//        profiles (and pays the same points) as the Profiles page.
//
// It runs the real section builders and engines on the question bank (sections/question-bank) with many random members,
// and profileStatus() on an in-memory copy of the database. No server or MongoDB needed:
//   node --test test/profile-parity.test.mjs
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import mongoose from "mongoose";
import { profileStatus } from "../app/lib/profileStatus.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const SECTIONS = path.resolve(here, "../../sections");
const BANK = path.join(SECTIONS, "question-bank");
const norm = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();
const readBank = (f) => JSON.parse(fs.readFileSync(path.join(BANK, f), "utf8"));
const oid = (d) => String(d?._id?.$oid ?? d?._id ?? "");
const byId = (l) => [...l].sort((a, b) => (oid(a) < oid(b) ? -1 : oid(a) > oid(b) ? 1 : 0));
const live = (d) => d.isActive !== false && d.isDeleted !== true;
const hasCat = (d, c) => [].concat(d.category ?? []).map(norm).includes(c);

const PROFILES = byId(readBank("Profile.json")).filter(live);
const QUESTIONS = byId(readBank("Question.json")).filter((q) => q.isDeleted !== true);
const OPTIONS = byId(readBank("Option.json")).filter(live);

/* ------------------------------------------------------------ in-memory database for profileStatus() */
let answers = []; // { user, question, answer }
const query = (rows) => {
    const q = { sort: () => q, select: () => q, lean: async () => rows };
    return q;
};
const inList = (cond, v) => (cond?.$in ? cond.$in.includes(v) : cond === undefined || cond === v);
const FAKE = {
    Profile: { find: (c) => query(PROFILES.filter((p) => hasCat(p, c.category) && (!c.origin || true))) },
    Question: { find: (c) => query(QUESTIONS.filter((q) => inList(c.name, q.name))) },
    Option: { find: (c) => query(OPTIONS.filter((o) => inList(c.question, o.question))) },
    Answer: { find: (c) => query(answers.filter((a) => a.user === c.user && inList(c.question, a.question))) },
};
const realModel = mongoose.model.bind(mongoose);
before(() => { mongoose.model = (name, ...rest) => (rest.length ? realModel(name, ...rest) : FAKE[name] || realModel(name)); });
after(() => { mongoose.model = realModel; });

/* ------------------------------------------------------------ the questionnaires */
async function panel(dir, category, main) {
    const lib = pathToFileURL(path.join(SECTIONS, dir, "src/lib")).href;
    const { default: build } = await import(`${lib}/builder.js`);
    const { editProfileDocs } = await import(`${lib}/questions-2026.js`);
    const engine = await import(`${lib}/engine.js`);
    const docs = editProfileDocs(PROFILES.filter((p) => hasCat(p, category) && !/not in use/i.test(p.name || "")));
    const files = build({ PROFILES: docs, QUESTIONS: QUESTIONS.filter((q) => hasCat(q, category) || true), OPTIONS });
    const data = JSON.parse(files[main]);
    const geoDir = path.join(SECTIONS, dir, "public/data/geo");
    const geo = { geo: {}, cities: {}, jobs: {} };
    for (const f of fs.readdirSync(geoDir).filter((x) => /^[A-Z]{2}\.json$/.test(x))) {
        geo.geo[f.slice(0, 2)] = JSON.parse(fs.readFileSync(path.join(geoDir, f), "utf8"));
        const c = path.join(geoDir, "cities", f);
        if (fs.existsSync(c)) geo.cities[f.slice(0, 2)] = JSON.parse(fs.readFileSync(c, "utf8"));
    }
    const jobsDir = path.join(SECTIONS, dir, "public/data/jobs");
    if (fs.existsSync(jobsDir)) for (const f of fs.readdirSync(jobsDir)) geo.jobs[f.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(jobsDir, f), "utf8"));
    return { data, engine, geo, category };
}

const SCREEN_OUT = { "caregiver-support": ["No"] };

// a small seeded random generator, so a failure can be replayed
function rng(seed) {
    let s = seed >>> 0;
    return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 2 ** 32);
}

/** One member who answers every question the questionnaire shows (skipping some optional ones), as the engine decides. */
function member({ data, engine, geo }, seed, { lowerCountry = false } = {}) {
    const rand = rng(seed);
    const pick = (l) => l[Math.floor(rand() * l.length)];
    const A = {};
    const skipped = new Set();
    for (let pass = 0; pass < 25; pass++) {
        let changed = false;
        for (const p of data.profiles) {
            const ctx = engine.createContext(data, A, geo);
            for (const n of p.questions) {
                if (A[n] || skipped.has(n) || !engine.visible(ctx, n)) continue;
                const q = data.questions[n];
                if (q.optional && rand() < 0.3) { skipped.add(n); continue; }
                if (q.type === "choice") {
                    const r = engine.resolveOptions(ctx, n);
                    // the screen-out answer ("not a caregiver") closes the account instead (member area SCREEN_OUT)
                    const list = r.status === "ok" ? r.list.filter((o) => !(SCREEN_OUT[n] || []).includes(o.v)) : [];
                    if (!list.length) continue;
                    const o = pick(list);
                    A[n] = { v: q.multi ? [o.v] : o.v, ...(o.other ? { o: "Something else" } : {}) };
                    // sign-up saves the country code in small letters ("in"), the bank lists options for "IN"
                    if (lowerCountry && n === "country" && typeof A[n].v === "string") A[n].v = A[n].v.toLowerCase();
                } else {
                    A[n] = { v: q.type === "date" || /dob|date/i.test(n) ? "1990-05-17" : q.type === "number" ? "5" : "Answer text" };
                }
                changed = true;
                break; // answers change what is visible: look again
            }
        }
        if (!changed) break;
    }
    // what the questionnaire shows now, per profile, and whether each profile is finished in the questionnaire
    const ctx = engine.createContext(data, A, geo);
    const shown = Object.fromEntries(data.profiles.map((p) => [p.id, p.questions.filter((n) => engine.visible(ctx, n))]));
    return { A, shown };
}

async function backendFor(category, A, id) {
    const user = {
        _id: `u${id}`, origin: "test", category,
        name: { first: "Test", last: "Member" }, mail: "member@example.com", dob: "1990-05-17", address: [],
    };
    answers = Object.entries(A).map(([question, a]) => ({ user: user._id, question, answer: a.v }));
    return profileStatus(user);
}

const PANELS = [["caregiver", "care giver", "caregiver.json"], ["patient", "patient", "patient.json"]];
const MEMBERS = Number(process.env.PARITY_MEMBERS) || 120;

for (const [dir, category, main] of PANELS) {
    test(`${category}: answering everything the questionnaire shows completes every profile (#85)`, async () => {
        const P = await panel(dir, category, main);
        const failures = [];
        for (let i = 1; i <= MEMBERS && failures.length < 5; i++) {
            const { A } = member(P, i * 7919);
            const s = await backendFor(category, A, i);
            for (const sec of s.sections) if (sec.status !== "complete") failures.push(`seed ${i * 7919}: ${sec.name} ${sec.answered}/${sec.total}, missing ${sec.missing.join(" | ")}`);
        }
        assert.deepEqual(failures, []);
    });

    test(`${category}: the backend counts the same profiles as the questionnaire (#83)`, async () => {
        const P = await panel(dir, category, main);
        const { A } = member(P, 4242);
        const s = await backendFor(category, A, "count");
        assert.equal(s.sections.length, P.data.profiles.length, `backend: ${s.sections.map((x) => x.name).join(", ")}`);
        assert.ok(s.sections.some((x) => x.slug === "additional" && x.name === "Additional Details"));
    });
}

test("healthcare professional: Additional Details is counted, like the questionnaire (#83)", async () => {
    const s = await backendFor("healthcare professional", {}, "hcp");
    const hcp = JSON.parse(fs.readFileSync(path.join(SECTIONS, "hcp/src/data/hcp.generated.json"), "utf8"));
    assert.equal(s.sections.length, hcp.profiles.length, `backend: ${s.sections.map((x) => x.name).join(", ")}`);
    const add = s.sections.find((x) => x.slug === "additional-details");
    assert.ok(add, "Additional Details is listed");
    assert.equal(add.points, 70);
    assert.equal(add.status, "not-started");
});

// 2026-12-07: a patient's Professional profile showed 100% in the questionnaire, but the header kept it incomplete and
// paid no points. The country was saved as "in" (sign-up), the revenue bands are listed for "IN": the questionnaire hid
// the revenue question, the server (which ignores case) still waited for it. Both now ignore case.
for (const [dir, category, main] of PANELS) {
    test(`${category}: a country saved in small letters asks the same questions as the server counts`, async () => {
        const P = await panel(dir, category, main);
        const failures = [];
        for (let i = 1; i <= 60 && failures.length < 5; i++) {
            const { A } = member(P, i * 6151, { lowerCountry: true });
            const s = await backendFor(category, A, `lc-${i}`);
            for (const sec of s.sections) if (sec.status !== "complete") failures.push(`seed ${i * 6151}: ${sec.name} ${sec.answered}/${sec.total}, missing ${sec.missing.join(" | ")}`);
        }
        assert.deepEqual(failures, []);
    });
}

// #94: a member finished every profile and the header said so, but a card said "89% done" and sat under Incomplete.
// Optional questions the member skipped are saved empty, so after a reload the questionnaire saw them as unanswered
// (and answers saved by the old profile form may fail the questionnaire's own checks). A profile the server counts
// complete now shows as done; a required question with no answer still keeps that profile open.
for (const [dir, category, main] of PANELS) {
    test(`${category}: a profile the server counts complete shows as done after a reload (#94)`, async () => {
        const P = await panel(dir, category, main);
        const failures = [];
        for (let i = 1; i <= 40; i++) {
            const { A } = member(P, i * 104729); // skips about a third of the optional questions
            const s = await backendFor(category, A, `94-${i}`);
            const completed = Object.fromEntries(s.sections.filter((x) => x.status === "complete").map((x) => [x.slug, 1]));
            // the member area hands the package the server's complete profiles by slug; the package keys them by card id
            const byCard = Object.fromEntries(P.data.profiles.map((p) => [p.id, completed[p.id] || completed[p.source] || s.sections.some((x) => x.status === "complete" && [x.slug, x.name].map(norm).includes(norm(p.source))) ? 1 : 0]));
            const st = P.engine.allStatuses(P.data, A, { completed: byCard }, P.geo);
            for (const p of P.data.profiles) if (byCard[p.id] && st.map[p.id].status !== "done") failures.push(`seed ${i * 104729}: ${p.id} ${st.map[p.id].pct}%`);
        }
        assert.deepEqual(failures, []);
    });

    test(`${category}: saved answers the questionnaire would flag, and missing required ones (#94)`, async () => {
        const P = await panel(dir, category, main);
        const { A } = member(P, 4242);
        const ctx = P.engine.createContext(P.data, A, P.geo);
        const all = Object.fromEntries(P.data.profiles.map((p) => [p.id, 1]));
        // one typed answer per profile that fails the questionnaire's own check (as the old profile form could save)
        let spoiled = 0;
        for (const p of P.data.profiles) {
            const n = p.questions.find((x) => P.engine.visible(ctx, x) && A[x] && P.data.questions[x].type !== "choice" && P.engine.answerError(ctx, x, { v: "5" }));
            if (n) { A[n] = { v: "5" }; spoiled++; }
        }
        assert.ok(spoiled > 0);
        const done = P.engine.allStatuses(P.data, A, { completed: all }, P.geo);
        assert.deepEqual(P.data.profiles.filter((p) => done.map[p.id].status !== "done").map((p) => p.id), []);
        // a required question with no answer keeps its profile open, so new questions are not hidden
        const p0 = P.data.profiles.find((p) => p.questions.some((x) => P.engine.visible(ctx, x) && A[x] && !P.data.questions[x].optional && !P.data.questions[x].shared));
        const n0 = p0.questions.find((x) => P.engine.visible(ctx, x) && A[x] && !P.data.questions[x].optional && !P.data.questions[x].shared);
        const { [n0]: _gone, ...fewer } = A;
        const open = P.engine.allStatuses(P.data, fewer, { completed: all }, P.geo);
        assert.notEqual(open.map[p0.id].status, "done", `${p0.id} without ${n0}`);
    });
}
