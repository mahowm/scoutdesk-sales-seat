"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { clearOnboardingSkip, readActAsCookie, writeActAsCookie } from "@/lib/act-as";
import { menuFor, normalizeCan } from "@/lib/admin/access";
import { showBotsNav } from "@/lib/admin/bots";
import { clientHomeDuringActAs } from "@/lib/sales/routing";
import { isAalStepUpMessage, STAFF_AUTHENTICATOR_PATH } from "@/lib/auth/guard";
import { adminWhoami, type AdminWhoami } from "@/lib/admin/api";
import { adminStaffActionCount } from "@/lib/admin/staff-actions-api";
import { STAFF_ACTION_BADGE_MS, STAFF_ACTIONS_CHANGED } from "@/lib/admin/staff-actions";
import { adminSequenceCounts } from "@/lib/admin/sequence-staff";
import { notificationCounts } from "@/lib/sequences/api";
import { approvalBadge, unreadCount } from "@/lib/sequences/model";
import { NOTIFICATIONS_CHANGED } from "@/lib/sequences/notifications";
import { NotificationMenu } from "@/components/sequences/notification-menu";
import { AdminProvider } from "@/components/admin/context";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { cx, LoadingScreen, QuietScreen } from "@/components/ui";
import { BRAND_NAME } from "@/lib/brand";

function navActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = useMemo(() => createClient(), []);
  const [whoami, setWhoami] = useState<AdminWhoami | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [checked, setChecked] = useState(false);
  const [acting, setActing] = useState(false);
  const [sequenceBadge, setSequenceBadge] = useState(0);
  const [actionBadge, setActionBadge] = useState(0);
  const [unread, setUnread] = useState(0);
  const unreadEpoch = useRef(0);
  const refreshUnread = useCallback(() => {
    if (!supabase) return;
    const ticket = ++unreadEpoch.current;
    void notificationCounts(supabase, null)
      .then((counts) => {
        if (ticket === unreadEpoch.current) setUnread(unreadCount(counts));
      })
      .catch(() => {
        if (ticket === unreadEpoch.current) setUnread(0);
      });
  }, [supabase]);
  const adjustUnread = useCallback((update: (current: number) => number) => {
    unreadEpoch.current += 1;
    setUnread((current) => update(current));
  }, []);
  const [callRequestsOn, setCallRequestsOn] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    let cancelled = false;
    void adminWhoami(supabase)
      .then((identity) => {
        if (cancelled) return;
        setWhoami({ ...identity, can: normalizeCan(identity.can) });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not open the admin console.";
        if (new RegExp(`${BRAND_NAME} staff|Opshand staff`, "i").test(message)) {
          router.replace("/today");
          return;
        }
        if (isAalStepUpMessage(message)) {
          router.replace(STAFF_AUTHENTICATOR_PATH);
          return;
        }
        if (/sign in to continue/i.test(message)) {
          router.replace("/login");
          return;
        }
        setError(message);
      });
    return () => {
      cancelled = true;
    };
  }, [router, supabase]);

  useEffect(() => {
    setMenuOpen(false);
    const home = clientHomeDuringActAs(pathname, Boolean(readActAsCookie()));
    setActing(Boolean(home));
    setChecked(true);
    if (home) router.replace(home);
  }, [pathname, router]);

  useEffect(() => {
    if (!supabase || !whoami) return;
    let cancelled = false;
    const loadBadge = () => {
      void adminStaffActionCount(supabase)
        .then((count) => {
          if (!cancelled) setActionBadge(count.badge);
        })
        .catch(() => {
          if (!cancelled) setActionBadge(0);
        });
    };
    loadBadge();
    const timer = window.setInterval(loadBadge, STAFF_ACTION_BADGE_MS);
    window.addEventListener(STAFF_ACTIONS_CHANGED, loadBadge);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      window.removeEventListener(STAFF_ACTIONS_CHANGED, loadBadge);
    };
  }, [supabase, whoami]);

  useEffect(() => {
    if (!supabase || !whoami) return;
    let cancelled = false;
    void adminSequenceCounts(supabase)
      .then((counts) => {
        if (!cancelled) setSequenceBadge(approvalBadge(counts));
      })
      .catch(() => {
        if (!cancelled) setSequenceBadge(0);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, whoami, pathname]);

  useEffect(() => {
    if (!supabase || !whoami) return;
    refreshUnread();
    window.addEventListener(NOTIFICATIONS_CHANGED, refreshUnread);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, refreshUnread);
  }, [supabase, whoami, pathname, refreshUnread]);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/scout/call-request")
      .then((response) => response.json())
      .then((body: { enabled?: boolean }) => {
        if (!cancelled && body?.enabled === true) setCallRequestsOn(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  async function signOut() {
    clearOnboardingSkip();
    writeActAsCookie(null);
    if (supabase) await supabase.auth.signOut();
    window.location.href = "/login";
  }

  if (error || !supabase) {
    return (
      <main className="mx-auto max-w-lg px-6 py-20">
        <h1 className="font-serif text-3xl">The admin console could not open</h1>
        <p className="mt-3 text-muted">{error}</p>
      </main>
    );
  }
  if (!checked || acting) return acting ? <LoadingScreen label="Opening the seat…" /> : <QuietScreen />;
  if (!whoami) return <LoadingScreen label="Opening the admin console…" />;

  const items = [
    ...menuFor(whoami.can, whoami.role, { bots: showBotsNav(whoami.role) }),
    ...(callRequestsOn ? [{ href: "/admin/call-requests", label: "Call requests" }] : []),
  ];
  const nav = (
    <nav id="admin-nav" aria-label="Admin" className={cx("min-w-0 px-2 pb-4", menuOpen ? "block" : "hidden md:block")}>
      <ul className="grid min-w-0 gap-1">
        {items.map((item) => {
          const active = navActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "block min-w-0 rounded-lg px-3 py-2 text-sm [overflow-wrap:anywhere]",
                  active ? "bg-rail-soft text-white" : "text-paper/80 hover:bg-rail-soft",
                )}
              >
                {item.label}
                {item.href === "/admin/actions" && actionBadge > 0 ? (
                  <span className="ml-2 rounded-full bg-copper px-1.5 py-0.5 text-xs text-white" aria-label={`${actionBadge} open actions`}>{actionBadge}</span>
                ) : null}
                {item.href === "/admin/lead-pipelines" && sequenceBadge > 0 ? (
                  <span className="ml-2 rounded-full bg-copper px-1.5 py-0.5 text-xs text-white">{sequenceBadge}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <AdminProvider value={{ supabase, whoami }}>
      <div className="max-w-full min-w-0 md:grid md:min-h-screen md:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="max-w-full min-w-0 bg-rail text-paper md:min-h-screen" aria-label="Admin">
          <div className="flex min-w-0 items-center justify-between gap-3 px-4 py-4">
            <div className="min-w-0">
              <BrandLogo tone="dark" href="/admin" />
              <p className="mt-1 min-w-0 text-xs uppercase tracking-[0.16em] text-paper/70 [overflow-wrap:anywhere]">Admin · {whoami.role}</p>
            </div>
            <button
              type="button"
              className="btn btn-ghost shrink-0 text-sm text-paper md:hidden"
              aria-expanded={menuOpen}
              aria-controls="admin-nav"
              onClick={() => setMenuOpen((open) => !open)}
            >
              {menuOpen ? "Close" : "Menu"}
            </button>
          </div>
          {nav}
          <div className={cx("px-4 pb-6", menuOpen ? "block" : "hidden md:block")}>
            <button type="button" className="btn btn-ghost px-0 text-sm text-paper" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </aside>
        <main className="max-w-full min-w-0 px-4 py-6 md:px-8 md:py-8">
          <div className="mb-4 flex min-w-0 justify-end">
            <NotificationMenu
              supabase={supabase}
              session={null}
              unread={unread}
              place="staff"
              staffRole={whoami.role}
              onUnread={adjustUnread}
              onRead={refreshUnread}
            />
          </div>
          {children}
        </main>
      </div>
    </AdminProvider>
  );
}
