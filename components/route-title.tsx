"use client";

import { useLayoutEffect } from "react";
import { usePathname } from "next/navigation";
import { documentTitle } from "@/lib/page-title";

/** Keep the tab title on this path even if a loading boundary streams another one. */
export function RouteTitle() {
  const pathname = usePathname() || "/";
  useLayoutEffect(() => {
    const next = documentTitle(pathname);
    const apply = () => {
      if (document.title !== next) document.title = next;
    };
    apply();
    const title = document.querySelector("title");
    if (!title) return;
    const observer = new MutationObserver(apply);
    observer.observe(title, { subtree: true, childList: true, characterData: true });
    return () => observer.disconnect();
  }, [pathname]);
  return null;
}
