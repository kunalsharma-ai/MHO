// Issue #113: the Basic profile's name question ("fullname") and the name on My Account are one name.
// The account (User.name first / middle / last) is the source: the profile sections read it in place of an old saved
// answer, with its parts, so the middle name shows in the Middle name box and not guessed from the words. A name changed
// in a profile goes to the account under the same rule as My Account (PATCH /api/v1/me/details): a member can change
// their name once; after that the support team changes it.
import mongoose from "mongoose";

export const NAME_KEY = "fullname";
const PARTS = ["first", "middle", "last"];
const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const NAME_PART = /^[\p{L}\p{M}][\p{L}\p{M} .'-]{0,49}$/u;

export const nameOf = (user) => ({ first: clean(user?.name?.first), middle: clean(user?.name?.middle), last: clean(user?.name?.last) });
const joined = (n) => PARTS.map((k) => n[k]).filter(Boolean).join(" ");

/** The account name as profile answers: fullname plus fullname__first / __middle / __last. {} when no name is set. */
export function nameAnswers(user) {
    const n = nameOf(user);
    if (!n.first) return {};
    return { [NAME_KEY]: joined(n), [`${NAME_KEY}__first`]: n.first, [`${NAME_KEY}__middle`]: n.middle, [`${NAME_KEY}__last`]: n.last };
}

/** The name a profile save carries: its parts when sent, else the words of the full name (first, middle words, last). */
export function namePartsOf(body) {
    if (!body || !(NAME_KEY in body)) return null;
    const has = PARTS.some((k) => `${NAME_KEY}__${k}` in body);
    if (has) return Object.fromEntries(PARTS.map((k) => [k, clean([].concat(body[`${NAME_KEY}__${k}`] ?? "")[0])]));
    const w = clean([].concat(body[NAME_KEY] ?? "")[0]).split(" ").filter(Boolean);
    if (!w.length) return null;
    return { first: w[0], middle: w.length > 2 ? w.slice(1, -1).join(" ") : "", last: w.length > 1 ? w[w.length - 1] : "" };
}

export class NameChangeError extends Error {
    constructor(message, status = 422) { super(message); this.status = status; }
}

/**
 * A profile save that carries the name: removes the parts from `body` (they are not questions), keeps `fullname` as
 * the joined name, and changes the account name when it differs. Throws NameChangeError when it may not change.
 * Resolves to true when the account name was changed.
 */
export async function syncNameFromProfile(userId, body) {
    const parts = namePartsOf(body);
    const sentParts = PARTS.some((k) => `${NAME_KEY}__${k}` in body);
    for (const k of PARTS) delete body[`${NAME_KEY}__${k}`];
    if (!parts) return false;
    const User = mongoose.model("User");
    const me = await User.findById(userId).select("name selfEdits").lean();
    if (!me) return false;
    const now = nameOf(me);
    // without parts only the words are known: the same words as the account are the same name (no guessing which
    // word is the middle name, which could change the account by mistake)
    const sameWords = !sentParts && clean([].concat(body[NAME_KEY] ?? "")[0]) === joined(now);
    if (sameWords || PARTS.every((k) => parts[k] === now[k])) { body[NAME_KEY] = joined(now) || body[NAME_KEY]; return false; }
    if (!parts.first) throw new NameChangeError("Please enter your first name.");
    if (!NAME_PART.test(parts.first)) throw new NameChangeError("Please enter your first name using letters only.");
    if (parts.middle && !NAME_PART.test(parts.middle)) throw new NameChangeError("Please enter your middle name using letters only.");
    if (parts.last && !NAME_PART.test(parts.last)) throw new NameChangeError("Please enter your last name using letters only.");
    if (me.selfEdits?.name) throw new NameChangeError("You have already changed your name once. To change it again, please open a support ticket.", 409);
    await User.collection.updateOne({ _id: me._id }, { $set: { "name.first": parts.first, "name.middle": parts.middle, "name.last": parts.last, "selfEdits.name": new Date(), updatedAt: new Date() } });
    body[NAME_KEY] = joined(parts);
    return true;
}
