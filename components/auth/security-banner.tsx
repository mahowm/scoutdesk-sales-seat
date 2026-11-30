"use client";

import { useEffect, useState } from "react";

const DISMISS_KEY = "sd-dismiss-authenticator-banner";

export function authenticatorBannerDismissed(): boolean {
  if (typeof window === "undefined") return true;
  return window.localStorage.getItem(DISMISS_KEY) === "1";
}

export function dismissAuthenticatorBanner(): void {
  window.localStorage.setItem(DISMISS_KEY, "1");
}

export function SecurityBanner({ onDismiss }: { onDismiss: () => void }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    setVisible(!authenticatorBannerDismissed());
  }, []);

  if (!visible) return null;

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 bg-warn-bg px-4 py-3 text-sm text-warn">
      <p>Add an authenticator app for extra security. You can do that in Preferences. The seat stays open either way.</p>
      <button
        type="button"
        className="font-semibold underline"
        onClick={() => {
          dismissAuthenticatorBanner();
          setVisible(false);
          onDismiss();
        }}
      >
        Dismiss
      </button>
    </div>
  );
}
