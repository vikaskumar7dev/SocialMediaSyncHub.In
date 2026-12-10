import "server-only";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { apiFetch } from "@/lib/http";
import { generateOnce } from "@/lib/ai";
import { errorMessage } from "@/lib/meta/graph";
import { getOwnedAccount } from "@/lib/meta/accounts";
import { validateForPlatform, type Platform } from "@/lib/meta/rules";
import type { Prisma } from "@/generated/prisma/client";
import { sendToConnector } from "./connectors";
import { nextRunAfter, nowVars } from "./schedule";
import type { AutomationEvent, Step, Trigger } from "./types";

/**
 * Automation engine. A run is a list of steps executed in order; each step's output is stored in the run log, so a
 * run can be resumed or replayed step by step by the durable workflow (src/workflows/run-automation.ts).
 */

export type LogEntry = {
  stepId: string;
  type: string;
  status: "ok" | "skipped" | "failed" | "waiting";
  message: string;
  output?: Record<string, unknown>;
  at: string;
};

export type StepResult =
  | { status: "ok" }
  | { status: "delay"; minutes: number }
  | { status: "stop" }
  | { status: "failed" }
  /** The step started a long job (clips, reel): check back after `seconds`. */
  | { status: "poll"; seconds: number };

/** How long a step may keep polling (clips/reels) before the run gives up: about 2 hours. */
export const MAX_POLLS = 240;

const RUN_RATE_LIMIT_PER_HOUR = 60;

// ─── Templates ───────────────────────────────────────────────────────────

/** Replaces {{path.to.value}} with values from the context; unknown variables become empty text. */
export function renderTemplate(tpl: string, ctx: Record<string, unknown>) {
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_m, path: string) => {
    let v: unknown = ctx;
    for (const k of path.split(".")) v = v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined;
    if (v === undefined || v === null) return "";
    return Array.isArray(v) ? v.join("\n") : typeof v === "object" ? JSON.stringify(v) : String(v);
  });
}

function buildContext(automation: { name: string; trigger: Trigger }, input: unknown, log: LogEntry[]) {
  const tz = automation.trigger.type === "schedule" ? automation.trigger.timezone : "Asia/Kolkata";
  const inputObj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const ctx: Record<string, unknown> = {
    automation: { name: automation.name },
    now: nowVars(tz),
    trigger: { ...inputObj, text: inputObj.text ?? inputObj.message ?? "" },
    post: inputObj.post ?? {},
    steps: {},
  };
  // Later steps' outputs win: {{ai.text}} is the most recent AI step, {{steps.<id>.text}} a specific one.
  for (const e of log) {
    if (e.status !== "ok" || !e.output) continue;
    (ctx.steps as Record<string, unknown>)[e.stepId] = e.output;
    const ns = e.type.split(".")[0];
    const alias: Record<string, string> = { clips: "clip", list: "pick" };
    const key = alias[ns] ?? ns;
    if (["ai", "rss", "post", "clip", "image", "reel", "video", "http", "pick"].includes(key)) ctx[key] = { ...((ctx[key] as object) ?? {}), ...e.output };
  }
  return ctx;
}

// ─── Starting runs ───────────────────────────────────────────────────────

/** Queues a run and starts it as a durable workflow (or inline if Workflow isn't available). */
export async function startAutomationRun(automationId: string, trigger: string, input: unknown = null) {
  const a = await prisma.automation.findUnique({ where: { id: automationId } });
  if (!a) throw new Error("Automation not found.");
  const recent = await prisma.automationRun.count({ where: { automationId, startedAt: { gt: new Date(Date.now() - 3_600_000) } } });
  if (recent >= RUN_RATE_LIMIT_PER_HOUR) throw new Error(`“${a.name}” already ran ${recent} times in the last hour; paused to avoid a loop.`);

  const run = await prisma.automationRun.create({
    data: { automationId, userId: a.userId, trigger, input: (input ?? undefined) as Prisma.InputJsonValue | undefined, log: [] },
  });
  try {
    const [{ start }, { runAutomationWorkflow }] = await Promise.all([import("workflow/api"), import("@/workflows/run-automation")]);
    const wf = await start(runAutomationWorkflow, [run.id]);
    await prisma.automationRun.update({ where: { id: run.id }, data: { workflowRunId: wf.runId } });
  } catch (e) {
    console.warn("[automation] workflow unavailable, running inline:", errorMessage(e));
    void runInline(run.id);
  }
  return run.id;
}

async function runInline(runId: string) {
  const plan = await beginRun(runId);
  if (plan.count < 0) return;
  for (let i = 0; i < plan.count; i++) {
    let r = await runStepAt(runId, i);
    for (let polls = 0; r.status === "poll" && polls < MAX_POLLS; polls++) {
      await new Promise((res) => setTimeout(res, (r as { seconds: number }).seconds * 1000));
      r = await runStepAt(runId, i);
    }
    if (r.status === "delay") {
      await new Promise((res) => setTimeout(res, r.minutes * 60_000));
      continue;
    }
    if (r.status !== "ok") break;
  }
  await endRun(runId);
}

// ─── Workflow steps (each is safe to replay) ─────────────────────────────

export async function beginRun(runId: string): Promise<{ count: number }> {
  const run = await prisma.automationRun.findUnique({ where: { id: runId }, include: { automation: true } });
  if (!run || run.status === "SUCCEEDED" || run.status === "FAILED" || run.status === "SKIPPED") return { count: -1 };
  await prisma.automationRun.update({ where: { id: runId }, data: { status: "RUNNING" } });
  return { count: (run.automation.steps as Step[]).length };
}

async function appendLog(runId: string, entry: Omit<LogEntry, "at">) {
  const run = await prisma.automationRun.findUniqueOrThrow({ where: { id: runId } });
  const log = ((run.log as LogEntry[] | null) ?? []).filter((e) => e.stepId !== entry.stepId);
  log.push({ ...entry, at: new Date().toISOString() });
  await prisma.automationRun.update({ where: { id: runId }, data: { log: log as unknown as Prisma.InputJsonValue } });
}

export async function runStepAt(runId: string, index: number): Promise<StepResult> {
  const run = await prisma.automationRun.findUniqueOrThrow({ where: { id: runId }, include: { automation: true } });
  const steps = run.automation.steps as Step[];
  const step = steps[index];
  if (!step) return { status: "stop" };
  const log = (run.log as LogEntry[] | null) ?? [];
  // Already done in an earlier attempt (replay after a restart): don't do it twice.
  const done = log.find((e) => e.stepId === step.id && e.status !== "waiting");
  if (done) return done.status === "ok" ? { status: "ok" } : done.status === "skipped" ? { status: "stop" } : { status: "failed" };

  const ctx = buildContext({ name: run.automation.name, trigger: run.automation.trigger as Trigger }, run.input, log);
  // A long step (clips, reel) re-checks its job instead of starting a new one.
  const waiting = log.find((e) => e.stepId === step.id && e.status === "waiting")?.output;
  try {
    const r = await executeStep(step, ctx, { runId, userId: run.userId, automationId: run.automationId, waiting });
    await appendLog(runId, { stepId: step.id, type: step.type, ...r.log });
    return r.result;
  } catch (e) {
    await appendLog(runId, { stepId: step.id, type: step.type, status: "failed", message: errorMessage(e) });
    return { status: "failed" };
  }
}

export async function endRun(runId: string) {
  const run = await prisma.automationRun.findUnique({ where: { id: runId } });
  if (!run || run.finishedAt) return;
  const log = (run.log as LogEntry[] | null) ?? [];
  // A step still "waiting" here means it never finished (gave up after MAX_POLLS checks).
  const failed =
    log.find((e) => e.status === "failed") ??
    (() => {
      const w = log.find((e) => e.status === "waiting");
      return w ? { ...w, message: `Gave up waiting: ${w.message}` } : undefined;
    })();
  const skipped = log.find((e) => e.status === "skipped");
  const status = failed ? "FAILED" : skipped ? "SKIPPED" : "SUCCEEDED";
  await prisma.automationRun.update({
    where: { id: runId },
    data: { status, finishedAt: new Date(), error: failed?.message ?? (skipped ? skipped.message : null) },
  });
  await prisma.automation.update({ where: { id: run.automationId }, data: { lastRunAt: new Date(), lastStatus: status } });
}

// ─── Step implementations ────────────────────────────────────────────────

type Exec = { result: StepResult; log: Omit<LogEntry, "stepId" | "type" | "at"> };
type RunInfo = { runId: string; userId: string; automationId: string; waiting?: Record<string, unknown> };

async function executeStep(step: Step, ctx: Record<string, unknown>, info: RunInfo): Promise<Exec> {
  switch (step.type) {
    case "ai.generate": {
      const prompt = renderTemplate(step.config.prompt, ctx).trim();
      if (!prompt) throw new Error("The AI prompt is empty.");
      const text = await generateOnce({
        system: `You are a social media copywriter for a small business.${step.config.tone ? ` Tone: ${step.config.tone}.` : ""} Write in the language of the instructions. Reply with the final text only: no preamble, no quotes, no markdown headings. Never invent prices, dates or facts that aren't given.`,
        prompt,
        userId: info.userId,
        tag: "automation",
      });
      return { result: { status: "ok" }, log: { status: "ok", message: `Wrote ${text.length} characters`, output: { text } } };
    }

    case "rss.fetch":
      return rssStep(step.id, step.config.url, info);

    case "filter": {
      const value = renderTemplate(step.config.value, ctx).trim();
      const compare = renderTemplate(step.config.compare ?? "", ctx)
        .trim()
        .toLowerCase();
      const ok =
        step.config.op === "empty"
          ? !value
          : step.config.op === "not_empty"
            ? !!value
            : step.config.op === "contains"
              ? value.toLowerCase().includes(compare)
              : !value.toLowerCase().includes(compare);
      return ok
        ? { result: { status: "ok" }, log: { status: "ok", message: "Condition met, continuing" } }
        : { result: { status: "stop" }, log: { status: "skipped", message: "Condition not met, stopped here" } };
    }

    case "post.create":
      return postStep(step.config, ctx, info);

    case "connector.send": {
      if (!step.config.connectorId) throw new Error("Choose a connector for this step.");
      const text = renderTemplate(step.config.message, ctx);
      await sendToConnector(info.userId, step.config.connectorId, text, { trigger: ctx.trigger, post: ctx.post });
      return { result: { status: "ok" }, log: { status: "ok", message: "Message sent" } };
    }

    case "delay": {
      const minutes = Math.max(1, Math.min(60 * 24 * 30, Math.round(step.config.minutes || 1)));
      return { result: { status: "delay", minutes }, log: { status: "ok", message: `Waited ${minutes} minute(s)` } };
    }

    case "clips.create":
      return clipsStep(step.config, ctx, info);

    case "image.generate": {
      const prompt = renderTemplate(step.config.prompt, ctx).trim();
      if (!prompt) throw new Error("The image prompt is empty.");
      const [{ generateImage }, { saveGeneratedMedia }] = await Promise.all([import("@/lib/ai-media"), import("@/lib/creative/engine")]);
      const img = await generateImage(info.userId, prompt, step.config.aspect);
      const media = await saveGeneratedMedia(info.userId, img.data, `ai-${prompt.slice(0, 40)}`);
      return { result: { status: "ok" }, log: { status: "ok", message: `Image made with ${img.model}`, output: { mediaId: media.id } } };
    }

    case "reel.create":
      return reelStep(step.config, ctx, info);

    case "video.create":
      return videoStep(step.config, ctx, info);

    case "http.request":
      return httpStep(step.config, ctx);

    case "list.pick": {
      const items = step.config.items
        .split("\n")
        .map((l) => renderTemplate(l, ctx).trim())
        .filter(Boolean);
      if (!items.length) throw new Error("The list is empty.");
      const a = await prisma.automation.findUniqueOrThrow({ where: { id: info.automationId } });
      const state = (a.state as { pick?: Record<string, number> } | null) ?? {};
      const last = state.pick?.[step.id] ?? -1;
      const index = step.config.mode === "random" ? Math.floor(Math.random() * items.length) : (last + 1) % items.length;
      await prisma.automation.update({
        where: { id: a.id },
        data: { state: { ...state, pick: { ...state.pick, [step.id]: index } } as Prisma.InputJsonValue },
      });
      return {
        result: { status: "ok" },
        log: { status: "ok", message: `Picked #${index + 1}: ${items[index].slice(0, 100)}`, output: { item: items[index], number: index + 1 } },
      };
    }
  }
}

// Long jobs: start once, then poll ─────────────────────────────────────────

async function clipsStep(cfg: Extract<Step, { type: "clips.create" }>["config"], ctx: Record<string, unknown>, info: RunInfo): Promise<Exec> {
  const jobId = info.waiting?.jobId as string | undefined;
  if (!jobId) {
    const url = renderTemplate(cfg.url, ctx).trim();
    if (!/^https?:\/\//i.test(url)) throw new Error("Create clips needs a video link (e.g. {{rss.link}} or {{trigger.url}}).");
    const maxSeconds = Math.max(15, Math.min(180, cfg.maxSeconds || 60));
    const job = await prisma.clipJob.create({
      data: {
        userId: info.userId,
        title: url.slice(0, 200),
        sourceUrl: url,
        options: {
          count: Math.max(1, Math.min(10, cfg.count || 3)),
          minSeconds: Math.max(5, Math.round(maxSeconds / 3)),
          maxSeconds,
          aspect: cfg.aspect,
          captions: true,
        },
      },
    });
    const { startClipJob } = await import("@/lib/clips/engine");
    await startClipJob(job.id);
    return { result: { status: "poll", seconds: 30 }, log: { status: "waiting", message: "Clipping started…", output: { jobId: job.id } } };
  }
  const j = await prisma.clipJob.findUnique({ where: { id: jobId } });
  if (!j) throw new Error("The clip job was deleted.");
  if (j.status === "FAILED") throw new Error(`Clipping failed: ${j.error}`);
  if (j.status !== "DONE")
    return {
      result: { status: "poll", seconds: 30 },
      log: { status: "waiting", message: `Clipping: ${j.message ?? j.status} (${j.progress}%)`, output: { jobId } },
    };
  const clips = ((j.clips as { mediaId?: string; title: string; hook: string; score: number }[] | null) ?? [])
    .filter((c) => c.mediaId)
    .sort((a, b) => b.score - a.score);
  if (!clips.length) throw new Error("No clips were made.");
  return {
    result: { status: "ok" },
    log: {
      status: "ok",
      message: `${clips.length} clip(s) ready; best: ${clips[0].title}`,
      output: { mediaId: clips[0].mediaId, title: clips[0].title, hook: clips[0].hook, ids: clips.map((c) => c.mediaId).join(","), count: clips.length, jobId },
    },
  };
}

async function videoStep(cfg: Extract<Step, { type: "video.create" }>["config"], ctx: Record<string, unknown>, info: RunInfo): Promise<Exec> {
  const jobId = info.waiting?.jobId as string | undefined;
  if (!jobId) {
    const topic = renderTemplate(cfg.topic, ctx).trim();
    if (topic.length < 5) throw new Error("Describe the video's topic (you can use {{rss.title}}, {{pick.item}}…).");
    const { buildVideoInput } = await import("@/lib/video/presets");
    const input = await buildVideoInput(info.userId, { topic, templateId: cfg.templateId, themeId: cfg.themeId, source: cfg.source, seconds: cfg.seconds, voice: cfg.voice });
    const job = await prisma.creativeJob.create({ data: { userId: info.userId, type: "video", title: topic.slice(0, 120), input: input as unknown as Prisma.InputJsonValue } });
    const { startVideo } = await import("@/lib/video/engine");
    await startVideo(job.id);
    return { result: { status: "poll", seconds: 30 }, log: { status: "waiting", message: "Video started…", output: { jobId: job.id } } };
  }
  const j = await prisma.creativeJob.findUnique({ where: { id: jobId } });
  if (!j) throw new Error("The video job was deleted.");
  if (j.status === "FAILED") throw new Error(`Video failed: ${j.error}`);
  if (j.status !== "DONE")
    return { result: { status: "poll", seconds: 30 }, log: { status: "waiting", message: `Video: ${j.message ?? j.status} (${j.progress}%)`, output: { jobId } } };
  const out = (j.output as { mediaId?: string; caption?: string; hashtags?: string; title?: string } | null) ?? {};
  if (!out.mediaId) throw new Error("The video job has no video.");
  return {
    result: { status: "ok" },
    log: {
      status: "ok",
      message: `Video ready: ${out.title ?? j.title}`,
      output: { mediaId: out.mediaId, caption: [out.caption, out.hashtags].filter(Boolean).join("\n\n"), title: out.title ?? j.title, jobId },
    },
  };
}

async function reelStep(cfg: Extract<Step, { type: "reel.create" }>["config"], ctx: Record<string, unknown>, info: RunInfo): Promise<Exec> {
  const jobId = info.waiting?.jobId as string | undefined;
  if (!jobId) {
    const topic = renderTemplate(cfg.topic, ctx).trim();
    if (topic.length < 5) throw new Error("Describe the reel's topic (you can use {{rss.title}}, {{pick.item}}…).");
    const seconds = [15, 30, 45, 60].includes(cfg.seconds) ? cfg.seconds : 30;
    const job = await prisma.creativeJob.create({
      data: { userId: info.userId, type: "reel", title: topic.slice(0, 120), input: { topic, seconds, captions: true } },
    });
    const { startReel } = await import("@/lib/creative/engine");
    await startReel(job.id);
    return { result: { status: "poll", seconds: 30 }, log: { status: "waiting", message: "Reel started…", output: { jobId: job.id } } };
  }
  const j = await prisma.creativeJob.findUnique({ where: { id: jobId } });
  if (!j) throw new Error("The reel job was deleted.");
  if (j.status === "FAILED") throw new Error(`Reel failed: ${j.error}`);
  if (j.status !== "DONE")
    return {
      result: { status: "poll", seconds: 30 },
      log: { status: "waiting", message: `Reel: ${j.message ?? j.status} (${j.progress}%)`, output: { jobId } },
    };
  const out = (j.output as { mediaId?: string; caption?: string; hashtags?: string; title?: string } | null) ?? {};
  if (!out.mediaId) throw new Error("The reel has no video.");
  return {
    result: { status: "ok" },
    log: {
      status: "ok",
      message: `Reel ready: ${out.title ?? j.title}`,
      output: { mediaId: out.mediaId, caption: [out.caption, out.hashtags].filter(Boolean).join("\n\n"), title: out.title ?? j.title, jobId },
    },
  };
}

// HTTP request ─────────────────────────────────────────────────────────────

async function httpStep(cfg: Extract<Step, { type: "http.request" }>["config"], ctx: Record<string, unknown>): Promise<Exec> {
  const raw = renderTemplate(cfg.url, ctx).trim();
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error("Enter a valid URL.");
  }
  const h = u.hostname.toLowerCase();
  if (u.protocol !== "https:") throw new Error("HTTP request URLs must use https://");
  if (
    h === "localhost" ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.startsWith("[") ||
    h.endsWith(".internal")
  ) {
    throw new Error("Private or local addresses can't be called.");
  }
  const body = cfg.method === "POST" ? renderTemplate(cfg.body ?? "", ctx) : undefined;
  const res = await apiFetch(
    "HTTP request",
    u.toString(),
    {
      method: cfg.method,
      headers: { Accept: "application/json, text/plain, */*", ...(body ? { "Content-Type": "application/json" } : {}) },
      body,
      redirect: "error",
    },
    cfg.method === "GET" ? "read" : "write",
  );
  const text = (await res.text()).slice(0, 50_000);
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {}
  if (!res.ok) throw new Error(`The API answered ${res.status}: ${text.slice(0, 160)}`);
  return {
    result: { status: "ok" },
    log: { status: "ok", message: `${cfg.method} ${u.hostname} → ${res.status}`, output: { status: res.status, text: text.slice(0, 4000), json } },
  };
}

// RSS / Atom ──────────────────────────────────────────────────────────────

const decodeEntities = (s: string) =>
  s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_m, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
const stripHtml = (s: string) =>
  decodeEntities(decodeEntities(s).replace(/<[^>]+>/g, " "))
    .replace(/\s+/g, " ")
    .trim();
const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"))?.[1] ?? "";

export function parseFeed(xml: string) {
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/gi) ?? xml.match(/<entry[\s>][\s\S]*?<\/entry>/gi) ?? [];
  return blocks.slice(0, 30).map((b) => {
    const link =
      stripHtml(tag(b, "link")) || b.match(/<link[^>]*rel=["']alternate["'][^>]*href=["']([^"']+)/i)?.[1] || b.match(/<link[^>]*href=["']([^"']+)/i)?.[1] || "";
    const id = stripHtml(tag(b, "guid")) || stripHtml(tag(b, "id")) || link;
    const summary = stripHtml(tag(b, "description") || tag(b, "summary") || tag(b, "content:encoded") || tag(b, "content")).slice(0, 600);
    const image =
      b.match(/<media:(?:content|thumbnail)[^>]*url=["']([^"']+)/i)?.[1] ||
      b.match(/<enclosure[^>]*type=["']image[^"']*["'][^>]*url=["']([^"']+)/i)?.[1] ||
      b.match(/<enclosure[^>]*url=["']([^"']+\.(?:jpe?g|png|gif))/i)?.[1] ||
      "";
    return {
      id,
      title: stripHtml(tag(b, "title")),
      link: link.trim(),
      summary,
      image: decodeEntities(image),
      published: stripHtml(tag(b, "pubDate") || tag(b, "published") || tag(b, "updated")),
    };
  });
}

function feedUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new Error("Enter a valid feed URL.");
  }
  const h = u.hostname.toLowerCase();
  if (
    !/^https?:$/.test(u.protocol) ||
    h === "localhost" ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.)/.test(h) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(h) ||
    h.startsWith("[")
  ) {
    throw new Error("Feed URL must be a public http(s) address.");
  }
  return u.toString();
}

async function rssStep(stepId: string, rawUrl: string, info: RunInfo): Promise<Exec> {
  const res = await apiFetch("RSS feed", feedUrl(rawUrl), {
    headers: { "User-Agent": "SocialMediaSyncHub/1.0 (+RSS automation)", Accept: "application/rss+xml, application/atom+xml, text/xml, */*" },
  });
  if (!res.ok) throw new Error(`The feed answered ${res.status}.`);
  const items = parseFeed((await res.text()).slice(0, 3_000_000)).filter((i) => i.id && (i.title || i.link));
  if (!items.length) throw new Error("No items found. Is this an RSS or Atom feed URL?");

  const a = await prisma.automation.findUniqueOrThrow({ where: { id: info.automationId } });
  const state = (a.state as { rssSeen?: Record<string, string[]> } | null) ?? {};
  const seen = new Set(state.rssSeen?.[stepId] ?? []);
  const fresh = items.find((i) => !seen.has(i.id));
  if (!fresh) return { result: { status: "stop" }, log: { status: "skipped", message: "No new items in the feed" } };

  // The first run only marks the feed as read (except the newest item), so old articles aren't all re-shared.
  const ids = seen.size ? [fresh.id, ...seen] : items.map((i) => i.id);
  await prisma.automation.update({
    where: { id: a.id },
    data: { state: { ...state, rssSeen: { ...state.rssSeen, [stepId]: ids.slice(0, 300) } } as Prisma.InputJsonValue },
  });
  return {
    result: { status: "ok" },
    log: {
      status: "ok",
      message: `New item: ${fresh.title.slice(0, 120)}`,
      output: { title: fresh.title, link: fresh.link, summary: fresh.summary, image: fresh.image, published: fresh.published },
    },
  };
}

// Create / publish posts ──────────────────────────────────────────────────

async function postStep(cfg: Extract<Step, { type: "post.create" }>["config"], ctx: Record<string, unknown>, info: RunInfo): Promise<Exec> {
  const message = renderTemplate(cfg.message, ctx).trim();
  const link = renderTemplate(cfg.link ?? "", ctx).trim() || undefined;
  const imageUrl = renderTemplate(cfg.imageUrl ?? "", ctx).trim() || undefined;
  if (!cfg.accountIds?.length) throw new Error("Choose at least one account for this step.");
  if (imageUrl && !/^https:\/\//i.test(imageUrl)) throw new Error("Image URLs must start with https://");

  // Media made by earlier steps (clips, AI image, AI reel): "{{clip.mediaId}}", "{{clip.ids}}"…
  const mediaIds = [
    ...new Set(
      renderTemplate(cfg.media ?? "", ctx)
        .split(/[\s,]+/)
        .filter((x) => /^[\w-]{1,64}$/.test(x)),
    ),
  ].slice(0, 10);
  const mediaRows = mediaIds.length ? await prisma.media.findMany({ where: { id: { in: mediaIds }, userId: info.userId } }) : [];
  const media = mediaIds.map((id) => mediaRows.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m);
  if (mediaIds.length && !media.length) throw new Error("The media from the earlier step wasn't found.");
  if (!message && !link && !imageUrl && !media.length) throw new Error("The post has no text, link, image or media.");
  const postType = cfg.asReel && media.length === 1 && media[0].kind === "VIDEO" ? "REEL" : "FEED";
  const mediaInfo = media.map((m) => ({ kind: m.kind, mime: m.mime, size: m.size, width: m.width, height: m.height, duration: m.duration }));

  const accounts = await prisma.socialAccount.findMany({ where: { id: { in: cfg.accountIds }, userId: info.userId } });
  const batchId = randomBytes(8).toString("hex");
  const notes: string[] = [];
  const created: string[] = [];
  const scheduledAt = cfg.mode === "schedule" ? new Date(Date.now() + Math.max(1, cfg.delayMinutes ?? 60) * 60_000) : null;

  for (const acc of accounts) {
    if (acc.status !== "ACTIVE") {
      notes.push(`${acc.name}: skipped (account ${acc.status.toLowerCase()})`);
      continue;
    }
    const problems = validateForPlatform(acc.platform as Platform, {
      message,
      link,
      imageUrl: media.length ? undefined : imageUrl,
      media: mediaInfo,
      postType,
    }).filter((i) => i.level !== "warning");
    if (problems.length) {
      notes.push(`${acc.name}: skipped (${problems[0].message})`);
      continue;
    }
    const post = await prisma.post.create({
      data: {
        userId: info.userId,
        accountId: acc.id,
        batchId,
        message,
        link: link ?? null,
        imageUrl: media.length ? null : (imageUrl ?? null),
        status: cfg.mode === "draft" ? "DRAFT" : cfg.mode === "schedule" ? "SCHEDULED" : "PUBLISHING",
        scheduledAt,
        postType,
        options: { automationId: info.automationId, automationRunId: info.runId },
        ...(media.length ? { media: { create: media.map((m, position) => ({ mediaId: m.id, position })) } } : {}),
      },
    });
    created.push(post.id);
  }
  if (!created.length) throw new Error(notes.join("; ") || "None of the selected accounts can be used.");

  const links: string[] = [];
  if (cfg.mode === "now") {
    const { publishPost } = await import("@/lib/meta/publish");
    for (const id of created) {
      await publishPost(id);
      const p = await prisma.post.findUnique({ where: { id }, include: { account: true } });
      if (p?.status === "PUBLISHED") links.push(p.permalink ?? `${p.account.name}: published`);
      else notes.push(`${p?.account.name ?? "account"}: ${p?.error ?? "failed"}`);
    }
    if (!links.length) throw new Error(notes.join("; "));
  }
  const verb =
    cfg.mode === "now"
      ? "Published"
      : cfg.mode === "schedule"
        ? `Scheduled for ${scheduledAt!.toISOString().slice(0, 16).replace("T", " ")} UTC`
        : "Saved as draft";
  return {
    result: { status: "ok" },
    log: {
      status: "ok",
      message: `${verb}: ${cfg.mode === "now" ? links.length : created.length} post(s)${notes.length ? `. ${notes.join("; ")}` : ""}`,
      output: { count: created.length, links },
    },
  };
}

// ─── Schedules and events ────────────────────────────────────────────────

/** Starts every scheduled automation whose time has come. Called by the scheduler (every minute locally, by cron on Vercel). */
export async function processDueAutomations(limit = 25) {
  const due = await prisma.automation.findMany({ where: { enabled: true, nextRunAt: { lte: new Date() } }, take: limit, orderBy: { nextRunAt: "asc" } });
  let started = 0;
  for (const a of due) {
    const t = a.trigger as Trigger;
    if (t.type !== "schedule") {
      await prisma.automation.update({ where: { id: a.id }, data: { nextRunAt: null } });
      continue;
    }
    // Claim atomically by moving nextRunAt forward, so two workers never start the same run.
    const claimed = await prisma.automation.updateMany({
      where: { id: a.id, nextRunAt: a.nextRunAt },
      data: { nextRunAt: nextRunAfter(t.schedule, t.timezone) },
    });
    if (!claimed.count) continue;
    try {
      await startAutomationRun(a.id, "schedule");
      started++;
    } catch (e) {
      console.warn("[automation]", a.id, errorMessage(e));
    }
  }
  return { started };
}

/** Fires event-triggered automations (post published/failed). Never throws. */
export async function fireEvent(userId: string, event: AutomationEvent, data: Record<string, unknown>, sourceAutomationId?: string) {
  try {
    const list = await prisma.automation.findMany({ where: { userId, enabled: true } });
    for (const a of list) {
      const t = a.trigger as Trigger;
      if (t.type !== "event" || t.event !== event) continue;
      if (a.id === sourceAutomationId) continue; // an automation never re-triggers itself
      await startAutomationRun(a.id, `event:${event}`, data).catch((e) => console.warn("[automation]", errorMessage(e)));
    }
  } catch (e) {
    console.warn("[automation] event", event, errorMessage(e));
  }
}

/** Event payload for a post, used by publish/fail events. */
export async function postEventData(postId: string) {
  const p = await prisma.post.findUnique({ where: { id: postId } });
  if (!p) return null;
  const acc = await getOwnedAccount(p.userId, p.accountId);
  const opts = (p.options as { automationId?: string } | null) ?? {};
  return {
    userId: p.userId,
    sourceAutomationId: opts.automationId,
    data: {
      post: {
        id: p.id,
        message: p.message.slice(0, 1000),
        platform: acc ? acc.platform.charAt(0) + acc.platform.slice(1).toLowerCase() : "",
        account: acc?.name ?? "",
        url: p.permalink ?? "",
        error: p.error ?? "",
      },
      text: p.message.slice(0, 1000),
    },
  };
}
