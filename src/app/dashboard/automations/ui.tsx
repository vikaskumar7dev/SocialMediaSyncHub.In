"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { runAutomationNow, testConnector } from "@/app/actions/automation";

const RUN_STYLES: Record<string, string> = {
  QUEUED: "bg-slate-100 text-slate-600 ring-slate-200",
  RUNNING: "bg-blue-50 text-blue-700 ring-blue-200",
  SUCCEEDED: "bg-emerald-50 text-emerald-700 ring-emerald-200",
  FAILED: "bg-red-50 text-red-700 ring-red-200",
  SKIPPED: "bg-amber-50 text-amber-700 ring-amber-200",
};
const RUN_LABELS: Record<string, string> = { QUEUED: "Queued", RUNNING: "Running", SUCCEEDED: "Succeeded", FAILED: "Failed", SKIPPED: "Stopped" };

export function RunBadge({ status }: { status: string | null }) {
  if (!status) return <span className="text-xs text-slate-400">Never ran</span>;
  return (
    <span className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ${RUN_STYLES[status] ?? RUN_STYLES.QUEUED}`}>
      {RUN_LABELS[status] ?? status}
    </span>
  );
}

/** Calls a server action that returns { ok, message } and shows the message inline. */
function ActionButton({
  action,
  id,
  label,
  pendingLabel,
  className,
}: {
  action: (fd: FormData) => Promise<{ ok: boolean; message: string }>;
  id: string;
  label: string;
  pendingLabel: string;
  className: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <span className="inline-flex items-center gap-2">
      <button
        type="button"
        disabled={pending}
        className={className}
        onClick={() =>
          start(async () => {
            const fd = new FormData();
            fd.set("id", id);
            const r = await action(fd);
            setMsg(r);
            router.refresh();
          })
        }
      >
        {pending ? pendingLabel : label}
      </button>
      {msg && <span className={`text-[11px] ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.message}</span>}
    </span>
  );
}

export function RunNowButton({ id }: { id: string }) {
  return (
    <ActionButton
      action={runAutomationNow}
      id={id}
      label="▶ Run now"
      pendingLabel="Starting…"
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
    />
  );
}

export function TestConnectorButton({ id }: { id: string }) {
  return (
    <ActionButton
      action={testConnector}
      id={id}
      label="Send test"
      pendingLabel="Sending…"
      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-50 disabled:opacity-60"
    />
  );
}

export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex gap-1.5">
      <input
        readOnly
        value={value}
        onFocus={(e) => e.currentTarget.select()}
        className="min-w-0 flex-1 rounded-md border border-slate-300 bg-slate-50 px-2 py-1 font-mono text-[12px] text-slate-700"
      />
      <button
        type="button"
        onClick={() => navigator.clipboard?.writeText(value).then(() => setCopied(true))}
        className="rounded-md bg-white px-2 py-1 text-xs font-medium text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
      >
        {copied ? "Copied ✓" : "Copy"}
      </button>
    </div>
  );
}
