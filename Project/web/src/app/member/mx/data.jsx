"use client";
// One place that loads the member's own record for every member page:
//   /api/v1/me/dashboard   profile sections, surveys (available / in progress / history), consent, notifications
//   fetchRewardBalance     reward points, redeem threshold and conversion rate (same call the old pages used)
//   /api/v1/alerts         announcements published by the MHO team
// Nothing here is invented: when a call fails the page shows an honest empty or error state.
import React from "react";
import { api } from "@/util";
import { useMember } from "@/Context";
import { useRewardsTick, fetchRewardBalance, publishBalance } from "@/hooks/useRewardsRefresh";
import { loadRewardRows } from "./rewardsData";
import { streakOf } from "./engage";
import { tr } from "./i18n";
import { BY_CODE, DEFAULT_LANG } from "./lang/languages";
import { sectionLang } from "./lang/bridge";
import { setPageLanguage, onStatus, retryWithGesture } from "./lang/engine";
import { isSoundEnabled, setSoundEnabled, onSoundChange } from "./lang/soundPrefs";

const playLanguageSound = (code) => { if (isSoundEnabled()) import("./lang/sounds").then((m) => m.playLanguageSound(code)).catch(() => {}); };
/** The language's colour grade (three colours), used by the header and the language wave, as on the website. */
function applyGrade(meta) {
  if (typeof document === "undefined") return;
  const st = document.documentElement.style;
  st.setProperty("--lg1", meta.grade[0]); st.setProperty("--lg2", meta.grade[1]); st.setProperty("--lg3", meta.grade[2]);
}

export const segOf = (category) => {
  const v = String(category || "").toLowerCase();
  if (/health|professional|doctor|clinic/.test(v)) return "hcp";
  if (/care/.test(v)) return "caregiver";
  return "patient";
};

// Wording and motifs of each panel, taken from the supplied panel designs.
export const PANELS = {
  hcp: {
    label: "Healthcare Professionals", short: "HCP panel", icon: "stetho",
    hello: (n) => <>Welcome back, <em>{n}</em></>,
    lead: "Your clinical expertise moves healthcare research forward. Keep your professional profile current so we can match you with the studies that need your specialty.",
    vault: "Your Clinical Genome", vaultSub: "Every profile you complete sequences one gene of your professional genome and makes you eligible for more specialist studies.",
    profilesTitle: "Complete your professional profiles", cta: "Continue my profile",
    palettes: [["#C2185B", "#6A0D2B"], ["#1E88E5", "#0D2F6E"], ["#8E24AA", "#3B0E5C"], ["#F9A825", "#7A4A00"], ["#00897B", "#063F3A"], ["#D81B60", "#5C0A33"], ["#3949AB", "#141B5C"], ["#43A047", "#14451A"], ["#6D4C41", "#2E1A12"], ["#0097A7", "#053A42"], ["#5E35B1", "#20104F"]],
    flavors: ["Vital pulse", "Hospital grid", "Specialty spectrum", "Graduation gold", "Clinical mastery", "Practice map", "Verified credentials", "Digital health", "Voice of medicine", "Rewards & social", "Molecular deep-dive"],
  },
  caregiver: {
    label: "Caregivers", short: "Caregiver panel", icon: "hands",
    hello: (n) => <>Welcome, <em>{n}</em></>,
    lead: "Your care makes a difference. A few warm questions about you and the care you give help us bring you the studies where your experience matters.",
    vault: "Circle of Care", vaultSub: "Every profile and survey you complete adds a glowing bead to your circle. Watch it fill as you share your caregiving story.",
    profilesTitle: "Your About You profiles", cta: "Continue my profile",
    palettes: [["#E8457C", "#9B1E4E"], ["#1C8FB0", "#0E3F5F"], ["#8E4FB8", "#4A1F6A"], ["#2BAE8C", "#0F5A4A"], ["#F2611B", "#9B2E0C"], ["#C9672F", "#6E2F10"], ["#B06AB3", "#5C2A60"], ["#E0A21C", "#7A4E00"], ["#3E7CB1", "#173D66"], ["#D7141F", "#7A0A12"], ["#5C8A3A", "#2C4A18"]],
    flavors: ["Rose ember", "Ocean teal", "Royal plum", "Clinic mint", "Warm hearth", "Copper kettle", "Lavender tea", "Honey gold", "Evening sky", "Ruby care", "Garden fresh"],
  },
  patient: {
    label: "Patients", short: "Patient panel", icon: "heart",
    hello: (n) => <>Welcome, {n}! <span className="g">Let&apos;s build your health story together.</span></>,
    lead: "Short profiles about you and your health help us invite you to studies that truly fit your experience. Answer at your own pace; your answers save as you go.",
    vault: "Health Pulse", vaultSub: "Every profile and survey you complete raises your Quality Score and moves you up the levels, which brings more study invitations.",
    profilesTitle: "Your About You profiles", cta: "Continue my profile",
    palettes: [["#38BDF8", "#0F7EA8"], ["#A78BFA", "#6D28D9"], ["#818CF8", "#4338CA"], ["#2DD4BF", "#0F766E"], ["#F472B6", "#BE185D"], ["#34D399", "#047857"], ["#FBBF24", "#B45309"], ["#60A5FA", "#1D4ED8"], ["#F87171", "#B91C1C"], ["#C084FC", "#7E22CE"], ["#22D3EE", "#0E7490"], ["#FB923C", "#C2410C"]],
    flavors: ["Sky lagoon", "Neon violet", "Lilac scholar", "Graphite teal", "Gift magenta", "Jade wallet", "Amber gold", "Electric blue", "Orchid bloom", "Lab violet", "Clinic mint", "Sunrise energy"],
  },
};

// Colour themes the member can pick in the header. "panel" keeps the panel's own colours.
export const THEMES = [
  { id: "panel", name: "Panel colours", sw: null },
  { id: "aurora", name: "Aurora", sw: ["#14B8A6", "#8B5CF6"], deep: "#0B1E3A" },
  { id: "sunset", name: "Sunset", sw: ["#F97316", "#E11D48"], deep: "#3B0A1E" },
  { id: "ocean", name: "Ocean", sw: ["#0EA5E9", "#2563EB"], deep: "#062544" },
  { id: "forest", name: "Forest", sw: ["#10B981", "#65A30D"], deep: "#0B2A1E" },
  { id: "royal", name: "Royal", sw: ["#7C3AED", "#DB2777"], deep: "#1E0B3A" },
  { id: "gold", name: "Gold", sw: ["#F59E0B", "#D9480F"], deep: "#2A1A05" },
];
/** CSS variables of a colour theme, set on the member area root. */
export function themeVars(id, panel) {
  const t = THEMES.find((x) => x.id === id);
  return t?.sw ? colourVars(t.sw, t.deep, panel) : undefined;
}
/** The same for any two colours and their dark shade (also used by the special-day themes). */
export function colourVars([a, b], deep, panel) {
  const v = {
    "--accent": a, "--accent-2": b, "--focus": a,
    "--cta": `linear-gradient(115deg, ${a} 0%, ${b} 100%)`, "--cta-sh": `0 14px 28px -12px ${b}aa`,
    "--brandtext": `linear-gradient(115deg, ${a}, ${b})`, "--meter": `linear-gradient(90deg, ${a}, ${b})`,
    "--vault": `linear-gradient(160deg, ${deep} 0%, ${deep}ee 55%, ${b}88 140%)`,
    "--nav-on": `linear-gradient(115deg, ${a}, ${b})`, "--nav-on-ink": "#fff", "--tint-a": a, "--tint-b": b,
  };
  if (panel !== "patient") v["--bar"] = `linear-gradient(120deg, ${deep} 0%, ${deep} 45%, ${b}cc 140%)`;
  return v;
}

// [label, href, icon, tour id, i18n key]
export const NAV = [
  ["Dashboard", "/member/dashboard", "home", "nav-dashboard", "dashboard"],
  ["My Profile", "/member/profiles", "profile", "nav-profiles", "profile"],
  ["Surveys", "/member/surveys", "surveys", "nav-surveys", "surveys"],
  ["Rewards", "/member/rewards", "gift", "nav-rewards", "rewards"],
  ["Social Media Rewards", "/member/social-rewards", "megaphone", "nav-social", "socialRewards"], // once it is on (Shell)
  ["Connect", "/member/connect", "globe", "nav-connect", "connect"], // SampConnect, once it is on (Shell)
  ["Referrals", "/member/referrals", "share", "nav-referrals", "referrals"],
  ["Messages", "/member/messages", "inbox", "nav-messages", "messages"],
  ["Notifications", "/member/notifications", "bell", "nav-notifications", "notifications"],
  ["Family", "/member/guardian", "hands", "nav-family", "family"], // shown only to teen members and parents of teens
  ["My Account", "/member/myaccount", "user", "nav-myaccount", "account"],
  ["Help & Support", "/member/support", "help", "nav-support", "help"],
];

const Ctx = React.createContext(null);
const read = (k, fb) => { try { return localStorage.getItem(k) ?? fb; } catch { return fb; } };
const write = (k, v) => { try { localStorage.setItem(k, v); } catch { /* storage blocked */ } };

export function MxProvider({ children }) {
  const member = useMember();
  const tick = useRewardsTick();
  const panel = segOf(member?.category);
  const [dash, setDash] = React.useState({ loading: true, data: null, error: false });
  const [balance, setBalance] = React.useState({ points: 0, pending: 0, approved: 0, redeemed: 0, bySource: {}, history: null, threshold: 0, rate: 0, ready: false, failed: false });
  const [alerts, setAlerts] = React.useState({ loading: true, list: [] });
  const [mode, setModeState] = React.useState("light");
  const [lang, setLangState] = React.useState("en");
  const [palette, setPaletteState] = React.useState("panel");
  const [picker, setPicker] = React.useState(false);
  const [sound, setSound] = React.useState(true);
  const [txStatus, setTxStatus] = React.useState({ waiting: 0, pending: 0, hasProvider: false, needsClick: false });
  const [n, setN] = React.useState(0);
  const [pointsTick, setPointsTick] = React.useState(0);

  React.useEffect(() => { const m = read("mho.member.mode", "light"); setModeState(m === "dark" ? "dark" : "light"); }, []);
  const setMode = React.useCallback((m) => { setModeState(m); write("mho.member.mode", m); }, []);
  // language and colour theme are display preferences of this browser, like light / dark mode
  const setLang = React.useCallback((code, { origin, silent = false, interactive = true } = {}) => {
    const meta = BY_CODE[code] || BY_CODE[DEFAULT_LANG];
    setLangState(meta.code);
    write("mho.member.lang", meta.code);
    if (!silent) {
      playLanguageSound(meta.code);
      import("./lang/Language").then((m) => m.gradeWave(meta, origin)).catch(() => {});
    }
    applyGrade(meta);
    // the wave starts first, then the page text changes (same timing as the website)
    setTimeout(() => setPageLanguage(meta.code, { interactive }), silent ? 30 : 160);
  }, []);
  React.useEffect(() => {
    setSound(isSoundEnabled());
    const off1 = onStatus(setTxStatus);
    const off2 = onSoundChange(setSound);
    let l = read("mho.member.lang", "en");
    if (l === "zh") l = "zh-CN"; // older saved value
    if (BY_CODE[l] && l !== "en") setLang(l, { silent: true, interactive: false }); else applyGrade(BY_CODE.en);
    const p = read("mho.member.palette", "panel"); if (THEMES.some((x) => x.id === p)) setPaletteState(p);
    return () => { off1(); off2(); };
  }, [setLang]);
  const setPalette = React.useCallback((p) => { setPaletteState(p); write("mho.member.palette", p); }, []);

  React.useEffect(() => {
    if (!member?._id) return undefined;
    let live = true;
    api.get("/api/v1/me/dashboard")
      .then((r) => live && setDash({ loading: false, data: r?.status === "success" ? r.data : null, error: r?.status !== "success" }))
      .catch(() => live && setDash({ loading: false, data: null, error: true }));
    return () => { live = false; };
  }, [member?._id, n, tick]);

  React.useEffect(() => {
    if (!member?._id) return undefined;
    let live = true;
    fetchRewardBalance(member)
      .then((r) => {
        if (!live) return;
        const x = r?.data;
        if (!x) { setBalance((b) => ({ ...b, ready: true, failed: true, history: b.history || [] })); return; }
        const next = {
          points: Number(x.totalPoints) || 0, pending: Number(x.pendingPoints) || 0, approved: Number(x.approvedPoints) || 0,
          redeemed: Number(x.redeemPoints) || 0, bySource: x.bySource || {}, history: Array.isArray(x.history) ? x.history : [],
          threshold: Number(x.threshold) || 0, rate: Number(x.conversionRate) || 0, ready: true, failed: false,
        };
        publishBalance(next.points); // the profile section's wallet shows the same number as the header (#111)
        // the same answer as before (the regular re-read): keep the old object, so nothing below reloads or redraws
        setBalance((b) => (b.ready && !b.failed && JSON.stringify(b) === JSON.stringify(next) ? b : next));
      })
      .catch(() => live && setBalance((b) => ({ ...b, ready: true, failed: true, history: b.history || [] })));
    return () => { live = false; };
  }, [member?._id, tick, n, pointsTick]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (!member?._id) return undefined;
    let live = true;
    api.get("/api/v1/alerts")
      .then((r) => live && setAlerts({ loading: false, list: Array.isArray(r?.data) ? r.data : [] }))
      .catch(() => live && setAlerts({ loading: false, list: [] }));
    return () => { live = false; };
  }, [member?._id, n]);
  /** The member opened a message from the team: MADP counts it, and the numbers here follow at once. */
  const readAlert = React.useCallback((id) => {
    setAlerts((s) => ({ ...s, list: s.list.map((a) => (String(a._id) === id ? { ...a, read: true } : a)) }));
    Promise.resolve(api.post(`/api/v1/alerts/${encodeURIComponent(id)}/read`, {})).catch(() => {});
  }, []);

  // activity: every dated entry of the rewards history (surveys taken, profiles credited, friends, social follows)
  const [activity, setActivity] = React.useState({ ready: false, rows: [] });
  React.useEffect(() => {
    if (!member?._id || !balance.history) return undefined; // waits for the ledger read with the balance
    let live = true;
    loadRewardRows(member._id, [], balance.history).then((r) => live && setActivity({ ready: true, rows: r.rows })).catch(() => live && setActivity({ ready: true, rows: [] }));
    return () => { live = false; };
  }, [member?._id, balance.history]);
  // the member's own support tickets (same call as Help & Support)
  const [tickets, setTickets] = React.useState({ ready: false, list: [] });
  const mail = member?.mail || member?.email;
  React.useEffect(() => {
    if (!mail) return undefined;
    let live = true;
    api.post("/api/v1/support", { "issueRaisedBy.email": mail })
      .then((r) => live && setTickets({ ready: true, list: Array.isArray(r?.data) ? r.data : [] }))
      .catch(() => live && setTickets({ ready: true, list: [] }));
    return () => { live = false; };
  }, [mail, n]);

  // teen members and parents of teens get the Family page (routes/api/Guardian.js on the server)
  const [family, setFamily] = React.useState({ ready: false, isTeen: false, children: 0 });
  React.useEffect(() => {
    if (!member?._id) return undefined;
    let live = true;
    api.get("/api/v1/guardian")
      .then((r) => live && setFamily({ ready: true, isTeen: Boolean(r?.data?.isTeen), children: Array.isArray(r?.data?.children) ? r.data.children.length : 0 }))
      .catch(() => live && setFamily({ ready: true, isTeen: false, children: 0 }));
    return () => { live = false; };
  }, [member?._id, n]);

  const reload = React.useCallback(() => setN((x) => x + 1), []);

  // Points in the header follow the ledger without a reload: read again when the member comes back to the tab, every
  // minute while it is open (an admin approves a survey, a friend verifies). A finished profile already refreshes
  // through host.complete. Only the balance is read here (GET /api/v1/me/points), not the whole dashboard.
  React.useEffect(() => {
    if (!member?._id || typeof window === "undefined") return undefined;
    let last = Date.now();
    const again = () => { last = Date.now(); setPointsTick((x) => x + 1); };
    const onVisible = () => { if (document.visibilityState === "visible" && Date.now() - last > 15000) again(); };
    const timer = setInterval(() => { if (document.visibilityState === "visible") again(); }, 60000);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [member?._id]);

  // My Profile opens faster: the panel's questionnaire script is fetched while the browser is idle on any member page
  React.useEffect(() => {
    if (!member?.category || typeof window === "undefined") return undefined;
    const go = () => import("../components/ProfileSection").then((m) => m.prefetchSection?.(member.category)).catch(() => {});
    const id = "requestIdleCallback" in window ? window.requestIdleCallback(go, { timeout: 4000 }) : setTimeout(go, 2500);
    return () => ("cancelIdleCallback" in window ? window.cancelIdleCallback(id) : clearTimeout(id));
  }, [member?.category]);
  const value = React.useMemo(() => {
    const d = dash.data;
    const notes = [
      ...((d?.notifications || []).map((x, i) => ({ id: `d${i}`, kind: x.kind, level: x.level, text: x.text, at: x.at, action: x.action, section: x.section }))),
      ...alerts.list.map((a, i) => ({ id: `a${a._id || i}`, kind: "announcement", level: "info", text: a.title || a.subject || a.message || a.text || "Announcement", body: a.description || a.content || a.message, at: a.createdAt, link: a.cta || a.link || a.url, ...(a._id ? { msg: String(a._id), subtitle: a.subtitle || "", ctaLabel: a.ctaLabel || "", style: a.style || "normal", read: Boolean(a.read) } : {}) })),
    ];
    const langMeta = BY_CODE[lang] || BY_CODE.en;
    return {
      member, panel, P: PANELS[panel], dash, d, balance, alerts, readAlert, notes, reload, mode, setMode, palette, setPalette,
      activity, streak: streakOf(activity.rows), tickets, family,
      lang, langMeta, setLang, sectionLang: sectionLang(lang), t: tr(sectionLang(lang)),
      picker, openPicker: () => { import("./lang/sounds").catch(() => {}); setPicker(true); }, closePicker: () => setPicker(false),
      sound, toggleSound: () => setSoundEnabled(!isSoundEnabled()), txStatus, translateRest: retryWithGesture,
    };
  }, [member, panel, dash, balance, alerts, readAlert, reload, mode, setMode, lang, setLang, palette, setPalette, picker, sound, txStatus, activity, tickets, family]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useMx = () => React.useContext(Ctx);

/** Where a dashboard notification leads. A message from the team opens on the Messages page, with its own link inside. */
export const noteHref = (n) => (n.msg ? `/member/messages?m=${encodeURIComponent(n.msg)}` : null) || n.link || (n.action === "surveys" ? "/member/surveys" : n.action === "profile" ? `/member/profiles${n.section ? `?open=${encodeURIComponent(n.section)}` : ""}` : n.action === "consent" ? "/member/myaccount?tab=privacy" : null);

export const fullName = (m) => [m?.name?.first, m?.name?.middle, m?.name?.last].filter(Boolean).join(" ") || m?.fullName || "";
export const firstName = (m, d) => m?.name?.first || d?.member?.firstName || m?.firstname || "";
export const initials = (m) => `${m?.name?.first?.[0] || ""}${m?.name?.last?.[0] || ""}`.toUpperCase() || "M";
export const memberId = (m, d) => d?.member?.memberId || m?.respondentID || String(m?._id || "").slice(-8).toUpperCase();

/**
 * Account answers that GET /api/v1/me does not return (payment details, social accounts and similar), read with
 * POST /api/v1/me {questions}. Returns [answers, refresh, ready]; refresh() reads them again after a save.
 */
export function useAnswers(keys) {
  const k = keys.join("|");
  const [state, setState] = React.useState({ ready: false, data: {} });
  const refresh = React.useCallback(async () => {
    try {
      const r = await api.post("/api/v1/me", { questions: k.split("|") });
      const data = r?.data && typeof r.data === "object" ? Object.fromEntries(k.split("|").map((q) => [q, r.data[q]])) : {};
      setState({ ready: true, data });
      return data;
    } catch (e) { setState((s) => ({ ...s, ready: true })); return null; }
  }, [k]);
  React.useEffect(() => { refresh(); }, [refresh]);
  return [state.data, refresh, state.ready];
}
