// Quality score for finished profiles and completed surveys, on the server, once MADP set this brand's quality
// settings (utils/qualitySettings.js, contract 1.7.0).
//
// Until then the member area adds the points from the browser (web hooks/useRewardsRefresh.js: +1, or the HCP
// section's +5, per finished profile, written with PUT /api/v1/me), and nothing here runs. Once settings are stored,
// PUT /api/v1/me no longer takes a quality score (routes/api/Me.js) and this file adds perProfile for every completed
// profile section and perSurvey for every completed survey, once each: the item is added to User.qualityCredited in
// the same atomic update that raises the score. Items the browser already counted (answer "quality-credited") are
// carried over once without raising the score again. An item worth 0 is still marked counted, so raising the number
// later never pays old completions.
import mongoose from "mongoose";
import { getSettings } from "../../utils/qualitySettings.js";

const norm = (v) => String(v ?? "").trim().toLowerCase();

async function seedCredited(User, Answers, uid, origin) {
    const u = await User.findOne({ _id: uid, origin }).select("+qualityCredited").lean();
    if (!u) return null;
    if (Array.isArray(u.qualityCredited)) return u.qualityCredited;
    const a = await Answers.findOne({ user: String(uid), question: "quality-credited", origin }).select("+answer").lean();
    const legacy = [...new Set([].concat(a?.answer ?? []).map(norm).filter(Boolean))];
    await User.updateOne({ _id: uid, origin, qualityCredited: { $exists: false } }, { $set: { qualityCredited: legacy } });
    const again = await User.findOne({ _id: uid, origin }).select("+qualityCredited").lean();
    return again?.qualityCredited || legacy;
}

/**
 * user: the member ({ _id, origin }); profiles: slugs of complete profile sections; surveys: completed responses
 * ({ survey: { slug, name } }). Resolves to the number of items that raised the score (0 when MADP set nothing).
 */
export async function creditQuality(user, { profiles = [], surveys = [] } = {}) {
    const origin = user?.origin;
    if (!user?._id || !origin) return 0;
    const qs = await getSettings(origin);
    if (!qs.stored) return 0;
    const User = mongoose.model("User");
    const Answers = mongoose.model("Answer");
    const QualityEvent = mongoose.model("QualityEvent");
    const uid = new mongoose.Types.ObjectId(String(user._id));
    const counted = await seedCredited(User, Answers, uid, origin);
    if (!counted) return 0;
    const profileSet = new Set(profiles.map(norm).filter(Boolean));
    const items = [...profileSet].map((k) => ({ key: k, add: qs.perProfile, rule: "profile_complete", name: k }));
    for (const r of surveys) {
        const s = norm(r?.survey?.slug);
        if (!s || profileSet.has(s)) continue;
        items.push({ key: `survey:${s}`, add: qs.perSurvey, rule: "survey_complete", name: r?.survey?.name || s });
    }
    let n = 0;
    for (const it of items.filter((x) => !counted.includes(x.key))) {
        const after = await User.findOneAndUpdate(
            { _id: uid, origin, qualityCredited: { $ne: it.key } },
            [{ $set: {
                qualityScore: { $min: [qs.scale, { $add: [{ $ifNull: ["$qualityScore", qs.startScore] }, it.add] }] },
                qualityCredited: { $concatArrays: [{ $ifNull: ["$qualityCredited", []] }, [it.key]] },
            } }],
            { new: true, projection: { qualityScore: 1 } },
        ).lean();
        if (!after || !it.add) continue;
        n += 1;
        const to = Number(after.qualityScore) || 0;
        await QualityEvent.create({ origin, user: uid, rule: it.rule, delta: it.add, from: Math.max(0, to - it.add), to, note: String(it.name).slice(0, 120), survey: it.key.replace(/^survey:/, "").slice(0, 80), actor: "system" })
            .catch((e) => console.error("quality event not logged:", e.message));
    }
    return n;
}
