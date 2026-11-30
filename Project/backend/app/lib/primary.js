// Primary profiles: the member answers these first. Once every primary profile of the panel is complete, ALL other
// profiles open at the same time (not one at a time). Kunal, 2026-11-30.
//
// An admin can tick or untick "Primary profile" on any profile (Profile.primary). A profile without the flag is
// primary when its name is one of PRIMARY_NAMES. The caregiver screener ("Your caregiving role") counts as primary
// because the caregiver questions depend on the role the member picks there.
const norm = (v) => String(v ?? "").replace(/\s+/g, " ").trim().toLowerCase();

export const PRIMARY_NAMES = ["basic profile", "financial profile", "educational profile", "professional profile", "screener"];

export const isPrimary = (profile) => (typeof profile?.primary === "boolean" ? profile.primary : PRIMARY_NAMES.includes(norm(profile?.name)));

// points per completed profile when the admin set none: 70 for healthcare professionals, 50 for the other panels
export const defaultProfilePoints = (category) => (norm(category) === "healthcare professional" ? 70 : 50);
