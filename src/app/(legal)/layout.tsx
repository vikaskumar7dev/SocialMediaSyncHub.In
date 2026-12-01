import Link from "next/link";
import { Logo } from "@/components/logo";

export default function LegalLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="flex-1 bg-slate-50">
      <header className="mx-auto max-w-3xl px-6 py-6">
        <Link href="/">
          <Logo />
        </Link>
      </header>
      <article className="mx-auto max-w-3xl space-y-4 px-6 pb-16 text-sm leading-relaxed text-slate-700 [&_h1]:text-2xl [&_h1]:font-semibold [&_h1]:text-slate-900 [&_h2]:pt-4 [&_h2]:text-base [&_h2]:font-semibold [&_h2]:text-slate-900 [&_ul]:list-disc [&_ul]:space-y-1 [&_ul]:pl-5">
        {children}
      </article>
    </div>
  );
}
