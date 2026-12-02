/**
 * What the service worker may cache. Everything else is left to the network,
 * including navigations, APIs, Netlify functions, auth, and Supabase.
 * Keep this in step with the tests in lib/pwa/install.test.ts.
 */
var SCOUTDESK_CACHE = "scoutdesk-static-v1";

function requestShouldBeCached(rawUrl, mode, origin, method) {
  if (method && method !== "GET") return false;
  if (mode === "navigate") return false;
  var url;
  try {
    url = new URL(rawUrl);
  } catch (error) {
    return false;
  }
  if (origin && url.origin !== origin) return false;
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  var host = url.hostname;
  if (host === "supabase.co" || host.endsWith(".supabase.co") || host.endsWith(".supabase.in")) return false;
  var path = url.pathname;
  if (path === "/api" || path.indexOf("/api/") === 0) return false;
  if (path === "/.netlify" || path.indexOf("/.netlify/") === 0) return false;
  if (path === "/auth" || path.indexOf("/auth/") === 0) return false;
  if (path === "/login" || path.indexOf("/login/") === 0) return false;
  if (path === "/mfa" || path.indexOf("/mfa/") === 0) return false;
  if (path.indexOf("/_next/static/") === 0) return true;
  if (path.indexOf("/icons/") === 0) return true;
  if (path === "/apple-touch-icon.png") return true;
  return false;
}
