"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { saveConnector } from "@/app/actions/automation";
import { CONNECTOR_TYPES, type ConnectorType } from "@/lib/automation/types";

const input =
  "block w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-[13px] text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20";

export function ConnectorForm() {
  const [state, action, pending] = useActionState(saveConnector, undefined);
  const [type, setType] = useState<ConnectorType>("slack");
  const form = useRef<HTMLFormElement>(null);
  const def = CONNECTOR_TYPES.find((c) => c.type === type)!;

  useEffect(() => {
    if (state?.ok) form.current?.reset();
  }, [state]);

  return (
    <form ref={form} action={action} className="space-y-3 rounded-xl bg-white p-4 shadow-sm ring-1 ring-slate-200">
      <h2 className="text-sm font-semibold text-slate-900">Add a connector</h2>
      <div className="flex flex-wrap gap-1">
        {CONNECTOR_TYPES.map((c) => (
          <button
            key={c.type}
            type="button"
            onClick={() => setType(c.type)}
            className={`rounded-full px-2.5 py-1 text-[12px] font-medium ring-1 ${type === c.type ? "bg-indigo-600 text-white ring-indigo-600" : "text-slate-600 ring-slate-200 hover:bg-slate-50"}`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <input type="hidden" name="type" value={type} />
      <p className="rounded-lg bg-slate-50 p-2.5 text-[12px] text-slate-600">{def.help}</p>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <label className="mb-1 block text-[12px] font-medium text-slate-600" htmlFor="c-name">
            Name
          </label>
          <input id="c-name" name="name" required maxLength={120} placeholder={`e.g. ${def.label.split(" ")[0]} #marketing`} className={input} />
        </div>
        {def.fields.map((f) => (
          <div key={`${type}-${f.key}`} className={def.fields.length === 1 ? "sm:col-span-2" : ""}>
            <label className="mb-1 block text-[12px] font-medium text-slate-600" htmlFor={`c-${f.key}`}>
              {f.label}
              {f.optional && <span className="font-normal text-slate-400"> (optional)</span>}
            </label>
            <input
              id={`c-${f.key}`}
              name={`f_${f.key}`}
              type={f.secret ? "password" : "text"}
              autoComplete="off"
              required={!f.optional}
              placeholder={f.placeholder}
              className={input}
            />
          </div>
        ))}
      </div>
      <div className="flex items-center gap-3">
        <button
          disabled={pending}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-[13px] font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-60"
        >
          {pending ? "Checking…" : "Add connector"}
        </button>
        {state?.message && <p className={`text-[12px] ${state.ok ? "text-emerald-700" : "text-red-600"}`}>{state.message}</p>}
      </div>
      <p className="text-[11px] text-slate-400">URLs and tokens are encrypted and never shown again after saving.</p>
    </form>
  );
}
