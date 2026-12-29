"use client";
// Special-day themes of the member area (Dec 2026). MADP holds the calendar of festivals, national days and awareness
// days; the API gives this member the days of their own country (GET /api/v1/me/event-themes) and the area dresses
// itself: background, bars, icons, cards and a greeting line. Nothing here knows a single event: a new one in MADP just appears.
// A health awareness day is about everybody. Its words never say or suggest anything about this member's own health.
// The engine in ./events is a copy from MADP (see the first line of its files).
import React from "react";
import { api } from "@/util";
import { useEventThemes } from "./events/useEventThemes.js";
import { colourVars, firstName, useMx } from "./data";
import { apiOk } from "./kit";
import { PARTS } from "./eventParts";
import "./event-theme.css";

const Ctx = React.createContext(null);
const data = async (call) => {
  const r = await call;
  if (!apiOk(r)) throw new Error(r?.message || "event themes");
  return r.data;
};

export function EventThemeProvider({ dark, still, onColours, section, children }) {
  const { member, d, panel } = useMx();
  const themes = useEventThemes({
    load: () => data(api.get("/api/v1/me/event-themes")),
    save: (prefs) => data(api.put("/api/v1/me/event-themes", prefs)),
    audience: panel,
    name: firstName(member, d),
    dark,
    still,
    onColours,
    skin: { target: () => document.querySelector(".mx"), parts: PARTS },
    section,
  });
  return (
    <Ctx.Provider value={themes}>
      <div ref={themes.page} className="mx-evt-page" aria-hidden="true" />
      {children}
    </Ctx.Provider>
  );
}

/** The colours of the day, over the member's own colour theme. They are never saved. */
export const eventVars = (c, panel) => c && {
  ...colourVars([c.fill, c.fill2], c.deep, panel), "--accent": c.accent, "--accent-2": c.accent2, "--accent-ink": c.accent, "--focus": c.accent, "--brandtext": `linear-gradient(110deg, ${c.accent}, ${c.accent2})`,
};

/** The greeting of the day, on top of the dashboard. No box and no gap on an ordinary day. */
export function EventBanner() {
  const { banner } = React.useContext(Ctx);
  return <div ref={banner} className="mx-evt-card" />;
}

/** The member's choice, for My Account. Hiding one day from its card and picking "All days" here brings it back. */
export const EVENT_MODES = [["all", "All days"], ["essential", "No religious days"], ["off", "Off"]];
export function useEventChoice() {
  const { prefs, choose, still, setStill } = React.useContext(Ctx);
  return [prefs.mode, (mode) => choose({ mode, hidden: [] }), still, setStill];
}
