"use client";

import { useEffect, useState } from "react";

export function authenticatorDismissKey(userId: string): string {
  return `sd-dismiss-authenticator:${userId}`;
}

const LEGACY_DISMISS_KEY = "sd-dismiss-authenticator-banner";

export function authenticatorBannerDismissed(userId: string): boolean {
  if (!userId || typeof window === "undefined") return true;
  const key = authenticatorDismissKey(userId);
  if (window.localStorage.getItem(key) === "1") return true;
  if (window.localStorage.getItem(LEGACY_DISMISS_KEY) === "1") {
    window.localStorage.setItem(key, "1");
    return true;
  }
  return false;
}

export function dismissAuthenticatorBanner(userId: string): void {
  if (!userId) return;
  window.localStorage.setItem(authenticatorDismissKey(userId), "1");
}

export function SecurityBanner({ userId, onDismiss }: { userId: string; onDismiss: () => void }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(Boolean(userId) && !authenticatorBannerDismissed(userId));
  }, [userId]);

  if (!visible) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-sm text-warn md:px-4">
      <p>Add an authenticator in Preferences when you want extra security.</p>
      <button
        type="button"
        className="font-semibold underline"
        onClick={() => {
          dismissAuthenticatorBanner(userId);
          setVisible(false);
          onDismiss();
        }}
      >
        Dismiss
      </button>
    </div>
  );
}
