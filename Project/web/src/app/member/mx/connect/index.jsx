"use client";
// SampConnect on MyHealthOpinions: gives the shared screens (Connect.jsx, the same file on the other panels' sites) this site's API
// and router.
import React from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/util";
import { useTourActive } from "@/Context/tourStore";
import { useMx } from "../data";
import { apiMessage, apiOk } from "../kit";
import { ConnectButton as Button, ConnectNotice, ConnectPage, useConnectNews as useNews, useConnectState } from "./Connect.jsx";
export { ConnectLogo } from "./Connect.jsx";
import "./connect.css";

const PATH = "/api/v1/me/connect";
// no notice while the member answers questions, or is on the page already
const BUSY = /^\/member\/(profiles|surveys|guardian|connect)(\/|$)/;
async function call(answer) {
  const r = await answer;
  if (!apiOk(r)) throw Object.assign(new Error(apiMessage(r, "Something went wrong. Please try again.")), { code: r?.code });
  return r.data;
}

function useSite() {
  const router = useRouter();
  return {
    name: "MyHealthOpinions",
    state: () => call(api.get(PATH)),
    news: () => call(api.get(`${PATH}/news`)),
    act: (body) => call(api.post(PATH, body)),
    go: (section) => router.push(`/member/connect${section ? `?s=${section}` : ""}`),
    home: () => router.push("/member/dashboard"),
  };
}
const useMemberKey = () => useMx().member?._id || null;

/** { show, unread }: whether the menu shows SampConnect, and its unread messages. */
export const useConnect = () => useConnectState(useSite(), useMemberKey());
/** What waits in SampConnect, for the bell. */
export const useConnectNews = () => useNews(useSite(), useMemberKey());
export const ConnectScreen = () => <ConnectPage site={useSite()} member={useMemberKey()} />;
export const ConnectPopup = () => {
  const touring = useTourActive();
  return <ConnectNotice site={useSite()} member={useMemberKey()} quiet={touring || BUSY.test(usePathname() || "")} />;
};
/** The round button in the corner, away while the member answers questions. */
export const ConnectButton = () => <Button site={useSite()} member={useMemberKey()} quiet={BUSY.test(usePathname() || "")} />;
