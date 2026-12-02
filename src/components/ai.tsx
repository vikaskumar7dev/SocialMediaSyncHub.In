"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Streams a task from /api/ai/assist. `run` resolves to the full text (or null when it failed or was stopped);
 * `onChunk` receives the text so far, so callers can stream straight into an input.
 */
export function useAiAssist() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => () => ctrl.current?.abort(), []);

  const stop = useCallback(() => {
    ctrl.current?.abort();
    ctrl.current = null;
    setBusy(false);
  }, []);

  const run = useCallback(async (body: Record<string, unknown>, onChunk?: (soFar: string) => void): Promise<string | null> => {
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    setBusy(true);
    setError(null);
    let text = "";
    try {
      const res = await fetch("/api/ai/assist", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        signal: c.signal,
      });
      if (!res.ok || !res.body) {
        const j = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(j?.error ?? `AI request failed (${res.status}).`);
        return null;
      }
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        text += dec.decode(value, { stream: true });
        onChunk?.(cleanup(text));
      }
      return cleanup(text);
    } catch (e) {
      if ((e as Error)?.name !== "AbortError") setError("Couldn't reach the AI service. Check your connection and try again.");
      return null;
    } finally {
      if (ctrl.current === c) {
        ctrl.current = null;
        setBusy(false);
      }
    }
  }, []);

  return { run, stop, busy, error, setError };
}

/** Models sometimes wrap the answer in quotes or code fences; strip those. */
function cleanup(s: string) {
  let t = s.replace(/^\s*```[a-z]*\n?/i, "").replace(/\n?```\s*$/, "");
  t = t.trimStart();
  const q = t.match(/^["“]([\s\S]*)["”]\s*$/);
  return q ? q[1] : t;
}

export function SparkleIcon({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden>
      <path d="M12 2.5l1.9 5.6 5.6 1.9-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.9L12 2.5Zm6.5 11.5.9 2.6 2.6.9-2.6.9-.9 2.6-.9-2.6-2.6-.9 2.6-.9.9-2.6Z" />
    </svg>
  );
}

export function Spinner({ className = "h-3.5 w-3.5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`animate-spin ${className}`} aria-hidden>
      <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="3" opacity=".25" />
      <path d="M21 12a9 9 0 0 0-9-9" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}
