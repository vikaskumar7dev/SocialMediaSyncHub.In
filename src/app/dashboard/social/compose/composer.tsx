"use client";

import { useActionState, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPost, type HashtagSetDTO } from "@/app/actions/social";
import { Alert, Field, SubmitButton } from "@/components/form";
import { AccountAvatar, PlatformIcon } from "@/components/social";
import {
  YT_CATEGORIES,
  PLATFORM_LIMITS,
  POST_TYPE_LABEL,
  countHashtags,
  validateForPlatform,
  validateSchedule,
  youtubeTitleFor,
  type Issue,
  type Platform,
  type PostOptions,
  type PostType,
} from "@/lib/meta/rules";
import { MediaPicker, type UploadedMedia } from "./media-picker";
import { TextTools } from "./text-tools";
import { AiAssist } from "./ai-assist";
import { AiEnhance } from "./ai-enhance";
import { AiTitleButton } from "./ai-title-button";
import { CollaboratorInput, parseCollaborators } from "./collaborator-input";
import { YouTubePostShortcut } from "./youtube-post-shortcut";

type Account = {
  id: string;
  name: string;
  username: string | null;
  platform: Platform;
  pictureUrl: string | null;
  externalId: string;
};

const PLATFORM_NAME: Record<Platform, string> = {
  FACEBOOK: "Facebook",
  INSTAGRAM: "Instagram",
  THREADS: "Threads",
  YOUTUBE: "YouTube",
  LINKEDIN: "LinkedIn",
};

export type GroupOption = { id: string; name: string; accountIds: string[] };
const label = (a: Account) => (a.platform !== "FACEBOOK" && a.username ? `@${a.username}` : a.name);
const toLocalInput = (d: Date) => {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
};
const SERVER_FIELD_ERRORS = ["message", "link", "imageUrl", "mediaIds", "scheduledAt", "accountIds"];

export function Composer({
  accounts,
  recentMedia,
  hashtagSets: initialSets,
  groups = [],
  initialAt,
  initialMediaIds = [],
  initialMessage = "",
}: {
  accounts: Account[];
  recentMedia: UploadedMedia[];
  hashtagSets: HashtagSetDTO[];
  /** Account groups; clicking one selects its accounts. */
  groups?: GroupOption[];
  /** ISO time from the calendar ("click a slot to schedule"). */
  initialAt?: string;
  /** Pre-attached uploads (e.g. "Create post" from Clips). */
  initialMediaIds?: string[];
  initialMessage?: string;
}) {
  const [state, action] = useActionState(createPost, undefined);
  const f = state?.fields;
  const textRef = useRef<HTMLTextAreaElement>(null);

  const [selected, setSelected] = useState<string[]>(f?.accountIds ? f.accountIds.split(",").filter(Boolean) : accounts.length === 1 ? [accounts[0].id] : []);
  const [postType, setPostType] = useState<PostType>((f?.postType as PostType) ?? "FEED");
  const [message, setMessage] = useState(f?.message ?? initialMessage);
  const [overrides, setOverrides] = useState<Record<Platform, string>>({
    FACEBOOK: f?.message_FACEBOOK ?? "",
    INSTAGRAM: f?.message_INSTAGRAM ?? "",
    THREADS: f?.message_THREADS ?? "",
    YOUTUBE: f?.message_YOUTUBE ?? "",
    LINKEDIN: f?.message_LINKEDIN ?? "",
  });
  const [customize, setCustomize] = useState(Boolean(f?.message_FACEBOOK || f?.message_INSTAGRAM || f?.message_THREADS || f?.message_LINKEDIN));
  const [link, setLink] = useState(f?.link ?? "");
  const [source, setSource] = useState<"upload" | "url">(f?.imageUrl ? "url" : "upload");
  const [media, setMedia] = useState<UploadedMedia[]>(
    (f?.mediaIds ?? initialMediaIds.join(","))
      .split(",")
      .map((id) => recentMedia.find((m) => m.id === id))
      .filter((m): m is UploadedMedia => !!m),
  );
  const [imageUrl, setImageUrl] = useState(f?.imageUrl ?? "");
  const [sets, setSets] = useState(initialSets);

  // Advanced options
  const [showAdvanced, setShowAdvanced] = useState(Boolean(f?.altText || f?.firstComment || f?.collaborators || f?.audioName || f?.ytTitle));
  const [altText, setAltText] = useState(f?.altText ?? "");
  const [firstComment, setFirstComment] = useState(f?.firstComment ?? "");
  const [collaborators, setCollaborators] = useState(f?.collaborators ?? "");
  const [shareToFeed, setShareToFeed] = useState(f?.shareToFeed !== "0");
  const [thumbOffsetSec, setThumbOffsetSec] = useState(f?.thumbOffsetSec ?? "");
  const [audioName, setAudioName] = useState(f?.audioName ?? "");
  // "Also share as a Story" is remembered on this browser, so once on it stays on for every post.
  const savedAutoStory = useSyncExternalStore(
    () => () => undefined,
    () => localStorage.getItem("compose.autoStory") === "1",
    () => false,
  );
  const [autoStoryChoice, setAutoStoryChoice] = useState<boolean | null>(f?.autoStory ? f.autoStory === "1" : null);
  const autoStory = autoStoryChoice ?? savedAutoStory;
  const setAutoStory = (v: boolean) => {
    setAutoStoryChoice(v);
    localStorage.setItem("compose.autoStory", v ? "1" : "0");
  };
  // YouTube
  const [ytTitle, setYtTitle] = useState(f?.ytTitle ?? "");
  const [ytPrivacy, setYtPrivacy] = useState<"public" | "unlisted" | "private">((f?.ytPrivacy as "public" | "unlisted" | "private") ?? "public");
  const [ytMadeForKids, setYtMadeForKids] = useState(f?.ytMadeForKids === "1");
  const [ytTags, setYtTags] = useState(f?.ytTags ?? "");
  const [ytCategoryId, setYtCategoryId] = useState(f?.ytCategoryId ?? "22");

  const prefill = initialAt && !Number.isNaN(Date.parse(initialAt)) ? toLocalInput(new Date(initialAt)) : "";
  const [mode, setMode] = useState<"now" | "schedule" | "draft">((f?.mode as "now" | "schedule" | "draft") ?? (prefill ? "schedule" : "now"));
  const [local, setLocal] = useState(f?.scheduledAt ?? prefill);

  const localDate = local ? new Date(local) : null;
  const scheduledIso = localDate && !Number.isNaN(localDate.getTime()) ? localDate.toISOString() : "";
  const activeMedia = useMemo(() => (source === "upload" ? media : []), [source, media]);
  const activeUrl = source === "url" ? imageUrl.trim() : "";
  const firstMedia = activeMedia[0];
  const hasVideo = activeMedia.some((m) => m.kind === "VIDEO");

  const selectedAccounts = accounts.filter((a) => selected.includes(a.id));
  const platforms = [...new Set(selectedAccounts.map((a) => a.platform))];
  const textFor = (p: Platform) => (customize && overrides[p].trim() ? overrides[p] : message);

  const options: PostOptions = useMemo(
    () => ({
      altText: altText.trim() || undefined,
      firstComment: firstComment.trim() || undefined,
      collaborators: parseCollaborators(collaborators),
      shareToFeed,
      thumbOffsetMs: thumbOffsetSec !== "" ? Math.round(Number(thumbOffsetSec) * 1000) : undefined,
      audioName: audioName.trim() || undefined,
      ytTitle: ytTitle.trim() || undefined,
      ytPrivacy,
      ytMadeForKids,
      ytTags: ytTags
        .split(",")
        .map((t) => t.trim())
        .filter(Boolean),
      ytCategoryId,
      autoStory: autoStory || undefined,
    }),
    [altText, firstComment, collaborators, shareToFeed, thumbOffsetSec, audioName, ytTitle, ytPrivacy, ytMadeForKids, ytTags, ytCategoryId, autoStory],
  );

  // Live per-account validation using the same rules the server enforces.
  const checks = selectedAccounts.map((a) => ({
    account: a,
    issues: validateForPlatform(a.platform, {
      message: textFor(a.platform),
      link: link.trim(),
      imageUrl: activeUrl,
      media: activeMedia,
      postType,
      options,
    }),
  }));

  const skipped = checks.filter((c) => c.issues.some((i) => i.level === "skip")).length;
  const targets = selected.length - skipped;
  const blocking = checks.reduce((n, c) => n + c.issues.filter((i) => i.level === "error").length, 0);
  const scheduleProblem = mode === "schedule" ? (scheduledIso ? validateSchedule(scheduledIso) : "Pick a date and time") : null;
  const nothingToPost = !message.trim() && !Object.values(overrides).some((t) => t.trim()) && !activeMedia.length && !activeUrl && !link.trim();
  const canSubmit = targets > 0 && !nothingToPost && (mode === "draft" || (blocking === 0 && !scheduleProblem));

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));
  const [previewTab, setPreviewTab] = useState<Platform>("FACEBOOK");
  const previewPlatform = platforms.includes(previewTab) ? previewTab : (platforms[0] ?? "FACEBOOK");
  const otherErrors = Object.entries(state?.errors ?? {})
    .filter(([k]) => !SERVER_FIELD_ERRORS.includes(k))
    .flatMap(([, v]) => v ?? []);

  return (
    <form action={action} className="grid gap-4 lg:grid-cols-[1fr_360px]">
      <div className="space-y-5 rounded-xl bg-white p-5 shadow-sm ring-1 ring-slate-200">
        {state?.message && <Alert>{state.message}</Alert>}
        {otherErrors.length > 0 && (
          <Alert>
            <ul className="list-disc space-y-0.5 pl-4">
              {otherErrors.map((p) => (
                <li key={p}>{p}</li>
              ))}
            </ul>
          </Alert>
        )}

        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Format</legend>
          <input type="hidden" name="postType" value={postType} />
          <div className="mt-2 grid grid-cols-3 gap-2 sm:max-w-md">
            {(
              [
                ["FEED", "Post", "Text, link, photo, carousel or video"],
                ["REEL", "Reel", "One vertical video (FB, IG, YT Shorts)"],
                ["STORY", "Story", "One photo/video, 24 hours"],
              ] as const
            ).map(([v, t, d]) => (
              <button
                key={v}
                type="button"
                onClick={() => setPostType(v)}
                aria-pressed={postType === v}
                className={`rounded-lg px-3 py-2 text-left ring-1 transition ${postType === v ? "bg-indigo-50 ring-indigo-400" : "bg-white ring-slate-200 hover:bg-slate-50"}`}
              >
                <span className="block text-sm font-semibold text-slate-900">{t}</span>
                <span className="block text-[11px] leading-tight text-slate-500">{d}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-medium text-slate-700">Publish to</legend>
          {groups.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-slate-500">Groups:</span>
              {groups.map((g) => {
                const ids = g.accountIds.filter((id) => accounts.some((a) => a.id === id));
                const all = ids.length > 0 && ids.every((id) => selected.includes(id));
                return (
                  <button
                    key={g.id}
                    type="button"
                    aria-pressed={all}
                    onClick={() => setSelected((sel) => (all ? sel.filter((x) => !ids.includes(x)) : [...new Set([...sel, ...ids])]))}
                    className={`rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ${all ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"}`}
                    title={`${ids.length} account${ids.length === 1 ? "" : "s"}`}
                  >
                    {g.name} ({ids.length})
                  </button>
                );
              })}
              {selected.length > 0 && (
                <button type="button" onClick={() => setSelected([])} className="text-xs text-slate-500 underline hover:text-slate-800">
                  Clear
                </button>
              )}
            </div>
          )}
          <div className="mt-2 flex flex-wrap gap-2">
            {accounts.map((a) => {
              const on = selected.includes(a.id);
              return (
                <label
                  key={a.id}
                  className={`flex cursor-pointer items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm ring-1 transition ${
                    on ? "bg-indigo-50 text-indigo-800 ring-indigo-300" : "bg-white text-slate-700 ring-slate-200 hover:bg-slate-50"
                  }`}
                >
                  <input type="checkbox" name="accountIds" value={a.id} checked={on} onChange={() => toggle(a.id)} className="sr-only" />
                  <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} size="sm" />
                  {label(a)}
                </label>
              );
            })}
          </div>
          {state?.errors?.accountIds && <p className="mt-1.5 text-xs text-red-600">{state.errors.accountIds[0]}</p>}
          <input type="hidden" name="autoStory" value={autoStory && postType !== "STORY" ? "1" : "0"} />
          {postType !== "STORY" && (
            <label className="mt-2 flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" className="mt-0.5" checked={autoStory} onChange={(e) => setAutoStory(e.target.checked)} />
              <span>
                Also share as a Story{" "}
                <span className="text-xs text-slate-500">
                  (Facebook Pages &amp; Instagram: right after the {postType === "REEL" ? "Reel" : "post"} goes live, its photo or video is posted to Stories.
                  YouTube, LinkedIn and Threads have no Stories; WhatsApp Status can&apos;t be posted by apps.)
                </span>
              </span>
            </label>
          )}
        </fieldset>

        <div className="space-y-1.5">
          <div className="flex justify-between">
            <label htmlFor="f-message" className="text-sm font-medium text-slate-700">
              {postType === "STORY" ? "Text (not shown on Stories)" : "Message"}
            </label>
            <span className="text-xs tabular-nums text-slate-400">
              {message.length.toLocaleString()}
              {platforms.includes("INSTAGRAM") && ` / ${PLATFORM_LIMITS.INSTAGRAM.captionMax.toLocaleString()}`}
              {platforms.includes("INSTAGRAM") && ` · ${countHashtags(message)}/${PLATFORM_LIMITS.INSTAGRAM.hashtagMax} #`}
              {platforms.includes("THREADS") && ` · Threads max ${PLATFORM_LIMITS.THREADS.textMax}`}
              {platforms.includes("LINKEDIN") && ` · LinkedIn max ${PLATFORM_LIMITS.LINKEDIN.textMax.toLocaleString()}`}
            </span>
          </div>
          <TextTools target={textRef} value={message} onChange={setMessage} hashtagSets={sets} onSetsChange={setSets} />
          <AiAssist
            message={message}
            onMessage={setMessage}
            platforms={platforms}
            onPlatformText={(p, text) => {
              setOverrides((o) => ({ ...o, [p]: text }));
              setCustomize(true);
            }}
          />
          <AiEnhance
            message={message}
            overrides={overrides}
            customize={customize}
            platforms={platforms}
            accountIds={selected}
            mediaIds={activeMedia.map((m) => m.id)}
            postType={postType}
            onMessage={setMessage}
            onPlatformText={(p, text) => {
              setOverrides((o) => ({ ...o, [p]: text }));
              setCustomize(true);
            }}
            onYouTube={({ title, tags }) => {
              if (title !== undefined) setYtTitle(title.slice(0, 100));
              if (tags) setYtTags(tags.join(", "));
              setShowAdvanced(true);
            }}
            onSchedule={(iso) => {
              setMode("schedule");
              setLocal(toLocalInput(new Date(iso)));
            }}
          />
          <textarea
            ref={textRef}
            id="f-message"
            name="message"
            rows={7}
            maxLength={PLATFORM_LIMITS.FACEBOOK.textMax}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="What would you like to share?"
            className="block w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 shadow-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20"
          />
          {state?.errors?.message && <p className="text-xs text-red-600">{state.errors.message[0]}</p>}

          {platforms.length > 1 && (
            <label className="flex items-center gap-2 pt-1 text-sm text-slate-700">
              <input type="checkbox" checked={customize} onChange={(e) => setCustomize(e.target.checked)} />
              Customize the text for each platform
            </label>
          )}
          {(["FACEBOOK", "INSTAGRAM", "THREADS", "YOUTUBE", "LINKEDIN"] as const).map((p) =>
            customize && platforms.length > 1 && platforms.includes(p) ? (
              <div key={p} className="space-y-1 rounded-lg bg-slate-50 p-2 ring-1 ring-slate-200">
                <div className="flex items-center justify-between text-xs">
                  <span className="flex items-center gap-1.5 font-medium text-slate-700">
                    <PlatformIcon platform={p} className="h-3.5 w-3.5" /> {PLATFORM_NAME[p]} text
                  </span>
                  <span className="tabular-nums text-slate-400">
                    {overrides[p].length}
                    {p === "INSTAGRAM" && ` / ${PLATFORM_LIMITS.INSTAGRAM.captionMax}`}
                    {p === "THREADS" && ` / ${PLATFORM_LIMITS.THREADS.textMax}`}
                    {p === "YOUTUBE" && ` / ${PLATFORM_LIMITS.YOUTUBE.descriptionMax}`}
                    {p === "LINKEDIN" && ` / ${PLATFORM_LIMITS.LINKEDIN.textMax}`}
                  </span>
                </div>
                <textarea
                  name={`message_${p}`}
                  rows={3}
                  value={overrides[p]}
                  onChange={(e) => setOverrides((o) => ({ ...o, [p]: e.target.value }))}
                  placeholder="Leave empty to use the main message"
                  className="block w-full resize-y rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-sm outline-none focus:border-indigo-500"
                />
              </div>
            ) : (
              <input key={p} type="hidden" name={`message_${p}`} value="" />
            ),
          )}
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-700">
              Media{" "}
              {postType !== "FEED" || platforms.includes("INSTAGRAM") ? (
                <span className="text-red-600">(required{postType === "FEED" ? " for Instagram" : ""})</span>
              ) : (
                <span className="font-normal text-slate-400">(optional)</span>
              )}
            </span>
            <div className="flex rounded-lg bg-slate-100 p-0.5 text-xs">
              {(
                [
                  ["upload", "Upload file"],
                  ["url", "Image URL"],
                ] as const
              ).map(([v, t]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setSource(v)}
                  className={`rounded-md px-2.5 py-1 font-medium ${source === v ? "bg-white text-slate-900 shadow-sm" : "text-slate-500"}`}
                >
                  {t}
                </button>
              ))}
            </div>
          </div>
          {source === "upload" ? (
            <MediaPicker value={media} onChange={setMedia} recent={recentMedia} error={state?.errors?.mediaIds?.[0]} />
          ) : (
            <Field
              label="Public image URL (https)"
              name="imageUrl"
              type="url"
              placeholder="https://…/photo.jpg"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              error={state?.errors?.imageUrl}
            />
          )}
        </div>

        {postType === "FEED" && (
          <Field
            label="Link (optional)"
            name="link"
            type="url"
            placeholder="https://…"
            value={link}
            onChange={(e) => setLink(e.target.value)}
            error={state?.errors?.link}
          />
        )}

        <div className="rounded-lg ring-1 ring-slate-200">
          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className="flex w-full items-center justify-between px-3 py-2 text-sm font-medium text-slate-700"
            aria-expanded={showAdvanced}
          >
            <span>Advanced options</span>
            <span className="text-xs text-slate-400">{showAdvanced ? "Hide" : "Alt text · first comment · collaborators · Reels · YouTube"}</span>
          </button>
          {/* Inputs stay mounted while collapsed so their values are still submitted. */}
          <div className={`space-y-4 border-t border-slate-100 p-3 ${showAdvanced ? "" : "hidden"}`}>
            <div className="space-y-1">
              <label htmlFor="f-alt" className="text-sm font-medium text-slate-700">
                Alt text <span className="font-normal text-slate-400">(describes the image for people using screen readers)</span>
              </label>
              <input
                id="f-alt"
                name="altText"
                value={altText}
                onChange={(e) => setAltText(e.target.value)}
                maxLength={PLATFORM_LIMITS.altTextMax}
                placeholder="e.g. A tray of fresh croissants on a wooden table"
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="f-fc" className="text-sm font-medium text-slate-700">
                First comment <span className="font-normal text-slate-400">(posted right after publishing, e.g. hashtags or a link)</span>
              </label>
              <textarea
                id="f-fc"
                name="firstComment"
                rows={2}
                value={firstComment}
                onChange={(e) => setFirstComment(e.target.value)}
                maxLength={2200}
                className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="f-collab" className="text-sm font-medium text-slate-700">
                Instagram collaborators <span className="font-normal text-slate-400">(up to 3 usernames; they get an invite to co-author)</span>
              </label>
              <CollaboratorInput id="f-collab" value={collaborators} onChange={setCollaborators} max={PLATFORM_LIMITS.collaboratorsMax} />
            </div>
            <fieldset className={`space-y-3 rounded-lg bg-red-50/40 p-3 ring-1 ring-red-100 ${platforms.includes("YOUTUBE") ? "" : "hidden"}`}>
              <legend className="flex items-center gap-1.5 px-1 text-sm font-medium text-slate-700">
                <PlatformIcon platform="YOUTUBE" className="h-4 w-4" /> YouTube
              </legend>
              <div className="space-y-1">
                <div className="flex justify-between">
                  <label htmlFor="f-yt-title" className="text-sm font-medium text-slate-700">
                    Title {postType !== "REEL" && <span className="text-red-600">*</span>}
                  </label>
                  <span className="flex items-center gap-2">
                    <AiTitleButton description={overrides.YOUTUBE || message} onTitle={setYtTitle} />
                    <span className={`text-xs tabular-nums ${ytTitle.length > 100 ? "text-red-600" : "text-slate-400"}`}>{ytTitle.length}/100</span>
                  </span>
                </div>
                <input
                  id="f-yt-title"
                  name="ytTitle"
                  value={ytTitle}
                  onChange={(e) => setYtTitle(e.target.value)}
                  maxLength={100}
                  placeholder={postType === "REEL" ? youtubeTitleFor({ message: textFor("YOUTUBE"), postType }) || "Video title" : "Video title"}
                  className="block w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:border-indigo-500"
                />
                <p className="text-xs text-slate-500">
                  The message above becomes the video description.
                  {postType === "REEL" && " A Reel is uploaded as a YouTube Short; left empty, the title comes from the message's first line with #Shorts."}
                </p>
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="space-y-1">
                  <label htmlFor="f-yt-privacy" className="text-sm font-medium text-slate-700">
                    Visibility
                  </label>
                  <select
                    id="f-yt-privacy"
                    name="ytPrivacy"
                    value={ytPrivacy}
                    onChange={(e) => setYtPrivacy(e.target.value as "public" | "unlisted" | "private")}
                    className="block w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
                  >
                    <option value="public">Public</option>
                    <option value="unlisted">Unlisted</option>
                    <option value="private">Private</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label htmlFor="f-yt-cat" className="text-sm font-medium text-slate-700">
                    Category
                  </label>
                  <select
                    id="f-yt-cat"
                    name="ytCategoryId"
                    value={ytCategoryId}
                    onChange={(e) => setYtCategoryId(e.target.value)}
                    className="block w-full rounded-lg border border-slate-300 px-2 py-2 text-sm"
                  >
                    {YT_CATEGORIES.map(([id, name]) => (
                      <option key={id} value={id}>
                        {name}
                      </option>
                    ))}
                  </select>
                </div>
                <fieldset className="space-y-1">
                  <legend className="text-sm font-medium text-slate-700">Made for kids?</legend>
                  <div className="flex gap-3 pt-1.5 text-sm">
                    <label className="flex items-center gap-1.5">
                      <input type="radio" checked={!ytMadeForKids} onChange={() => setYtMadeForKids(false)} /> No
                    </label>
                    <label className="flex items-center gap-1.5">
                      <input type="radio" checked={ytMadeForKids} onChange={() => setYtMadeForKids(true)} /> Yes
                    </label>
                  </div>
                  <input type="hidden" name="ytMadeForKids" value={ytMadeForKids ? "1" : "0"} />
                </fieldset>
              </div>
              <Field
                label="Tags (comma-separated)"
                name="ytTags"
                value={ytTags}
                onChange={(e) => setYtTags(e.target.value)}
                placeholder="admissions, bba, online degree"
              />
            </fieldset>
            <fieldset className={`space-y-2 rounded-lg bg-slate-50 p-3 ${hasVideo || postType === "REEL" ? "" : "hidden"}`}>
              <legend className="px-1 text-sm font-medium text-slate-700">Reel settings</legend>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={shareToFeed} onChange={(e) => setShareToFeed(e.target.checked)} />
                Also show the Reel in the Instagram profile feed
              </label>
              <input type="hidden" name="shareToFeed" value={shareToFeed ? "1" : "0"} />
              <div className="grid gap-3 sm:grid-cols-2">
                <Field
                  label={`Cover frame (seconds${firstMedia?.duration ? `, 0–${Math.floor(firstMedia.duration)}` : ""})`}
                  name="thumbOffsetSec"
                  type="number"
                  min={0}
                  step={0.1}
                  max={firstMedia?.duration ?? undefined}
                  value={thumbOffsetSec}
                  onChange={(e) => setThumbOffsetSec(e.target.value)}
                  placeholder="0"
                />
                <Field
                  label="Audio name (Instagram)"
                  name="audioName"
                  value={audioName}
                  onChange={(e) => setAudioName(e.target.value)}
                  maxLength={100}
                  placeholder="Original audio"
                />
              </div>
            </fieldset>
          </div>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium text-slate-700">When</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["now", "Publish now"],
                ["schedule", "Schedule"],
                ["draft", "Save as draft"],
              ] as const
            ).map(([v, t]) => (
              <label
                key={v}
                className={`cursor-pointer rounded-lg px-3 py-1.5 text-sm ring-1 ${mode === v ? "bg-indigo-600 text-white ring-indigo-600" : "bg-white text-slate-700 ring-slate-300 hover:bg-slate-50"}`}
              >
                <input type="radio" name="mode" value={v} checked={mode === v} onChange={() => setMode(v)} className="sr-only" />
                {t}
              </label>
            ))}
          </div>
          {mode === "schedule" && (
            <div className="max-w-xs">
              <Field
                label="Publish at (your local time)"
                name="scheduledLocal"
                type="datetime-local"
                value={local}
                onChange={(e) => setLocal(e.target.value)}
                error={state?.errors?.scheduledAt ?? (local && scheduleProblem ? [scheduleProblem] : undefined)}
              />
              <input type="hidden" name="scheduledAt" value={scheduledIso} />
            </div>
          )}
        </fieldset>

        <div className="flex flex-wrap items-center gap-3">
          <div className="sm:w-60">
            {/* Blocked while there are known problems; the server re-checks everything anyway. */}
            <SubmitButton
              disabled={!canSubmit}
              pendingText={mode === "now" ? (hasVideo || activeMedia.length > 1 ? "Uploading media…" : "Publishing…") : "Saving…"}
            >
              {mode === "now"
                ? `Publish ${POST_TYPE_LABEL[postType].toLowerCase()} to ${targets || ""} account${targets === 1 ? "" : "s"}`
                : mode === "schedule"
                  ? `Schedule ${POST_TYPE_LABEL[postType].toLowerCase()}`
                  : "Save draft"}
            </SubmitButton>
          </div>
          {!canSubmit && (
            <p className="text-xs text-slate-500">
              {selected.length === 0
                ? "Choose at least one account."
                : nothingToPost
                  ? "Write something or attach media."
                  : targets === 0
                    ? "None of the selected accounts can receive this post (see Checks)."
                    : blocking
                      ? `Fix ${blocking} problem${blocking > 1 ? "s" : ""} in Checks first.`
                      : scheduleProblem}
            </p>
          )}
        </div>
      </div>

      <aside className="space-y-4">
        <div>
          <p className="text-sm font-medium text-slate-700">Checks</p>
          {checks.length === 0 ? (
            <p className="mt-2 text-xs text-slate-500">Choose accounts to see platform requirements.</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {checks.map(({ account, issues }) => (
                <li key={account.id} className="rounded-lg bg-white p-3 text-xs shadow-sm ring-1 ring-slate-200">
                  <p className="flex items-center gap-2 font-medium text-slate-800">
                    <AccountAvatar name={account.name} pictureUrl={account.pictureUrl} platform={account.platform} size="sm" />
                    {label(account)}
                    {issues.some((i) => i.level === "skip") ? (
                      <span className="ml-auto text-slate-500">Skipped</span>
                    ) : (
                      !issues.some((i) => i.level === "error") && <span className="ml-auto text-emerald-600">✓ Ready</span>
                    )}
                  </p>
                  {issues.length > 0 && <IssueList issues={issues} />}
                  {account.platform === "YOUTUBE" && issues.some((i) => i.level === "skip") && (
                    <YouTubePostShortcut
                      handle={account.username}
                      channelId={account.externalId}
                      text={[textFor("YOUTUBE").trim(), link.trim()].filter(Boolean).join("\n\n")}
                      images={activeMedia.filter((m) => m.kind === "IMAGE").map((m) => ({ url: m.url, name: m.originalName }))}
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <p className="text-sm font-medium text-slate-700">Preview</p>
            {platforms.length > 1 && (
              <div className="flex gap-1">
                {platforms.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setPreviewTab(p)}
                    aria-label={`${PLATFORM_NAME[p]} preview`}
                    className={`rounded p-1 ${previewPlatform === p ? "bg-white shadow-sm ring-1 ring-slate-200" : "opacity-50"}`}
                  >
                    <PlatformIcon platform={p} className="h-4 w-4" />
                  </button>
                ))}
              </div>
            )}
          </div>
          <Preview
            platform={previewPlatform}
            postType={postType}
            account={selectedAccounts.find((a) => a.platform === previewPlatform) ?? null}
            text={textFor(previewPlatform)}
            link={postType === "FEED" ? link : ""}
            media={activeMedia}
            imageUrl={activeUrl}
            firstComment={postType === "STORY" ? "" : firstComment}
          />
        </div>
      </aside>
    </form>
  );
}

function IssueList({ issues }: { issues: Issue[] }) {
  return (
    <ul className="mt-2 space-y-1">
      {issues.map((i) => (
        <li key={i.message} className={i.level === "error" ? "text-red-600" : i.level === "skip" ? "text-slate-500" : "text-amber-700"}>
          {i.level === "error" ? "✕ " : i.level === "skip" ? "– " : "! "}
          {i.message}
        </li>
      ))}
    </ul>
  );
}

function Preview({
  platform,
  postType,
  account,
  text,
  link,
  media,
  imageUrl,
  firstComment,
}: {
  platform: Platform;
  postType: PostType;
  account: Account | null;
  text: string;
  link: string;
  media: UploadedMedia[];
  imageUrl: string;
  firstComment: string;
}) {
  const [first] = media;
  const visual = first ? (
    first.kind === "IMAGE" ? (
      // eslint-disable-next-line @next/next/no-img-element
      <img src={first.url} alt="" className="h-full w-full object-cover" />
    ) : (
      <video src={first.url} muted controls className="h-full w-full bg-black object-cover" />
    )
  ) : imageUrl && /^https:\/\//.test(imageUrl) ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={imageUrl} alt="" className="h-full w-full object-cover" />
  ) : null;

  const name = account ? label(account) : PLATFORM_NAME[platform];

  if (postType !== "FEED") {
    // Vertical 9:16 frame for Reels and Stories.
    return (
      <div className="relative mx-auto mt-2 aspect-[9/16] w-56 overflow-hidden rounded-2xl bg-slate-900 shadow-sm">
        {visual ?? <div className="grid h-full place-items-center text-xs text-slate-400">Add {postType === "REEL" ? "a video" : "a photo or video"}</div>}
        <div className="absolute inset-x-0 top-0 flex items-center gap-2 bg-gradient-to-b from-black/60 to-transparent p-2 text-xs font-medium text-white">
          {account && <AccountAvatar name={account.name} pictureUrl={account.pictureUrl} platform={account.platform} size="sm" />}
          {name}
        </div>
        {postType === "REEL" && text && (
          <p className="absolute inset-x-0 bottom-0 line-clamp-3 bg-gradient-to-t from-black/70 to-transparent p-2 text-[11px] text-white">{text}</p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2 overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <div className="flex items-center gap-2 p-3">
        {account && <AccountAvatar name={account.name} pictureUrl={account.pictureUrl} platform={account.platform} size="sm" />}
        <span className="text-sm font-semibold text-slate-900">{name}</span>
      </div>
      {platform === "FACEBOOK" && text && <p className="whitespace-pre-wrap break-words px-3 pb-2 text-sm text-slate-800">{text}</p>}
      {visual && (
        <div className={`relative ${platform === "INSTAGRAM" ? "aspect-square" : "max-h-80"} overflow-hidden bg-slate-100`}>
          {visual}
          {media.length > 1 && (
            <span className="absolute top-2 right-2 rounded-full bg-black/70 px-2 py-0.5 text-xs font-medium text-white">1/{media.length}</span>
          )}
        </div>
      )}
      {platform === "FACEBOOK" && link && !visual && (
        <div className="mx-3 mb-3 rounded-lg bg-slate-100 px-3 py-2 text-xs text-slate-600">🔗 {link.replace(/^https?:\/\//, "")}</div>
      )}
      {platform !== "FACEBOOK" && (
        <p className="whitespace-pre-wrap break-words p-3 text-sm text-slate-800">
          {platform === "INSTAGRAM" && <span className="mr-1 font-semibold">{account?.username ?? "you"}</span>}
          {text || <span className="text-slate-400">Your text appears here.</span>}
          {link && <span className="mt-1 block truncate text-slate-500">{link}</span>}
        </p>
      )}
      {platform === "FACEBOOK" && !text && !visual && <p className="px-3 pb-3 text-sm text-slate-400">Your post text appears here.</p>}
      {firstComment && (
        <div className="border-t border-slate-100 bg-slate-50 px-3 py-2 text-xs text-slate-600">
          <span className="font-medium">First comment:</span> {firstComment}
        </div>
      )}
    </div>
  );
}
