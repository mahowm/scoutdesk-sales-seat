"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listNotifications, markNotificationsRead } from "@/lib/sequences/api";
import { parseNotifications, type SeatNotification } from "@/lib/sequences/model";
import { canMarkNotifications, isErrorNotification, notificationHref, NOTIFICATIONS_CHANGED, notifyNotificationsChanged } from "@/lib/sequences/notifications";
import { banChecklist, signupAlertClient, suspensionNoteError, type BanRow } from "@/lib/signup/flow";
import { formatWhen } from "@/lib/format";
import { Button, Field, Notice } from "@/components/ui";

export function NotificationMenu({
  supabase,
  session,
  unread,
  onRead,
  onUnread,
  place,
  staffRole,
}: {
  supabase: SupabaseClient;
  session: string | null;
  unread: number;
  onRead: () => void;
  /** Apply a badge change before the request returns. The parent drops in-flight counts. */
  onUnread?: (update: (current: number) => number) => void;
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
  const listEpoch = useRef(0);
  const markingAll = useRef(false);
  const markingIds = useRef(new Set<string>());
  const canMark = canMarkNotifications(session);

  const reload = useCallback(() => {
    setReloadKey((value) => value + 1);
  }, []);

  useEffect(() => {
    if (!open) return;
    const ticket = listEpoch.current;
    let cancelled = false;
    void listNotifications(supabase, session, false)
      .then((result) => {
        if (!cancelled && ticket === listEpoch.current) {
          setItems(parseNotifications(result));
          setError(null);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled && ticket === listEpoch.current) setError(err instanceof Error ? err.message : "Notifications could not be loaded.");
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

  async function mark(ids: string[]) {
    if (!canMark || ids.length === 0 || markingAll.current) return;
    const pending = ids.filter((id) => !markingIds.current.has(id));
    if (pending.length === 0) return;
    for (const id of pending) markingIds.current.add(id);
    const idSet = new Set(pending);
    const previousItems = items;
    const markedUnread = items.filter((item) => idSet.has(item.id) && !item.readAt).length;
    let previousUnread = unread;
    onUnread?.((current) => {
      previousUnread = current;
      return Math.max(0, current - markedUnread);
    });
    listEpoch.current += 1;
    const stamp = new Date().toISOString();
    setItems((current) => current.map((item) => (idSet.has(item.id) && !item.readAt ? { ...item, readAt: stamp } : item)));
    setError(null);
    try {
      await markNotificationsRead(supabase, pending);
      onRead();
      notifyNotificationsChanged();
    } catch (err) {
      listEpoch.current += 1;
      setItems(previousItems);
      onUnread?.(() => previousUnread);
      setError(err instanceof Error ? err.message : "That notification was not marked as read.");
    } finally {
      for (const id of pending) markingIds.current.delete(id);
    }
  }

  async function markAll() {
    if (!canMark || markingAll.current) return;
    markingAll.current = true;
    const previousItems = items;
    let previousUnread = unread;
    onUnread?.((current) => {
      previousUnread = current;
      return 0;
    });
    listEpoch.current += 1;
    const stamp = new Date().toISOString();
    setItems((current) => current.map((item) => (item.readAt ? item : { ...item, readAt: stamp })));
    setError(null);
    try {
      await markNotificationsRead(supabase, null);
      onRead();
      notifyNotificationsChanged();
    } catch (err) {
      listEpoch.current += 1;
      setItems(previousItems);
      onUnread?.(() => previousUnread);
      setError(err instanceof Error ? err.message : "Those notifications were not marked as read.");
    } finally {
      markingAll.current = false;
    }
  }

  function openItem(item: SeatNotification) {
    setOpen(false);
    if (!canMark || item.readAt) return;
    onUnread?.((current) => Math.max(0, current - 1));
    void markNotificationsRead(supabase, [item.id])
      .then(() => {
        onRead();
        notifyNotificationsChanged();
      })
      .catch(() => {
        onUnread?.((current) => current + 1);
      });
  }

  async function disable(clientId: string) {
    const problem = suspensionNoteError(note);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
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
      const result = await response.json() as { bans?: unknown; error?: string };
      if (!response.ok) throw new Error(result.error || "Sign-up was not disabled.");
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
          className="fixed z-30 mt-2 grid max-h-[70vh] min-w-0 gap-2 overflow-x-clip overflow-y-auto rounded-xl bg-paper p-3 text-left text-ink shadow-lg [&>*]:min-w-0 max-sm:inset-x-4 sm:absolute sm:right-0 sm:max-h-[32rem] sm:w-96 sm:max-w-[calc(100vw-2rem)]"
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
            <button type="button" className="min-h-11 text-left text-sm text-copper" onClick={() => void markAll()}>
              Mark all as read
            </button>
          ) : null}
          <ul className="grid min-w-0 gap-2">
            {items.map((item) => {
              const href = hrefFor(item);
              const clientId = place === "staff" ? signupAlertClient(item) : null;
              const read = Boolean(item.readAt);
              const alert = place === "staff" && isErrorNotification(item.kind);
              const text = (
                <>
                  {alert ? (
                    <span className="mb-1 flex items-center gap-1 text-xs font-semibold text-danger">
                      <span aria-hidden="true" className="inline-block h-2 w-2 rounded-full bg-danger" />
                      Alert
                    </span>
                  ) : null}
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
