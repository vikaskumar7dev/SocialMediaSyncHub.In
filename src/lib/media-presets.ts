// Media processing presets (run with ffmpeg in a Vercel Sandbox). Shared by the composer UI and the server.

export type MediaPreset = "mp4" | "compress" | "square" | "portrait" | "landscape" | "vertical" | "thumbnail";

export const MEDIA_PRESETS: { key: MediaPreset; label: string; hint: string; kinds: ("IMAGE" | "VIDEO")[] }[] = [
  { key: "mp4", label: "Convert to MP4", hint: "H.264 + AAC, up to 1080p: plays on every platform", kinds: ["VIDEO"] },
  { key: "compress", label: "Compress", hint: "720p, smaller file for faster uploads and size limits", kinds: ["VIDEO"] },
  { key: "square", label: "Crop 1:1", hint: "Square (Instagram, Facebook, LinkedIn)", kinds: ["IMAGE", "VIDEO"] },
  { key: "portrait", label: "Crop 4:5", hint: "Portrait (best for Instagram feed)", kinds: ["IMAGE", "VIDEO"] },
  { key: "landscape", label: "Crop 1.91:1", hint: "Landscape (link-style, Facebook, LinkedIn)", kinds: ["IMAGE", "VIDEO"] },
  { key: "vertical", label: "Crop 9:16", hint: "Vertical (Reels, Stories, Shorts)", kinds: ["IMAGE", "VIDEO"] },
  { key: "thumbnail", label: "Cover image", hint: "Save a still frame from the video as a photo", kinds: ["VIDEO"] },
];

export const isMediaPreset = (v: unknown): v is MediaPreset => MEDIA_PRESETS.some((p) => p.key === v);
