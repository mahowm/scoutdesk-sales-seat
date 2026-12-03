import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { DeskProvider } from "@/components/desk-provider";
import { ACT_AS_COOKIE, ONBOARDING_SKIP_COOKIE } from "@/lib/act-as";
import { deskOnboardingRedirect } from "@/lib/sales/onboarding-gate";
import { createClient } from "@/lib/supabase/server";

export default async function DeskLayout({ children }: { children: React.ReactNode }) {
  const jar = await cookies();
  const skipped = jar.get(ONBOARDING_SKIP_COOKIE)?.value === "1";
  let onboardingRequired: boolean | null = null;
  const supabase = await createClient();
  if (supabase) {
    const { data: userData } = await supabase.auth.getUser();
    if (userData.user) {
      const actAs = jar.get(ACT_AS_COOKIE)?.value || null;
      const { data, error } = await supabase.schema("sales").rpc("get_my_profile", { p_act_as_session: actAs });
      if (!error && data && typeof data === "object" && "onboarding_required" in data) {
        onboardingRequired = Boolean((data as { onboarding_required?: boolean }).onboarding_required);
      }
    }
  }
  const destination = deskOnboardingRedirect({ onboardingRequired, skipped });
  if (destination) redirect(destination);
  return <DeskProvider>{children}</DeskProvider>;
}
