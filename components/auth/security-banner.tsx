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
    <div className="flex flex-wrap items-center justify-between gap-2 bg-warn-bg px-3 py-2 text-sm text-warn md:px-4">
      <p>Add an authenticator in Preferences when you want extra security.</p>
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
