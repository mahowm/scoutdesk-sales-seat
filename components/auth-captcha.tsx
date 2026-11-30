"use client";

import { useEffect, useRef } from "react";
import { captchaSiteKey } from "@/lib/signup/flow";

type Widget = {
  render: (el: HTMLElement, options: { sitekey: string; callback: (token: string) => void; "expired-callback"?: () => void }) => string;
  reset: (id?: string) => void;
};

declare global {
  interface Window {
    hcaptcha?: Widget;
    turnstile?: Widget;
  }
}

export function captchaProvider(siteKey: string): "turnstile" | "hcaptcha" {
  return /^[01]x/i.test(siteKey) ? "turnstile" : "hcaptcha";
}

/** Supabase Auth captcha. Hidden when NEXT_PUBLIC_CAPTCHA_SITE_KEY is unset. */
export function AuthCaptcha({ onToken }: { onToken: (token: string | null) => void }) {
  const siteKey = captchaSiteKey(process.env.NEXT_PUBLIC_CAPTCHA_SITE_KEY);
  const host = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);

  useEffect(() => {
    if (!siteKey || !host.current) return;
    const provider = captchaProvider(siteKey);
    const script = document.createElement("script");
    script.src = provider === "turnstile"
      ? "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit"
      : "https://js.hcaptcha.com/1/api.js?render=explicit";
    script.async = true;
    script.onload = () => {
      const api = provider === "turnstile" ? window.turnstile : window.hcaptcha;
      if (!api || !host.current || widget.current) return;
      widget.current = api.render(host.current, {
        sitekey: siteKey,
        callback: (token) => onToken(token),
        "expired-callback": () => onToken(null),
      });
    };
    document.body.appendChild(script);
    return () => {
      script.remove();
    };
  }, [siteKey, onToken]);

  if (!siteKey) return null;
  return <div ref={host} className="min-h-16" />;
}
