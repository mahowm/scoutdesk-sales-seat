export const ACT_AS_COOKIE = "sd_act_as";
export const ONBOARDING_SKIP_KEY = "sd_onboarding_skip";
export const ONBOARDING_SKIP_COOKIE = "sd_onboarding_skip";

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

export function onboardingSkipCookie(header: string | null | undefined): boolean {
  if (!header) return false;
  return header.split(";").some((part) => part.trim() === `${ONBOARDING_SKIP_COOKIE}=1`);
}

export function onboardingSkipped(): boolean {
  if (typeof document === "undefined") return false;
  if (window.sessionStorage.getItem(ONBOARDING_SKIP_KEY) === "1") return true;
  return onboardingSkipCookie(document.cookie);
}

export function skipOnboarding() {
  sessionStorage.setItem(ONBOARDING_SKIP_KEY, "1");
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ONBOARDING_SKIP_COOKIE}=1; Path=/; SameSite=Lax${secure}`;
}

export function clearOnboardingSkip() {
  sessionStorage.removeItem(ONBOARDING_SKIP_KEY);
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ONBOARDING_SKIP_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`;
}

const RETURN_KEY = "sd_act_as_return";
const RECENT_KEY = "sd_act_as_recent";
const LABEL_KEY = "sd_act_as_label";

export type RecentActAs = {
  userId: string;
  name: string;
  place: string;
  clientId: string | null;
  at: string;
};

export function safeAdminReturn(path: string | null | undefined): string {
  if (!path || !path.startsWith("/admin") || path.startsWith("//") || path.includes("://")) return "/admin";
  return path;
}

export function rememberActAsReturn(path: string) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(RETURN_KEY, safeAdminReturn(path));
}

export function consumeActAsReturn(): string {
  if (typeof sessionStorage === "undefined") return "/admin";
  const path = sessionStorage.getItem(RETURN_KEY);
  sessionStorage.removeItem(RETURN_KEY);
  return safeAdminReturn(path);
}

export function rememberRecentActAs(entry: RecentActAs) {
  if (typeof sessionStorage === "undefined") return;
  const current = readRecentActAs().filter((item) => item.userId !== entry.userId);
  sessionStorage.setItem(RECENT_KEY, JSON.stringify([entry, ...current].slice(0, 8)));
}

export function rememberViewingLabel(label: string) {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(LABEL_KEY, label);
}

export function readViewingLabel(): string | null {
  if (typeof sessionStorage === "undefined") return null;
  return sessionStorage.getItem(LABEL_KEY);
}

export function clearViewingLabel() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(LABEL_KEY);
}

export function readRecentActAs(): RecentActAs[] {
  if (typeof sessionStorage === "undefined") return [];
  try {
    const parsed = JSON.parse(sessionStorage.getItem(RECENT_KEY) || "[]") as RecentActAs[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
