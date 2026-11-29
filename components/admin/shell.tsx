"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { clearOnboardingSkip, writeActAsCookie } from "@/lib/act-as";
import { isNotAClientUser } from "@/lib/sales/routing";
import { createSalesClient } from "@/lib/sales/rpc";
import { createClient } from "@/lib/supabase/client";
import { cx, LoadingScreen } from "@/components/ui";

const NAV = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/leads", label: "Leads" },
  { href: "/admin/review", label: "Review queue" },
  { href: "/admin/clients", label: "Clients" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/pipeline", label: "Pipeline stages" },
  { href: "/admin/sequences", label: "Sequences" },
  { href: "/admin/connections", label: "Connections" },
  { href: "/admin/spend", label: "Spend" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/act-as", label: "Act as user" },
] as const;

function navActive(pathname: string, href: string): boolean {
  if (href === "/admin") return pathname === "/admin";
  return pathname === href || pathname.startsWith(`${href}/`);
}

export function AdminShell({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = useMemo(() => createClient(), []);
  const [ready, setReady] = useState<"loading" | "staff" | "forbidden" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      setReady("error");
      return;
    }
    // Identify the signed-in user, not an act-as target. Staff have no client row.
    const sales = createSalesClient(supabase, null);
    let cancelled = false;
    void sales
      .getMyProfile()
      .then(() => {
        if (cancelled) return;
        setReady("forbidden");
        router.replace("/leads");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not open the admin console.";
        if (isNotAClientUser(message)) {
          setReady("staff");
          return;
        }
        if (/aal2|mfa/i.test(message)) {
          router.replace("/mfa");
          return;
        }
        if (/sign-in required/i.test(message)) {
          router.replace("/login");
          return;
        }
        setError(message);
        setReady("error");
      });
    return () => {
      cancelled = true;
    };
  }, [router, supabase]);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  async function signOut() {
    clearOnboardingSkip();
    writeActAsCookie(null);
    if (supabase) await supabase.auth.signOut();
    window.location.href = "/login";
  }

  if (ready === "loading") return <LoadingScreen label="Opening the admin console…" />;
  if (ready === "forbidden") return <LoadingScreen label="Returning to your leads…" />;
  if (ready === "error" || !supabase) {
    return (
      <main className="mx-auto max-w-lg px-6 py-20">
        <h1 className="font-serif text-3xl">The admin console could not open</h1>
        <p className="mt-3 text-muted">{error}</p>
      </main>
    );
  }

  const nav = (
    <nav id="admin-nav" aria-label="Admin" className={cx("px-2 pb-4", menuOpen ? "block" : "hidden md:block")}>
      <ul className="grid gap-1">
        {NAV.map((item) => {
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
    <div className="md:grid md:grid-cols-[16rem_1fr] md:min-h-screen">
      <aside className="bg-rail text-paper md:min-h-screen" aria-label="Admin">
        <div className="flex items-center justify-between gap-3 px-4 py-4">
          <div>
            <p className="font-serif text-2xl leading-none">ScoutDesk</p>
            <p className="mt-1 text-xs uppercase tracking-[0.16em] text-paper/70">Admin</p>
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
        <div className="hidden px-4 pb-6 md:block">
          <button type="button" className="btn btn-ghost px-0 text-sm text-paper" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
        {menuOpen ? (
          <div className="px-4 pb-4 md:hidden">
            <button type="button" className="btn btn-ghost px-0 text-sm text-paper" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        ) : null}
      </aside>
      <main className="min-w-0 px-4 py-6 md:px-8 md:py-8">{children}</main>
    </div>
  );
}
