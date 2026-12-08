import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { Analytics } from "@vercel/analytics/next";
import { SpeedInsights } from "@vercel/speed-insights/next";
import "./globals.css";

// Applies the saved dashboard sidebar mode before first paint (read by the sb-collapsed / sb-hidden CSS variants).
// It lives in the root layout's <head>, which never re-mounts on navigation, so React never re-renders the tag
// (a script inside the dashboard layout triggered "Encountered a script tag while rendering React component").
const SIDEBAR_BOOT = `try{var m=localStorage.getItem("smsh:sidebar");document.documentElement.dataset.sidebar=(m==="collapsed"||m==="hidden")?m:"expanded"}catch(e){document.documentElement.dataset.sidebar="expanded"}`;

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: { default: "SocialMediaSyncHub", template: "%s · SocialMediaSyncHub" },
  description: "Manage all your Facebook and Instagram accounts from one portal: publish, schedule, moderate and report.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // suppressHydrationWarning: browser extensions (Grammarly, password managers, translators) add attributes
    // to <html>/<body> before React loads. This only ignores attribute differences on these two tags, not their children.
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script id="sidebar-boot" dangerouslySetInnerHTML={{ __html: SIDEBAR_BOOT }} />
      </head>
      <body className="min-h-full flex flex-col font-sans" suppressHydrationWarning>
        {children}
        <Analytics />
        <SpeedInsights />
      </body>
    </html>
  );
}
