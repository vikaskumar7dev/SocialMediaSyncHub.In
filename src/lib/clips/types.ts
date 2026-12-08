// Clipping definitions shared by the UI and the server.

export type ClipAspect = "9:16" | "1:1" | "16:9" | "original";

export type ClipOptions = {
  count: number;
  minSeconds: number;
  maxSeconds: number;
  aspect: ClipAspect;
  captions: boolean;
  /** Optional guidance for the AI, e.g. "funny moments" or "product tips". */
  focus?: string;
  /** For live-stream links: how many minutes to record (1–30). */
  liveMinutes?: number;
};

export type ClipSegment = { start: number; end: number; text: string };

export type Clip = {
  start: number;
  end: number;
  title: string;
  hook: string;
  reason: string;
  score: number;
  mediaId?: string;
  error?: string;
};

export type ClipStatus = "QUEUED" | "DOWNLOADING" | "TRANSCRIBING" | "ANALYZING" | "CUTTING" | "DONE" | "FAILED";

export const CLIP_STAGES: { status: ClipStatus; label: string }[] = [
  { status: "DOWNLOADING", label: "Get video" },
  { status: "TRANSCRIBING", label: "Transcribe" },
  { status: "ANALYZING", label: "Find best moments" },
  { status: "CUTTING", label: "Cut clips" },
  { status: "DONE", label: "Done" },
];

export const ASPECTS: { id: ClipAspect; label: string; hint: string }[] = [
  { id: "9:16", label: "9:16 vertical", hint: "Reels, Shorts, TikTok, Stories" },
  { id: "1:1", label: "1:1 square", hint: "Feed posts" },
  { id: "16:9", label: "16:9 landscape", hint: "YouTube, LinkedIn" },
  { id: "original", label: "Original", hint: "Keep the source framing" },
];

export const DEFAULT_CLIP_OPTIONS: ClipOptions = { count: 5, minSeconds: 20, maxSeconds: 60, aspect: "9:16", captions: true };

export const MAX_SOURCE_MINUTES = 90;

export const fmtTime = (s: number) => {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
};
