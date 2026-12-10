// Automation definitions shared by the builder UI and the server. Keep free of server-only imports.

// ─── Triggers ────────────────────────────────────────────────────────────

export type Schedule =
  { kind: "interval"; every: number; unit: "minutes" | "hours" } | { kind: "daily"; time: string } | { kind: "weekly"; days: number[]; time: string };

export type AutomationEvent = "post.published" | "post.failed";

export type Trigger =
  { type: "schedule"; schedule: Schedule; timezone: string } | { type: "event"; event: AutomationEvent } | { type: "webhook" } | { type: "manual" };

export const EVENTS: { key: AutomationEvent; label: string; vars: string[] }[] = [
  { key: "post.published", label: "A post is published", vars: ["post.message", "post.platform", "post.account", "post.url"] },
  { key: "post.failed", label: "A post fails to publish", vars: ["post.message", "post.platform", "post.account", "post.error"] },
];

export const MIN_INTERVAL_MINUTES = 15;
export const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// ─── Steps ───────────────────────────────────────────────────────────────

export type StepType =
  | "ai.generate"
  | "rss.fetch"
  | "filter"
  | "post.create"
  | "connector.send"
  | "delay"
  | "clips.create"
  | "image.generate"
  | "reel.create"
  | "video.create"
  | "http.request"
  | "list.pick";

export type Step =
  | { id: string; type: "ai.generate"; config: { prompt: string; tone?: string } }
  | { id: string; type: "rss.fetch"; config: { url: string } }
  | { id: string; type: "filter"; config: { value: string; op: "not_empty" | "empty" | "contains" | "not_contains"; compare?: string } }
  | {
      id: string;
      type: "post.create";
      config: {
        accountIds: string[];
        message: string;
        link?: string;
        imageUrl?: string;
        mode: "now" | "draft" | "schedule";
        delayMinutes?: number;
        /** Media IDs from earlier steps, e.g. "{{clip.mediaId}}" or "{{image.mediaId}}". */
        media?: string;
        /** Post a single video as a Reel (Instagram/Facebook). */
        asReel?: boolean;
      };
    }
  | { id: string; type: "connector.send"; config: { connectorId: string; message: string } }
  | { id: string; type: "delay"; config: { minutes: number } }
  | { id: string; type: "clips.create"; config: { url: string; count: number; aspect: "9:16" | "1:1" | "16:9" | "original"; maxSeconds: number } }
  | { id: string; type: "image.generate"; config: { prompt: string; aspect: "1:1" | "4:5" | "9:16" | "16:9" } }
  | { id: string; type: "reel.create"; config: { topic: string; seconds: number } }
  | {
      id: string;
      type: "video.create";
      config: { topic: string; templateId: string; themeId: string; source: "motion" | "stock" | "ai-image"; seconds: number; voice: "default" | "espeak" | "none" };
    }
  | { id: string; type: "http.request"; config: { method: "GET" | "POST"; url: string; body?: string } }
  | { id: string; type: "list.pick"; config: { items: string; mode: "rotate" | "random" } };

export const STEP_TYPES: { type: StepType; label: string; description: string; outputs: string[] }[] = [
  { type: "ai.generate", label: "AI: write text", description: "Write a caption, summary or message with AI.", outputs: ["ai.text"] },
  {
    type: "rss.fetch",
    label: "RSS: newest item",
    description: "Get the newest item from a blog/news feed that wasn't used before. Stops if nothing is new.",
    outputs: ["rss.title", "rss.link", "rss.summary", "rss.image"],
  },
  { type: "filter", label: "Continue only if…", description: "Stop the run unless a condition is true.", outputs: [] },
  {
    type: "post.create",
    label: "Create post",
    description: "Publish now, schedule, or save a draft on your social accounts.",
    outputs: ["post.count", "post.links"],
  },
  {
    type: "connector.send",
    label: "Send to connector",
    description: "Message Slack, Discord, Telegram, Google Chat or a webhook (Zapier, Make, n8n…).",
    outputs: [],
  },
  { type: "delay", label: "Wait", description: "Pause before the next step (minutes, hours or days).", outputs: [] },
  {
    type: "clips.create",
    label: "Create clips",
    description: "Cut the best moments of a video (link from a feed or trigger) into short clips. Waits until they're ready.",
    outputs: ["clip.mediaId", "clip.title", "clip.hook", "clip.ids", "clip.count"],
  },
  { type: "image.generate", label: "AI: image", description: "Generate an image with your image model.", outputs: ["image.mediaId"] },
  {
    type: "reel.create",
    label: "AI: reel",
    description: "Make a finished 9:16 reel (script, images, voiceover, captions). Waits until ready.",
    outputs: ["reel.mediaId", "reel.caption", "reel.title"],
  },
  {
    type: "video.create",
    label: "AI: video (Studio)",
    description: "Make a Video Studio video from a template and theme (motion graphics, stock or AI images, music, captions). Waits until ready.",
    outputs: ["video.mediaId", "video.caption", "video.title"],
  },
  {
    type: "http.request",
    label: "HTTP request",
    description: "Call any API (GET/POST JSON) and use its answer.",
    outputs: ["http.status", "http.text", "http.json"],
  },
  {
    type: "list.pick",
    label: "Pick from a list",
    description: "Take the next (or a random) line from your list: ideas, quotes, products…",
    outputs: ["pick.item", "pick.number"],
  },
];

export const BASE_VARS = ["now.date", "now.time", "now.weekday", "automation.name", "trigger.text"];

// ─── Connectors ──────────────────────────────────────────────────────────

export type ConnectorType = "slack" | "discord" | "telegram" | "google_chat" | "webhook";

export const CONNECTOR_TYPES: {
  type: ConnectorType;
  label: string;
  help: string;
  fields: { key: string; label: string; placeholder: string; secret?: boolean; optional?: boolean }[];
}[] = [
  {
    type: "slack",
    label: "Slack",
    help: "Slack → Apps → Incoming Webhooks → Add to a channel → copy the Webhook URL. Free.",
    fields: [{ key: "url", label: "Webhook URL", placeholder: "https://hooks.slack.com/services/…", secret: true }],
  },
  {
    type: "discord",
    label: "Discord",
    help: "Discord channel → Edit channel → Integrations → Webhooks → New Webhook → Copy URL. Free.",
    fields: [{ key: "url", label: "Webhook URL", placeholder: "https://discord.com/api/webhooks/…", secret: true }],
  },
  {
    type: "telegram",
    label: "Telegram",
    help: "Message @BotFather → /newbot → copy the token. Add the bot to your chat, then use the chat ID (e.g. from @userinfobot). Free.",
    fields: [
      { key: "token", label: "Bot token", placeholder: "123456:ABC-DEF…", secret: true },
      { key: "chatId", label: "Chat ID", placeholder: "-1001234567890 or @channelname" },
    ],
  },
  {
    type: "google_chat",
    label: "Google Chat",
    help: "Google Chat space → Apps & integrations → Webhooks → Add webhook → copy the URL. Free.",
    fields: [{ key: "url", label: "Webhook URL", placeholder: "https://chat.googleapis.com/v1/spaces/…", secret: true }],
  },
  {
    type: "webhook",
    label: "Webhook (Zapier, Make, n8n, IFTTT…)",
    help: "Any https URL that accepts a JSON POST. Optional secret: we sign the body with HMAC-SHA256 in the X-Signature header.",
    fields: [
      { key: "url", label: "URL", placeholder: "https://hooks.zapier.com/hooks/catch/…", secret: true },
      { key: "secret", label: "Signing secret", placeholder: "optional", secret: true, optional: true },
    ],
  },
];

// ─── Templates ───────────────────────────────────────────────────────────

export type AutomationTemplate = { key: string; name: string; description: string; trigger: Trigger; steps: Omit<Step, "id">[] };

export const TEMPLATES: AutomationTemplate[] = [
  {
    key: "rss-to-post",
    name: "Share new blog posts",
    description: "Every hour, take the newest item from an RSS feed, write a caption with AI and post it.",
    trigger: { type: "schedule", schedule: { kind: "interval", every: 1, unit: "hours" }, timezone: "Asia/Kolkata" },
    steps: [
      { type: "rss.fetch", config: { url: "" } },
      {
        type: "ai.generate",
        config: {
          prompt: "Write a short, engaging social post sharing this article.\nTitle: {{rss.title}}\nSummary: {{rss.summary}}\nEnd with 3 relevant hashtags.",
          tone: "friendly",
        },
      },
      { type: "post.create", config: { accountIds: [], message: "{{ai.text}}", link: "{{rss.link}}", mode: "now" } },
    ],
  },
  {
    key: "daily-ai-post",
    name: "Daily AI post",
    description: "Every morning at 9:00, write a post about your topic with AI and publish it.",
    trigger: { type: "schedule", schedule: { kind: "daily", time: "09:00" }, timezone: "Asia/Kolkata" },
    steps: [
      {
        type: "ai.generate",
        config: {
          prompt: "Write one useful tip for today ({{now.weekday}}) for followers of a small business about: YOUR TOPIC. Include 3 hashtags.",
          tone: "friendly",
        },
      },
      { type: "post.create", config: { accountIds: [], message: "{{ai.text}}", mode: "now" } },
    ],
  },
  {
    key: "alert-failed",
    name: "Alert when a post fails",
    description: "Send a message to Slack, Discord or Telegram whenever a post fails to publish.",
    trigger: { type: "event", event: "post.failed" },
    steps: [
      {
        type: "connector.send",
        config: { connectorId: "", message: "⚠️ A post failed on {{post.platform}} ({{post.account}}): {{post.error}}\n\n“{{post.message}}”" },
      },
    ],
  },
  {
    key: "announce-published",
    name: "Announce new posts to your team",
    description: "When a post is published, share the link in a team chat.",
    trigger: { type: "event", event: "post.published" },
    steps: [{ type: "connector.send", config: { connectorId: "", message: "✅ New post on {{post.platform}} ({{post.account}}): {{post.url}}" } }],
  },
  {
    key: "webhook-to-post",
    name: "Post from another app",
    description: "Another app (Zapier, Make, a form…) calls your webhook URL with text; it's posted to your accounts.",
    trigger: { type: "webhook" },
    steps: [{ type: "post.create", config: { accountIds: [], message: "{{trigger.text}}", mode: "now" } }],
  },
];

// ─── Helpers ─────────────────────────────────────────────────────────────

export function describeSchedule(s: Schedule, tz: string) {
  const tzShort = tz.split("/").pop()?.replace(/_/g, " ");
  if (s.kind === "interval") return `Every ${s.every === 1 ? "" : `${s.every} `}${s.every === 1 ? s.unit.slice(0, -1) : s.unit}`;
  if (s.kind === "daily") return `Daily at ${s.time} (${tzShort})`;
  const days = s.days.length === 7 ? "every day" : s.days.map((d) => DAYS[d]).join(", ");
  return `${days} at ${s.time} (${tzShort})`;
}

export function describeTrigger(t: Trigger) {
  if (t.type === "schedule") return describeSchedule(t.schedule, t.timezone);
  if (t.type === "event") return `When ${EVENTS.find((e) => e.key === t.event)?.label.toLowerCase() ?? t.event}`;
  if (t.type === "webhook") return "When the webhook URL is called";
  return "Manually (Run now)";
}

export const stepLabel = (type: StepType) => STEP_TYPES.find((s) => s.type === type)?.label ?? type;
