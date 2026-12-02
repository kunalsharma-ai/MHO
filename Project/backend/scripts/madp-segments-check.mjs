// Read-only check for "MADP shows no profiles or surveys in any segment" on MHO.
//   mongodb=<MHO database URI> node scripts/madp-segments-check.mjs [--origin www.myhealthopinions.com]
// For each brand (origin) it prints the segments (Category), and the category spellings found on profiles, surveys
// and members, by segment. Records whose origin is missing or belongs to no segment are listed, because MADP reads a
// brand's records by origin and the Profiles screen by segment. Prints counts only, never member details.
import mongoose from "mongoose";
import { segmentKey } from "../app/lib/segmentMatch.js";

const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
await mongoose.connect(process.env.mongodb || "mongodb://mongo/mho");
const db = mongoose.connection.db;
const only = arg("--origin");
const live = { isDeleted: { $ne: true } };
const group = async (coll) => db.collection(coll).aggregate([{ $match: live }, { $group: { _id: { o: "$origin", c: "$category" }, n: { $sum: 1 } } }]).toArray();
const [cats, profiles, surveys, users] = await Promise.all([db.collection("Category").find(live).project({ name: 1, origin: 1 }).toArray(), group("Profile"), group("Survey"), group("User")]);
const origins = [...new Set([...cats.map((c) => c.origin), ...profiles.map((r) => r._id.o), ...surveys.map((r) => r._id.o)])].filter((o) => !only || o === only);
for (const o of origins) {
    console.log(`\n=== origin ${o === undefined || o === null ? "(missing)" : JSON.stringify(o)}`);
    const segs = cats.filter((c) => c.origin === o).map((c) => c.name);
    console.log("segments (Category):", segs.length ? segs.join(" | ") : "(none)");
    for (const [label, rows] of [["profiles", profiles], ["surveys", surveys], ["members", users]]) {
        const mine = rows.filter((r) => r._id.o === o);
        const line = mine.map((r) => `${JSON.stringify(r._id.c)}=${r.n}${segs.some((s) => segmentKey(s) === segmentKey(r._id.c)) ? "" : " (no segment)"}`);
        console.log(`${label}:`, line.length ? line.join(", ") : "(none)");
    }
}
await mongoose.disconnect();
