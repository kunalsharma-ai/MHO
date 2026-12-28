"use client";
// Social Media Rewards on MyHealthOpinions: gives the shared screens (SocialRewards.jsx, the same file on the T2O and MFR
// sites) this site's API, router and messages.
import React from "react";
import { usePathname, useRouter } from "next/navigation";
import { api } from "@/util";
import { useTourActive } from "@/Context/tourStore";
import { useMx } from "../data";
import { apiMessage, apiOk, useToast } from "../kit";
import { SocialRewardsBanner, SocialRewardsPage, SocialRewardsPopup, useSocialRewards } from "./SocialRewards.jsx";
import "./social-rewards.css";

const PATH = "/api/v1/me/social-rewards";
// no pop-up while the member answers questions, or is on the page already
const BUSY = /^\/member\/(profiles|surveys|guardian|social-rewards)(\/|$)/;
async function call(answer) {
  const r = await answer;
  if (!apiOk(r)) throw new Error(apiMessage(r, "Something went wrong. Please try again."));
  return r.data;
}

function useSite() {
  const router = useRouter();
  const toast = useToast();
  return {
    name: "MyHealthOpinions",
    health: true, // the rules ask members not to post about health conditions, medicines or treatment
    load: () => call(api.get(PATH)),
    send: (form) => call(api.post(PATH, form)),
    popup: () => call(api.get(`${PATH}/popup`)),
    tell: (event) => Promise.resolve(api.post(`${PATH}/popup`, { event })).catch(() => {}),
    toast,
    go: () => router.push("/member/social-rewards"),
  };
}
const useMemberKey = () => useMx().member?._id || null;

/** { section, open, ... }: whether the menu shows the section and the dashboard its banner. */
export const useSocial = () => useSocialRewards(useSite(), useMemberKey());
export const SocialPage = () => <SocialRewardsPage site={useSite()} />;
export const SocialBanner = () => <SocialRewardsBanner site={useSite()} member={useMemberKey()} />;
export const SocialPopup = () => {
  const touring = useTourActive();
  return <SocialRewardsPopup site={useSite()} member={useMemberKey()} quiet={touring || BUSY.test(usePathname() || "")} />;
};
