import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy" };

// Template text: have it reviewed before going live.
export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p>
        SocialMediaSyncHub (&quot;we&quot;) helps you manage your Facebook Pages and Instagram professional accounts from one portal. This policy explains what
        we collect and why.
      </p>
      <h2>What we collect</h2>
      <ul>
        <li>Your account details: name, email address and a hashed password.</li>
        <li>
          When you connect Facebook: your Facebook user ID and name, the list of Pages and linked Instagram accounts you choose to share, and access tokens that
          let us act on them. Tokens are encrypted at rest.
        </li>
        <li>Posts you create or schedule through the platform, and a log of actions you take.</li>
        <li>Engagement data (comments, reactions, insights) is fetched from Meta when you view it and is not stored.</li>
      </ul>
      <h2>How we use it</h2>
      <p>Only to provide the features you use: publishing, scheduling, comment moderation and reporting. We do not sell your data.</p>
      <h2>Your choices</h2>
      <ul>
        <li>Disconnect Facebook at any time from Social → Accounts. This removes your stored tokens and accounts.</li>
        <li>Removing the app from your Facebook settings also revokes our access.</li>
        <li>
          To delete everything, see{" "}
          <a href="/data-deletion" className="text-indigo-600 underline">
            data deletion
          </a>
          .
        </li>
      </ul>
    </>
  );
}
