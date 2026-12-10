import "server-only";
import { prisma } from "@/lib/db";

/**
 * Remembers how every model behaves for a user so fallbacks get smarter over time:
 *   - each success adds the model to the user's whitelist and updates its average response time;
 *   - each failure records the reason and, for billing/auth/missing-model errors, parks the model (and the
 *     rest of that key's models for the current run) for a while instead of retrying it on every scene.
 * Candidates are then tried as: the user's own pick → whitelisted models, fastest first → untested → failing.
 */

export type ModelKind = "text" | "vision" | "image" | "video" | "voice";
export type FailClass = "billing" | "auth" | "notfound" | "rate" | "safety" | "other";
export type Candidate = { ref: string; keyId?: string; label: string };

const MIN = 60_000;
const COOLDOWN: Record<FailClass, number> = { billing: 6 * 60 * MIN, auth: 24 * 60 * MIN, notfound: 7 * 24 * 60 * MIN, rate: 2 * MIN, safety: 0, other: 0 };

export function classifyError(msg: string): FailClass {
  if (/credit|billing|prepay|quota|insufficient|exceeded your current|payment|balance|top.?up|402/i.test(msg)) return "billing";
  if (/api key|unauthori[sz]ed|forbidden|permission|invalid.*key|rejected the (api )?key|\b401\b|\b403\b/i.test(msg)) return "auth";
  if (/not found|does not exist|unknown model|not supported|unsupported model|no longer available|deprecated|\b404\b/i.test(msg)) return "notfound";
  if (/rate.?limit|too many requests|overloaded|resource.?exhausted|\b429\b|\b503\b|try again later/i.test(msg)) return "rate";
  if (/safety|blocked|policy|moderation|PROHIBITED|IMAGE_SAFETY/i.test(msg)) return "safety";
  return "other";
}

/** One short line per failure: billing problems point at the right billing page. */
export function shortReason(c: Candidate, msg: string, provider?: string) {
  const cls = classifyError(msg);
  if (cls === "billing")
    return `${c.label}: out of credit or billing not set up${provider === "google" ? " (Google AI Studio → Billing)" : provider === "openai" ? " (platform.openai.com → Billing)" : ""}`;
  if (cls === "auth") return `${c.label}: the key was rejected`;
  if (cls === "notfound") return `${c.label}: model not available on this key`;
  return `${c.label}: ${msg.replace(/\s+/g, " ").slice(0, 200)}`;
}

type Row = { ref: string; successes: number; failures: number; streak: number; avgMs: number | null; cooldownUntil: Date | null; lastError: string | null };

/** Health bookkeeping must never break a generation: any database problem just means "no history". */
async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

async function rows(userId: string, kind: ModelKind): Promise<Map<string, Row>> {
  const list = await safe(() => prisma.modelHealth.findMany({ where: { userId, kind } }), [] as Row[]);
  return new Map(list.map((r) => [r.ref, r]));
}

/**
 * Orders candidates: `pinned` (the user's explicit choice) first unless it's parked; then whitelisted models
 * by speed; then untested ones in the given order; then models that keep failing; parked ones last.
 */
export async function rankCandidates<C extends Candidate>(userId: string, kind: ModelKind, cands: C[], pinned?: string): Promise<C[]> {
  const seen = new Set<string>();
  const unique = cands.filter((c) => (seen.has(c.ref) ? false : (seen.add(c.ref), true)));
  const h = await rows(userId, kind);
  const now = Date.now();
  const parked = (c: C) => (h.get(c.ref)?.cooldownUntil?.getTime() ?? 0) > now;
  const tier = (c: C) => {
    if (parked(c)) return 4;
    if (c.ref === pinned) return 0;
    const r = h.get(c.ref);
    if (!r) return 2;
    if (r.successes > 0 && r.streak < 2) return 1;
    return r.streak >= 2 || r.successes === 0 ? 3 : 2;
  };
  return unique
    .map((c, k) => ({ c, k, t: tier(c), ms: h.get(c.ref)?.avgMs ?? Number.MAX_SAFE_INTEGER }))
    .sort((a, b) => a.t - b.t || (a.t === 1 ? a.ms - b.ms : 0) || a.k - b.k)
    .map((x) => x.c);
}

export async function recordSuccess(userId: string, kind: ModelKind, ref: string, ms: number) {
  const prev = await safe(() => prisma.modelHealth.findUnique({ where: { userId_kind_ref: { userId, kind, ref } } }), null);
  const avg = prev?.avgMs ? Math.round(prev.avgMs * 0.7 + ms * 0.3) : Math.round(ms);
  await safe(
    () =>
      prisma.modelHealth.upsert({
        where: { userId_kind_ref: { userId, kind, ref } },
        create: { userId, kind, ref: ref.slice(0, 300), successes: 1, avgMs: avg, lastOkAt: new Date() },
        update: { successes: { increment: 1 }, streak: 0, avgMs: avg, lastOkAt: new Date(), cooldownUntil: null },
      }),
    null,
  );
}

export async function recordFailure(userId: string, kind: ModelKind, ref: string, msg: string): Promise<FailClass> {
  const cls = classifyError(msg);
  const prev = await safe(() => prisma.modelHealth.findUnique({ where: { userId_kind_ref: { userId, kind, ref } } }), null);
  const streak = (prev?.streak ?? 0) + 1;
  // Unknown errors park a model only once it fails three times in a row.
  const wait = cls === "other" || cls === "safety" ? (streak >= 3 ? 30 * MIN : 0) : COOLDOWN[cls];
  const data = { streak, lastError: `${cls}: ${msg}`.slice(0, 300), lastFailAt: new Date(), cooldownUntil: wait ? new Date(Date.now() + wait) : null };
  await safe(
    () =>
      prisma.modelHealth.upsert({
        where: { userId_kind_ref: { userId, kind, ref } },
        create: { userId, kind, ref: ref.slice(0, 300), failures: 1, ...data },
        update: { failures: { increment: 1 }, ...data },
      }),
    null,
  );
  return cls;
}

/**
 * Tries ranked candidates one by one until one works. Billing/auth failures skip the rest of that key's
 * models in this run (they'd fail the same way). A safety block is not the model's fault, so it isn't held
 * against it, and the next model gets the same prompt.
 */
export async function withFallback<C extends Candidate, T>(
  userId: string,
  kind: ModelKind,
  cands: C[],
  run: (c: C) => Promise<T>,
  opts: { pinned?: string; provider?: (c: C) => string | undefined; max?: number; onFallback?: (from: C, reason: string) => void } = {},
): Promise<{ value: T; used: C; errors: string[] }> {
  const ranked = await rankCandidates(userId, kind, cands, opts.pinned);
  const deadKeys = new Set<string>();
  const errors: string[] = [];
  let tried = 0;
  for (const c of ranked) {
    if (c.keyId && deadKeys.has(c.keyId)) continue;
    if (opts.max && tried >= opts.max) break;
    tried++;
    const t0 = Date.now();
    try {
      const value = await run(c);
      void recordSuccess(userId, kind, c.ref, Date.now() - t0);
      return { value, used: c, errors };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      const cls = await recordFailure(userId, kind, c.ref, msg);
      if ((cls === "billing" || cls === "auth") && c.keyId) deadKeys.add(c.keyId);
      const reason = shortReason(c, msg, opts.provider?.(c));
      errors.push(reason);
      opts.onFallback?.(c, reason);
    }
  }
  throw new FallbackError(errors.length ? errors : ["no model is connected"]);
}

export class FallbackError extends Error {
  constructor(public reasons: string[]) {
    super(reasons.join(" · "));
  }
}

/** For the settings page: the user's whitelist and parked models. */
export async function modelHealthReport(userId: string) {
  return safe(() => prisma.modelHealth.findMany({ where: { userId }, orderBy: [{ kind: "asc" }, { avgMs: "asc" }] }), []);
}
