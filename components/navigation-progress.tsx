"use client";

import { Suspense, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { pendingLinkFromClick } from "@/lib/nav/progress";

function NavigationProgressBar() {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const [pending, setPending] = useState(false);

  useEffect(() => {
    setPending(false);
    document.querySelectorAll("a[data-pending]").forEach((node) => node.removeAttribute("data-pending"));
  }, [pathname, search]);

  useEffect(() => {
    function onClick(event: MouseEvent) {
      const link = pendingLinkFromClick(event, window.location.href);
      if (!link || !(link instanceof Element)) return;
      document.querySelectorAll("a[data-pending]").forEach((node) => node.removeAttribute("data-pending"));
      link.setAttribute("data-pending", "true");
      setPending(true);
    }
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, []);

  if (!pending) return null;
  return <div className="nav-progress" role="progressbar" aria-label="Loading page" />;
}

export function NavigationProgress() {
  return (
    <Suspense fallback={null}>
      <NavigationProgressBar />
    </Suspense>
  );
}
