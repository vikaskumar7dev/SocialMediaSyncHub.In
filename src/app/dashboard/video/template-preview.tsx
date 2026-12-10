import type { VideoTheme } from "@/lib/video/catalog";

/**
 * A live, free style preview of a template: the theme's colours, grade, camera motion, film effects and
 * caption style animated in a tiny 9:16 frame (illustration only: the real video uses AI pictures or footage).
 */

const SAMPLE: Record<string, string[]> = {
  Hindi: ["रात", "के", "बारह", "बजे", "दरवाज़ा", "खुला…"],
  Marathi: ["रात्री", "बारा", "वाजता", "दार", "उघडले…"],
  Hinglish: ["Raat", "ke", "baarah", "baje", "darwaza", "khula…"],
};
const sampleWords = (language?: string) => SAMPLE[language ?? ""] ?? ["At", "midnight", "the", "door", "opened…"];

const GRADE_FILTER: Record<string, string> = {
  none: "none",
  vivid: "saturate(1.5) contrast(1.05)",
  warm: "sepia(0.25) saturate(1.2)",
  cool: "hue-rotate(12deg) saturate(0.85) brightness(0.95)",
  cinematic: "contrast(1.12) saturate(0.9)",
  "teal-orange": "contrast(1.1) saturate(1.2) hue-rotate(-8deg)",
  vintage: "sepia(0.45) contrast(0.92)",
  fade: "contrast(0.85) brightness(1.05) saturate(0.8)",
  pastel: "saturate(0.7) brightness(1.12)",
  mono: "grayscale(1)",
  noir: "grayscale(1) contrast(1.4)",
};

const MOTION_ANIM: Record<string, string> = {
  auto: "tp-zoom 6s ease-in-out infinite alternate",
  "zoom-in": "tp-zoom 6s ease-in-out infinite alternate",
  "zoom-out": "tp-zoomout 6s ease-in-out infinite alternate",
  "pan-left": "tp-panl 6s ease-in-out infinite alternate",
  "pan-right": "tp-panr 6s ease-in-out infinite alternate",
  "pan-up": "tp-panu 6s ease-in-out infinite alternate",
  shake: "tp-shake 0.6s steps(2) infinite",
  pulse: "tp-pulse 0.9s ease-in-out infinite",
  static: "none",
};

const CSS = `
@keyframes tp-zoom{from{transform:scale(1)}to{transform:scale(1.18)}}
@keyframes tp-zoomout{from{transform:scale(1.18)}to{transform:scale(1)}}
@keyframes tp-panl{from{transform:scale(1.15) translateX(6%)}to{transform:scale(1.15) translateX(-6%)}}
@keyframes tp-panr{from{transform:scale(1.15) translateX(-6%)}to{transform:scale(1.15) translateX(6%)}}
@keyframes tp-panu{from{transform:scale(1.15) translateY(6%)}to{transform:scale(1.15) translateY(-6%)}}
@keyframes tp-shake{0%{transform:scale(1.08) translate(1px,-1px)}50%{transform:scale(1.08) translate(-1px,1px)}}
@keyframes tp-pulse{0%,100%{transform:scale(1)}50%{transform:scale(1.05)}}
@keyframes tp-glitch{0%,92%,100%{filter:none;transform:none}94%{filter:hue-rotate(90deg);transform:translateX(2px)}97%{filter:invert(.2);transform:translateX(-2px)}}
@keyframes tp-grain{0%{transform:translate(0,0)}25%{transform:translate(-5%,3%)}50%{transform:translate(4%,-4%)}75%{transform:translate(-3%,-2%)}}
.tp-w{position:absolute;inset:0;display:flex;align-items:flex-end;justify-content:center;opacity:0}
`;

export function TemplatePreview({
  theme,
  language,
  emoji,
  className = "w-16",
}: {
  theme: Pick<
    VideoTheme,
    "bg" | "accent" | "text" | "captionStyle" | "captionPos" | "motion" | "grade" | "grain" | "vignette" | "letterbox" | "glitch" | "glow"
  >;
  language?: string;
  emoji?: string;
  className?: string;
}) {
  const words = sampleWords(language);
  const cycle = words.length * 0.55;
  const per = 100 / words.length;
  const pos = theme.captionPos === "top" ? "top-[16%]" : theme.captionPos === "middle" ? "top-[45%]" : "bottom-[18%]";
  // Each word is on screen for its share of the cycle (keyframe percentages can't use variables).
  const wordKeyframes = `@keyframes tp-word-${words.length}{0%{opacity:1}${(per - 0.5).toFixed(2)}%{opacity:1}${per.toFixed(2)}%{opacity:0}100%{opacity:0}}`;
  const wordStyle = (k: number): React.CSSProperties => ({ animation: `tp-word-${words.length} ${cycle}s linear infinite`, animationDelay: `${k * 0.55}s` });
  const cap = (w: string, k: number) => {
    const base = "text-[7px] font-extrabold leading-none";
    switch (theme.captionStyle) {
      case "pill":
        return <span className={`${base} rounded-[3px] bg-black/75 px-1 py-0.5 text-white`}>{w}</span>;
      case "box":
        return (
          <span className={`${base} rounded-[2px] px-1 py-0.5`} style={{ background: theme.accent, color: "#111" }}>
            {w}
          </span>
        );
      case "pop":
        return (
          <span
            className={`${base} scale-125 text-white`}
            style={{ color: k % 2 ? theme.accent : "#fff", textShadow: "0 1px 0 #000,0 -1px 0 #000,1px 0 0 #000,-1px 0 0 #000" }}
          >
            {w.toUpperCase()}
          </span>
        );
      case "neon":
        return (
          <span className={base} style={{ color: "#fff", textShadow: `0 0 4px ${theme.accent},0 0 8px ${theme.accent}` }}>
            {w}
          </span>
        );
      case "minimal":
        return <span className={`${base} font-semibold text-white/90`}>{w}</span>;
      case "karaoke":
        return (
          <span className={`${base} text-white`} style={{ textShadow: "0 1px 2px #000" }}>
            {words.map((x, i) => (
              <span key={i} style={{ color: i === k ? theme.accent : undefined }}>
                {x}{" "}
              </span>
            ))}
          </span>
        );
      case "none":
        return null;
      default:
        return (
          <span className={`${base} text-white`} style={{ textShadow: "0 1px 0 #000,0 -1px 0 #000,1px 0 0 #000,-1px 0 0 #000" }}>
            {w}
          </span>
        );
    }
  };
  return (
    <div className={`relative aspect-[9/16] shrink-0 overflow-hidden rounded-md bg-black ${className}`} aria-hidden>
      <style>{CSS + wordKeyframes}</style>
      <div className="absolute inset-0" style={{ filter: GRADE_FILTER[theme.grade] ?? "none", animation: theme.glitch ? "tp-glitch 3s infinite" : undefined }}>
        <div className="absolute inset-0" style={{ animation: MOTION_ANIM[theme.motion] ?? MOTION_ANIM.auto }}>
          {/* A tiny stylised "scene": sky, moon, hills and a figure, in the theme's colours. */}
          <svg viewBox="0 0 90 160" className="h-full w-full" preserveAspectRatio="xMidYMid slice">
            <defs>
              <linearGradient id={`tp-sky-${theme.bg.join("")}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor={theme.bg[0]} />
                <stop offset="1" stopColor={theme.bg[1]} />
              </linearGradient>
            </defs>
            <rect width="90" height="160" fill={`url(#tp-sky-${theme.bg.join("")})`} />
            <circle
              cx="66"
              cy="34"
              r="11"
              fill={theme.accent}
              opacity={theme.glow ? 0.95 : 0.8}
              style={theme.glow ? { filter: `drop-shadow(0 0 6px ${theme.accent})` } : undefined}
            />
            <path d="M0 112 Q22 92 45 108 T90 100 V160 H0Z" fill="#000" opacity="0.35" />
            <path d="M0 126 Q30 110 60 124 T90 120 V160 H0Z" fill="#000" opacity="0.55" />
            <g fill="#000" opacity="0.8">
              <circle cx="34" cy="104" r="3.2" />
              <path d="M30 108 h8 l2 16 h-12z" />
            </g>
          </svg>
        </div>
        {emoji && <span className="absolute left-1 top-1 text-[10px]">{emoji}</span>}
      </div>
      {theme.vignette && (
        <div
          className="pointer-events-none absolute inset-0"
          style={{ background: "radial-gradient(ellipse at center, transparent 45%, rgba(0,0,0,.7) 100%)" }}
        />
      )}
      {theme.grain && (
        <svg
          className="pointer-events-none absolute -inset-[10%] h-[120%] w-[120%] opacity-25 mix-blend-overlay"
          style={{ animation: "tp-grain .5s steps(3) infinite" }}
        >
          <filter id="tp-noise">
            <feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" />
          </filter>
          <rect width="100%" height="100%" filter="url(#tp-noise)" />
        </svg>
      )}
      {theme.letterbox && (
        <>
          <div className="absolute inset-x-0 top-0 h-[9%] bg-black" />
          <div className="absolute inset-x-0 bottom-0 h-[9%] bg-black" />
        </>
      )}
      {theme.captionStyle !== "none" && (
        <div className={`absolute inset-x-0 ${pos} h-4`}>
          {theme.captionStyle === "karaoke"
            ? words.map((w, k) => (
                <div key={k} className="tp-w px-0.5 text-center" style={wordStyle(k)}>
                  {cap(w, k)}
                </div>
              ))
            : words.map((w, k) => (
                <div key={k} className="tp-w" style={wordStyle(k)}>
                  {cap(w, k)}
                </div>
              ))}
        </div>
      )}
    </div>
  );
}
