"use client";
// My Profile: the member's own profile questionnaires. The questions, options, skip logic, validation, saving and
// rewards are the supplied panel section packages (Project/sections/*), mounted unchanged; this page adds the panel
// head with the member's real completion, and opens a section directly when linked with ?open=<slug>.
import React from "react";
import { useSearchParams } from "next/navigation";
import LoadingOverlay from "@/componentsMHO/LoadingOverlay";
import ProfileSection, { sectionOf } from "../../components/ProfileSection";
// the old profile form is only needed when the panel's questionnaire cannot load: fetched only then
const OldProfiles = React.lazy(() => import("../../(member pages)/profiles/page_old"));
import { useMx } from "../data";
import { PageHead, sectionTitle } from "../parts";
import { sectionArt } from "../art";
import { Icon } from "../kit";
import Family from "./Family";
import { ResearchConsole, CircleOfCare, JourneyPath } from "./Signature";

// the member's profiles with their real progress (dashboard API), one design per panel; it used to be on the dashboard
const SIGNATURE = { hcp: ResearchConsole, caregiver: CircleOfCare, patient: JourneyPath };

function Opener({ handleRef }) {
  const params = useSearchParams();
  const want = params?.get("open");
  React.useEffect(() => {
    if (!want) return undefined; // the sections accept their own id, the database slug or the profile name
    let tries = 0;
    const id = setInterval(() => {
      tries += 1;
      if (handleRef.current?.open) { try { handleRef.current.open(want); } catch (e) { /* unknown slug: stay on the list */ } clearInterval(id); }
      if (tries > 40) clearInterval(id);
    }, 150);
    return () => clearInterval(id);
  }, [want, handleRef]);
  return null;
}

export default function Profiles() {
  const { member, d, dash, panel, sectionLang: lang, mode, sound } = useMx();
  const [failed, setFailed] = React.useState(false);
  const handleRef = React.useRef(null);
  if (!member) return <LoadingOverlay />;
  // members under 18 answer the questions the bank tags for teens, shared with their parent (Family page)
  if (String(member.category || "").trim().toLowerCase() === "minor patient") return <Family />;
  const sections = d?.profile?.sections || [];
  const Sig = SIGNATURE[panel] || JourneyPath;
  // primary profiles (an admin can change them): the section package shows them first and opens all the others at once
  const primary = sections.filter((x) => x.primary).map((x) => x.name);
  const done = sections.filter((s) => s.status === "complete").length;
  const next = d?.profile?.next;
  const facts = sections.length ? [["Profiles complete", `${done} / ${sections.length}`], ["Questions answered", `${d?.profile?.overall ?? 0}%`], ...(next ? [["Next up", sectionTitle(next)]] : [])] : [];
  return (
    <>
      <PageHead icon="profile" title="My Profile" facts={facts} art={sectionArt(panel, next?.slug || "basic", next?.name || "basic")}
        lead="Start with your primary profiles. When they are all complete, every other profile opens at once. Your answers are saved as you go, so you can close a profile half way and finish it later. Points are added when a profile is complete." />
      <Sig />
      <React.Suspense fallback={null}><Opener handleRef={handleRef} /></React.Suspense>
      {!sectionOf(member.category) || failed ? (
        <>
          {failed && <div className="mx-alert bad" role="alert"><Icon name="alert" size={18} />Your panel&apos;s profile section could not be loaded, so the standard profile form is shown instead.</div>}
          <div className="mx-card"><React.Suspense fallback={<div className="mx-skel" style={{ minHeight: 320 }} />}><OldProfiles /></React.Suspense></div>
        </>
      ) : (
        <div className="mx-embed" style={{ borderRadius: 28, overflow: "hidden", boxShadow: "var(--sh-lg)" }}>
          {dash.loading && !d ? <div className="mx-skel" style={{ minHeight: 320 }} /> : (
            <ProfileSection lang={lang} theme={mode} sound={sound} view="all" primary={primary} handleRef={handleRef} onFail={() => setFailed(true)} />
          )}
        </div>
      )}
    </>
  );
}
