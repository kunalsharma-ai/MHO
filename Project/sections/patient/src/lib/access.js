
import { cfg } from './config.js';

/* Primary profiles ("profile") are answered first; every other item ("survey", a profile survey) opens once ALL
   primary profiles are complete, all at the same time. The member area passes the primary profiles by their database
   name in the `primary` option (backend lib/primary.js, an admin can change them); without it these four are primary.
   SOURCE is the database profile behind each item (lib/builder.js). */
const DEFAULT_PRIMARY = ['basic profile', 'financial profile', 'educational profile', 'professional profile'];
const SOURCE = {
  'basic': 'basic profile', 'general-health': 'general health profile', 'conditions': 'medical condition profile', 'symptoms': 'symptoms and severity',
  'personal-health': 'personal health profile', 'treatment': 'treatment profile', 'medication': 'medication and pharmacy behaviour',
  'providers': 'healthcare provider profile', 'diagnostics': 'diagnostic testing', 'devices': 'medical devices and digital health',
  'hospital': 'hospital and healthcare utilisation', 'insurance': 'health insurance and healthcare payment', 'lifestyle': 'lifestyle and behaviour',
  'food': 'food and lifestyle profile', 'decisions': 'patient experience and treatment decisions', 'info': 'health information and online behaviour',
  'digital': 'technology and digital health profile', 'education': 'educational profile', 'work': 'professional profile',
  'research': 'clinical research and market research experience', 'eligibility': 'patient recruitment eligibility',
  'verification': 'documentation and verification', 'survey': 'survey participation and reward preferences profile', 'social': 'social media and reward reclaim',
};
const norm = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().toLowerCase();
const primaryNames = () => { const l = cfg().primary; return (Array.isArray(l) && l.length ? l : DEFAULT_PRIMARY).map(norm); };
export const isPrimaryId = (id) => { const l = primaryNames(); return l.includes(norm(SOURCE[id] || id)) || l.includes(norm(id)); };
let dataIds = null;

export function setKinds(survey) {
  dataIds = survey.profiles.map((p) => p.id);
}
const PRIMARY_FALLBACK = ['basic', 'education', 'work'];
export const profileIdList = () => (dataIds ? dataIds.filter(isPrimaryId) : PRIMARY_FALLBACK.filter(isPrimaryId));
export const kindOf = (id) => (isPrimaryId(id) ? 'profile' : 'survey');

/**
 * @param survey   patient.json
 * @param statuses allStatuses() result ({ map: { id: { status, pct } } })
 * @returns { profiles: [p], surveys: [p], profilesDone, profilesTotal, map: { id: { kind, locked, reason, blocker } }, nextProfile, nextSurvey }
 */
export function accessOf(survey, statuses) {
  const profiles = survey.profiles.filter((p) => kindOf(p.id) === 'profile');
  const surveys = survey.profiles.filter((p) => kindOf(p.id) === 'survey');
  const done = (id) => statuses.map[id]?.status === 'done';
  const profilesDone = profiles.filter((p) => done(p.id)).length;
  const allProfiles = profilesDone === profiles.length;
  // once the primary profiles are done every other profile opens at once, unless the host asks for one at a time
  const seq = cfg().unlock === 'sequential';
  const map = {};
  profiles.forEach((p) => { map[p.id] = { kind: 'profile', locked: false }; });
  let firstOpen = null;
  surveys.forEach((p) => {
    if (done(p.id)) { map[p.id] = { kind: 'survey', locked: false }; return; }
    if (!allProfiles) { map[p.id] = { kind: 'survey', locked: true, reason: 'profiles' }; return; }
    if (!seq || !firstOpen) { map[p.id] = { kind: 'survey', locked: false }; if (!firstOpen) firstOpen = p.id; return; }
    map[p.id] = { kind: 'survey', locked: true, reason: 'sequence', blocker: firstOpen };
  });
  const nextProfile = profiles.find((p) => !done(p.id))?.id || null;
  const nextSurvey = surveys.find((p) => !done(p.id) && !map[p.id].locked)?.id || null;
  return { profiles, surveys, profilesDone, profilesTotal: profiles.length, allProfiles, map, nextProfile, nextSurvey };
}
