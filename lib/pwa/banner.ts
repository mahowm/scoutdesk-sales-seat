export const INSTALL_DISMISS_KEY = "sd-pwa-install-dismissed";

/** A year. Not now stays dismissed after a refresh. */
export function installDismissCookie(maxAgeSeconds = 60 * 60 * 24 * 365): string {
  return `${INSTALL_DISMISS_KEY}=1; Path=/; Max-Age=${maxAgeSeconds}; SameSite=Lax`;
}

export function dismissedInstall(input: { stored: string | null; cookie?: string | null }): boolean {
  if (input.stored === "1") return true;
  return (input.cookie || "").split(";").some((part) => part.trim().startsWith(`${INSTALL_DISMISS_KEY}=1`));
}

export type InstallSurface = "prompt" | "ios" | "hidden";

/** Sign-in and authenticator screens never offer install. */
export function isSignInPath(pathname: string): boolean {
  const path = pathname.split("?")[0] || "/";
  return path === "/login" || path.startsWith("/login/")
    || path === "/mfa" || path.startsWith("/mfa/")
    || path === "/auth/callback" || path.startsWith("/auth/callback/");
}

/** Onboarding keeps Skip for now clear. The banner returns once that page is left. */
export function hidesInstallBanner(pathname: string): boolean {
  const path = pathname.split("?")[0] || "/";
  return isSignInPath(path) || path === "/onboarding" || path.startsWith("/onboarding/");
}

export function isIosSafari(input: { userAgent: string; platform?: string; maxTouchPoints?: number }): boolean {
  const ua = input.userAgent || "";
  const iPhone = /iPad|iPhone|iPod/.test(ua);
  const iPadOs = input.platform === "MacIntel" && (input.maxTouchPoints || 0) > 1;
  if (!iPhone && !iPadOs) return false;
  if (/CriOS|FxiOS|EdgiOS|OPiOS|DuckDuckGo/.test(ua)) return false;
  return /WebKit/.test(ua);
}

export function installSurface(input: {
  signedIn: boolean;
  pathname: string;
  dismissed: boolean;
  standalone: boolean;
  installed: boolean;
  hasPrompt: boolean;
  iosSafari: boolean;
  /** The Scout panel is open, so the strip and the card stay out of the way. */
  panelOpen?: boolean;
}): InstallSurface {
  if (!input.signedIn) return "hidden";
  if (hidesInstallBanner(input.pathname)) return "hidden";
  if (input.panelOpen) return "hidden";
  if (input.standalone || input.installed || input.dismissed) return "hidden";
  if (input.hasPrompt) return "prompt";
  if (input.iosSafari) return "ios";
  return "hidden";
}
