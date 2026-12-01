"use client";

import { useSearchParams } from "next/navigation";

export function DeletionCode() {
  const code = useSearchParams().get("code");
  if (!code) return null;
  return (
    <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800 ring-1 ring-emerald-200">
      Your deletion request was processed. Confirmation code: <code className="font-mono">{code}</code>
    </p>
  );
}
