"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { clearOnboardingSkip, readActAsCookie, readViewingLabel, writeActAsCookie } from "@/lib/act-as";
import { exitActAs } from "@/components/admin/act-as-now";
import { menuFor, normalizeCan } from "@/lib/admin/access";
import { adminWhoami, type AdminWhoami } from "@/lib/admin/api";
import { AdminProvider } from "@/components/admin/context";
import { createClient } from "@/lib/supabase/client";
import { cx, LoadingScreen } from "@/components/ui";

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
  const [viewing, setViewing] = useState<string | null>(null);
  const [exiting, setExiting] = useState(false);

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
        if (/ScoutDesk staff|Opshand staff/i.test(message)) {
          router.replace("/leads");
          return;
        }
        if (/authenticator|aal2|mfa/i.test(message)) {
          router.replace("/mfa");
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
    setViewing(readActAsCookie() ? readViewingLabel() : null);
  }, [pathname]);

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
  if (!whoami) return <LoadingScreen label="Opening the admin console…" />;

  const items = menuFor(whoami.can, whoami.role);
  const nav = (
    <nav id="admin-nav" aria-label="Admin" className={cx("px-2 pb-4", menuOpen ? "block" : "hidden md:block")}>
      <ul className="grid gap-1">
        {items.map((item) => {
          const active = navActive(pathname, item.href);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={cx(
                  "block rounded-lg px-3 py-2 text-sm",
                  active ? "bg-rail-soft text-white" : "text-paper/80 hover:bg-rail-soft",
                )}
              >
                {item.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );

  return (
    <AdminProvider value={{ supabase, whoami }}>
      <div className="md:grid md:grid-cols-[16rem_1fr] md:min-h-screen">
        <aside className="bg-rail text-paper md:min-h-screen" aria-label="Admin">
          <div className="flex items-center justify-between gap-3 px-4 py-4">
            <div>
              <p className="font-serif text-2xl leading-none">ScoutDesk</p>
              <p className="mt-1 text-xs uppercase tracking-[0.16em] text-paper/70">
                Admin · {whoami.role}
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost text-sm text-paper md:hidden"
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
        <div className="min-w-0">
          {viewing ? (
            <div className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 bg-warn-bg px-4 py-3 text-warn">
              <p className="font-semibold">{viewing}</p>
              <button
                type="button"
                className="btn btn-danger"
                disabled={exiting || !supabase}
                onClick={() => {
                  if (!supabase) return;
                  setExiting(true);
                  void exitActAs(supabase).catch(() => setExiting(false));
                }}
              >
                {exiting ? "Exiting…" : "Exit"}
              </button>
            </div>
          ) : null}
          <main className="px-4 py-6 md:px-8 md:py-8">{children}</main>
        </div>
      </div>
    </AdminProvider>
  );
}
