"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";

function samePage(href: string): boolean {
  const url = new URL(href, window.location.href);
  return url.origin === window.location.origin
    && url.pathname === window.location.pathname
    && url.search === window.location.search;
}

/** A thin bar, plus a pending mark on the link, while a same-site navigation is in flight. */
export function NavigationProgress() {
  const pathname = usePathname();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setPending(false);
    document.querySelectorAll("a[data-pending]").forEach((node) => node.removeAttribute("data-pending"));
  }, [pathname]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest("a");
      if (!link || link.target === "_blank" || link.hasAttribute("download")) return;
      const href = link.getAttribute("href");
      if (!href || href.startsWith("#")) return;
      let url: URL;
      try {
        url = new URL(href, window.location.href);
      } catch {
        return;
      }
      if (url.origin !== window.location.origin || samePage(href)) return;
      document.querySelectorAll("a[data-pending]").forEach((node) => node.removeAttribute("data-pending"));
      link.setAttribute("data-pending", "true");
      setPending(true);
    }
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, []);

  if (!pending) return null;
  return <div className="nav-progress" role="progressbar" aria-label="Loading page" />;
}
