export const ACT_AS_COOKIE = "sd_act_as";
export const ONBOARDING_SKIP_KEY = "sd_onboarding_skip";

export function readActAsCookie(): string | null {
  if (typeof document === "undefined") return null;
  const parts = document.cookie.split("; ");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq) !== ACT_AS_COOKIE) continue;
    const value = decodeURIComponent(part.slice(eq + 1));
    return value || null;
  }
  return null;
}

export function writeActAsCookie(sessionId: string | null) {
  if (typeof document === "undefined") return;
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  if (!sessionId) {
    document.cookie = `${ACT_AS_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
    return;
  }
  const eightHours = 60 * 60 * 8;
  document.cookie = `${ACT_AS_COOKIE}=${encodeURIComponent(sessionId)}; Path=/; Max-Age=${eightHours}; SameSite=Lax${secure}`;
}

export function onboardingSkipped(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  return sessionStorage.getItem(ONBOARDING_SKIP_KEY) === "1";
}

export function skipOnboarding() {
  sessionStorage.setItem(ONBOARDING_SKIP_KEY, "1");
}

export function clearOnboardingSkip() {
  sessionStorage.removeItem(ONBOARDING_SKIP_KEY);
}
