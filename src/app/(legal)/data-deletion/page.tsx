import { Suspense } from "react";
import type { Metadata } from "next";
import { DeletionCode } from "./deletion-code";

export const metadata: Metadata = { title: "Data deletion" };

export default function DataDeletionPage() {
  return (
    <>
      <h1>Delete your data</h1>
      <Suspense>
        <DeletionCode />
      </Suspense>
      <p>You can remove the data SocialMediaSyncHub holds about your Facebook and Instagram accounts in any of these ways:</p>
      <ul>
        <li>
          <strong>In SocialMediaSyncHub:</strong> go to Social → Accounts and click <em>Disconnect</em>. Your access tokens, connected accounts and their post
          history are deleted immediately.
        </li>
        <li>
          <strong>On Facebook:</strong> Settings &amp; privacy → Settings → Business integrations (or Apps and websites) → remove SocialMediaSyncHub.In. Meta
          notifies us and we delete the associated data automatically.
        </li>
        <li>
          <strong>Your whole account:</strong> contact support from the email you registered with and we&apos;ll delete it within 30 days.
        </li>
      </ul>
    </>
  );
}
