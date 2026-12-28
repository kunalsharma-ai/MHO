"use client";
// "Please complete your profile" pop-up (Dec 2026). When a member with an unanswered required question comes to the member
// area, the API says so (GET /api/v1/me/profile-prompt: who, when and the words are set in MADP) and this shows it once,
// with a button that opens the profile at the question that is left. Asked again after the member leaves the profile or
// survey pages, never while they are answering there or while the welcome tour is running.
// It never names a health question or a profile: the words only speak of "your profile".
import React from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/util";
import { useTourActive } from "@/Context/tourStore";
import { Icon, Modal, apiOk } from "./kit";
import { LOGO } from "./art";

const ANSWERING = /^\/member\/(profiles|surveys|guardian)(\/|$)/;
const tell = (event) => Promise.resolve(api.post("/api/v1/me/profile-prompt", { event })).catch(() => {});

export default function ProfilePrompt({ member }) {
  const path = usePathname() || "";
  const router = useRouter();
  const touring = useTourActive();
  const tour = React.useRef(touring);
  tour.current = touring;
  const [prompt, setPrompt] = React.useState(null);
  const told = React.useRef(false); // one answer per pop-up
  const card = React.useRef(null);
  const ask = Boolean(member?._id) && !ANSWERING.test(path);
  React.useEffect(() => {
    if (!ask) return undefined;
    let live = true;
    let timer;
    const show = (p) => {
      if (!live) return;
      // the tour or another dialog is open: wait until it is closed
      if (tour.current || document.querySelector('[aria-modal="true"]')) { timer = setTimeout(() => show(p), 1000); return; }
      told.current = false;
      setPrompt(p);
      tell("shown");
    };
    Promise.resolve(api.get("/api/v1/me/profile-prompt"))
      .then((r) => { if (live && apiOk(r) && r.data?.show) timer = setTimeout(() => show(r.data), 1200); })
      .catch(() => {}); // no pop-up is better than an error about one
    return () => { live = false; clearTimeout(timer); setPrompt(null); };
  }, [ask]);

  const open = Boolean(prompt);
  React.useEffect(() => {
    if (!open) return undefined;
    const before = document.activeElement;
    card.current?.querySelector(".mx-btn")?.focus();
    const onKey = (e) => {
      if (e.key !== "Tab") return;
      const all = [...(card.current?.querySelectorAll("button") || [])]; // the focus stays inside the dialog
      const edge = e.shiftKey ? all[0] : all[all.length - 1];
      if (document.activeElement === edge || !card.current?.contains(document.activeElement)) {
        e.preventDefault();
        (e.shiftKey ? all[all.length - 1] : all[0])?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("keydown", onKey); before?.focus?.(); };
  }, [open]);

  if (!prompt) return null;
  const answer = (event) => {
    if (told.current) return;
    told.current = true;
    tell(event);
    setPrompt(null);
    if (event === "open") router.push(prompt.slug ? `/member/profiles?open=${encodeURIComponent(prompt.slug)}` : "/member/profiles");
  };
  return (
    <Modal open onClose={() => answer("later")} labelledBy="mx-pp-t">
      <div className="mx-pp" ref={card}>
        <button type="button" className="mx-pp-x" aria-label="Close, remind me later" onClick={() => answer("later")}><Icon name="x" size={18} /></button>
        <div className="mx-pp-top">
          <span className="mx-pp-logo"><img src={LOGO} alt="My Health Opinions" width="142" height="40" /></span>
          <span className="mx-pp-art" aria-hidden="true"><Icon name="profile" size={34} /></span>
        </div>
        <h2 id="mx-pp-t">{prompt.title}</h2>
        <p>{prompt.message}</p>
        <span className="mx-chip info">{prompt.left} {prompt.left === 1 ? "question" : "questions"} left</span>
        <div className="mx-pp-actions">
          <button type="button" className="mx-btn" onClick={() => answer("open")}>{prompt.button}</button>
          <button type="button" className="mx-btn ghost" onClick={() => answer("later")}>Later</button>
        </div>
      </div>
    </Modal>
  );
}
