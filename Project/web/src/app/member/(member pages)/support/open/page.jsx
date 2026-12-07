"use client";
// Old address of a ticket's conversation (/member/support/open?ticket=<id>). It used to show the admin console's page;
// the conversation now lives in Help & Support, in the member area's own layout (#101).
import React from "react";
import { useRouter, useSearchParams } from "next/navigation";

function Redirect() {
  const router = useRouter();
  const params = useSearchParams();
  React.useEffect(() => {
    const id = params?.get("ticket");
    router.replace(id ? `/member/support?tab=tickets&ticket=${encodeURIComponent(id)}` : "/member/support?tab=tickets");
  }, [params, router]);
  return null;
}

export default function Page() {
  return <React.Suspense fallback={null}><Redirect /></React.Suspense>;
}
