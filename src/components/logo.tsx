export function LogoMark({ className = "h-8 w-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="#4F46E5" />
      <path d="M10 12.5a6.5 6.5 0 0 1 11.3-2.2M22 19.5a6.5 6.5 0 0 1-11.3 2.2" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      <path d="M21.8 6.8v3.8H18M10.2 25.2v-3.8H14" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`flex items-center gap-2 font-semibold text-slate-900 ${className}`}>
      <LogoMark className="h-7 w-7 shrink-0" />
      <span>
        SocialMediaSync<span className="text-indigo-600">Hub</span>
      </span>
    </span>
  );
}
