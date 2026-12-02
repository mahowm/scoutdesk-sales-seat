"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  clearOnboardingSkip,
  onboardingSkipped,
  readActAsCookie,
  writeActAsCookie,
} from "@/lib/act-as";
import { viewingAsLabel, viewingPlace } from "@/lib/admin/act-as-quick";
import { exitActAs } from "@/components/admin/act-as-now";
import { createSalesClient, type SalesClient } from "@/lib/sales/rpc";
import { londonDate } from "@/lib/format";
import { dueTaskCount } from "@/lib/sales/task-due";
import { PROFILE_BANNER, deskBanner, holdProfilePrompt, placeholderPrompt, profileGate } from "@/lib/sales/profile-gate";
import { notificationCounts } from "@/lib/sequences/api";
import { unreadCount } from "@/lib/sequences/model";
import { NotificationMenu } from "@/components/sequences/notification-menu";
import { readAccessHint } from "@/lib/auth/access-status";
import { AAL_WAIT_MESSAGE, clientAalFailureAction, destinationFromAccess, isAalStepUpMessage } from "@/lib/auth/guard";
import { routeForNextStep } from "@/lib/signup/flow";
import { SecurityBanner } from "@/components/auth/security-banner";
import { CLIENT_NAV, clientRoleLabel, isActAsHistoryRefused, isNotAClientUser, postAuthDestination, sidebarIdentity, staffMayOpen } from "@/lib/sales/routing";
import type { MyProfile } from "@/lib/sales/types";
import { createClient } from "@/lib/supabase/client";
import { BrandLogo } from "@/components/brand-logo";
import { Button, cx, LoadingScreen, QuietScreen } from "@/components/ui";
import { BRAND_NAME } from "@/lib/brand";

type DeskContextValue = {
  profile: MyProfile | null;
  sales: SalesClient;
  supabase: SupabaseClient;
  actAsSession: string | null;
  readOnly: boolean;
  reloadProfile: () => Promise<void>;
  endActAs: () => Promise<void>;
  ending: boolean;
};

const DeskContext = createContext<DeskContextValue | null>(null);

export function useDesk() {
  const value = useContext(DeskContext);
  if (!value) throw new Error("useDesk must be used inside the sales seat.");
  return value;
}

const NAV = [...CLIENT_NAV, { href: "/act-as/history", label: "Support access log" }];

function ConfigMissing() {
  return (
    <div className="mx-auto max-w-lg px-6 py-20">
      <BrandLogo tone="light" />
      <h1 className="mt-4 text-xl">This seat needs its public environment variables.</h1>
      <p className="mt-3 text-muted">
        Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY, and NEXT_PUBLIC_SITE_URL, then rebuild.
        The anon key is the public client key. Do not put a service-role key in this app.
      </p>
    </div>
  );
}

export function DeskProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const supabase = useMemo(() => createClient(), []);
  const [actAsSession, setActAsSession] = useState<string | null>(null);
  const [cookieReady, setCookieReady] = useState(false);
  const [profile, setProfile] = useState<MyProfile | null>(null);
  const [staffWithoutClient, setStaffWithoutClient] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [historyChecked, setHistoryChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ending, setEnding] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [unfilled, setUnfilled] = useState<string[]>([]);
  const [todayCount, setTodayCount] = useState(0);
  const [sequenceUnread, setSequenceUnread] = useState(0);
  const [offerAuthenticator, setOfferAuthenticator] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [profileReminder, setProfileReminder] = useState<boolean | null>(null);
  const [profileReminderPath, setProfileReminderPath] = useState<string | null>(null);

  const sales = useMemo(
    () => (supabase ? createSalesClient(supabase, actAsSession) : null),
    [supabase, actAsSession],
  );

  useEffect(() => {
    setActAsSession(readActAsCookie());
    setCookieReady(true);
  }, []);

  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!profile) return;
    const incomplete = profileGate({
      onboardingRequired: profile.onboarding_required,
      skipped: onboardingSkipped(),
      unfilled,
    }) !== "clear";
    if (!incomplete) {
      setProfileReminder(false);
      return;
    }
    setProfileReminder((current) => {
      if (current !== null) return current;
      const seen = window.sessionStorage.getItem("sd_profile_banner_shown") === "1";
      if (!seen) window.sessionStorage.setItem("sd_profile_banner_shown", "1");
      return !seen;
    });
  }, [profile, unfilled]);

  useEffect(() => {
    if (profileReminder !== true) return;
    setProfileReminderPath((current) => current ?? pathname);
  }, [profileReminder, pathname]);

  const reloadProfile = useCallback(async () => {
    if (!sales) return;
    const next = await sales.getMyProfile();
    setProfile(next);
    setError(null);
  }, [sales]);

  useEffect(() => {
    if (!cookieReady || !sales) return;
    let cancelled = false;
    void (async () => {
      try {
        if (supabase && !actAsSession) {
          const hint = await readAccessHint(supabase);
          const stepped = hint ? destinationFromAccess(hint) ?? routeForNextStep(hint.next_step) : null;
          if (stepped && stepped !== "/" && stepped !== pathname) {
            if (!cancelled) router.replace(stepped);
            return;
          }
        }
        const next = await sales.getMyProfile();
        if (cancelled) return;
        setProfile(next);
        setStaffWithoutClient(false);
        setError(null);
        const destination = postAuthDestination({
          profileError: null,
          onboardingRequired: next.onboarding_required,
          onboardingSkipped: onboardingSkipped(),
          actAsActive: Boolean(actAsSession),
        });
        if (destination === "/onboarding") router.replace("/onboarding");
      } catch (err) {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not open the seat.";
        if (isNotAClientUser(message)) {
          if (actAsSession) {
            setProfile(null);
            setStaffWithoutClient(false);
            setError("This act-as session could not open the client seat.");
            return;
          }
          setProfile(null);
          setStaffWithoutClient(true);
          setShowHistory(false);
          setError(null);
          if (!staffMayOpen(pathname, true)) router.replace("/admin");
          return;
        }
        if (isAalStepUpMessage(message)) {
          if (!supabase) return;
          const hinted = destinationFromAccess(await readAccessHint(supabase));
          if (hinted && hinted !== "/") {
            router.replace(hinted);
            return;
          }
          if (hinted === "/") {
            setError(message);
            return;
          }
          const { data: factors } = await supabase.auth.mfa.listFactors();
          const hasVerifiedFactor = (factors?.totp ?? []).length > 0;
          if (clientAalFailureAction({ message, hasVerifiedFactor }) === "challenge") {
            router.replace("/mfa");
            return;
          }
          setError(AAL_WAIT_MESSAGE);
          return;
        }
        if (/sign-in required/i.test(message)) {
          router.replace("/login");
          return;
        }
        setError(message);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cookieReady, sales, router, pathname, actAsSession, supabase]);

  useEffect(() => {
    if (!supabase || !profile || actAsSession) {
      setOfferAuthenticator(false);
      return;
    }
    let cancelled = false;
    void supabase.auth.mfa.listFactors().then(({ data }) => {
      if (!cancelled) setOfferAuthenticator((data?.totp ?? []).length === 0);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, profile, actAsSession]);

  useEffect(() => {
    if (!sales || staffWithoutClient || !profile) {
      setShowHistory(false);
      setHistoryChecked(staffWithoutClient);
      return;
    }
    let cancelled = false;
    setHistoryChecked(false);
    void sales.listActAsSessions().then(
      () => {
        if (cancelled) return;
        setShowHistory(true);
        setHistoryChecked(true);
      },
      (err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "";
        setShowHistory(!isActAsHistoryRefused(message));
        setHistoryChecked(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [sales, staffWithoutClient, profile]);

  useEffect(() => {
    if (!sales || !profile) return;
    let cancelled = false;
    void sales.listLeads().then(async (leads) => {
      const first = (leads ?? []).find((lead) => lead.published_lead_id);
      if (!first || cancelled) return;
      try {
        const detail = await sales.getLead(first.published_lead_id);
        if (cancelled) return;
        setUnfilled(placeholderPrompt(detail.sender?.unfilled_placeholders));
      } catch {
        if (!cancelled) setUnfilled([]);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sales, profile, actAsSession]);

  useEffect(() => {
    if (!profile) return;
    const gate = profileGate({
      onboardingRequired: profile.onboarding_required,
      skipped: onboardingSkipped(),
      unfilled,
    });
    if (gate === "prompt" && pathname !== "/onboarding") {
      holdProfilePrompt();
      router.replace("/onboarding");
    }
  }, [profile, unfilled, pathname, router]);

  useEffect(() => {
    if (!sales || !profile) return;
    let cancelled = false;
    const refresh = () => {
      void sales.listTasks().then((rows) => {
        if (!cancelled) setTodayCount(dueTaskCount(rows ?? [], londonDate()));
      }).catch(() => {
        if (!cancelled) setTodayCount(0);
      });
    };
    refresh();
    window.addEventListener("sd-tasks-changed", refresh);
    return () => {
      cancelled = true;
      window.removeEventListener("sd-tasks-changed", refresh);
    };
  }, [sales, profile]);

  useEffect(() => {
    if (!supabase || !profile) return;
    let cancelled = false;
    void notificationCounts(supabase, actAsSession)
      .then((counts) => {
        if (!cancelled) setSequenceUnread(unreadCount(counts));
      })
      .catch(() => {
        if (!cancelled) setSequenceUnread(0);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, profile, actAsSession]);

  useEffect(() => {
    if (historyChecked && !showHistory && profile && pathname.startsWith("/act-as/history")) {
      router.replace("/leads");
    }
  }, [historyChecked, showHistory, profile, pathname, router]);

  async function endActAs() {
    if (!supabase) return;
    setEnding(true);
    setBannerError(null);
    try {
      await exitActAs(supabase);
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : "Could not exit.");
      setEnding(false);
    }
  }

  async function signOut() {
    clearOnboardingSkip();
    writeActAsCookie(null);
    if (supabase) await supabase.auth.signOut();
    window.location.href = "/login";
  }

  if (!supabase || !sales) return <ConfigMissing />;
  if (!cookieReady || (!profile && !staffWithoutClient && !error)) {
    return <QuietScreen />;
  }
  if (staffWithoutClient && !staffMayOpen(pathname, true)) {
    return <LoadingScreen label="Opening the admin console…" />;
  }
  if (!profile && !staffWithoutClient) {
    return error ? (
      <div className="mx-auto max-w-lg px-6 py-20">
        <h1 className="font-serif text-3xl">{BRAND_NAME} could not open</h1>
        <p className="mt-3 text-muted">{error}</p>
        {error === AAL_WAIT_MESSAGE ? (
          <p className="mt-4 text-sm"><a className="underline" href="/mfa?next=/admin">{BRAND_NAME} staff: set up your authenticator</a></p>
        ) : null}
        <Button className="mt-6" onClick={() => void signOut()}>
          Sign out
        </Button>
      </div>
    ) : (
      <QuietScreen />
    );
  }

  if (profile?.onboarding_required && !onboardingSkipped() && !staffWithoutClient) {
    return <QuietScreen />;
  }

  const actingName = profile?.profile?.display_name || profile?.email || "this user";
  const membership = profile?.memberships?.[0];
  const viewingLabel = viewingAsLabel(
    actingName,
    viewingPlace(membership?.client_name ?? null, membership?.branch_name ?? null, Boolean(membership?.all_branches)),
  );
  const identity = sidebarIdentity({
    displayName: profile?.profile?.display_name,
    companyName: membership?.client_name,
  });
  const readOnly = profile?.acting_as?.mode === "read_only";
  const showBanner = Boolean(profile?.acting_as || (actAsSession && profile));
  const nav = NAV.filter((item) => (item.href === "/act-as/history" ? showHistory && !staffWithoutClient : true));
  const profileOnThisPage = profileReminder === true && (profileReminderPath === null || profileReminderPath === pathname);
  const banner = deskBanner({
    acting: showBanner,
    profile: profileOnThisPage && pathname !== "/today",
    authenticator: offerAuthenticator && profileReminder !== null && !profileOnThisPage && pathname !== "/preferences",
  });

  const value: DeskContextValue = {
    profile,
    sales,
    supabase,
    actAsSession,
    readOnly,
    reloadProfile,
    endActAs,
    ending,
  };

  return (
    <DeskContext.Provider value={value}>
      <div className="md:grid md:grid-cols-[15rem_1fr] md:min-h-screen">
        <aside className="bg-rail text-paper md:min-h-screen">
          <div className="flex items-end justify-between gap-3 px-4 py-4 md:block">
            <div>
              <BrandLogo tone="dark" href="/today" />
              {identity.person ? <p className="mt-2 text-sm text-paper">{identity.person}</p> : null}
              {identity.company ? (
                <p className="mt-1 text-xs text-paper/80">
                  <span className="block text-[0.65rem] uppercase tracking-wide text-paper/50">Company</span>
                  {identity.company}
                </p>
              ) : null}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                className="btn btn-ghost text-sm text-paper md:hidden"
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen((open) => !open)}
              >
                {menuOpen ? "Close" : "Menu"}
              </button>
              <button className="btn btn-ghost text-sm text-paper md:mt-6 md:px-0" onClick={() => void signOut()}>
                Sign out
              </button>
            </div>
          </div>
          <nav className={cx("gap-1 px-2 pb-3 md:block md:px-2", menuOpen ? "grid" : "hidden")}>
            {nav.map((item) => {
              const active = pathname === item.href || pathname.startsWith(`${item.href}/`);
              const className = cx(
                "block rounded-lg px-3 py-2 text-sm",
                active ? "bg-rail-soft text-white" : "text-paper/80 hover:bg-rail-soft",
              );
              if (item.href === "/sequences") {
                return (
                  <div key={item.href} className="relative flex items-center">
                    <Link href={item.href} className={cx(className, "flex-1")}>{item.label}</Link>
                    <NotificationMenu
                      supabase={supabase}
                      session={actAsSession}
                      unread={sequenceUnread}
                      onRead={() => {
                        void notificationCounts(supabase, actAsSession)
                          .then((counts) => setSequenceUnread(unreadCount(counts)))
                          .catch(() => setSequenceUnread(0));
                      }}
                    />
                  </div>
                );
              }
              return (
                <Link key={item.href} href={item.href} className={className}>
                  {item.label}
                  {item.href === "/today" && todayCount > 0 ? (
                    <span className="ml-2 rounded-full bg-copper px-1.5 py-0.5 text-xs text-white">{todayCount}</span>
                  ) : null}
                </Link>
              );
            })}
          </nav>
          <div className="hidden px-4 pb-6 text-xs text-paper/60 md:block">
            {(profile?.memberships ?? []).map((membership) => (
              <p key={membership.client_id} className="mt-2">
                {membership.client_name}
                <span className="block text-paper/40">{clientRoleLabel(membership.role)}</span>
              </p>
            ))}
          </div>
        </aside>
        <div className="min-w-0">
          {banner === "acting" ? (
            <div className="sticky top-[var(--install-offset,0px)] z-20 flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-sm text-warn md:px-4">
              <p className="font-semibold">{viewingLabel}</p>
              <Button variant="danger" onClick={() => void endActAs()} disabled={ending}>
                {ending ? "Exiting…" : "Exit"}
              </Button>
              {bannerError ? <p className="w-full text-sm text-danger">{bannerError}</p> : null}
            </div>
          ) : banner === "profile" ? (
            <div className="sticky top-[var(--install-offset,0px)] z-20 bg-warn-bg px-3 py-2 text-sm text-warn md:px-4">
              <p>{PROFILE_BANNER}</p>
              <Link href="/profile" className="mt-1 inline-block font-semibold underline-offset-2 hover:underline">
                Complete your profile
              </Link>
            </div>
          ) : banner === "authenticator" ? (
            <SecurityBanner onDismiss={() => setOfferAuthenticator(false)} />
          ) : null}
          <main className="px-4 py-6 md:px-8 md:py-8">{children}</main>
        </div>
      </div>
    </DeskContext.Provider>
  );
}
