"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDisableSignup, adminListClients } from "@/lib/admin/api";
import { clientChoices } from "@/lib/admin/preregister";
import { listNotifications, markNotificationsRead } from "@/lib/sequences/api";
import { parseNotifications, type SeatNotification } from "@/lib/sequences/model";
import { banChecklist, isSignupAlert, matchSignupClient, signupCompanyName, suspensionNoteError, type BanRow } from "@/lib/signup/flow";
import { formatWhen } from "@/lib/format";
import { Button, Field, Notice } from "@/components/ui";

export function NotificationMenu({
  supabase,
  session,
  unread,
  onRead,
}: {
  supabase: SupabaseClient;
  session: string | null;
  unread: number;
  onRead: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SeatNotification[]>([]);
  const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [disabling, setDisabling] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [bans, setBans] = useState<BanRow[]>([]);
  const [done, setDone] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listNotifications(supabase, session, true)
      .then((result) => {
        if (!cancelled) {
          const next = parseNotifications(result);
          setItems(next);
          setError(null);
          if (next.some((item) => isSignupAlert(item.kind) && !item.clientId)) {
            void adminListClients(supabase)
              .then((rows) => {
                if (!cancelled) setClients(clientChoices(rows ?? []));
              })
              .catch(() => {
                if (!cancelled) setClients([]);
              });
          }
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Notifications could not be loaded.");
      });
    return () => {
      cancelled = true;
    };
  }, [open, session, supabase]);

  if (unread < 1 && !open) return null;

  async function openItem(item: SeatNotification) {
    try {
      await markNotificationsRead(supabase, session, [item.id]);
    } catch {
      // The list still opens if marking read is refused.
    }
    onRead();
    setOpen(false);
    if (item.ref) router.push(`/sequences/${item.ref}`);
  }

  function clientFor(item: SeatNotification): string | null {
    if (item.clientId) return item.clientId;
    return matchSignupClient(signupCompanyName(item.title, item.body), clients);
  }

  async function disable(clientId: string) {
    const problem = suspensionNoteError(note);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await adminDisableSignup(supabase, { clientId, note });
      setBans(banChecklist(result.bans));
      setDone("Sign-up disabled. Ban the listed people in Supabase Auth if they should be unable to sign in.");
      setDisabling(null);
      setNote("");
      onRead();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-up was not disabled.");
    } finally {
      setBusy(false);
    }
  }

  async function markAll() {
    const ids = items.map((item) => item.id);
    if (ids.length === 0) return;
    try {
      await markNotificationsRead(supabase, session, ids);
      setItems([]);
      onRead();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Those notifications were not marked read.");
    }
  }

  return (
    <span className="relative">
      <button
        type="button"
        className="ml-2 rounded-full bg-copper px-1.5 py-0.5 text-xs text-white"
        aria-expanded={open}
        aria-label={`${unread} unread notifications`}
        onClick={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setOpen((value) => !value);
        }}
      >
        {unread}
      </button>
      {open ? (
        <span className="absolute right-0 z-30 mt-2 grid w-96 max-w-[min(24rem,calc(100vw-2rem))] gap-2 rounded-xl bg-paper p-3 text-left text-ink shadow-lg" role="menu">
          {error ? <span className="text-sm text-danger">{error}</span> : null}
          {items.length === 0 && !error ? <span className="text-sm text-muted">No unread notifications.</span> : null}
          {done ? <Notice tone="good">{done}</Notice> : null}
          {bans.length > 0 ? (
            <span className="grid gap-1 text-sm">
              <span className="font-semibold">Ban in Supabase</span>
              {bans.map((ban) => (
                <span key={ban.user_id || ban.email}>{ban.email || ban.user_id} · {ban.ban_status === "banned" ? "Banned" : "Ban in Supabase Auth"}</span>
              ))}
            </span>
          ) : null}
          {items.map((item) => {
            const signup = isSignupAlert(item.kind);
            const clientId = signup ? clientFor(item) : null;
            return (
              <span key={item.id} className="grid gap-1 rounded-lg px-2 py-2 text-sm hover:bg-sky">
                <button type="button" className="text-left" onClick={() => { if (!signup) void openItem(item); }}>
                  <span className="block font-semibold">{item.title}</span>
                  {item.body ? <span className="block whitespace-normal break-words text-muted">{item.body}</span> : null}
                  {item.at ? <span className="block text-xs text-muted">{formatWhen(item.at)}</span> : null}
                </button>
                {signup ? (
                  <span className="flex flex-wrap gap-2">
                    <Button type="button" disabled={!clientId} onClick={() => { if (clientId) router.push(`/admin/clients/${clientId}`); }}>Open client</Button>
                    <Button type="button" variant="secondary" disabled={!clientId} onClick={() => { setError(null); setDisabling(clientId); }}>Disable sign-up</Button>
                  </span>
                ) : null}
                {signup && !clientId ? <span className="text-xs text-muted">No workspace was created for this alert.</span> : null}
                {disabling && disabling === clientId ? (
                  <span className="grid gap-2">
                    <Field label="Note" hint="At least 3 characters.">
                      <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
                    </Field>
                    <Button type="button" disabled={busy} onClick={() => void disable(disabling)}>{busy ? "Disabling…" : "Disable sign-up"}</Button>
                  </span>
                ) : null}
              </span>
            );
          })}
          {items.length > 0 ? (
            <button type="button" className="text-left text-sm text-copper" onClick={() => void markAll()}>Mark all read</button>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
