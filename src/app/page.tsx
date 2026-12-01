import Link from "next/link";
import { Logo } from "@/components/logo";
import { PlatformIcon } from "@/components/social";

const features = [
  ["One portal, every account", "Connect all your Facebook Pages and Instagram professional accounts and switch between them instantly."],
  ["Publish & schedule", "Write once, post to several accounts at the same time, or schedule it for later."],
  ["Moderate conversations", "Read, reply to, hide and delete comments without leaving the dashboard."],
  ["Reports that matter", "Followers, reach and engagement per account, plus a full activity log and CSV export."],
];

export default function Home() {
  return (
    <div className="flex flex-1 flex-col bg-slate-50">
      <header className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-5">
        <Logo className="text-lg" />
        <nav className="flex shrink-0 gap-2 whitespace-nowrap">
          <Link href="/login" className="rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-white">
            Sign in
          </Link>
          <Link href="/register" className="rounded-lg bg-indigo-600 px-3 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500">
            Get started
          </Link>
        </nav>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col items-center px-6 py-16 text-center">
        <div className="flex items-center gap-2 rounded-full bg-white px-3 py-1 text-xs font-medium text-slate-600 ring-1 ring-slate-200">
          <PlatformIcon platform="FACEBOOK" className="h-4 w-4" />
          <PlatformIcon platform="INSTAGRAM" className="h-4 w-4" />
          Facebook &amp; Instagram, managed together
        </div>
        <h1 className="mt-6 max-w-3xl text-4xl font-semibold tracking-tight text-slate-900 sm:text-5xl">Manage all your social media from one portal</h1>
        <p className="mt-4 max-w-xl text-lg text-slate-600">
          SocialMediaSyncHub lets every member connect their own accounts, publish and schedule posts, handle comments and track results — in one place.
        </p>
        <div className="mt-8 flex gap-3">
          <Link href="/register" className="rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500">
            Create your free account
          </Link>
          <Link href="/login" className="rounded-lg bg-white px-5 py-2.5 text-sm font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50">
            Sign in
          </Link>
        </div>

        <div className="mt-16 grid w-full gap-4 text-left sm:grid-cols-2 lg:grid-cols-4">
          {features.map(([t, d]) => (
            <div key={t} className="rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
              <h3 className="text-sm font-semibold text-slate-900">{t}</h3>
              <p className="mt-1.5 text-sm text-slate-600">{d}</p>
            </div>
          ))}
        </div>
      </main>

      <footer className="py-6 text-center text-xs text-slate-500">
        © SocialMediaSyncHub.in ·{" "}
        <Link href="/privacy" className="hover:text-slate-800">
          Privacy
        </Link>{" "}
        ·{" "}
        <Link href="/data-deletion" className="hover:text-slate-800">
          Data deletion
        </Link>
      </footer>
    </div>
  );
}
