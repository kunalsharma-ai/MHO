/**
 * Primary profiles first, then every other profile at once.
 *
 *   PROFILES = the primary profiles (isPrimaryItem in rewards.js: caregiving role, basic, financial, educational,
 *              professional, or what the member area passes in MHO_CONFIG.primary).
 *   SURVEYS  = every other item (profile surveys: health, lifestyle, preferences …).
 *
 *   1. All profile surveys stay LOCKED until every primary profile is complete.
 *   2. Then they ALL open together (MHO_CONFIG.unlock = 'sequential' brings back one at a time).
 *
 * Pure function — used by the dashboard, the Circle of Care, deep links and the completion screen.
 * Completed = meta.completed[id] (a chapter that was completed stays completed even if new follow-up
 * questions appear later, so editing never re-locks anything).
 */
import { isPrimaryItem, itemsOf, unlockMode } from './rewards.js';

export function gate(survey, meta) {
  const items = itemsOf(survey);
  const done = (id) => !!meta?.completed?.[id];
  const profiles = items.filter((p) => isPrimaryItem(p));
  const surveys = items.filter((p) => !isPrimaryItem(p));
  const seq = unlockMode() === 'sequential';
  const profDone = profiles.filter((p) => done(p.id)).length;
  const profilesComplete = profDone === profiles.length;
  const lock = {}; // id → null (open) | 'profiles' | 'sequence'
  let current = null; // the survey that is open right now
  for (const p of profiles) lock[p.id] = null;
  for (const s of surveys) {
    if (!profilesComplete) lock[s.id] = 'profiles';
    else if (done(s.id)) lock[s.id] = null;
    else if (!seq) { lock[s.id] = null; if (!current) current = s.id; }
    else if (!current) { lock[s.id] = null; current = s.id; }
    else lock[s.id] = 'sequence';
  }
  const nextProfile = profiles.find((p) => !done(p.id)) || null;
  const survDone = surveys.filter((s) => done(s.id)).length;
  return {
    items,
    profiles,
    surveys,
    profDone,
    survDone,
    profilesComplete,
    lock,
    current,
    /** what to do next: first unfinished profile, else the open survey */
    next: nextProfile ? nextProfile.id : current,
    nextProfile: nextProfile ? nextProfile.id : null,
    missingProfiles: profiles.filter((p) => !done(p.id)),
    allDone: profilesComplete && !current,
  };
}
