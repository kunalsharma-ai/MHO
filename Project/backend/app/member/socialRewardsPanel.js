// What Social Media Rewards (socialRewards.js) needs from this panel: its official accounts, its points ledger, the
// screenshot store it shares with the older follow requests, and whether a teen may take part.
import { Reward, SocialFollow } from "../model/index.js";
import { approvedLink } from "../lib/guardian.js";
import { platformOf } from "./socialLinks.js";
export { removeShot, shotForMadp, storeShot } from "../utils/socialShots.js";

// the pages linked on the website; MADP can change them
export const ACCOUNTS = [
    { platform: "instagram", url: "https://www.instagram.com/myhealthopinions/" },
    { platform: "facebook", url: "https://www.facebook.com/myhealthopinions/" },
    { platform: "linkedin", url: "https://www.linkedin.com/company/myhealthopinions/" },
    { platform: "youtube", url: "https://www.youtube.com/@MyHealthOpinions" },
    { platform: "x", url: "https://x.com/MHO_Community" },
];

/** A teen takes part only with the parent's approval. */
export const guardianAgreed = async ({ user, origin }) => Boolean(await approvedLink(user._id, origin));

/** Whether the member already claimed this page on the older "follow us" card. */
export async function legacyFollow(origin, user, platform) {
    const rows = await SocialFollow.find({ origin, user, status: { $in: ["pending", "approved"] }, isDeleted: { $ne: true } }).select("platform").lean();
    return rows.some((r) => platformOf(r.platform) === platform);
}

/** One approved line per submission (unique user + reference), which holds the transaction id. false = already there. */
export async function creditPoints({ origin, user, submission, points, title }) {
    try {
        await Reward.credit({ user, origin, activity: title, reward: points, reference: { id: submission, source: "Social" }, status: "Approved" });
        return true;
    } catch (e) {
        if (/already credited/i.test(e.message)) return false;
        throw e;
    }
}
