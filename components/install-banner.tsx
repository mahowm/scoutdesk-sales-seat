"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { Button } from "@/components/ui";
import { INSTALL_DISMISS_KEY, installSurface, isIosSafari, type InstallSurface } from "@/lib/pwa/banner";
import { createClient } from "@/lib/supabase/client";
import { BRAND_NAME } from "@/lib/brand";

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function InstallBanner() {
  const pathname = usePathname() || "/";
  const bar = useRef<HTMLDivElement>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [standalone, setStandalone] = useState(false);
  const [installed, setInstalled] = useState(false);
  const [iosSafari, setIosSafari] = useState(false);
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [ready, setReady] = useState(false);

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
      setDismissed(window.localStorage.getItem(INSTALL_DISMISS_KEY) === "1");
    } catch {
      setDismissed(false);
    }
    setReady(true);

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
      media.removeEventListener("change", syncStandalone);
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
      unsubscribe();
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
  }) : "hidden";

  useEffect(() => {
    const root = document.documentElement;
    const node = bar.current;
    if (surface === "hidden" || !node) {
      root.style.removeProperty("padding-bottom");
      return;
    }
    const apply = () => {
      root.style.paddingBottom = `${node.offsetHeight}px`;
    };
    apply();
    const observer = new ResizeObserver(apply);
    observer.observe(node);
    return () => {
      observer.disconnect();
      root.style.removeProperty("padding-bottom");
    };
  }, [surface]);

  if (surface === "hidden") return null;

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(INSTALL_DISMISS_KEY, "1");
    } catch {
      // The banner stays hidden for this visit even if storage is blocked.
    }
  }

  async function install() {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    setPromptEvent(null);
    if (choice.outcome === "dismissed") dismiss();
  }

  return (
    <div ref={bar} className="pointer-events-none fixed inset-x-0 bottom-0 z-50 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
      <div className="pointer-events-auto mx-auto flex max-w-md items-center gap-3 rounded-2xl border border-line bg-card p-3 shadow-lg" role="region" aria-label={`Install ${BRAND_NAME}`}>
        <img src="/icons/icon-192.png" alt="" width={40} height={40} className="h-10 w-10 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">Install {BRAND_NAME}</p>
          <p className="text-sm text-muted">
            {surface === "ios" ? "Tap Share, then Add to Home Screen." : "Open it from your home screen, like an app."}
          </p>
        </div>
        {surface === "prompt" ? (
          <Button type="button" className="shrink-0" onClick={() => void install()}>Install</Button>
        ) : null}
        <button type="button" className="shrink-0 text-sm text-muted underline" onClick={dismiss}>Not now</button>
      </div>
    </div>
  );
}
