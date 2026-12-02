"use client";

import { useState, useTransition } from "react";
import { createBrand, deleteBrand, deleteGroup, saveGroup, setAccountBrand, updateBrand } from "@/app/actions/brands";
import { AccountAvatar } from "@/components/social";

type Brand = { id: string; name: string; color: string };
type Account = {
  id: string;
  name: string;
  username: string | null;
  platform: "FACEBOOK" | "INSTAGRAM" | "THREADS" | "YOUTUBE" | "LINKEDIN";
  pictureUrl: string | null;
  brandId: string | null;
};
type Group = {
  id: string;
  name: string;
  brandId: string | null;
  accountIds: string[];
};

const COLORS = ["#4F46E5", "#DB2777", "#059669", "#F59E0B", "#0EA5E9", "#7C3AED", "#DC2626", "#0F766E"];
const label = (a: Account) => (a.platform !== "FACEBOOK" && a.platform !== "YOUTUBE" && a.username ? `@${a.username}` : a.name);

export function BrandsManager({ brands, accounts, groups }: { brands: Brand[]; accounts: Account[]; groups: Group[] }) {
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>, success: string) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: success } : { ok: false, text: r.message ?? "Something went wrong." });
    });

  return (
    <div className="space-y-5">
      {msg && (
        <p
          role="status"
          className={`rounded-lg px-3 py-2 text-sm ring-1 ${msg.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-200" : "bg-red-50 text-red-700 ring-red-200"}`}
        >
          {msg.text}
        </p>
      )}

      <BrandsSection brands={brands} accounts={accounts} run={run} pending={pending} />
      <AccountsSection brands={brands} accounts={accounts} run={run} pending={pending} />
      <GroupsSection brands={brands} accounts={accounts} groups={groups} run={run} pending={pending} />
    </div>
  );
}

type Run = (fn: () => Promise<{ ok: boolean; message?: string }>, success: string) => void;

function BrandsSection({ brands, accounts, run, pending }: { brands: Brand[]; accounts: Account[]; run: Run; pending: boolean }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState(COLORS[brands.length % COLORS.length]);
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editColor, setEditColor] = useState("");

  return (
    <section className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <header className="border-b border-slate-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">Brands ({brands.length})</h2>
      </header>
      <ul className="divide-y divide-slate-100">
        {brands.map((b) => {
          const count = accounts.filter((a) => a.brandId === b.id).length;
          return (
            <li key={b.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              {editing === b.id ? (
                <>
                  <ColorPicker value={editColor} onChange={setEditColor} />
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    maxLength={80}
                    className="min-w-40 flex-1 rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                    aria-label="Brand name"
                  />
                  <button
                    disabled={pending}
                    onClick={() => {
                      run(
                        () =>
                          updateBrand(b.id, {
                            name: editName,
                            color: editColor,
                          }),
                        "Brand updated.",
                      );
                      setEditing(null);
                    }}
                    className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    Save
                  </button>
                  <button onClick={() => setEditing(null)} className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-100">
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <span className="h-4 w-4 rounded-full ring-1 ring-black/10" style={{ background: b.color }} aria-hidden />
                  <span className="flex-1 text-sm font-medium text-slate-900">{b.name}</span>
                  <span className="text-xs text-slate-500">
                    {count} account{count === 1 ? "" : "s"}
                  </span>
                  <button
                    onClick={() => {
                      setEditing(b.id);
                      setEditName(b.name);
                      setEditColor(b.color);
                    }}
                    className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100"
                  >
                    Edit
                  </button>
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (window.confirm(`Delete the brand "${b.name}"? Its ${count} account(s) and groups stay connected; they just won't have a brand.`))
                        run(() => deleteBrand(b.id), "Brand deleted.");
                    }}
                    className="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
                  >
                    Delete
                  </button>
                </>
              )}
            </li>
          );
        })}
        {brands.length === 0 && <li className="px-5 py-4 text-sm text-slate-500">No brands yet. Create one for each client or business you manage.</li>}
      </ul>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(() => createBrand({ name, color }), `Brand "${name.trim()}" created.`);
          setName("");
        }}
        className="flex flex-wrap items-center gap-2 border-t border-slate-100 px-5 py-3"
      >
        <ColorPicker value={color} onChange={setColor} />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={80}
          placeholder="New brand name, e.g. APS Admission Panel"
          className="min-w-56 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          aria-label="New brand name"
        />
        <button disabled={pending || !name.trim()} className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50">
          Add brand
        </button>
      </form>
    </section>
  );
}

function ColorPicker({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <div className="flex gap-1" role="radiogroup" aria-label="Brand colour">
      {COLORS.map((c) => (
        <button
          key={c}
          type="button"
          role="radio"
          aria-checked={value === c}
          aria-label={c}
          onClick={() => onChange(c)}
          className={`h-5 w-5 rounded-full ring-offset-1 ${value === c ? "ring-2 ring-slate-900" : "ring-1 ring-black/10"}`}
          style={{ background: c }}
        />
      ))}
    </div>
  );
}

function AccountsSection({ brands, accounts, run, pending }: { brands: Brand[]; accounts: Account[]; run: Run; pending: boolean }) {
  return (
    <section className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <header className="border-b border-slate-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">Assign accounts to brands</h2>
      </header>
      <ul className="divide-y divide-slate-100">
        {accounts.map((a) => (
          <li key={a.id} className="flex items-center gap-3 px-5 py-2.5">
            <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} size="sm" />
            <span className="min-w-0 flex-1 truncate text-sm text-slate-800">{label(a)}</span>
            <select
              value={a.brandId ?? ""}
              disabled={pending || brands.length === 0}
              onChange={(e) => run(() => setAccountBrand(a.id, e.target.value || null), "Account updated.")}
              aria-label={`Brand for ${label(a)}`}
              className="w-48 rounded-lg border border-slate-300 px-2 py-1 text-sm disabled:opacity-50"
            >
              <option value="">No brand</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </li>
        ))}
        {accounts.length === 0 && <li className="px-5 py-4 text-sm text-slate-500">Connect accounts first.</li>}
      </ul>
    </section>
  );
}

function GroupsSection({ brands, accounts, groups, run, pending }: { brands: Brand[]; accounts: Account[]; groups: Group[]; run: Run; pending: boolean }) {
  const [editing, setEditing] = useState<Group | null>(null);
  return (
    <section className="rounded-xl bg-white shadow-sm ring-1 ring-slate-200">
      <header className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
        <h2 className="text-sm font-semibold text-slate-900">Account groups ({groups.length})</h2>
        <button
          onClick={() => setEditing({ id: "", name: "", brandId: null, accountIds: [] })}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white"
        >
          New group
        </button>
      </header>
      <ul className="divide-y divide-slate-100">
        {groups.map((g) => {
          const brand = brands.find((b) => b.id === g.brandId);
          const members = accounts.filter((a) => g.accountIds.includes(a.id));
          return (
            <li key={g.id} className="flex flex-wrap items-center gap-3 px-5 py-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-slate-900">
                  {g.name}
                  {brand && (
                    <span className="ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium text-white" style={{ background: brand.color }}>
                      {brand.name}
                    </span>
                  )}
                </p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {members.map((a) => (
                    <span key={a.id} className="flex items-center gap-1 rounded-full bg-slate-100 py-0.5 pr-2 pl-0.5 text-xs text-slate-700">
                      <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} size="sm" />
                      {label(a)}
                    </span>
                  ))}
                </div>
              </div>
              <button onClick={() => setEditing(g)} className="rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100">
                Edit
              </button>
              <button
                disabled={pending}
                onClick={() => window.confirm(`Delete the group "${g.name}"? The accounts stay connected.`) && run(() => deleteGroup(g.id), "Group deleted.")}
                className="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50"
              >
                Delete
              </button>
            </li>
          );
        })}
        {groups.length === 0 && <li className="px-5 py-4 text-sm text-slate-500">No groups yet. Groups appear as one-click buttons in Create post.</li>}
      </ul>

      {editing && (
        <GroupEditor
          group={editing}
          brands={brands}
          accounts={accounts}
          pending={pending}
          onCancel={() => setEditing(null)}
          onSave={(g) => {
            run(
              () =>
                saveGroup(g.id || null, {
                  name: g.name,
                  brandId: g.brandId,
                  accountIds: g.accountIds,
                }),
              g.id ? "Group updated." : `Group "${g.name.trim()}" created.`,
            );
            setEditing(null);
          }}
        />
      )}
    </section>
  );
}

function GroupEditor({
  group,
  brands,
  accounts,
  pending,
  onCancel,
  onSave,
}: {
  group: Group;
  brands: Brand[];
  accounts: Account[];
  pending: boolean;
  onCancel: () => void;
  onSave: (g: Group) => void;
}) {
  const [g, setG] = useState(group);
  const visible = g.brandId ? accounts.filter((a) => a.brandId === g.brandId || g.accountIds.includes(a.id)) : accounts;
  const toggle = (id: string) =>
    setG((x) => ({
      ...x,
      accountIds: x.accountIds.includes(id) ? x.accountIds.filter((y) => y !== id) : [...x.accountIds, id],
    }));
  return (
    <div className="space-y-3 border-t border-slate-200 bg-slate-50 px-5 py-4">
      <h3 className="text-sm font-semibold text-slate-900">{group.id ? `Edit "${group.name}"` : "New group"}</h3>
      <div className="flex flex-wrap gap-3">
        <input
          value={g.name}
          onChange={(e) => setG({ ...g, name: e.target.value })}
          maxLength={80}
          placeholder="Group name, e.g. All Instagram"
          className="min-w-56 flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
          aria-label="Group name"
        />
        <select
          value={g.brandId ?? ""}
          onChange={(e) => setG({ ...g, brandId: e.target.value || null })}
          className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
          aria-label="Group brand"
        >
          <option value="">Any brand</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>
      <div className="flex flex-wrap gap-2">
        {visible.map((a) => {
          const on = g.accountIds.includes(a.id);
          return (
            <label
              key={a.id}
              className={`flex cursor-pointer items-center gap-2 rounded-full py-1 pr-3 pl-1 text-sm ring-1 ${on ? "bg-indigo-50 text-indigo-800 ring-indigo-300" : "bg-white text-slate-700 ring-slate-200"}`}
            >
              <input type="checkbox" checked={on} onChange={() => toggle(a.id)} className="sr-only" />
              <AccountAvatar name={a.name} pictureUrl={a.pictureUrl} platform={a.platform} size="sm" />
              {label(a)}
            </label>
          );
        })}
      </div>
      <div className="flex gap-2">
        <button
          disabled={pending || !g.name.trim() || !g.accountIds.length}
          onClick={() => onSave(g)}
          className="rounded-lg bg-indigo-600 px-3 py-1.5 text-sm font-semibold text-white disabled:opacity-50"
        >
          Save group ({g.accountIds.length})
        </button>
        <button onClick={onCancel} className="rounded-lg px-3 py-1.5 text-sm text-slate-600 hover:bg-white">
          Cancel
        </button>
      </div>
    </div>
  );
}
