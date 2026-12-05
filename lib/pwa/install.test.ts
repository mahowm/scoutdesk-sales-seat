import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import test from "node:test";
import { BRAND_NAME } from "@/lib/brand";
import { authRedirect } from "@/lib/auth/guard";
import { dismissedInstall, INSTALL_DISMISS_KEY, hidesInstallBanner, installDismissCookie, installSurface, isIosSafari, isSignInPath } from "@/lib/pwa/banner";

const policySource = readFileSync(new URL("../../public/pwa-policy.js", import.meta.url), "utf8");
const workerSource = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const manifest = JSON.parse(readFileSync(new URL("../../public/manifest.webmanifest", import.meta.url), "utf8")) as {
  name: string;
  short_name: string;
  start_url: string;
  display: string;
  theme_color: string;
  background_color: string;
  icons: Array<{ src: string; sizes: string; purpose?: string }>;
};

function loadPolicy() {
  const sandbox: { URL: typeof URL; requestShouldBeCached?: (url: string, mode: string, origin: string, method: string) => boolean; SCOUTDESK_CACHE?: string } = { URL };
  runInContext(policySource, createContext(sandbox));
  if (!sandbox.requestShouldBeCached) throw new Error("requestShouldBeCached missing");
  return sandbox.requestShouldBeCached;
}

const shouldCache = loadPolicy();
const ORIGIN = "https://app.scoutdesk.co.uk";

function cached(url: string, mode = "no-cors", method = "GET") {
  return shouldCache(url, mode, ORIGIN, method);
}

test("the install banner waits for a signed-in browser that can install", () => {
  const base = { signedIn: true, pathname: "/today", dismissed: false, standalone: false, installed: false, hasPrompt: false, iosSafari: false };
  assert.equal(installSurface(base), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true }), "prompt");
  assert.equal(installSurface({ ...base, iosSafari: true }), "ios");
  assert.equal(installSurface({ ...base, hasPrompt: true, iosSafari: true }), "prompt");
  assert.equal(installSurface({ ...base, hasPrompt: true, signedIn: false }), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true, pathname: "/login" }), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true, pathname: "/onboarding" }), "hidden");
  assert.equal(hidesInstallBanner("/onboarding"), true);
  assert.equal(hidesInstallBanner("/today"), false);
  assert.equal(installSurface({ ...base, hasPrompt: true, pathname: "/mfa" }), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true, pathname: "/mfa?next=/admin" }), "hidden");
  assert.equal(installSurface({ ...base, iosSafari: true, pathname: "/auth/callback" }), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true, dismissed: true }), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true, panelOpen: true }), "hidden");
  assert.equal(installSurface({ ...base, iosSafari: true, panelOpen: true }), "hidden");
  assert.equal(dismissedInstall({ stored: "1", cookie: "" }), true);
  assert.equal(dismissedInstall({ stored: null, cookie: `${INSTALL_DISMISS_KEY}=1` }), true);
  assert.equal(dismissedInstall({ stored: null, cookie: "other=1" }), false);
  assert.match(installDismissCookie(), new RegExp(`^${INSTALL_DISMISS_KEY}=1; Path=/; Max-Age=\\d+; SameSite=Lax$`));
  assert.equal(installSurface({ ...base, hasPrompt: true, standalone: true }), "hidden");
  assert.equal(installSurface({ ...base, hasPrompt: true, installed: true }), "hidden");
  assert.equal(isSignInPath("/login"), true);
  assert.equal(isSignInPath("/today"), false);
  assert.equal(INSTALL_DISMISS_KEY, "sd-pwa-install-dismissed");
  assert.equal(isIosSafari({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1" }), true);
  assert.equal(isIosSafari({ userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/120.0.0.0 Mobile/15E148 Safari/604.1" }), false);
  assert.equal(isIosSafari({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" }), false);
  assert.equal(isIosSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 0 }), false);
  assert.equal(isIosSafari({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15", platform: "MacIntel", maxTouchPoints: 5 }), true);
});

test("the service worker caches only hashed assets and icons", () => {
  assert.match(workerSource, /importScripts\("\/pwa-policy\.js"\)/);
  assert.match(workerSource, /skipWaiting/);
  assert.match(workerSource, /clients\.claim/);
  assert.match(workerSource, /scoutdesk-static-/);
  assert.equal(cached(`${ORIGIN}/_next/static/chunks/app.js`), true);
  assert.equal(cached(`${ORIGIN}/icons/icon-192.png`), true);
  assert.equal(cached(`${ORIGIN}/icons/icon-512.png`), true);
  assert.equal(cached(`${ORIGIN}/icons/icon-maskable-512.png`), true);
  assert.equal(cached(`${ORIGIN}/apple-touch-icon.png`), true);

  assert.equal(cached(`${ORIGIN}/today`, "navigate"), false);
  assert.equal(cached(`${ORIGIN}/`, "navigate"), false);
  assert.equal(cached(`${ORIGIN}/admin/users`, "navigate"), false);
  assert.equal(cached(`${ORIGIN}/api/scout`, "cors", "POST"), false);
  assert.equal(cached(`${ORIGIN}/api/scout`, "cors", "GET"), false);
  assert.equal(cached(`${ORIGIN}/api/scout/history`), false);
  assert.equal(cached(`${ORIGIN}/api/scout/jobs/job-1`), false);
  assert.equal(cached(`${ORIGIN}/.netlify/functions/scout-turn-background`, "cors", "POST"), false);
  assert.equal(cached(`${ORIGIN}/.netlify/functions/scout-turn-background`), false);
  assert.equal(cached(`${ORIGIN}/auth/callback`, "navigate"), false);
  assert.equal(cached(`${ORIGIN}/auth/callback`), false);
  assert.equal(cached(`${ORIGIN}/mfa`, "navigate"), false);
  assert.equal(cached(`${ORIGIN}/login`, "navigate"), false);
  assert.equal(cached("https://cwjfwoepwuqyusumwfqn.supabase.co/auth/v1/token", "cors", "POST"), false);
  assert.equal(cached("https://cwjfwoepwuqyusumwfqn.supabase.co/rest/v1/rpc/scout_get_messages"), false);
  assert.equal(cached(`${ORIGIN}/brand/scoutdesk-logo.svg`), false);
  assert.equal(cached(`${ORIGIN}/sequences`), false);
  assert.equal(cached(`${ORIGIN}/lead-pipelines`), false);

  assert.equal(authRedirect({ path: "/manifest.webmanifest", aal: null }), null);
  assert.equal(authRedirect({ path: "/sw.js", aal: null }), null);
  assert.equal(authRedirect({ path: "/api/scout", aal: null }), null);
  assert.equal(authRedirect({ path: "/.netlify/functions/scout-turn-background", aal: null }), null);
  assert.equal(authRedirect({ path: "/today", aal: null }), "/login");
});

test("the manifest names ScoutDesk and points at the generated icons", () => {
  assert.equal(manifest.name, BRAND_NAME);
  assert.equal(manifest.short_name, BRAND_NAME);
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.theme_color, "#241f1a");
  assert.equal(manifest.background_color, "#f3efe6");
  const icons = manifest.icons;
  assert.ok(icons.some((icon) => icon.sizes === "192x192" && icon.src === "/icons/icon-192.png"));
  assert.ok(icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "any"));
  assert.ok(icons.some((icon) => icon.sizes === "512x512" && icon.purpose === "maskable"));
  for (const icon of icons) {
    readFileSync(new URL(`../../public${icon.src}`, import.meta.url));
  }
  readFileSync(new URL("../../public/apple-touch-icon.png", import.meta.url));
  const layout = readFileSync(new URL("../../app/layout.tsx", import.meta.url), "utf8");
  assert.match(layout, /manifest: "\/manifest.webmanifest"/);
  assert.match(layout, /apple-touch-icon\.png/);
  assert.match(layout, /mobile-web-app-capable/);
  assert.match(layout, /themeColor: "#241f1a"/);
});
