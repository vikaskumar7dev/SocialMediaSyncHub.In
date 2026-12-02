"use client";

import { useSearchParams } from "next/navigation";
import { Alert } from "@/components/form";

export function ConnectionsBanner() {
  const sp = useSearchParams();
  const error = sp.get("error");
  const connected = sp.get("connected");
  if (error) return <Alert>Couldn&apos;t connect: {error}</Alert>;
  if (!connected) return null;
  if (connected.startsWith("youtube:")) {
    const n = Number(connected.split(":")[1]);
    return (
      <Alert tone="success">
        {n ? `Connected ${n} YouTube channel${n === 1 ? "" : "s"}.` : "Google connected, but this Google account has no YouTube channel."}
      </Alert>
    );
  }
  if (connected.startsWith("linkedin:")) {
    const n = Number(connected.split(":")[1]);
    return (
      <Alert tone={n ? "success" : "info"}>
        {n
          ? `Connected ${n} LinkedIn account${n === 1 ? "" : "s"} (your profile and/or company Pages).`
          : "LinkedIn connected, but nothing can be posted yet: the app needs “Share on LinkedIn” (profile) or the Community Management API (Pages)."}
      </Alert>
    );
  }
  if (connected === "instagram") return <Alert tone="success">Instagram account connected.</Alert>;
  if (connected === "instagram-linked")
    return <Alert tone="info">This Instagram account is already connected through its Facebook Page, so that connection is kept.</Alert>;
  return <Alert tone="success">Connected.</Alert>;
}
