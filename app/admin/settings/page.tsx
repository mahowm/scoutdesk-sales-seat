"use client";

import { useEffect, useState } from "react";
import { canEditSettings, settingError } from "@/lib/admin/access";
import { adminSettingsGet, adminSettingsSet, type AdminSettingRow } from "@/lib/admin/api";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export default function AdminSettingsPage() {
  const { supabase, whoami } = useAdmin();
  const [rows, setRows] = useState<AdminSettingRow[] | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const editableRole = canEditSettings(whoami.can);

  function load() {
    void adminSettingsGet(supabase)
      .then(setRows)
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load settings."));
  }

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase]);

  async function save(row: AdminSettingRow, value: unknown) {
    setError(null);
    setWarning(null);
    setMessage(null);
    if (reason.trim().length < 3) {
      setError("A reason of at least 3 characters is required.");
      return;
    }
    const invalid = settingError(row, value);
    if (invalid) {
      setError(invalid);
      return;
    }
    try {
      const result = await adminSettingsSet(supabase, { key: row.key, value, reason: reason.trim() });
      setMessage(`${row.key} saved.`);
      if (result.warning) setWarning(result.warning);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The setting was not saved.");
    }
  }

  return (
    <AdminPage title="Settings" description="Caps and switches. Editable keys take a reason. Prices and the TPS phone switch stay read-only.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {warning ? <Notice tone="warn">{warning}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      {editableRole ? (
        <Field label="Reason for the next change" hint="Required. At least 3 characters.">
          <textarea className="textarea" value={reason} onChange={(event) => setReason(event.target.value)} />
        </Field>
      ) : (
        <p className="text-sm text-muted">Your role can read settings. Only a staff admin can change them.</p>
      )}
      <div className="grid gap-3">
        {(rows ?? []).map((row) => (
          <SettingRow key={row.key} row={row} canEdit={editableRole && row.editable} onSave={(value) => void save(row, value)} />
        ))}
      </div>
    </AdminPage>
  );
}

function SettingRow({ row, canEdit, onSave }: { row: AdminSettingRow; canEdit: boolean; onSave: (value: unknown) => void }) {
  const [draft, setDraft] = useState(row.kind === "bool" ? Boolean(row.value) : row.value == null ? "" : String(row.value));
  return (
    <article className="card p-4">
      <h2 className="font-semibold">{row.key}</h2>
      {row.description ? <p className="text-sm text-muted">{row.description}</p> : null}
      <p className="text-xs text-muted">Updated {formatWhen(row.updated_at)}{row.editable ? "" : " · read-only"}</p>
      {canEdit && row.kind === "bool" ? (
        <label className="mt-2 flex items-center gap-2 text-sm">
          <input type="checkbox" checked={draft === true || draft === "true"} onChange={(event) => setDraft(event.target.checked)} />
          On
        </label>
      ) : null}
      {canEdit && row.kind === "int" ? (
        <input className="input mt-2 max-w-xs" inputMode="numeric" value={String(draft)} onChange={(event) => setDraft(event.target.value)} />
      ) : null}
      {canEdit && row.kind === "enum" ? (
        <select className="select mt-2 max-w-xs" value={String(draft)} onChange={(event) => setDraft(event.target.value)}>
          {(row.allowed ?? []).map((option) => <option key={option} value={option}>{option}</option>)}
        </select>
      ) : null}
      {!canEdit ? <p className="mt-2 text-sm">{typeof row.value === "string" ? row.value : JSON.stringify(row.value)}</p> : null}
      {canEdit ? (
        <Button
          className="mt-3"
          onClick={() => {
            if (row.kind === "bool") onSave(draft === true || draft === "true");
            else if (row.kind === "int") onSave(Number(draft));
            else onSave(String(draft));
          }}
        >
          Save
        </Button>
      ) : null}
    </article>
  );
}
