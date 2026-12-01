"use client";

import { useActionState } from "react";
import { sendWhatsAppTemplate } from "@/app/actions/social";
import { SubmitButton } from "@/components/form";

const input = "block h-8 w-full rounded-md border-0 bg-white px-2 text-[13px] text-slate-900 ring-1 ring-slate-300 focus:ring-2 focus:ring-emerald-500";

/** Compact send panel; the selected template is controlled by the workspace ("Use" on a template row). */
export function SendTemplateForm({
  wabaId,
  phones,
  templates,
  template,
  onTemplate,
}: {
  wabaId: string;
  phones: { id: string; label: string }[];
  templates: { key: string; label: string; body: string }[];
  template: string;
  onTemplate: (key: string) => void;
}) {
  const [state, action] = useActionState(sendWhatsAppTemplate, undefined);
  const body = templates.find((t) => t.key === template)?.body;

  if (!templates.length) {
    return (
      <p className="px-3 py-3 text-xs text-slate-500">
        No approved templates without variables yet. Create one in WhatsApp Manager; once Meta approves it, it shows up here.
      </p>
    );
  }

  return (
    <form
      action={action}
      onSubmit={(e) => {
        const to = (e.currentTarget.elements.namedItem("to") as HTMLInputElement).value;
        if (!window.confirm(`Send the WhatsApp template "${template.split("|")[0]}" to +${to.replace(/\D/g, "")}? They receive it immediately.`)) e.preventDefault();
      }}
      className="space-y-2 px-3 py-2.5"
    >
      {state?.message && (
        <p className={`rounded-md px-2 py-1.5 text-xs ring-1 ${state.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200"}`}>
          {state.message}
        </p>
      )}
      <input type="hidden" name="wabaId" value={wabaId} />

      <label className="block space-y-0.5">
        <span className="text-[11px] font-medium text-slate-500">From</span>
        <select name="phoneNumberId" defaultValue={state?.fields?.phoneNumberId} className={input}>
          {phones.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>

      <label className="block space-y-0.5">
        <span className="text-[11px] font-medium text-slate-500">Template</span>
        <select name="template" value={template} onChange={(e) => onTemplate(e.target.value)} className={input}>
          {templates.map((t) => (
            <option key={t.key} value={t.key}>
              {t.label}
            </option>
          ))}
        </select>
        {state?.errors?.template && <span className="text-[11px] text-red-600">{state.errors.template[0]}</span>}
      </label>

      <label className="block space-y-0.5">
        <span className="text-[11px] font-medium text-slate-500">To (with country code)</span>
        <input name="to" type="tel" inputMode="tel" required placeholder="91 98765 43210" defaultValue={state?.fields?.to} className={input} />
        {state?.errors?.to && <span className="text-[11px] text-red-600">{state.errors.to[0]}</span>}
      </label>

      {/* What the recipient will see */}
      {body && (
        <div className="rounded-lg bg-[#efe7dc] p-2">
          <p className="ml-auto w-fit max-w-[92%] rounded-lg rounded-tr-none bg-[#d9fdd3] px-2.5 py-1.5 text-[13px] whitespace-pre-wrap text-slate-800 shadow-sm">
            {body}
            <span className="mt-0.5 block text-right text-[10px] text-slate-500">now ✓✓</span>
          </p>
        </div>
      )}

      <SubmitButton pendingText="Sending…">Send template</SubmitButton>
      <p className="text-[11px] leading-snug text-slate-400">
        Businesses can only start chats with approved templates. Free-form replies are allowed for 24h after the customer writes.
      </p>
    </form>
  );
}
