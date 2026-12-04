"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDisableSignup, adminGetClient } from "@/lib/admin/api";
import { listNotifications, markNotificationsRead } from "@/lib/sequences/api";
import { notificationHref, parseNotifications, type SeatNotification } from "@/lib/sequences/model";
import { showBotsNav } from "@/lib/admin/bots";
import { banChecklist, signupAlertClient, suspensionNoteError, type BanRow } from "@/lib/signup/flow";
import { formatWhen } from "@/lib/format";
import { Button, Field, Notice } from "@/components/ui";

export function NotificationMenu({
  supabase,
  session,
  unread,
  onRead,
  audience = "client",
  role,
}: {
  supabase: SupabaseClient;
  session: string | null;
  unread: number;
  onRead: () => void;
  audience?: "staff" | "client";
  role?: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SeatNotification[]>([]);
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
          setItems(parseNotifications(result));
          setError(null);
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

  function targetOf(item: SeatNotification): string | null {
    return notificationHref(item, audience, { bots: audience === "staff" && showBotsNav(role) });
  }

  async function markIds(ids: string[]) {
    if (ids.length === 0) return;
    await markNotificationsRead(supabase, session, ids);
    setItems((current) => current.filter((item) => !ids.includes(item.id)));
    onRead();
  }

  async function follow(item: SeatNotification) {
    const href = targetOf(item);
    try {
      await markIds([item.id]);
    } catch {
      // The page still opens if marking read is refused.
    }
    setOpen(false);
    if (href) router.push(href);
  }

  async function openClient(item: SeatNotification) {
    setBusy(true);
    setError(null);
    try {
      const clientId = item.clientId || "";
      await adminGetClient(supabase, clientId);
      try {
        await markIds([item.id]);
      } catch {
        // The client still opens if marking read is refused.
      }
      setOpen(false);
      router.push(`/admin/clients/${clientId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open that client.");
    } finally {
      setBusy(false);
    }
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
    try {
      await markIds(items.map((item) => item.id));
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Those notifications were not marked read.");
    }
  }

  async function markOne(item: SeatNotification) {
    setError(null);
    try {
      await markIds([item.id]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That notification was not marked read.");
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
            const clientId = signupAlertClient(item);
            const href = targetOf(item);
            return (
              <span
                key={item.id}
                role={href ? "link" : undefined}
                tabIndex={href ? 0 : undefined}
                className={`grid gap-2 rounded-lg px-2 py-2 text-sm ${href ? "cursor-pointer hover:bg-sky" : ""}`}
                onClick={() => { if (href) void follow(item); }}
                onKeyDown={(event) => {
                  if (!href || (event.key !== "Enter" && event.key !== " ")) return;
                  event.preventDefault();
                  void follow(item);
                }}
              >
                <span className="min-w-0 text-left">
                  <span className="block font-semibold break-words">{item.title}</span>
                  {item.bookingRef ? <span className="block text-xs font-semibold">{item.bookingRef}</span> : null}
                  {item.body ? <span className="block whitespace-normal break-words text-muted">{item.body}</span> : null}
                  {item.at ? <span className="block text-xs text-muted">{formatWhen(item.at)}</span> : null}
                </span>
                <span
                  className="flex flex-wrap gap-2"
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => void markOne(item)}>Mark as read</Button>
                  {item.kind === "call_request" && item.clientId ? (
                    <Button type="button" disabled={busy} onClick={() => void openClient(item)}>Open client</Button>
                  ) : null}
                  {clientId ? (
                    <>
                      <Button type="button" disabled={busy} onClick={() => void openClient(item)}>Open client</Button>
                      <Button type="button" variant="secondary" disabled={busy} onClick={() => { setError(null); setDisabling(clientId); }}>Disable sign-up</Button>
                    </>
                  ) : null}
                </span>
                {disabling && disabling === clientId ? (
                  <span className="grid gap-2" onClick={(event) => event.stopPropagation()}>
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
            <button type="button" className="text-left text-sm text-copper" onClick={() => void markAll()}>Mark all as read</button>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
