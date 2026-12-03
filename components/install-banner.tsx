"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui";
import { dismissedInstall, INSTALL_DISMISS_KEY, installDismissCookie, installSurface, isIosSafari, type InstallSurface } from "@/lib/pwa/banner";
import { createClient } from "@/lib/supabase/client";
import { BRAND_NAME } from "@/lib/brand";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallBanner() {
  const pathname = usePathname() || "/";
  const bar = useRef<HTMLDivElement>(null);
  const [compactTop, setCompactTop] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [iosSafari, setIosSafari] = useState(false);
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [ready, setReady] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);

  useEffect(() => {
    const media = window.matchMedia("(display-mode: standalone)");
    const nav = window.navigator as Navigator & { standalone?: boolean };
    const syncStandalone = () => setStandalone(media.matches || nav.standalone === true);
    syncStandalone();
    media.addEventListener("change", syncStandalone);
    setIosSafari(isIosSafari({
      userAgent: window.navigator.userAgent,
      platform: window.navigator.platform,
      maxTouchPoints: window.navigator.maxTouchPoints,
    }));
    try {
      setDismissed(dismissedInstall({
        stored: window.localStorage.getItem(INSTALL_DISMISS_KEY),
        cookie: document.cookie,
      }));
    } catch {
      setDismissed(dismissedInstall({ stored: null, cookie: document.cookie }));
    }
    setReady(true);
    const syncPanel = () => setPanelOpen(document.documentElement.dataset.scoutPanel === "open");
    syncPanel();
    const panelObserver = new MutationObserver(syncPanel);
    panelObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["data-scout-panel"] });
    const narrow = window.matchMedia("(max-width: 767px)");
    const applyNarrow = () => setCompactTop(narrow.matches);
    applyNarrow();
    narrow.addEventListener("change", applyNarrow);

    const onPrompt = (event: Event) => {
      event.preventDefault();
      setPromptEvent(event as InstallPromptEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setPromptEvent(null);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }

    const supabase = createClient();
    let unsubscribe = () => {};
    if (supabase) {
      void supabase.auth.getSession().then(({ data }) => setSignedIn(Boolean(data.session)));
      const subscription = supabase.auth.onAuthStateChange((_event, session) => {
        setSignedIn(Boolean(session));
      });
      unsubscribe = () => subscription.data.subscription.unsubscribe();
    }

    return () => {
      narrow.removeEventListener("change", applyNarrow);
      media.removeEventListener("change", syncStandalone);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      unsubscribe();
      panelObserver.disconnect();
    };
  }, []);

  const surface: InstallSurface = ready ? installSurface({
    signedIn,
    pathname,
    dismissed,
    standalone,
    installed,
    hasPrompt: Boolean(promptEvent),
    iosSafari,
    panelOpen,
  }) : "hidden";

  useEffect(() => {
    const root = document.documentElement;
    const node = bar.current;
    if (surface === "hidden" || !node) {
      root.style.removeProperty("padding-bottom");
      return;
    }
    const apply = () => {
      const space = `${node.offsetHeight}px`;
      if (compactTop) {
        root.style.paddingTop = space;
        root.style.setProperty("--install-offset", space);
        root.style.removeProperty("padding-bottom");
      } else {
        root.style.paddingBottom = space;
        root.style.removeProperty("padding-top");
        root.style.removeProperty("--install-offset");
      }
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("padding-bottom");
      root.style.removeProperty("padding-top");
      root.style.removeProperty("--install-offset");
    };
  }, [surface, compactTop, panelOpen]);

  if (surface === "hidden") return null;

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(INSTALL_DISMISS_KEY, "1");
    } catch {
      // The cookie still keeps Not now for later visits.
    }
    document.cookie = installDismissCookie();
  }

  async function install() {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    setPromptEvent(null);
    if (choice.outcome === "dismissed") dismiss();
  }

  return (
    <div
      ref={bar}
      className={compactTop
        ? "pointer-events-none fixed inset-x-0 top-0 z-50"
        : "pointer-events-none fixed inset-x-0 bottom-0 z-50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"}
    >
      <div
        className={compactTop
          ? "pointer-events-auto flex items-center gap-2 border-b border-line bg-card px-3 py-2"
          : "pointer-events-auto mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-line bg-card p-3 shadow-lg"}
        role="region"
        aria-label={`Install ${BRAND_NAME}`}
      >
        <img src="/icons/icon-192.png" alt="" width={40} height={40} className={compactTop ? "h-6 w-6 shrink-0 rounded-md" : "h-10 w-10 shrink-0 rounded-xl"} />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Install {BRAND_NAME}</p>
          {compactTop && surface === "ios" ? (
            <p className="text-xs text-muted">Tap Share, then Add to Home Screen.</p>
          ) : compactTop ? null : (
            <p className="text-sm text-muted">
              {surface === "ios" ? "Tap Share, then Add to Home Screen." : "Open it from your home screen, like an app."}
            </p>
          )}
        </div>
        {surface === "prompt" ? (
          <Button type="button" className="shrink-0" onClick={() => void install()}>Install</Button>
        ) : null}
        <button type="button" className="shrink-0 text-sm text-muted underline" onClick={dismiss}>Not now</button>
      </div>
    </div>
  );
}
