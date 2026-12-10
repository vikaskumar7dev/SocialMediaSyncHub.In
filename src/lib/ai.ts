import "server-only";
import { NextResponse } from "next/server";
import { generateText, streamText } from "ai";
import { resolveModel, textCandidates, withBrandVoice, type ResolvedModel } from "./ai-models";
import { withFallback } from "./model-health";
import type { AiTask as ModelTask } from "./ai-catalog";

/**
 * AI helpers on Vercel AI Gateway (AI_GATEWAY_API_KEY + AI_GATEWAY_MODEL in .env).
 *
 * Every task is a fixed system prompt plus the user's text; the client never sends its own system prompt.
 * Responses are plain-text streams so the UI can show words as they arrive.
 */

export const AI_MODEL = process.env.AI_GATEWAY_MODEL || "nvidia/nemotron-3.5-lightning-free";
// Fallback models for built-in requests are set in ./ai-models (AI_GATEWAY_FALLBACK_MODELS).
// On Vercel the gateway authenticates with the deployment's OIDC token automatically (it isn't an env var at runtime).
export const aiConfigured = () => Boolean(process.env.AI_GATEWAY_API_KEY || process.env.VERCEL_OIDC_TOKEN || process.env.VERCEL === "1");

const PLATFORM_RULES: Record<string, string> = {
  FACEBOOK: "Facebook: conversational, 1-3 short paragraphs, a clear call to action, at most 3 hashtags.",
  INSTAGRAM: "Instagram: hook in the first line, short lines with line breaks, a few emojis, 5-15 relevant hashtags at the end, max 2200 characters.",
  THREADS: "Threads: casual and punchy, max 500 characters, at most 1 hashtag.",
  YOUTUBE: "YouTube description: first 2 lines summarise the video, then details, then a call to subscribe; a few hashtags at the end.",
  LINKEDIN:
    'LinkedIn: professional and insightful, strong first line (only ~2 lines show before "see more"), short paragraphs, a question or call to action at the end, 3-5 hashtags, max 3000 characters.',
};

const TONES = ["professional", "friendly", "witty", "persuasive", "urgent", "inspirational"] as const;
export type Tone = (typeof TONES)[number];

const OUTPUT_ONLY = "Reply with the final text only: no preamble, no quotes around it, no explanation, no markdown headings.";

export type AiTask =
  | { task: "write"; brief: string; platforms?: string[]; tone?: string }
  | { task: "rewrite"; text: string; mode: "improve" | "shorter" | "longer" | "fix" | "emojis" | "tone"; tone?: string; platforms?: string[] }
  | { task: "hashtags"; text: string; platforms?: string[] }
  | { task: "adapt"; text: string; platform: string }
  | { task: "ideas"; brief: string; platforms?: string[] }
  | { task: "yt-title"; text: string }
  | { task: "reply"; kind: "message" | "comment"; thread: string; post?: string; draft?: string; tone?: string };

const clip = (s: unknown, n: number) => (typeof s === "string" ? s.trim().slice(0, n) : "");
const tone = (t: unknown): Tone | null => (TONES.includes(t as Tone) ? (t as Tone) : null);
const platformsText = (p: unknown) => {
  const list = Array.isArray(p) ? p.filter((x) => typeof x === "string" && PLATFORM_RULES[x]) : [];
  return list.length ? `Platform guidelines:\n${list.map((x) => `- ${PLATFORM_RULES[x]}`).join("\n")}` : "";
};

/** Validates the request body and builds the prompt. Returns an error message for bad input. */
export function buildPrompt(body: Record<string, unknown>): { system: string; prompt: string } | { error: string } {
  const base = "You are a senior social media copywriter for a small business. Write in the same language as the user's text.";
  switch (body.task) {
    case "write": {
      const brief = clip(body.brief, 2000);
      if (!brief) return { error: "Describe what the post is about." };
      const t = tone(body.tone);
      return {
        system: `${base} ${OUTPUT_ONLY}`,
        prompt: `Write one ready-to-publish social media post about:\n${brief}\n\n${t ? `Tone: ${t}.\n` : ""}${platformsText(body.platforms)}`,
      };
    }
    case "rewrite": {
      const text = clip(body.text, 6000);
      if (!text) return { error: "Write some text first." };
      const how: Record<string, string> = {
        improve: "Make it more engaging and clear, with a strong opening hook. Keep the meaning, facts, links and hashtags.",
        shorter: `Shorten it to at most ${Math.max(60, Math.round(text.length * 0.5))} characters (it is ${text.length} now). Cut filler words and secondary details; keep the key message, links and the call to action.`,
        longer: "Expand it with more useful detail and a call to action. Do not invent facts, prices or dates.",
        fix: "Fix spelling, grammar and punctuation only. Change nothing else.",
        emojis: "Add a few fitting emojis. Change nothing else.",
        tone: `Rewrite it in a ${tone(body.tone) ?? "professional"} tone. Keep the facts, links and hashtags.`,
      };
      const instruction = how[String(body.mode)];
      if (!instruction) return { error: "Unknown rewrite mode." };
      return { system: `${base} ${OUTPUT_ONLY}`, prompt: `${instruction}\n${platformsText(body.platforms)}\n\nText:\n"""\n${text}\n"""` };
    }
    case "hashtags": {
      const text = clip(body.text, 6000);
      if (!text) return { error: "Write some text first." };
      return {
        system: `${base} Reply with hashtags only, separated by spaces, on one line.`,
        prompt: `Suggest 8-12 relevant hashtags (mix of popular and niche) for this post. Do not repeat hashtags it already has.\n${platformsText(body.platforms)}\n\nPost:\n"""\n${text}\n"""`,
      };
    }
    case "adapt": {
      const text = clip(body.text, 6000);
      const rule = PLATFORM_RULES[String(body.platform)];
      if (!text) return { error: "Write some text first." };
      if (!rule) return { error: "Unknown platform." };
      return { system: `${base} ${OUTPUT_ONLY}`, prompt: `Adapt this post for ${rule}\nKeep the facts and links.\n\nPost:\n"""\n${text}\n"""` };
    }
    case "ideas": {
      const brief = clip(body.brief, 2000);
      if (!brief) return { error: "Describe your business or topic." };
      return {
        system: `${base} Reply as a numbered list only.`,
        prompt: `Give 7 varied post ideas (one per day of a week) for: ${brief}\nFor each: a short title, then " — " and a one-sentence hook. Mix formats (tip, behind the scenes, question, offer, story, user content, how-to).\n${platformsText(body.platforms)}`,
      };
    }
    case "yt-title": {
      const text = clip(body.text, 6000);
      if (!text) return { error: "Write the description first." };
      return {
        system: `${base} Reply with the title only, on one line, max 90 characters, no quotes.`,
        prompt: `Write one click-worthy but honest YouTube video title for this description:\n"""\n${text}\n"""`,
      };
    }
    case "reply": {
      const thread = clip(body.thread, 6000);
      if (!thread) return { error: "Nothing to reply to." };
      const kind = body.kind === "comment" ? "a public comment" : "a private message";
      const post = clip(body.post, 600);
      const draft = clip(body.draft, 1000);
      const t = tone(body.tone) ?? "friendly";
      return {
        system: `You are the social media manager of the business replying to ${kind}. Be ${t}, helpful, brief (1-3 sentences) and human. Reply in the customer's language. Use only facts stated in the post or the conversation. If the customer asks something those don't answer (price, availability, whether an offer applies, delivery areas, timings), do NOT guess yes or no: say you'll check, or ask them to DM/message for details. Never invent prices, policies, dates, opening hours, delivery areas or promises.
Example: the post only says "20% off all cakes" and the customer asks "Do you deliver to Velachery? Till what time?" -> good reply: "Thanks for asking! Please DM us your area and we'll confirm delivery and timings for you." Bad reply: "Yes, we deliver to Velachery until 7 PM." (invented).
${OUTPUT_ONLY}`,
        prompt: `${post ? `The post being commented on:\n"""\n${post}\n"""\n\n` : ""}Conversation (oldest first; "Us" is the business):\n"""\n${thread}\n"""\n\n${draft ? `Improve this draft reply:\n"""\n${draft}\n"""` : "Write our reply to the last customer message."}`,
      };
    }
    default:
      return { error: "Unknown AI task." };
  }
}

// Simple per-user rate limit (per server instance): protects credits from runaway clicking.
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 20;
const hits = new Map<string, number[]>();
export function rateLimited(userId: string) {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) return true;
  recent.push(now);
  hits.set(userId, recent);
  return false;
}

// First sentence of a gateway error, without links or internal details.
export function gatewayMessage(error: unknown): string {
  const msg = error instanceof Error ? error.message : String(error ?? "AI Gateway error");
  return msg.split(/(?<=\.)\s/)[0].slice(0, 200);
}

/**
 * Streams a generation as text/plain. Waits for the first text (or error) before answering, so a gateway refusal
 * (no credits, model not on the plan, bad key) comes back as a real error status instead of an empty 200 stream.
 */
export async function streamTextResponse(opts: {
  system?: string;
  prompt: string;
  userId: string;
  tag: string;
  signal?: AbortSignal;
  maxOutputTokens?: number;
  /** Which of the user's model choices to use (defaults to "writing"). */
  task?: ModelTask;
  /** Explicit model reference (playground). */
  modelRef?: string;
}) {
  const m = await resolveModel(opts.userId, opts.task ?? "writing", opts.modelRef);
  const result = streamText({
    ...modelCallOptions(m, opts.tag),
    system: withBrandVoice(opts.system ?? "", m.brandVoice) || undefined,
    prompt: opts.prompt,
    abortSignal: opts.signal,
    maxOutputTokens: m.builtin ? (opts.maxOutputTokens ?? 1200) : Math.max(opts.maxOutputTokens ?? 1200, 4000),
    onError: ({ error }) => console.warn("[ai]", gatewayMessage(error)),
  });

  const parts = result.fullStream[Symbol.asyncIterator]();
  let first: string | null = null;
  for (;;) {
    const { value: part, done } = await parts.next();
    if (done) break;
    if (part.type === "error") return NextResponse.json({ error: gatewayMessage(part.error) }, { status: 502 });
    if (part.type === "text-delta" && part.text) {
      first = part.text;
      break;
    }
  }
  if (first === null) {
    const reason = await Promise.resolve(result.finishReason).catch(() => "unknown");
    return NextResponse.json(
      { error: reason === "length" ? "The AI ran out of room before answering. Try a shorter text." : "The AI returned an empty answer. Try again." },
      { status: 502 },
    );
  }

  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      if (first) controller.enqueue(enc.encode(first));
      try {
        for (;;) {
          const { value: part, done } = await parts.next();
          if (done) break;
          if (part.type === "text-delta") controller.enqueue(enc.encode(part.text));
          else if (part.type === "error") controller.enqueue(enc.encode(`\n\n[generation stopped: ${gatewayMessage(part.error)}]`));
        }
      } catch {
        // client went away
      } finally {
        controller.close();
      }
    },
    cancel: () => void parts.return?.(),
  });

  return new Response(stream, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store", "X-AI-Model": m.label.replace(/[^ -~]/g, "") },
  });
}

/**
 * Settings shared by streaming and one-shot calls. Built-in gateway models skip hidden "thinking" (with it on,
 * Nemotron spent its whole budget thinking and returned nothing) and get free fallbacks; the user's own models
 * keep their provider defaults.
 */
function modelCallOptions(m: ResolvedModel, tag: string) {
  return {
    model: m.model,
    temperature: m.temperature,
    ...(m.builtin
      ? {
          reasoning: (process.env.AI_REASONING as "none" | "minimal" | "low" | "medium" | "high" | undefined) || ("none" as const),
          providerOptions: { gateway: { ...(m.providerOptions?.gateway ?? {}), tags: ["smsh", tag] } } as NonNullable<
            Parameters<typeof generateText>[0]["providerOptions"]
          >,
        }
      : {}),
  };
}

/** One-shot (non-streaming) generation for background jobs such as automations and clip finding. */
export async function generateOnce(opts: {
  system: string;
  prompt: string;
  userId: string;
  tag: string;
  maxOutputTokens?: number;
  task?: ModelTask;
  /** A specific model ("builtin", "gateway:<m>", "key:<keyId>:<m>") instead of the task's default. */
  modelRef?: string;
  /** Try other text models (all connected keys, then the built-in one) when this one fails. Default on. */
  fallback?: boolean;
}) {
  const task = opts.task ?? "writing";
  const once = async (ref: string | undefined) => {
    const m = await resolveModel(opts.userId, task, ref);
    if (m.builtin && !aiConfigured()) throw new Error("AI isn't set up (AI_GATEWAY_API_KEY is missing). Connect your own AI key under AI → Models & keys.");
    const r = await generateText({
      ...modelCallOptions(m, opts.tag),
      system: withBrandVoice(opts.system, m.brandVoice),
      prompt: opts.prompt,
      maxOutputTokens: m.builtin ? (opts.maxOutputTokens ?? 900) : Math.max(opts.maxOutputTokens ?? 900, 4000),
      maxRetries: 1,
    }).catch((e) => {
      throw new Error(`${gatewayMessage(e)} (model: ${m.label})`);
    });
    const text = r.text.trim().replace(/^["“]([sS]*)["”]$/, "$1");
    if (!text) throw new Error(`The AI returned an empty answer (model: ${m.label}).`);
    return text;
  };
  if (opts.fallback === false) return once(opts.modelRef || undefined);
  const { pinned, candidates } = await textCandidates(opts.userId, task, opts.modelRef || undefined);
  try {
    const { value } = await withFallback(opts.userId, "text", candidates, (c) => once(c.ref), { pinned, max: 6 });
    return value;
  } catch (e) {
    throw new Error(`No text model answered. ${e instanceof Error ? e.message : String(e)}`);
  }
}
