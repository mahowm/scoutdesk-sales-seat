"use client";

import { useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminGetClientSuspension, adminReenableSignup } from "@/lib/admin/api";

async function disableSignup(supabase: SupabaseClient, clientId: string, note: string) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  const response = await fetch("/api/admin/disable-signup", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ clientId, note }),
  });
  const body = await response.json() as { bans?: unknown; still_banned?: unknown; error?: string };
  if (!response.ok) throw new Error(body.error || "Sign-up was not disabled.");
  return body;
}
import { useAdmin } from "@/components/admin/context";
import { banChecklist, suspensionNoteError, type BanRow } from "@/lib/signup/flow";
import { Button, Field, Notice } from "@/components/ui";

export function SignupSuspension({
  clientId,
  onChanged,
  onSuspended,
}: {
  clientId: string;
  onChanged: () => void;
  onSuspended: (suspended: boolean) => void;
}) {
  const { supabase, whoami } = useAdmin();
  const [suspended, setSuspended] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [bans, setBans] = useState<BanRow[]>([]);
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void adminGetClientSuspension(supabase, clientId)
      .then((row) => {
        if (cancelled) return;
        const active = row.suspended === true;
        setSuspended(active);
        onSuspended(active);
        const last = row.last && typeof row.last === "object" ? row.last : null;
        setReason(typeof last?.reason === "string" ? last.reason : null);
        setBans(banChecklist(last?.bans));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load the sign-up state.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, clientId, onSuspended]);

  if (!whoami.can.manage_users) return null;

  async function submit(enable: boolean) {
    const problem = suspensionNoteError(note);
    setError(problem);
    setMessage(null);
    if (problem) return;
    setBusy(true);
    try {
      const result = enable
        ? await adminReenableSignup(supabase, { clientId, note })
        : await disableSignup(supabase, clientId, note);
      const nextBans = banChecklist(result.bans ?? result.still_banned);
      setBans(nextBans);
      setSuspended(!enable);
      onSuspended(!enable);
      setMessage(enable
        ? "Sign-up is back. Anyone still banned in Supabase Auth must be unbanned there before they can sign in."
        : "Sign-up is disabled. Memberships are removed and new leads stop.");
      setNote("");
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The sign-up state was not changed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">{suspended ? "Sign-up disabled" : "Sign-up"}</h2>
      {reason ? <p className="text-sm text-muted">{reason}</p> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {message ? <Notice tone="good">{message}</Notice> : null}
      {bans.length > 0 ? (
        <div className="grid gap-1 text-sm">
          <p className="font-semibold">Ban in Supabase</p>
          <p className="text-muted">The auth ban is manual. In Supabase Auth &gt; Users, ban each person still listed.</p>
          <ul className="grid gap-1">
            {bans.map((ban) => (
              <li key={ban.user_id || ban.email}>
                {ban.email || ban.user_id} · {ban.ban_status === "banned" ? "Banned" : "Ban in Supabase Auth"}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <Field label="Note" hint="At least 3 characters.">
        <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      {suspended ? (
        <Button type="button" disabled={busy} onClick={() => void submit(true)}>{busy ? "Restoring…" : "Re-enable sign-up"}</Button>
      ) : (
        <Button type="button" variant="danger" disabled={busy} onClick={() => void submit(false)}>{busy ? "Disabling…" : "Disable sign-up"}</Button>
      )}
    </section>
  );
}
