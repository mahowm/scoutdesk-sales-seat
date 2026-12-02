"use client";

import { useEffect, useState } from "react";
import { formatWhen } from "@/lib/format";
import type { Preference, PreferenceList } from "@/lib/sales/types";
import { useDesk } from "@/components/desk-provider";
import { Button, Field, Notice } from "@/components/ui";
import { BRAND_NAME } from "@/lib/brand";

export function PreferencesEditor() {
  const { sales, profile, readOnly } = useDesk();
  const memberships = profile?.memberships ?? [];
  const [clientId, setClientId] = useState(memberships[0]?.client_id ?? "");
  const [includeInactive, setIncludeInactive] = useState(false);
  const [data, setData] = useState<PreferenceList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [instruction, setInstruction] = useState("");
  const [scope, setScope] = useState<"user" | "client">("user");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!clientId && memberships.length === 1) setClientId(memberships[0].client_id);
  }, [clientId, memberships]);

  useEffect(() => {
    if (memberships.length === 0) return;
    if (memberships.length > 1 && !clientId) return;
    let cancelled = false;
    void sales
      .listMyPreferences(includeInactive, clientId || null)
      .then((next) => {
        if (!cancelled) {
          setData(next);
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load preferences.");
      });
    return () => {
      cancelled = true;
    };
  }, [sales, includeInactive, clientId, memberships.length]);

  const canEditClient = Boolean(data?.can_edit_client_preferences) && !readOnly;

  useEffect(() => {
    if (!canEditClient && scope === "client") setScope("user");
  }, [canEditClient, scope]);

  async function refresh() {
    const next = await sales.listMyPreferences(includeInactive, clientId || null);
    setData(next);
  }

  async function add(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const result = await sales.addPreference(instruction.trim(), scope, clientId || null);
      if (!result.applied) throw new Error(result.error || "The preference was not saved.");
      setInstruction("");
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The preference was not saved.");
    } finally {
      setBusy(false);
    }
  }

  if (!profile) return null;
  if (memberships.length === 0) {
    return (
      <div>
        <h1 className="font-serif text-4xl">Preferences</h1>
        <p className="mt-3 text-muted">This account is not on a client yet, so there is nowhere to store preferences.</p>
      </div>
    );
  }

  return (
    <div className="grid max-w-3xl gap-5">
      <header>
        <h1 className="font-serif text-4xl">Preferences</h1>
        <p className="mt-2 text-muted">Notes we should remember when we write to your leads. Yours, and your company's if you can edit those.</p>
      </header>
      {memberships.length > 1 ? (
        <Field label="Client">
          <select className="select" value={clientId} onChange={(event) => setClientId(event.target.value)}>
            {memberships.map((membership) => (
              <option key={membership.client_id} value={membership.client_id}>
                {membership.client_name}
              </option>
            ))}
          </select>
        </Field>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={includeInactive} onChange={(event) => setIncludeInactive(event.target.checked)} />
        Show switched-off preferences
      </label>
      {data ? (
        <p className="text-sm text-muted">
          Up to {data.limits.user} personal and {data.limits.client} client preferences, {data.limits.max_chars} characters each.
        </p>
      ) : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {readOnly ? <Notice>This act-as session is read only.</Notice> : null}
      <form onSubmit={(event) => void add(event)} className="card grid gap-3 p-4">
        <Field label="New preference">
          <textarea className="textarea" value={instruction} onChange={(event) => setInstruction(event.target.value)} maxLength={500} required />
        </Field>
        <fieldset className="flex gap-4 text-sm">
          <label className="flex items-center gap-2">
            <input type="radio" name="scope" checked={scope === "user"} onChange={() => setScope("user")} />
            Just me
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="scope" checked={scope === "client"} disabled={!canEditClient} onChange={() => setScope("client")} />
            Whole client
          </label>
        </fieldset>
        <Button type="submit" disabled={readOnly || busy || instruction.trim().length < 3}>
          {busy ? "Saving…" : "Add preference"}
        </Button>
      </form>
      <PreferenceGroup
        title="Your preferences"
        items={data?.user ?? []}
        canEdit={!readOnly}
        onChanged={refresh}
      />
      <PreferenceGroup
        title="Client preferences"
        items={data?.client ?? []}
        canEdit={canEditClient}
        onChanged={refresh}
      />
    </div>
  );
}

function PreferenceGroup({
  title,
  items,
  canEdit,
  onChanged,
}: {
  title: string;
  items: Preference[];
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const { sales } = useDesk();
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  async function save(preferenceId: string) {
    setError(null);
    try {
      const result = await sales.updatePreference(preferenceId, draft.trim());
      if (!result.applied) throw new Error(result.error || "The preference was not updated.");
      setEditing(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The preference was not updated.");
    }
  }

  async function deactivate(preferenceId: string) {
    setError(null);
    try {
      const result = await sales.deactivatePreference(preferenceId);
      if (!result.applied) throw new Error(result.error || "The preference was not switched off.");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The preference was not switched off.");
    }
  }

  return (
    <section className="grid gap-2">
      <h2 className="font-serif text-2xl">{title}</h2>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {items.length === 0 ? <p className="text-sm text-muted">None yet. Add how you like messages to sound, and we will use it when we write to your leads.</p> : null}
      {items.map((item) => (
        <article key={item.preference_id} className="card p-3">
          {editing === item.preference_id ? (
            <div className="grid gap-2">
              <textarea className="textarea" value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={500} />
              <div className="flex gap-2">
                <Button onClick={() => void save(item.preference_id)} disabled={draft.trim().length < 3}>
                  Save
                </Button>
                <Button variant="secondary" onClick={() => setEditing(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <>
              <p className={item.active ? "" : "text-muted line-through"}>{item.instruction}</p>
              <p className="mt-1 text-xs text-muted">
                {item.active ? "Active" : "Switched off"}
                {item.added_by_opshand ? ` · added by ${BRAND_NAME}` : ""}
                {item.created_at ? ` · ${formatWhen(item.created_at)}` : ""}
              </p>
              {canEdit && item.active ? (
                <div className="mt-2 flex gap-2">
                  <Button
                    variant="secondary"
                    onClick={() => {
                      setEditing(item.preference_id);
                      setDraft(item.instruction);
                    }}
                  >
                    Edit
                  </Button>
                  <Button variant="ghost" onClick={() => void deactivate(item.preference_id)}>
                    Switch off
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </article>
      ))}
    </section>
  );
}
