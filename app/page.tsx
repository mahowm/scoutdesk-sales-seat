"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { EmailOtpType } from "@supabase/supabase-js";
import { onboardingSkipped, readActAsCookie } from "@/lib/act-as";
import { createSalesClient } from "@/lib/sales/rpc";
import { pathUsingAccessStatus, readAccessHint } from "@/lib/auth/access-status";
import { adoptEmailLink, emailLinkFromUrl, unsignedHomeGoesToLogin } from "@/lib/auth/email-link";
import { AAL_WAIT_MESSAGE, clientAalFailureAction, CODE_ALREADY_USED, destinationFromAccess, isAalStepUpMessage } from "@/lib/auth/guard";
import { isNotAClientUser, postAuthDestination } from "@/lib/sales/routing";
import { routeForNextStep } from "@/lib/signup/flow";
import { createClient } from "@/lib/supabase/client";
import { QuietScreen } from "@/components/ui";
import { BRAND_NAME } from "@/lib/brand";

export default function HomePage() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const link = emailLinkFromUrl({ search: window.location.search, hash: window.location.hash });
    const supabase = createClient({ detectSessionInUrl: false });
    if (!supabase) {
      setError("Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY, then rebuild.");
      return;
    }
    const actAsActive = Boolean(readActAsCookie());
    // Role is the signed-in user. An act-as cookie must not make staff look like a client.
    const sales = createSalesClient(supabase, null);
    let cancelled = false;
    void (async () => {
      if (link.kind === "none") {
        const { data } = await supabase.auth.getSession();
        if (cancelled) return;
        if (unsignedHomeGoesToLogin({ link, hasSession: Boolean(data.session) })) {
          router.replace("/login");
          return;
        }
      } else {
        const adopted = await adoptEmailLink({
          exchangeCodeForSession: (code) => supabase.auth.exchangeCodeForSession(code),
          verifyOtp: (args) => supabase.auth.verifyOtp({ token_hash: args.token_hash, type: args.type as EmailOtpType }),
          setSession: (args) => supabase.auth.setSession(args),
          getSession: async () => {
            const { data } = await supabase.auth.getSession();
            return { data: { session: data.session } };
          },
        }, link);
        window.history.replaceState(null, "", window.location.pathname);
        if (!adopted) {
          router.replace(`/login?step=code&error=${encodeURIComponent(CODE_ALREADY_USED)}`);
          return;
        }
      }
      const hint = await readAccessHint(supabase);
      if (cancelled) return;
      const stepped = hint ? destinationFromAccess(hint) ?? routeForNextStep(hint.next_step) : null;
      if (stepped && stepped !== "/") {
        router.replace(stepped);
        return;
      }
      return sales.getMyProfile();
    })()
      .then((profile) => {
        if (cancelled || !profile) return;
        router.replace(
          postAuthDestination({
            profileError: null,
            onboardingRequired: profile.onboarding_required,
            onboardingSkipped: onboardingSkipped(),
            actAsActive,
          }),
        );
      })
      .catch(async (err: unknown) => {
        if (cancelled) return;
        const message = err instanceof Error ? err.message : "Could not open the seat.";
        if (isNotAClientUser(message)) {
          router.replace(
            postAuthDestination({
              profileError: message,
              onboardingRequired: false,
              onboardingSkipped: false,
              actAsActive,
            }),
          );
          return;
        }
        if (isAalStepUpMessage(message)) {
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
            router.replace(await pathUsingAccessStatus(supabase, "/mfa"));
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
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  if (error) {
    return (
      <main className="mx-auto max-w-lg px-6 py-20">
        <h1 className="font-serif text-3xl">The seat could not open</h1>
        <p className="mt-3 text-muted">{error}</p>
        {error === AAL_WAIT_MESSAGE ? (
          <p className="mt-4 text-sm">
            <a className="underline" href="/mfa?next=/admin">{BRAND_NAME} staff: set up your authenticator</a>
          </p>
        ) : null}
      </main>
    );
  }
  return <QuietScreen />;
}
