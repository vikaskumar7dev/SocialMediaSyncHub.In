// AI providers users can connect with their own API key. Shared by the settings UI and the server.

export type ProviderId =
  | "openai"
  | "anthropic"
  | "google"
  | "groq"
  | "openrouter"
  | "deepseek"
  | "mistral"
  | "xai"
  | "together"
  | "custom"
  | "fal"
  | "elevenlabs"
  | "pexels"
  | "pixabay"
  | "unsplash";
export type AiTask = "writing" | "replies" | "clips";
export type Creativity = "precise" | "balanced" | "creative";

export const AI_PROVIDERS: {
  id: ProviderId;
  label: string;
  /** OpenAI-compatible base URL (for providers called through the OpenAI-compatible client). */
  baseURL?: string;
  keyUrl: string;
  keyHint: string;
  note?: string;
  /** Media connector (video, voice or stock), not a text model provider. */
  media?: boolean;
}[] = [
  { id: "openai", label: "OpenAI", keyUrl: "https://platform.openai.com/api-keys", keyHint: "sk-…" },
  { id: "anthropic", label: "Anthropic (Claude)", keyUrl: "https://console.anthropic.com/settings/keys", keyHint: "sk-ant-…" },
  { id: "google", label: "Google Gemini", keyUrl: "https://aistudio.google.com/apikey", keyHint: "AIza…", note: "Has a free tier." },
  {
    id: "groq",
    label: "Groq",
    baseURL: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    keyHint: "gsk_…",
    note: "Very fast; has a free tier.",
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    baseURL: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/keys",
    keyHint: "sk-or-…",
    note: "Hundreds of models with one key, including free ones.",
  },
  { id: "deepseek", label: "DeepSeek", baseURL: "https://api.deepseek.com/v1", keyUrl: "https://platform.deepseek.com/api_keys", keyHint: "sk-…" },
  { id: "mistral", label: "Mistral", baseURL: "https://api.mistral.ai/v1", keyUrl: "https://console.mistral.ai/api-keys", keyHint: "…" },
  { id: "xai", label: "xAI (Grok)", baseURL: "https://api.x.ai/v1", keyUrl: "https://console.x.ai", keyHint: "xai-…" },
  { id: "together", label: "Together AI", baseURL: "https://api.together.xyz/v1", keyUrl: "https://api.together.ai/settings/api-keys", keyHint: "…" },
  {
    id: "custom",
    label: "Other (OpenAI-compatible)",
    keyUrl: "",
    keyHint: "…",
    note: "Any provider with an OpenAI-compatible /v1 API (e.g. Fireworks, Perplexity, a hosted Ollama).",
  },
  {
    id: "fal",
    label: "fal.ai (video & image models)",
    keyUrl: "https://fal.ai/dashboard/keys",
    keyHint: "key-id:secret",
    note: "Video models: Kling, Wan, LTX, Hailuo, Veo… Used by Video Studio.",
    media: true,
  },
  {
    id: "elevenlabs",
    label: "ElevenLabs (voices & sound effects)",
    keyUrl: "https://elevenlabs.io/app/settings/api-keys",
    keyHint: "sk_…",
    note: "Natural voiceovers and AI sound effects. Has a free tier.",
    media: true,
  },
  {
    id: "pexels",
    label: "Pexels (free stock video)",
    keyUrl: "https://www.pexels.com/api/new/",
    keyHint: "…",
    note: "Free stock footage and photos for Video Studio.",
    media: true,
  },
  {
    id: "pixabay",
    label: "Pixabay (free stock video)",
    keyUrl: "https://pixabay.com/api/docs/",
    keyHint: "…",
    note: "Free stock footage, photos and drawn illustrations (great for cartoon stories).",
    media: true,
  },
  {
    id: "unsplash",
    label: "Unsplash (free stock photos)",
    keyUrl: "https://unsplash.com/oauth/applications",
    keyHint: "Access Key",
    note: "High-quality free photos. Openverse (openly licensed images) is always used too and needs no key.",
    media: true,
  },
];

export const TASKS: { id: AiTask; label: string; help: string }[] = [
  { id: "writing", label: "Writing", help: "Composer AI assist, YouTube titles, automation “AI: write text” steps." },
  { id: "replies", label: "Replies", help: "Suggested replies to comments and messages in the Inbox." },
  { id: "clips", label: "Clip finding", help: "Choosing the best moments of a video in Clips. A stronger model gives better clips." },
];

export const CREATIVITY: { id: Creativity; label: string; temperature: number }[] = [
  { id: "precise", label: "Precise", temperature: 0.3 },
  { id: "balanced", label: "Balanced", temperature: 0.7 },
  { id: "creative", label: "Creative", temperature: 1.0 },
];

/** Built-in models through Vercel AI Gateway that work on the free tier (no key needed). */
export const BUILTIN_MODELS: { id: string; label: string }[] = [
  { id: "nvidia/nemotron-3.5-lightning-free", label: "Nemotron 3.5 Lightning (fast, default)" },
  { id: "alibaba/qwen3.7-flash", label: "Qwen 3.7 Flash" },
  { id: "openai/gpt-oss-120b", label: "GPT-OSS 120B (OpenAI open-weights)" },
  { id: "alibaba/qwen3.6-plus", label: "Qwen 3.6 Plus" },
  { id: "reflection/beam-contributor", label: "Beam Contributor" },
];

export const providerLabel = (id: string) => AI_PROVIDERS.find((p) => p.id === id)?.label ?? id;

/** Human label for a model reference ("builtin", "gateway:<m>", "key:<keyId>:<m>"). */
export function describeModelRef(ref: string | null | undefined, keys: { id: string; name: string }[] = []) {
  if (!ref || ref === "builtin") return "Built-in (free)";
  if (ref.startsWith("gateway:")) return `${BUILTIN_MODELS.find((m) => m.id === ref.slice(8))?.label ?? ref.slice(8)} (built-in)`;
  const [, keyId, ...rest] = ref.split(":");
  return `${rest.join(":")} · ${keys.find((k) => k.id === keyId)?.name ?? "removed key"}`;
}

// ─── Model kinds (one provider list holds text, image and voice models) ───

const NOT_TEXT = /embed|whisper|tts|dall-e|moderation|image|imagen|audio|realtime|transcribe|speech|rerank|guard|veo|lyria|native-audio|sora|^fal-ai\/|^eleven_|-stock$/i;
export const isTextModel = (id: string) => !NOT_TEXT.test(id);
/** Image generation: OpenAI gpt-image / dall-e, Gemini "…-image" models. */
export const isImageModel = (provider: string, id: string) =>
  (provider === "openai" && /^(gpt-image|dall-e)/.test(id)) || (provider === "google" && /image/.test(id) && !/imagen-?[0-2]\b/.test(id));
/** Text-to-speech: OpenAI tts-1 / gpt-4o-mini-tts, Gemini "…-tts" models. */
export const isVoiceModel = (provider: string, id: string) =>
  (provider === "openai" && /(^tts-1|-tts)/.test(id)) ||
  (provider === "google" && /-tts/.test(id)) ||
  (provider === "elevenlabs" && /^eleven_(multilingual|flash|turbo|v3)/.test(id));

export const OPENAI_VOICES = ["alloy", "ash", "ballad", "coral", "echo", "fable", "nova", "onyx", "sage", "shimmer", "verse"];
export const GEMINI_VOICES = ["Kore", "Puck", "Charon", "Fenrir", "Aoede", "Leda", "Orus", "Zephyr"];
