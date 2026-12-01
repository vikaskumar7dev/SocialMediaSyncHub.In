# SocialMediaSyncHub

Manage all your Facebook Pages and Instagram professional accounts from one portal. Every member connects their own accounts; nobody else can see or act on them.

Next.js 16 (App Router, Cache Components) · Prisma 7 on MariaDB · Meta Graph API v27.0.

## Stack

- **Next.js 16.4** (App Router, Server Actions, `proxy.ts`, Cache Components)
- **Prisma 7.10** with `@prisma/adapter-mariadb` (driver adapter)
- **MariaDB 12** (local)
- **Tailwind CSS 4**, **zod** for validation, **bcryptjs** for password hashing

## Setup

```bash
npm install                 # also runs `prisma generate`
cp .env.example .env        # then fill in DATABASE_URL
npm run db:migrate          # create tables
npm run db:seed             # optional: demo admin (admin@example.com / Admin@12345)
npm run dev                 # https://localhost:3100 (local HTTPS via mkcert; first run asks Windows to trust a local certificate)
```

`.env`:

```
DATABASE_URL="mysql://root:<password>@127.0.0.1:3306/nextjs_platform_db"   # URL-encode special chars (@ -> %40)
APP_URL="https://localhost:3100"
META_APP_ID="..."
META_APP_SECRET="..."
META_GRAPH_VERSION="v27.0"
TOKEN_ENCRYPTION_KEY="..."   # 32 random bytes, base64
CRON_SECRET="..."
SCHEDULER_ENABLED="true"
# META_SCOPES="a,b,c"        # optional override of requested permissions
```

## Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js |
| `npm run db:migrate` | `prisma migrate dev` — create/apply migrations |
| `npm run db:deploy` | `prisma migrate deploy` — apply migrations in production |
| `npm run db:seed` | Seed the demo admin |
| `npm run db:studio` | Prisma Studio |

## Auth module

- **Register / Login / Logout** with server actions and zod validation (`src/app/actions/auth.ts`).
- **Database sessions**: a random 256-bit token in an `httpOnly`, `sameSite=lax` cookie (`secure` in production); only its SHA-256 hash is stored in the `Session` table. 7-day expiry.
- **Forgot / reset password**: single-use, hashed tokens valid for 1 hour. Resetting signs out every device.
  No email provider is wired up yet — the link is logged to the server console and shown on screen in development. Hook up email in `forgotPassword()`.
- **Change password** keeps the current device signed in and revokes the others.
- **Session management**: list active devices, revoke one or all others.
- **Roles**: `USER` and `ADMIN`. The first account registered becomes `ADMIN`.
- **Protection in layers**:
  - `src/proxy.ts` — fast optimistic redirect based on cookie presence.
  - `src/lib/dal.ts` — Data Access Layer (`requireUser`, `requireAdmin`) that verifies the session against the DB. Every page and server action that touches user data calls it.
  - `src/app/auth/signout/route.ts` — clears stale/invalid cookies.

## Structure

```
prisma/
  schema.prisma          User, Session, PasswordResetToken
  seed.ts
src/
  proxy.ts               route protection (Next 16's replacement for middleware)
  lib/
    db.ts                Prisma client (MariaDB adapter)
    session.ts           create / read / delete sessions
    dal.ts               getCurrentUser, requireUser, requireAdmin
    definitions.ts       zod schemas
  app/
    actions/             auth + account server actions
    (auth)/              login, register, forgot-password, reset-password
    dashboard/           overview, profile, users (admin)
    auth/signout/        cookie-clearing route handler
```

## Social media module (Meta)

| Page | What it does |
| --- | --- |
| `/dashboard` | Overview: accounts, followers, upcoming posts, recent activity |
| `/dashboard/social` | Connect Facebook (imports Pages + linked Instagram accounts), sync, remove, disconnect |
| `/dashboard/social/compose` | Write once, publish to several accounts now, schedule, or save a draft |
| `/dashboard/social/posts` | All posts by status; publish now / retry, cancel, delete (also from Facebook) |
| `/dashboard/social/calendar` | Month / week / day calendar in the viewer's time zone. Click any future day or hour to open the composer pre-set to that time; drag scheduled posts/drafts to reschedule (drafts are validated first) |
| `/dashboard/social/inbox` | Messenger + Instagram DMs (unlock with `pages_messaging`, `instagram_manage_messages`); replies within Meta's 24-hour window |
| `/dashboard/social/whatsapp` | WhatsApp Business: numbers, quality rating, limits, templates, business profile, send approved templates (unlock with `whatsapp_business_*`) |
| `/dashboard/social/meta` | Meta account: profile, token health and 90-day data-access expiry, permissions (granted/declined), Pages & roles, Business portfolios, feature matrix |
| `/dashboard/social/accounts/[id]` | Account insights (7/28/90 days), engagement, recent posts |
| `/dashboard/social/accounts/[id]/audience` | Best time to post (heatmap from your own posts, viewer's time zone) + Instagram follower demographics (100+ followers) |
| `/dashboard/social/accounts/[id]/tagged` | Instagram posts by others that tag the account |
| `/dashboard/social/accounts/[id]/posts/[postId]` | Post report: reach, views, interactions, engagement rate, reactions by type, all insights, print/PDF; edit Facebook post text; turn Instagram comments on/off; comments moderation; delete |
| `/dashboard/social/reports` | Cross-account report + publishing stats, CSV export |
| `/dashboard/social/activity` | Audit log of every action (with errors) |

How it works:

- **OAuth**: `/api/meta/connect` → Facebook Login → `/api/meta/callback` (CSRF `state` cookie bound to the user). The short-lived token is exchanged for a long-lived one; Page tokens derived from it don't expire.
- **Isolation**: every `MetaConnection`, `SocialAccount`, `Post` and `ActivityLog` row has a `userId`; every query and action is scoped to the signed-in user.
- **Security**: tokens are AES-256-GCM encrypted at rest (`TOKEN_ENCRYPTION_KEY`); every Graph call sends `appsecret_proof`.
- **Expired/revoked tokens** (error 190) flag the account as `EXPIRED` and the UI asks the user to reconnect.
- **Scheduling**: posts are stored with `scheduledAt`; `src/instrumentation.ts` calls `/api/cron/publish` every minute. On multi-instance hosting set `SCHEDULER_ENABLED=false` and call `GET /api/cron/publish` with `Authorization: Bearer $CRON_SECRET` from an external cron.
- **Media uploads** (`POST /api/media`): JPEG/PNG/GIF up to 8 MB (200–8000 px), MP4/MOV up to 200 MB, 2 GB per user. The real type is detected from the file bytes; image size and video duration/frame size are read server-side. Files are stored in `storage/uploads/<userId>/` (or `MEDIA_DIR`) and served only to their owner. Files attached to draft/scheduled/failed posts can't be deleted.
- **Carousels**: 2–10 photos per post (`PostMedia` keeps the order). Facebook: photos uploaded unpublished, then attached to one feed post. Instagram: one child container per photo + a `CAROUSEL` container. Videos must be posted on their own.
- **Publishing uploads**: Facebook photos/videos are uploaded directly. Instagram photos are staged as a temporary unpublished Page photo (Instagram only accepts public URLs) and deleted after publishing; Instagram videos go up as Reels via resumable upload.
- **Validation** (`src/lib/meta/rules.ts`, shared by the composer and the server): caption length, ≤30 hashtags and ≤20 mentions on Instagram, Instagram image aspect ratio 4:5–1.91:1, no GIFs on Instagram, Reels 3 s–15 min, schedule between 1 minute and 6 months ahead, https image URLs, duplicate-submit protection, inactive accounts blocked.
- **Deleted-outside-the-app detection**: published posts are re-checked every 10 minutes (and on *Sync* / *Check posts*). Posts deleted in the Facebook/Instagram app are marked `REMOVED` ("Deleted on platform") with an explanation, logged as an error, and flagged on the dashboard. Because Meta returns an ambiguous `#10` error for deleted Page posts, a post is only marked removed after confirming the token can still read that account.
- The Instagram API can't delete media.
- **Insights**: Meta renames metrics often, so each metric is requested separately; unsupported ones are listed as unavailable instead of breaking the report.

### Composer options

Post / Reel / Story format; per-platform captions (Facebook, Instagram, Threads); Unicode bold/italic/monospace, bullets, dividers, emoji; saved hashtag sets; alt text; automatic first comment; Instagram collaborators (≤3); Reel cover frame, audio name and "share to feed"; live per-account checks and per-platform preview.

### Optional Meta products

- **Unlock** buttons request extra permissions only when clicked (`/api/meta/connect?unlock=inbox|whatsapp`), so the normal login never breaks if your Meta app lacks a product.
- **Threads** uses its own login: add the "Access the Threads API" use case, set `THREADS_APP_ID` / `THREADS_APP_SECRET`, and add `<APP_URL>/api/threads/callback` as a redirect URL (Threads may require an HTTPS URL; use a tunnel for local testing). Threads tokens (60 days) are refreshed automatically.

### Brands, groups and the sidebar

- **Brands** (`/dashboard/social/brands`): one per client/business. Assign each account to a brand. The **brand switcher** at the top of the sidebar filters every module (dashboard, accounts, compose, posts, calendar, reports, activity, inbox). Stored per browser in a cookie.
- **Account groups**: named sets of accounts (optionally tied to a brand). In Create post, a group button selects all its accounts in one click.
- The sidebar is grouped into collapsible sections (Publish, Engage, Analyze, Accounts, Settings); collapsed state is remembered.

### More platforms (`/dashboard/social/connections`)

| Platform | How it connects | Notes |
| --- | --- | --- |
| Facebook Pages + linked Instagram | Facebook Login | Pages don't need to be in Business Suite. Personal profiles can't be posted to (Meta API limit). |
| Instagram without a Page | Instagram Login (`INSTAGRAM_APP_ID/SECRET`) | Tokens starting with `IG` are routed to graph.instagram.com automatically. Media goes by signed public link. |
| Threads | Threads login (`THREADS_APP_ID/SECRET`) | Callback: `<PUBLIC_BASE_URL>/api/threads/callback`. Videos supported via signed public link. |
| YouTube | Google OAuth (`GOOGLE_CLIENT_ID/SECRET`) | Redirect URI: `<APP_URL>/api/google/callback`. Resumable uploads (no public link needed), Shorts, comments + moderation, YouTube Analytics. Uploads cost 1,600 quota units (default 10,000/day ≈ 6 uploads). |
| WhatsApp | Unlock on Facebook Login | Needs a WhatsApp Business Account. Incoming messages need a webhook (not built yet). |

**PUBLIC_BASE_URL** is the public https address Meta can reach (your production domain, or a temporary tunnel in development). It is used for the Instagram Login/Threads callbacks and for **signed, expiring media links** (`/api/public/media/…`). Through a tunnel, only those callbacks and signed links are reachable; every other path returns 404.

### Unified inbox

`/dashboard/social/inbox` — Business-Suite-style tabs: All, Messenger, Instagram DMs, Facebook/Instagram/YouTube comments, Threads replies, WhatsApp. Collected live from every account in the selected brand (cached 60 s; "Refresh" reloads). Reply to messages (24-hour window) and reply/hide/delete comments in place.

### Meta App Dashboard setup

1. Facebook Login → Settings → Valid OAuth Redirect URIs: `https://localhost:3100/api/meta/callback` (plus your production URL).
2. App settings → Basic: Privacy Policy URL `/privacy`, Data deletion request URL `/api/meta/data-deletion`. Facebook Login → Deauthorize callback: `/api/meta/deauthorize`.
3. In Development mode only app admins/developers/testers can connect. For everyone else, get the permissions approved in App Review and switch to Live (production needs HTTPS).

## Notes on Cache Components

`cacheComponents` is on, so anything that reads the session lives inside a `<Suspense>` boundary; the rest of each page is prerendered as a static shell.
