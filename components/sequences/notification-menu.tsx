"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { adminDisableSignup } from "@/lib/admin/api";
import { listNotifications, markNotificationsRead } from "@/lib/sequences/api";
import { parseNotifications, type SeatNotification } from "@/lib/sequences/model";
import { canMarkNotifications, notificationHref, NOTIFICATIONS_CHANGED, notifyNotificationsChanged } from "@/lib/sequences/notifications";
import { banChecklist, signupAlertClient, suspensionNoteError, type BanRow } from "@/lib/signup/flow";
import { formatWhen } from "@/lib/format";
import { Button, Field, Notice } from "@/components/ui";

export function NotificationMenu({
  supabase,
  session,
  unread,
  onRead,
  place,
  staffRole,
}: {
  supabase: SupabaseClient;
  session: string | null;
  unread: number;
  onRead: () => void;
  place: "staff" | "client";
  staffRole?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SeatNotification[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [disabling, setDisabling] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [bans, setBans] = useState<BanRow[]>([]);
  const [done, setDone] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const canMark = canMarkNotifications(session);

  const reload = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void listNotifications(supabase, session, false)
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
  }, [open, reloadKey, session, supabase]);

  useEffect(() => {
    const onChange = () => {
      if (open) reload();
    };
    window.addEventListener(NOTIFICATIONS_CHANGED, onChange);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, onChange);
  }, [open, reload]);

  if (unread < 1 && !open) return null;

  function hrefFor(item: SeatNotification): string | null {
    return notificationHref(item, place, staffRole);
  }

  async function mark(ids: string[] | null) {
    if (!canMark) return;
    setError(null);
    try {
      await markNotificationsRead(supabase, ids);
      onRead();
      notifyNotificationsChanged();
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Those notifications were not marked as read.");
    }
  }

  function openItem(item: SeatNotification) {
    setOpen(false);
    if (!canMark || item.readAt) return;
    void mark([item.id]);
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

  const unreadHere = items.some((item) => !item.readAt);

  return (
    <div className="relative min-w-0">
      <button
        type="button"
        className="ml-2 min-h-11 min-w-11 rounded-full bg-copper px-1.5 py-0.5 text-xs text-white"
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
        <div
          className="fixed inset-x-4 z-30 mt-2 grid max-h-[70vh] min-w-0 max-w-full gap-2 overflow-x-clip overflow-y-auto rounded-xl bg-paper p-3 text-left text-ink shadow-lg [&>*]:min-w-0 sm:absolute sm:inset-x-auto sm:right-0 sm:max-h-[32rem] sm:w-96"
          role="region"
          aria-label="Notifications"
        >
          {error ? <span className="text-sm text-danger [overflow-wrap:anywhere]">{error}</span> : null}
          {items.length === 0 && !error ? <span className="text-sm text-muted">No notifications.</span> : null}
          {done ? <Notice tone="good">{done}</Notice> : null}
          {bans.length > 0 ? (
            <span className="grid min-w-0 gap-1 text-sm">
              <span className="font-semibold">Ban in Supabase</span>
              {bans.map((ban) => (
                <span key={ban.user_id || ban.email} className="min-w-0 [overflow-wrap:anywhere]">{ban.email || ban.user_id} · {ban.ban_status === "banned" ? "Banned" : "Ban in Supabase Auth"}</span>
              ))}
            </span>
          ) : null}
          {canMark && (unreadHere || unread > 0) ? (
            <button type="button" className="min-h-11 text-left text-sm text-copper" onClick={() => void mark(null)}>
              Mark all as read
            </button>
          ) : null}
          <ul className="grid min-w-0 gap-2">
            {items.map((item) => {
              const href = hrefFor(item);
              const clientId = place === "staff" ? signupAlertClient(item) : null;
              const read = Boolean(item.readAt);
              const text = (
                <>
                  <span className={read ? "block font-medium text-muted [overflow-wrap:anywhere]" : "block font-semibold [overflow-wrap:anywhere]"}>{item.title}</span>
                  {item.bookingRef ? <span className="block text-xs font-semibold [overflow-wrap:anywhere]">{item.bookingRef}</span> : null}
                  {item.body ? <span className="mt-1 block text-muted [overflow-wrap:anywhere]">{item.body}</span> : null}
                  <span className="mt-1 block text-xs text-muted">
                    {item.at ? formatWhen(item.at) : "Notification"}
                    {read ? " · Read" : ""}
                  </span>
                </>
              );
              return (
                <li key={item.id} className={read ? "min-w-0 rounded-lg border border-line bg-paper" : "min-w-0 rounded-lg border border-copper/40 bg-card"}>
                  {href ? (
                    <Link href={href} className="block min-h-11 min-w-0 rounded-lg px-3 py-3 hover:bg-sky" onClick={() => openItem(item)}>
                      {text}
                    </Link>
                  ) : (
                    <div className="min-w-0 px-3 py-3">{text}</div>
                  )}
                  {canMark && !read ? (
                    <div className="px-3 pb-3">
                      <button type="button" className="btn btn-secondary min-h-11" onClick={() => void mark([item.id])}>
                        Mark as read
                      </button>
                    </div>
                  ) : null}
                  {clientId ? (
                    <div className="grid min-w-0 gap-2 px-3 pb-3">
                      <Button type="button" className="min-h-11" variant="secondary" disabled={busy} onClick={() => { setError(null); setDisabling(clientId); }}>Disable sign-up</Button>
                      {disabling === clientId ? (
                        <div className="grid min-w-0 gap-2">
                          <Field label="Note" hint="At least 3 characters.">
                            <textarea className="textarea max-w-full" value={note} onChange={(event) => setNote(event.target.value)} />
                          </Field>
                          <Button type="button" disabled={busy} onClick={() => void disable(disabling)}>{busy ? "Disabling…" : "Disable sign-up"}</Button>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
