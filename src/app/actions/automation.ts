"use server";

import { z } from "zod";
import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { requireUser } from "@/lib/dal";
import { errorMessage } from "@/lib/meta/graph";
import { encryptConfig, sendToConnector, validateConnector } from "@/lib/automation/connectors";
import { startAutomationRun } from "@/lib/automation/engine";
import { isValidTimeZone, nextRunAfter } from "@/lib/automation/schedule";
import { MIN_INTERVAL_MINUTES, type Step, type Trigger } from "@/lib/automation/types";
import type { Prisma } from "@/generated/prisma/client";

const s = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const text = (max: number) => z.string().max(max).default("");

const ScheduleSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("interval"), every: z.number().int().min(1).max(10_000), unit: z.enum(["minutes", "hours"]) }),
  z.object({ kind: z.literal("daily"), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
  z.object({ kind: z.literal("weekly"), days: z.array(z.number().int().min(0).max(6)).min(1).max(7), time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/) }),
]);

const TriggerSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("schedule"), schedule: ScheduleSchema, timezone: z.string().refine(isValidTimeZone, "Unknown time zone") }),
  z.object({ type: z.literal("event"), event: z.enum(["post.published", "post.failed"]) }),
  z.object({ type: z.literal("webhook") }),
  z.object({ type: z.literal("manual") }),
]);

const id = z.string().regex(/^[\w-]{1,40}$/);
const StepSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("ai.generate"), config: z.object({ prompt: z.string().min(1, "AI step needs a prompt").max(4000), tone: text(40) }) }),
  z.object({ id, type: z.literal("rss.fetch"), config: z.object({ url: z.string().url("RSS step needs a valid feed URL").max(2000) }) }),
  z.object({
    id,
    type: z.literal("filter"),
    config: z.object({ value: z.string().max(500), op: z.enum(["not_empty", "empty", "contains", "not_contains"]), compare: text(500) }),
  }),
  z.object({
    id,
    type: z.literal("post.create"),
    config: z.object({
      accountIds: z.array(z.string().max(64)).min(1, "Create post step: choose at least one account").max(25),
      message: z.string().max(6000),
      link: text(2000),
      imageUrl: text(2000),
      mode: z.enum(["now", "draft", "schedule"]),
      delayMinutes: z
        .number()
        .int()
        .min(1)
        .max(60 * 24 * 30)
        .optional(),
      media: text(500),
      asReel: z.boolean().optional(),
    }),
  }),
  z.object({
    id,
    type: z.literal("connector.send"),
    config: z.object({ connectorId: z.string().min(1, "Send step: choose a connector").max(64), message: z.string().min(1).max(4000) }),
  }),
  z.object({
    id,
    type: z.literal("delay"),
    config: z.object({
      minutes: z
        .number()
        .int()
        .min(1)
        .max(60 * 24 * 30),
    }),
  }),
  z.object({
    id,
    type: z.literal("clips.create"),
    config: z.object({
      url: z.string().min(1, "Create clips: enter a video link or variable").max(2000),
      count: z.number().int().min(1).max(10),
      aspect: z.enum(["9:16", "1:1", "16:9", "original"]),
      maxSeconds: z.number().int().min(15).max(180),
    }),
  }),
  z.object({
    id,
    type: z.literal("image.generate"),
    config: z.object({ prompt: z.string().min(1, "AI image: describe the image").max(3000), aspect: z.enum(["1:1", "4:5", "9:16", "16:9"]) }),
  }),
  z.object({
    id,
    type: z.literal("reel.create"),
    config: z.object({ topic: z.string().min(1, "AI reel: describe the topic").max(1500), seconds: z.number().int().min(15).max(60) }),
  }),
  z.object({
    id,
    type: z.literal("video.create"),
    config: z.object({
      topic: z.string().min(1, "AI video: describe the topic").max(1500),
      templateId: z.string().min(1).max(40),
      themeId: z.string().min(1).max(40),
      source: z.enum(["motion", "stock", "ai-image"]),
      seconds: z.number().int().min(15).max(120),
      voice: z.enum(["default", "espeak", "none"]),
    }),
  }),
  z.object({
    id,
    type: z.literal("http.request"),
    config: z.object({ method: z.enum(["GET", "POST"]), url: z.string().min(1, "HTTP request: enter a URL").max(2000), body: text(8000) }),
  }),
  z.object({
    id,
    type: z.literal("list.pick"),
    config: z.object({ items: z.string().min(1, "Pick from a list: add at least one line").max(20000), mode: z.enum(["rotate", "random"]) }),
  }),
]);

const AutomationSchema = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1, "Give the automation a name").max(120),
  enabled: z.boolean(),
  trigger: TriggerSchema,
  steps: z.array(StepSchema).min(1, "Add at least one step").max(20, "At most 20 steps"),
});

export type SaveResult = { ok: true; id: string } | { ok: false; error: string };

/** Create or update an automation from the builder (JSON payload). */
export async function saveAutomation(payload: string): Promise<SaveResult> {
  const user = await requireUser();
  let parsed;
  try {
    parsed = AutomationSchema.safeParse(JSON.parse(payload));
  } catch {
    return { ok: false, error: "Invalid data." };
  }
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid automation." };
  const d = parsed.data;
  const trigger = d.trigger as Trigger;
  const steps = d.steps as Step[];

  if (trigger.type === "schedule" && trigger.schedule.kind === "interval") {
    const minutes = trigger.schedule.unit === "hours" ? trigger.schedule.every * 60 : trigger.schedule.every;
    if (minutes < MIN_INTERVAL_MINUTES) return { ok: false, error: `Schedules can run at most every ${MIN_INTERVAL_MINUTES} minutes.` };
  }

  // Everything a step references must belong to this user.
  const accountIds = [...new Set(steps.flatMap((st) => (st.type === "post.create" ? st.config.accountIds : [])))];
  if (accountIds.length && (await prisma.socialAccount.count({ where: { id: { in: accountIds }, userId: user.id } })) !== accountIds.length) {
    return { ok: false, error: "One of the selected accounts wasn't found." };
  }
  const connectorIds = [...new Set(steps.flatMap((st) => (st.type === "connector.send" ? [st.config.connectorId] : [])))];
  if (connectorIds.length && (await prisma.connector.count({ where: { id: { in: connectorIds }, userId: user.id, type: { not: "yt_cookies" } } })) !== connectorIds.length) {
    return { ok: false, error: "One of the selected connectors wasn't found." };
  }

  const existing = d.id ? await prisma.automation.findFirst({ where: { id: d.id, userId: user.id } }) : null;
  if (d.id && !existing) return { ok: false, error: "Automation not found." };

  const data = {
    name: d.name,
    enabled: d.enabled,
    trigger: trigger as unknown as Prisma.InputJsonValue,
    steps: steps as unknown as Prisma.InputJsonValue,
    nextRunAt: d.enabled && trigger.type === "schedule" ? nextRunAfter(trigger.schedule, trigger.timezone) : null,
    hookToken: trigger.type === "webhook" ? (existing?.hookToken ?? randomBytes(24).toString("base64url")) : null,
  };
  const saved = existing
    ? await prisma.automation.update({ where: { id: existing.id }, data })
    : await prisma.automation.create({ data: { ...data, userId: user.id } });
  revalidatePath("/dashboard/automations", "layout");
  return { ok: true, id: saved.id };
}

export async function toggleAutomation(formData: FormData) {
  const user = await requireUser();
  const a = await prisma.automation.findFirst({ where: { id: s(formData, "id"), userId: user.id } });
  if (!a) return;
  const enabled = !a.enabled;
  const t = a.trigger as Trigger;
  await prisma.automation.update({
    where: { id: a.id },
    data: { enabled, nextRunAt: enabled && t.type === "schedule" ? nextRunAfter(t.schedule, t.timezone) : null },
  });
  revalidatePath("/dashboard/automations", "layout");
}

export async function deleteAutomation(formData: FormData) {
  const user = await requireUser();
  await prisma.automation.deleteMany({ where: { id: s(formData, "id"), userId: user.id } });
  revalidatePath("/dashboard/automations", "layout");
}

export async function runAutomationNow(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  const a = await prisma.automation.findFirst({ where: { id: s(formData, "id"), userId: user.id } });
  if (!a) return { ok: false, message: "Automation not found." };
  try {
    await startAutomationRun(a.id, "manual", { text: "" });
    revalidatePath("/dashboard/automations", "layout");
    return { ok: true, message: "Started. See Run history for the result." };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}

export async function regenerateHookToken(formData: FormData) {
  const user = await requireUser();
  const a = await prisma.automation.findFirst({ where: { id: s(formData, "id"), userId: user.id } });
  if (!a || (a.trigger as Trigger).type !== "webhook") return;
  await prisma.automation.update({ where: { id: a.id }, data: { hookToken: randomBytes(24).toString("base64url") } });
  revalidatePath(`/dashboard/automations/${a.id}`);
}

// ─── Connectors ──────────────────────────────────────────────────────────

export type ConnectorState = { ok?: boolean; message?: string } | undefined;

export async function saveConnector(_prev: ConnectorState, formData: FormData): Promise<ConnectorState> {
  const user = await requireUser();
  const type = s(formData, "type");
  const name = s(formData, "name").slice(0, 120);
  if (!name) return { ok: false, message: "Give the connector a name." };
  try {
    const fields: Record<string, string> = {};
    for (const [k, v] of formData.entries()) if (k.startsWith("f_")) fields[k.slice(2)] = String(v);
    const { config, hint } = validateConnector(type, fields);
    const count = await prisma.connector.count({ where: { userId: user.id, type: { not: "yt_cookies" } } });
    if (count >= 50) return { ok: false, message: "You can have at most 50 connectors." };
    await prisma.connector.create({ data: { userId: user.id, type, name, configEnc: encryptConfig(config), hint } });
    revalidatePath("/dashboard/automations", "layout");
    return { ok: true, message: `Connector “${name}” added. Use “Send test” to check it.` };
  } catch (e) {
    return { ok: false, message: errorMessage(e) };
  }
}

export async function testConnector(formData: FormData): Promise<{ ok: boolean; message: string }> {
  const user = await requireUser();
  try {
    await sendToConnector(user.id, s(formData, "id"), "✅ Test message from SocialMediaSyncHub automations. If you can read this, the connector works.", {
      test: true,
    });
    revalidatePath("/dashboard/automations/connectors");
    return { ok: true, message: "Test message sent." };
  } catch (e) {
    revalidatePath("/dashboard/automations/connectors");
    return { ok: false, message: errorMessage(e) };
  }
}

export async function deleteConnector(formData: FormData) {
  const user = await requireUser();
  await prisma.connector.deleteMany({ where: { id: s(formData, "id"), userId: user.id } });
  revalidatePath("/dashboard/automations", "layout");
}
