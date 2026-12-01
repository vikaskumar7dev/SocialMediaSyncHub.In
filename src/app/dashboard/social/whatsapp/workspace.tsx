"use client";

import { useMemo, useState } from "react";
import type { Waba } from "@/lib/meta/whatsapp";
import { SendTemplateForm } from "./send-form";

type Status = "ALL" | "APPROVED" | "PENDING" | "REJECTED";
type Panel = "send" | "numbers" | "profile";

const STATUS_DOT: Record<string, string> = {
  APPROVED: "bg-emerald-500",
  PENDING: "bg-amber-400",
  REJECTED: "bg-red-500",
  PAUSED: "bg-slate-400",
  DISABLED: "bg-slate-400",
};
const QUALITY: Record<string, { dot: string; label: string }> = {
  GREEN: { dot: "bg-emerald-500", label: "High" },
  YELLOW: { dot: "bg-amber-400", label: "Medium" },
  RED: { dot: "bg-red-500", label: "Low" },
};
const tier = (t: string | null) => (t ? t.replace("TIER_", "").replace("_", " ").replace("UNLIMITED", "Unlimited") : null);
const words = (s: string) => s.toLowerCase().replace(/_/g, " ");
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const tplKey = (t: { name: string; language: string }) => `${t.name}|${t.language}`;

function WhatsAppMark({ className = "h-4 w-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden className={className}>
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.2-1.2-.1-.1-.3-.2-.5-.3Z" />
    </svg>
  );
}

function Avatar({ waba, size = "h-8 w-8" }: { waba: Waba; size?: string }) {
  return waba.profile?.picture ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={waba.profile.picture} alt="" className={`${size} shrink-0 rounded-full object-cover ring-1 ring-slate-200`} />
  ) : (
    <span className={`${size} grid shrink-0 place-items-center rounded-full bg-emerald-500 text-white`}>
      <WhatsAppMark />
    </span>
  );
}

/**
 * Inbox-style WhatsApp workspace: accounts | templates of the selected account | send / numbers / profile.
 * Columns scroll on their own, so the page keeps a fixed height however many accounts and templates there are.
 */
export function WhatsAppWorkspace({ wabas, canSend, initialAccount }: { wabas: Waba[]; canSend: boolean; initialAccount?: string }) {
  const [accountId, setAccountId] = useState(wabas.some((w) => w.id === initialAccount) ? initialAccount! : wabas[0].id);
  const [accountQ, setAccountQ] = useState("");
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<Status>("ALL");
  const [panel, setPanel] = useState<Panel>("send");
  // Selected template per account (so switching accounts and back keeps your choice).
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState(false);

  const waba = wabas.find((w) => w.id === accountId) ?? wabas[0];
  const sendable = useMemo(() => waba.templates.filter((t) => t.status === "APPROVED" && t.variables === 0), [waba]);
  const selectedKey = picked[waba.id] ?? (sendable[0] ? tplKey(sendable[0]) : waba.templates[0] ? tplKey(waba.templates[0]) : "");
  const selected = waba.templates.find((t) => tplKey(t) === selectedKey) ?? null;
  const selectedSendable = !!selected && sendable.some((t) => tplKey(t) === selectedKey);

  const counts = useMemo(() => {
    const c = { ALL: waba.templates.length, APPROVED: 0, PENDING: 0, REJECTED: 0 } as Record<Status, number>;
    for (const t of waba.templates) if (t.status in c) c[t.status as Status]++;
    return c;
  }, [waba]);
  const list = waba.templates.filter(
    (t) => (status === "ALL" || t.status === status) && (!q || `${t.name} ${t.body} ${t.category}`.toLowerCase().includes(q.toLowerCase())),
  );
  const accounts = wabas.filter((w) => !accountQ || `${w.name} ${w.business} ${w.id}`.toLowerCase().includes(accountQ.toLowerCase()));

  const selectAccount = (id: string) => {
    setAccountId(id);
    setQ("");
    setStatus("ALL");
    // Keep the choice in the URL (no reload), so refresh / sharing the link reopens the same account.
    const url = new URL(window.location.href);
    url.searchParams.set("account", id);
    window.history.replaceState(null, "", url);
  };
  const pick = (key: string) => {
    setPicked((p) => ({ ...p, [waba.id]: key }));
    setPanel("send");
  };

  return (
    <div className="grid overflow-hidden rounded-xl bg-white shadow-sm ring-1 ring-slate-200 lg:h-[calc(100dvh-9.5rem)] lg:min-h-[30rem] lg:grid-cols-[15rem_minmax(0,1fr)_21rem]">
      {/* ── Accounts ── */}
      <nav aria-label="WhatsApp accounts" className="flex min-h-0 flex-col border-b border-slate-200 bg-slate-50/70 lg:border-r lg:border-b-0">
        <div className="space-y-1.5 border-b border-slate-200 p-2">
          <p className="px-1 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">Accounts · {wabas.length}</p>
          {wabas.length > 5 && (
            <input
              type="search"
              value={accountQ}
              onChange={(e) => setAccountQ(e.target.value)}
              placeholder="Find account…"
              aria-label="Find account"
              className="h-7 w-full rounded-md border-0 bg-white px-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-emerald-500"
            />
          )}
        </div>
        <ul className="flex gap-1 overflow-x-auto p-1.5 lg:flex-1 lg:flex-col lg:overflow-y-auto">
          {accounts.map((w) => {
            const approved = w.templates.filter((t) => t.status === "APPROVED").length;
            const active = w.id === waba.id;
            return (
              <li key={w.id} className="shrink-0">
                <button
                  type="button"
                  onClick={() => selectAccount(w.id)}
                  aria-current={active ? "true" : undefined}
                  className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left ${active ? "bg-white shadow-sm ring-1 ring-slate-200" : "hover:bg-white/70"}`}
                >
                  <Avatar waba={w} size="h-7 w-7" />
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[13px] ${active ? "font-semibold text-slate-900" : "font-medium text-slate-700"}`}>{w.name}</span>
                    {/* Meta auto-creates "Test WhatsApp Business Account"s; show the business to tell same-named ones apart. */}
                    {wabas.filter((x) => x.name === w.name).length > 1 && <span className="block truncate text-[11px] text-slate-500">{w.business}</span>}
                    <span className="block truncate text-[11px] text-slate-400">
                      {w.phones.length} number{w.phones.length === 1 ? "" : "s"} · {approved} approved
                    </span>
                  </span>
                  {w.error && <span className="h-2 w-2 shrink-0 rounded-full bg-red-500" title={w.error} />}
                </button>
              </li>
            );
          })}
          {!accounts.length && <li className="p-3 text-center text-xs text-slate-400">No match.</li>}
        </ul>
      </nav>

      {/* ── Templates of the selected account ── */}
      <section aria-label="Message templates" className="flex min-h-0 flex-col border-b border-slate-200 lg:border-r lg:border-b-0">
        <header className="space-y-2 border-b border-slate-100 px-3 py-2">
          <div className="flex items-center gap-2">
            <Avatar waba={waba} />
            <div className="min-w-0 flex-1">
              <h2 className="truncate text-sm font-semibold text-slate-900">{waba.name}</h2>
              <p className="flex items-center gap-1 truncate text-[11px] text-slate-500">
                {waba.business} ·
                <button
                  type="button"
                  title="Copy account ID"
                  onClick={() => navigator.clipboard.writeText(waba.id).then(() => (setCopied(true), setTimeout(() => setCopied(false), 1200)))}
                  className="rounded px-0.5 font-mono hover:bg-slate-100"
                >
                  {copied ? "copied ✓" : waba.id}
                </button>
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search templates…"
              aria-label="Search templates"
              className="h-7 min-w-0 flex-1 rounded-md border-0 bg-slate-50 px-2 text-xs ring-1 ring-slate-200 focus:ring-2 focus:ring-emerald-500"
            />
            <div className="flex rounded-md bg-slate-100 p-0.5 text-[11px]" role="tablist" aria-label="Template status">
              {(["ALL", "APPROVED", "PENDING", "REJECTED"] as Status[]).map((s) => (
                <button
                  key={s}
                  type="button"
                  role="tab"
                  aria-selected={status === s}
                  onClick={() => setStatus(s)}
                  className={`rounded px-1.5 py-0.5 ${status === s ? "bg-white font-medium text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
                >
                  {s === "ALL" ? "All" : cap(words(s))} <span className="tabular-nums text-slate-400">{counts[s]}</span>
                </button>
              ))}
            </div>
          </div>
        </header>

        {waba.error && <p className="mx-3 mt-2 rounded-md bg-red-50 px-2 py-1.5 text-xs text-red-700 ring-1 ring-red-200">{waba.error}</p>}

        {list.length === 0 ? (
          <p className="m-auto p-6 text-center text-xs text-slate-500">
            {waba.templates.length ? "No templates match." : "No templates yet. Create them in WhatsApp Manager."}
          </p>
        ) : (
          <ul className="min-h-0 flex-1 divide-y divide-slate-100 overflow-y-auto">
            {list.map((t) => {
              const key = tplKey(t);
              const active = key === selectedKey;
              const usable = t.status === "APPROVED" && t.variables === 0;
              return (
                <li key={t.id}>
                  <button
                    type="button"
                    onClick={() => pick(key)}
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full items-start gap-2.5 px-3 py-2 text-left ${active ? "bg-emerald-50" : "hover:bg-slate-50"}`}
                  >
                    <span className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${STATUS_DOT[t.status] ?? "bg-slate-300"}`} title={words(t.status)} />
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-x-1.5 text-[13px]">
                        <span className={`${active ? "font-semibold" : "font-medium"} text-slate-900`}>{t.name}</span>
                        <span className="rounded bg-slate-100 px-1 text-[10px] font-medium text-slate-500 uppercase">{t.language}</span>
                        <span className="text-[11px] text-slate-400">{words(t.category)}</span>
                      </span>
                      {t.body && <span className="block truncate text-xs text-slate-500">{t.body}</span>}
                    </span>
                    {!usable && (
                      <span className="shrink-0 text-[11px] text-slate-400">
                        {t.status !== "APPROVED" ? words(t.status) : `${t.variables} var${t.variables > 1 ? "s" : ""}`}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* ── Send / numbers / profile ── */}
      <aside aria-label="Account details" className="flex min-h-0 flex-col">
        <div className="flex gap-1 border-b border-slate-100 p-1.5 text-xs" role="tablist">
          {(
            [
              ["send", "Send"],
              ["numbers", `Numbers · ${waba.phones.length}`],
              ["profile", "Profile"],
            ] as [Panel, string][]
          ).map(([k, label]) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={panel === k}
              onClick={() => setPanel(k)}
              className={`flex-1 rounded-md px-2 py-1 ${panel === k ? "bg-slate-900 font-medium text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {panel === "send" &&
            (!waba.phones.length ? (
              <p className="p-3 text-xs text-slate-500">Add a phone number to this account to send messages.</p>
            ) : !canSend ? (
              <p className="p-3 text-xs text-slate-600">
                Sending needs the <code className="rounded bg-slate-100 px-1">whatsapp_business_messaging</code> permission.{" "}
                <a href="/api/meta/connect?unlock=whatsapp" className="font-medium text-emerald-700 underline">
                  Grant it
                </a>
              </p>
            ) : selected && !selectedSendable ? (
              <div className="space-y-2 p-3 text-xs">
                <p className="text-slate-600">
                  <span className="font-medium text-slate-900">{selected.name}</span> can&apos;t be sent from here:{" "}
                  {selected.status !== "APPROVED"
                    ? `it's ${words(selected.status)} by Meta.`
                    : `it has ${selected.variables} variable${selected.variables > 1 ? "s" : ""} to fill, which isn't supported yet.`}
                </p>
                {selected.body && <p className="rounded-md bg-slate-50 p-2 whitespace-pre-wrap text-slate-700 ring-1 ring-slate-200">{selected.body}</p>}
                {sendable[0] && (
                  <button type="button" onClick={() => pick(tplKey(sendable[0]))} className="font-medium text-emerald-700 hover:underline">
                    Pick an approved template →
                  </button>
                )}
              </div>
            ) : (
              <SendTemplateForm
                key={waba.id}
                wabaId={waba.id}
                phones={waba.phones.map((ph) => ({ id: ph.id, label: `${ph.display}${ph.verifiedName ? ` · ${ph.verifiedName}` : ""}` }))}
                templates={sendable.map((t) => ({ key: tplKey(t), label: `${t.name} (${t.language})`, body: t.body }))}
                template={selectedKey}
                onTemplate={pick}
              />
            ))}

          {panel === "numbers" &&
            (waba.phones.length === 0 ? (
              <p className="p-3 text-xs text-slate-500">No phone numbers on this account.</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {waba.phones.map((ph) => {
                  const ql = QUALITY[ph.quality ?? ""];
                  return (
                    <li key={ph.id} className="space-y-1 px-3 py-2">
                      <p className="text-[13px]">
                        <span className="font-medium text-slate-900 tabular-nums">{ph.display}</span>
                        {ph.verifiedName && <span className="text-slate-500"> · {ph.verifiedName}</span>}
                      </p>
                      <p className="flex flex-wrap gap-1 text-[11px] text-slate-500">
                        <span className="inline-flex items-center gap-1 rounded-full bg-slate-50 px-1.5 py-0.5 ring-1 ring-slate-200">
                          <span className={`h-1.5 w-1.5 rounded-full ${ql?.dot ?? "bg-slate-300"}`} />
                          Quality {ql?.label ?? "—"}
                        </span>
                        {tier(ph.limitTier) && <span className="rounded-full bg-slate-50 px-1.5 py-0.5 ring-1 ring-slate-200">{tier(ph.limitTier)}/day</span>}
                        {ph.nameStatus && <span className="rounded-full bg-slate-50 px-1.5 py-0.5 ring-1 ring-slate-200">Name {words(ph.nameStatus)}</span>}
                      </p>
                    </li>
                  );
                })}
              </ul>
            ))}

          {panel === "profile" &&
            (waba.profile ? (
              <div className="space-y-1.5 p-3 text-xs text-slate-600">
                <div className="flex items-center gap-2 pb-1">
                  <Avatar waba={waba} size="h-10 w-10" />
                  <p className="text-[13px] font-semibold text-slate-900">{waba.phones[0]?.verifiedName ?? waba.name}</p>
                </div>
                {waba.profile.about && <p className="text-[13px] text-slate-800">{waba.profile.about}</p>}
                {waba.profile.description && <p>{waba.profile.description}</p>}
                {waba.profile.email && <p>✉ {waba.profile.email}</p>}
                {waba.profile.websites?.map((u) => (
                  <a key={u} href={u} target="_blank" rel="noreferrer" className="block truncate text-emerald-700 hover:underline">
                    {u}
                  </a>
                ))}
                {waba.profile.vertical && <p className="text-slate-400">Category: {words(waba.profile.vertical)}</p>}
              </div>
            ) : waba.profileError ? (
              <p className="m-3 rounded-md bg-amber-50 p-2.5 text-xs text-amber-900 ring-1 ring-amber-200">{waba.profileError}</p>
            ) : (
              <p className="p-3 text-xs text-slate-500">No profile details.</p>
            ))}
        </div>
      </aside>
    </div>
  );
}
