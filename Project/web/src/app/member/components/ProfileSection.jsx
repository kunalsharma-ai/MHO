"use client";
import React from "react";
import { useMember } from "@/Context";
import { api } from "@/util";
import {
  bumpRewards,
  creditCardRewards,
  creditQualityScore,
  currentBalance,
  readPaidProfiles,
} from "@/hooks/useRewardsRefresh";

const BASE = "/mho-sections";
// what the server credits per completed profile by default (backend lib/primary.js defaultProfilePoints)
const REWARD = {
  patient: { pointsPerProfile: 50, qualityPerProfile: 1, pointsPerSurvey: 50, qualityPerSurvey: 1 },
  "care giver": { pointsPerProfile: 50, qualityPerProfile: 1, pointsPerSurvey: 50, qualityPerSurvey: 1 },
  "healthcare professional": { pointsPerProfile: 70, qualityPerProfile: 5 },
};
const PROFILE_REWARD = REWARD.patient;
const SECTIONS = {
  patient: {
    folder: "patient",
    script: "embed/mho-patient-section.js",
    global: "MHOPatient",
  },
  "care giver": {
    folder: "caregiver",
    script: "mho-profile-section.js",
    style: "mho-profile-section.css",
    global: "MHOProfileSection",
  },
  "healthcare professional": {
    folder: "hcp",
    script: "mho-hcp-section.js",
    style: "mho-hcp-section.css",
    global: "MHOProfileSection",
  },
};

// The member's panel key in SECTIONS / REWARD. Accounts made before the current sign-up can carry other spellings
// ("Caregiver", "Healthcare Professionals", "adult patient"...): match them the way the backend does (lib/segments.js
// segmentOf), otherwise My Profile shows the old profile form instead of the panel's section (#65).
export function panelKey(category) {
  const c = String(category || "").trim().toLowerCase();
  if (!c) return "";
  if (SECTIONS[c]) return c;
  if (/care\s*-?\s*giver|carer/.test(c)) return "care giver";
  if (/patient/.test(c)) return "patient";
  if (/health|professional|doctor|clinician|nurse|pharmac/.test(c)) return "healthcare professional";
  return "";
}
export const sectionOf = (category) => SECTIONS[panelKey(category)];

const SCREEN_OUT = {
  "care giver": {
    "caregiver-support": {
      values: ["No"],
      title: "Explore Our Other Research Communities!",
      paragraphs: [
        "Thank you for your interest in joining our research community.",
        "Since you selected **“No,”** you are not currently part of the caregiving community. No worries! You can still participate in exciting research opportunities through our other communities.",
      ],
      links: [
        {
          name: "Turn2Opinion",
          icon: "briefcase",
          logo: "https://www.turn2opinion.com/imagest2o/logo.png",
          text: "Connect with our Business Professional and Consumer research community and share your opinions through relevant research opportunities.",
          site: "turn2opinion.com",
          url: "https://www.turn2opinion.com/",
          button: "Explore Turn2Opinion",
        },
        {
          name: "MyFrequentRewards",
          icon: "gift",
          logo: "/images/brand/myfrequentrewards-logo.webp",
          text: "Join our rewards-based research community, participate in eligible surveys, and earn rewards for qualifying participation.",
          site: "myfrequentrewards.com",
          url: "https://www.myfrequentrewards.com/",
          button: "Explore MyFrequentRewards",
        },
      ],
      note: "Survey eligibility and rewards depend on the requirements of each research study.",
    },
  },
};

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const found = document.querySelector(`script[data-section="${src}"]`);
    if (found) {
      if (found.dataset.ready) return resolve();
      found.addEventListener("load", resolve);
      found.addEventListener("error", reject);
      return;
    }
    const script = document.createElement("script");
    script.src = src;
    script.dataset.section = src;
    script.onload = () => {
      script.dataset.ready = "true";
      resolve();
    };
    script.onerror = reject;
    document.body.appendChild(script);
  });
}

function loadStyle(href) {
  if (document.querySelector(`link[data-section="${href}"]`)) return;
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.dataset.section = href;
  document.head.appendChild(link);
}

/** Loads the panel's questionnaire script and styles ahead of time (idle time on any member page), so My Profile opens at once. */
export function prefetchSection(category) {
  const section = sectionOf(category);
  if (!section || typeof document === "undefined") return Promise.resolve();
  const root = `${BASE}/${section.folder}/`;
  if (section.style) loadStyle(root + section.style);
  return loadScript(root + section.script).catch(() => {});
}

/**
 * primary: database names of the primary profiles (dashboard API d.profile.sections[].primary). The packages show them
 * first and open every other profile at once when all of them are complete (unlock "all").
 */
export default function ProfileSection({ view = "all", categories, onFail, onItems, handleRef, lang = "en", theme = "light", sound = true, primary = null }) {
  const user = useMember();
  const hostRef = React.useRef(null);
  const key = panelKey(user?.category);
  const section = categories && !categories.includes(key) ? undefined : sectionOf(key);
  const primaryKey = Array.isArray(primary) && primary.length ? primary.join("|") : "";

  React.useEffect(() => {
    if (!section || !hostRef.current) return undefined;
    let cancelled = false;
    let mounted = null;
    let offItems = null;
    const root = `${BASE}/${section.folder}/`;
    window.MHO_HOST = {
      category: user.category,
      // the member's points balance, the number in the header; the packages show it in their wallet (#111)
      get balance() { return currentBalance(); },
      screenOut: SCREEN_OUT[key],
      signOut: async (target) => {
        try {
          await api.delete("/api/v1/me");
        } catch (e) {
          console.log(e);
        }
        try {
          localStorage.clear();
        } catch (e) {
          console.log(e);
        }
        window.location.replace(target || "/");
      },
      // profiles that are done and paid: the cards the package already celebrated (kept on the account), plus every
      // section the server counts as complete and credited (by its database slug and name; each package's bridge maps
      // them to its own card ids). So the package's own points, genome / circle / pulse and badges match the header.
      progress: async () => {
        const [paid, server] = await Promise.all([readPaidProfiles(user), api.get("/api/v1/me/points").catch(() => null)]);
        const points = { ...(paid || {}) };
        for (const p of server?.data?.profiles || []) for (const k of [p.slug, p.name]) if (k) points[k] = p.points === 0 ? 0 : Number(p.points) || PROFILE_REWARD.pointsPerProfile; // 0: nothing in it applies to the member (#85)
        const now = Date.now();
        return { completed: Object.fromEntries(Object.keys(points).map((k) => [k, now])), points };
      },
      // a profile card was finished: the server checks the answers and credits the profile's points (backend lib/points.js),
      // then the header, dashboard and rewards read the new balance (bumpRewards) and the coin animation plays
      complete: async (slug, points, quality) => {
        await creditCardRewards(user, [{ slug, name: slug, points: points || 50 }]);
        const scored = await creditQualityScore(user, [slug], quality || 1);
        bumpRewards();
        if (scored) await user?.Reload?.();
      },
    };
    if (section.style) loadStyle(root + section.style);
    loadScript(root + section.script)
      .then(async () => {
        if (cancelled) return;
        mounted = await window[section.global].mount(hostRef.current, {
          assetBase: root,
          // what the server credits per profile (backend lib/points.js; an admin can set other points on a profile),
          // so the package shows the same numbers as the header
          config: { rewards: REWARD[key] || PROFILE_REWARD, unlock: "all", ...(primaryKey ? { primary: primaryKey.split("|") } : {}) },
          rewards: REWARD[key] || PROFILE_REWARD,
          // primary profiles first, then every other profile opens at the same time
          unlock: "all",
          ...(primaryKey ? { primary: primaryKey.split("|") } : {}),
          view,
          // a soft sound on every answer, as in the original section packages; the member can turn it off
          sound,
          // language and light / dark mode chosen in the member area header
          theme: theme === "dark" ? "dark" : "light",
          lang,
          user: {
            firstName: user.firstname,
            id: user._id,
            email: user.mail,
          },
        });
        if (handleRef) handleRef.current = mounted;
        if (onItems) {
          offItems = mounted.subscribe(onItems);
          onItems(mounted.items());
        }
      })
      .catch((error) => {
        console.error("Failed to load section script:", error);
        onFail?.();
      })
      .finally(() => {
        if (cancelled && mounted) mounted.unmount();
      });
    return () => {
      cancelled = true;
      offItems?.();
      if (handleRef) handleRef.current = null;
      if (mounted) mounted.unmount();
    };
  }, [section?.folder, user?._id, view, lang, theme, sound, primaryKey]);

  if (!section) return null;
  return <div ref={hostRef} />;
}
