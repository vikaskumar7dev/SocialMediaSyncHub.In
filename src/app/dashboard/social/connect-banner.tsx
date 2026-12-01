"use client";

import { useSearchParams } from "next/navigation";
import { Alert } from "@/components/form";

export function ConnectBanner() {
  const sp = useSearchParams();
  const error = sp.get("error");
  const connected = sp.get("connected");

  if (error) return <Alert>Couldn&apos;t connect: {error}</Alert>;
  if (connected === "threads") return <Alert tone="success">Threads account connected.</Alert>;
  if (connected) {
    const [fb, ig] = connected.split(":").map(Number);
    return (
      <Alert tone="success">
        Connected {fb} Facebook page{fb === 1 ? "" : "s"} and {ig} Instagram account{ig === 1 ? "" : "s"}.
      </Alert>
    );
  }
  return null;
}
