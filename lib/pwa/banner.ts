export const INSTALL_DISMISS_KEY = "sd-pwa-install-dismissed";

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
}): InstallSurface {
  if (!input.signedIn) return "hidden";
  if (hidesInstallBanner(input.pathname)) return "hidden";
  if (input.standalone || input.installed || input.dismissed) return "hidden";
  if (input.hasPrompt) return "prompt";
  if (input.iosSafari) return "ios";
  return "hidden";
}
