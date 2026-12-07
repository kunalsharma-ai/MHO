"use client";
import React from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { useMember } from "@/Context";
import { fetchRewardBalance } from "@/hooks/useRewardsRefresh";
import { AccountSettingsCard } from "./AccountSettingsCard.jsx";

const PAGE = "/account-care/index.html";

export default function DeleteAccountSection() {
  const member = useMember();
  const router = useRouter();
  const [src, setSrc] = React.useState(null);
  const [loaded, setLoaded] = React.useState(false);
  const signedOut = React.useRef(false);
  const close = React.useCallback(() => setSrc(null), []);
  const leave = React.useCallback(() => {
    if (signedOut.current) window.location.replace("/");
    else close();
  }, [close]);

  // #102: the button looked dead because nothing showed until the points balance came back (GET /api/v1/me/points
  // also syncs the ledger, which can take many seconds on the live site). Now the Account Care screen opens at once
  // with "Loading…", and the balance is waited for at most 2.5 seconds; without it the page simply shows no balance.
  const opening = React.useRef(false);
  const open = async () => {
    if (opening.current) return;
    opening.current = true;
    setLoaded(false);
    setSrc("about:blank");
    let points = 0;
    let usd = "";
    try {
      const balance = (await Promise.race([fetchRewardBalance(member), new Promise((r) => setTimeout(() => r(null), 2500))]))?.data;
      points = Number(balance?.totalPoints) || 0;
      if (balance) usd = `$${(points * (Number(balance?.conversionRate) || 0.001)).toFixed(2)}`;
    } catch (e) {
      console.log(e);
    }
    const query = new URLSearchParams({ id: member?._id || "", theme: "light", points: String(points), usd });
    opening.current = false;
    setSrc((cur) => (cur ? `${PAGE}?${query}` : cur)); // closed with Escape meanwhile: stay closed
  };

  React.useEffect(() => {
    if (!src) return undefined;
    let timer;
    const onMessage = (e) => {
      if (e.origin !== window.location.origin || e.data?.source !== "mho-account-actions") return;
      if (e.data.type === "signedOut") {
        signedOut.current = true;
        timer = setTimeout(() => window.location.replace("/"), 20000);
      }
      if (e.data.type === "close") leave();
      if (e.data.type === "navigate") {
        if (signedOut.current || e.data.key === "home") return window.location.replace("/");
        close();
        if (e.data.key === "dashboard") router.push("/member/dashboard");
        if (e.data.key === "support") router.push("/member/support");
      }
    };
    const onKey = (e) => e.key === "Escape" && leave();
    const scroll = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("message", onMessage);
    window.addEventListener("keydown", onKey);
    return () => {
      clearTimeout(timer);
      document.body.style.overflow = scroll;
      window.removeEventListener("message", onMessage);
      window.removeEventListener("keydown", onKey);
    };
  }, [src, close, leave, router]);

  return (
    <>
      <div style={{ padding: "6px 0 10px" }}>
        <AccountSettingsCard
          status="active"
          href="#delete-account"
          onNavigate={(e) => {
            e.preventDefault();
            open();
          }}
        />
      </div>
      {src &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Account Care"
            style={{ position: "fixed", inset: 0, zIndex: 1500, background: "#FFFFFF" }}
          >
            {!loaded && (
              <div role="status" style={{ position: "absolute", inset: 0, display: "grid", placeContent: "center", justifyItems: "center", gap: 14, fontSize: 15, color: "#334155" }}>
                <span className="mho-care-spin" aria-hidden="true" style={{ width: 34, height: 34, borderRadius: "50%", border: "3px solid #E2E8F0", borderTopColor: "#E8553E", animation: "mhoCareSpin .8s linear infinite" }} />
                Opening Account Care…
                <button type="button" onClick={close} style={{ marginTop: 4, padding: "8px 18px", borderRadius: 999, border: "1px solid #CBD5E1", background: "#fff", cursor: "pointer", fontSize: 14 }}>Cancel</button>
                <style>{"@keyframes mhoCareSpin{to{transform:rotate(360deg)}}@media (prefers-reduced-motion:reduce){.mho-care-spin{animation:none!important}}"}</style>
              </div>
            )}
            {src !== "about:blank" && <iframe
              title="Account Care"
              src={src}
              onLoad={() => setLoaded(true)}
              style={{ display: "block", width: "100%", height: "100%", border: 0, background: "transparent" }}
            />}
          </div>,
          document.body,
        )}
    </>
  );
}
