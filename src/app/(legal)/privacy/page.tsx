import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy policy",
  description:
    "How SocialMediaSyncHub collects, uses, stores and deletes your data, including data from Facebook, Instagram, Threads, WhatsApp, YouTube and LinkedIn.",
};

const UPDATED = "2 December 2026";
// Set LEGAL_CONTACT_EMAIL (and optionally LEGAL_ENTITY_NAME / LEGAL_ADDRESS) in the environment.
const CONTACT = process.env.LEGAL_CONTACT_EMAIL?.trim();
const ENTITY = process.env.LEGAL_ENTITY_NAME?.trim() || "SocialMediaSyncHub.in";
const ADDRESS = process.env.LEGAL_ADDRESS?.trim();

const a = "text-indigo-600 underline";

function Contact() {
  return CONTACT ? (
    <a href={`mailto:${CONTACT}`} className={a}>
      {CONTACT}
    </a>
  ) : (
    <Link href="/data-deletion" className={a}>
      our data deletion page
    </Link>
  );
}

export default function PrivacyPage() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p className="text-xs text-slate-500">Last updated: {UPDATED}</p>

      <p>
        This policy explains how {ENTITY} (&quot;SocialMediaSyncHub&quot;, &quot;we&quot;, &quot;us&quot;) handles personal data when you use our website and
        app, which lets you manage your social media accounts in one place: publish and schedule posts, reply to comments and messages, and view analytics for
        Facebook Pages, Instagram professional accounts, Threads, WhatsApp Business, YouTube channels and LinkedIn profiles and Pages.
      </p>
      <p>
        We only use your data to provide the features you choose to use.{" "}
        <strong>We do not sell your data, we do not use it for advertising, and we do not share it with data brokers.</strong>
      </p>

      <h2>1. Information we collect</h2>
      <p>
        <strong>Your SocialMediaSyncHub account.</strong> Your name, email address and password. Passwords are stored only as a one-way hash (bcrypt); we never
        see or store your password in readable form.
      </p>
      <p>
        <strong>Accounts you connect.</strong> When you connect a platform, you sign in on that platform&apos;s own page and choose what to share. We receive
        and store:
      </p>
      <ul>
        <li>
          <strong>Facebook / Instagram / Messenger / WhatsApp (Meta):</strong> your Facebook user ID and name; the Pages, Instagram professional accounts and
          WhatsApp Business accounts you select (IDs, names, usernames, profile pictures, follower counts); and the access tokens that let us act on them.
        </li>
        <li>
          <strong>Threads:</strong> your Threads user ID, username, name, profile picture and an access token.
        </li>
        <li>
          <strong>YouTube (Google):</strong> your Google account ID and email, your channel ID, title, picture and statistics, and OAuth access and refresh
          tokens.
        </li>
        <li>
          <strong>LinkedIn:</strong> your LinkedIn member ID, name, email and profile picture, the company Pages you administer (if you grant access), and an
          access token.
        </li>
      </ul>
      <p>
        <strong>Content you create.</strong> Posts, captions, scheduled times, links, first comments, alt text, hashtag sets, brands and account groups, and
        photos and videos you upload to attach to posts.
      </p>
      <p>
        <strong>Data shown from your accounts.</strong> When you open the inbox, comments, reports or audience pages, we fetch comments, messages, post metrics,
        insights and audience statistics from the platform at that moment to display them. This data is held only briefly in server memory (about one minute) to
        keep pages fast. It is not written to our database, except for the post IDs, links and status of posts you publish through us.
      </p>
      <p>
        <strong>Activity log.</strong> A record of actions taken in your workspace (for example &quot;published post&quot;, &quot;replied to comment&quot;,
        &quot;connected account&quot;) so you can review what happened and troubleshoot errors.
      </p>
      <p>
        <strong>Technical data.</strong> A session cookie to keep you signed in, and the IP address and browser type of each sign-in session for security. We
        use Vercel Analytics and Speed Insights to measure page performance; they don&apos;t use cookies and don&apos;t track you across other websites.
      </p>

      <h2>2. How we use it</h2>
      <ul>
        <li>To publish, schedule, edit and delete posts on the accounts you connect, only when you or a schedule you set asks us to.</li>
        <li>To show and let you reply to, hide or delete comments and messages on those accounts.</li>
        <li>To show reports, insights and audience data for those accounts.</li>
        <li>To run AI writing features when you click them (see section 3).</li>
        <li>To keep the service secure, prevent abuse, fix problems and send essential service emails (such as password resets).</li>
      </ul>
      <p>
        We never post, message or change anything on your accounts without an action from you. We do not use data from your connected accounts to build profiles
        of people, for advertising, or to train AI models.
      </p>

      <h2>3. AI features</h2>
      <p>
        When you click an AI feature (for example &quot;Write post&quot;, &quot;Improve&quot;, &quot;Hashtags&quot; or &quot;Suggest reply&quot;), the text
        needed for that request is sent to Vercel AI Gateway, which forwards it to an AI model provider (such as NVIDIA, Alibaba Cloud or OpenAI) to generate a
        suggestion. For reply suggestions this includes the recent comments or messages in that conversation. This only happens when you click, and the
        suggestion is shown to you to review and edit; nothing is posted or sent automatically. We do not use this content to train models, and we ask our
        providers to process it only to return the result.
      </p>

      <h2>4. Who we share data with</h2>
      <p>We share data only with the services we need to run SocialMediaSyncHub:</p>
      <ul>
        <li>
          <strong>The platforms you connect</strong> (Meta, Google/YouTube, LinkedIn), to carry out the actions you request.
        </li>
        <li>
          <strong>Hosting and storage:</strong> Vercel (app hosting, file storage for uploaded media, analytics) and our database provider.
        </li>
        <li>
          <strong>Networking:</strong> Cloudflare, to deliver signed, expiring media links that Instagram and Threads download when you publish.
        </li>
        <li>
          <strong>AI:</strong> Vercel AI Gateway and the model provider it routes to, only for AI features you use.
        </li>
        <li>
          <strong>Legal reasons:</strong> if required by law, or to protect the rights and safety of our users and service.
        </li>
      </ul>
      <p>These providers process data on our behalf and may not use it for their own purposes.</p>

      <h2>5. Google API Services (YouTube)</h2>
      <p>
        SocialMediaSyncHub&apos;s use and transfer of information received from Google APIs to any other app will adhere to the{" "}
        <a href="https://developers.google.com/terms/api-services-user-data-policy" className={a} target="_blank" rel="noreferrer">
          Google API Services User Data Policy
        </a>
        , including the Limited Use requirements. We use YouTube data only to upload and manage videos, comments and analytics you ask for. By connecting
        YouTube you also agree to the{" "}
        <a href="https://www.youtube.com/t/terms" className={a} target="_blank" rel="noreferrer">
          YouTube Terms of Service
        </a>
        , and Google&apos;s handling of your data is described in the{" "}
        <a href="https://policies.google.com/privacy" className={a} target="_blank" rel="noreferrer">
          Google Privacy Policy
        </a>
        . You can revoke our access at any time at{" "}
        <a href="https://myaccount.google.com/permissions" className={a} target="_blank" rel="noreferrer">
          Google security settings
        </a>
        .
      </p>

      <h2>6. Meta and LinkedIn</h2>
      <p>
        Data from Facebook, Instagram, Threads and WhatsApp is used in line with the{" "}
        <a href="https://developers.facebook.com/terms" className={a} target="_blank" rel="noreferrer">
          Meta Platform Terms
        </a>
        . You can remove our access in Facebook under Settings &amp; privacy → Settings → Business integrations (or Apps and websites), in Instagram under
        Settings → Website permissions → Apps and websites, and in Threads under Settings → Account → Website permissions. LinkedIn data is used in line with
        the{" "}
        <a href="https://www.linkedin.com/legal/l/api-terms-of-use" className={a} target="_blank" rel="noreferrer">
          LinkedIn API Terms of Use
        </a>
        ; you can remove access under LinkedIn Settings → Data privacy → Permitted services.
      </p>

      <h2>7. How we protect your data</h2>
      <ul>
        <li>All connections use HTTPS.</li>
        <li>Platform access tokens are encrypted at rest with AES-256-GCM.</li>
        <li>Every request is checked against your session, and each user can only reach their own accounts and data.</li>
        <li>Uploaded media is stored privately; platforms receive only short-lived signed links when you publish.</li>
      </ul>
      <p>No system is perfectly secure, but we work to protect your data and will notify you as required by law if a breach affects you.</p>

      <h2>8. How long we keep it</h2>
      <ul>
        <li>Your account, posts, media and activity log: until you delete them or your account.</li>
        <li>Access tokens and connected accounts: until you disconnect them, remove our app on the platform, or they expire.</li>
        <li>Data fetched for display (comments, messages, insights): about one minute in memory, never stored.</li>
        <li>Sign-in sessions: until you sign out or the session expires.</li>
        <li>After you ask us to delete your account, we delete your data within 30 days, except where we must keep something by law.</li>
      </ul>

      <h2>9. Your rights and choices</h2>
      <ul>
        <li>
          <strong>Disconnect</strong> any platform in Connections at any time; its tokens and accounts are deleted immediately.
        </li>
        <li>
          <strong>Delete</strong> posts, media and your whole account. See{" "}
          <Link href="/data-deletion" className={a}>
            data deletion
          </Link>
          .
        </li>
        <li>
          <strong>Access or correct</strong> your data: your profile and connected accounts are visible in the app, or contact us for a copy.
        </li>
        <li>
          Depending on where you live (for example under India&apos;s Digital Personal Data Protection Act, 2023 or the EU/UK GDPR), you may also have the right
          to object, restrict processing, withdraw consent and complain to a data protection authority. Contact us and we will respond within 30 days.
        </li>
      </ul>

      <h2>10. Children</h2>
      <p>SocialMediaSyncHub is a business tool and is not intended for anyone under 18. We do not knowingly collect data from children.</p>

      <h2>11. International transfers</h2>
      <p>
        Our providers may process data in countries other than yours, including the United States. Where required, we rely on appropriate safeguards for these
        transfers.
      </p>

      <h2>12. Changes to this policy</h2>
      <p>
        We may update this policy as the service changes. We will change the &quot;Last updated&quot; date above and, for significant changes, tell you in the
        app or by email.
      </p>

      <h2>13. Contact</h2>
      <p>
        Questions or requests about your data: <Contact />.
        {ADDRESS ? (
          <>
            <br />
            {ENTITY}, {ADDRESS}
          </>
        ) : null}
      </p>
    </>
  );
}
