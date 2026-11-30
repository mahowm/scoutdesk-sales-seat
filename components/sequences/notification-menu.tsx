"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { listNotifications, markNotificationsRead } from "@/lib/sequences/api";
import { parseNotifications, type SeatNotification } from "@/lib/sequences/model";
import { formatWhen } from "@/lib/format";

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
  const [error, setError] = useState<string | null>(null);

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
        <span className="absolute left-0 z-30 mt-2 grid w-72 gap-2 rounded-xl bg-paper p-3 text-ink shadow-lg" role="menu">
          {error ? <span className="text-sm text-danger">{error}</span> : null}
          {items.length === 0 && !error ? <span className="text-sm text-muted">No unread notifications.</span> : null}
          {items.map((item) => (
            <button key={item.id} type="button" className="rounded-lg px-2 py-2 text-left text-sm hover:bg-sky" onClick={() => void openItem(item)}>
              <span className="block font-semibold">{item.title}</span>
              {item.body ? <span className="block text-muted">{item.body}</span> : null}
              {item.at ? <span className="block text-xs text-muted">{formatWhen(item.at)}</span> : null}
            </button>
          ))}
          {items.length > 0 ? (
            <button type="button" className="text-left text-sm text-copper" onClick={() => void markAll()}>Mark all read</button>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
