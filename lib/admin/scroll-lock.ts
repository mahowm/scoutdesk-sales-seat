import { useEffect } from "react";

let depth = 0;
let savedBody = "";
let savedHtml = "";

function styles(): { body: CSSStyleDeclaration; html: CSSStyleDeclaration } | null {
  if (typeof document === "undefined") return null;
  return { body: document.body.style, html: document.documentElement.style };
}

/**
 * Hide scrolling on the page behind an open sheet or dialog.
 * The returned function restores it. A second call does nothing.
 * Several overlays can lock at once; the page scrolls again only when the last one releases.
 */
export function lockPageScroll(): () => void {
  const node = styles();
  if (!node) return () => {};
  if (depth === 0) {
    savedBody = node.body.overflow;
    savedHtml = node.html.overflow;
    node.body.overflow = "hidden";
    node.html.overflow = "hidden";
  }
  depth += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    depth = Math.max(0, depth - 1);
    if (depth !== 0) return;
    const current = styles();
    if (!current) return;
    current.body.overflow = savedBody;
    current.html.overflow = savedHtml;
  };
}

export function pageScrollLockDepth(): number {
  return depth;
}

/** Drops any lock left by a failed test and puts the page scroll back. */
export function resetPageScrollLock(): void {
  const node = styles();
  if (node && depth > 0) {
    node.body.overflow = savedBody;
    node.html.overflow = savedHtml;
  }
  depth = 0;
}

/** Holds a page scroll lock while this component is mounted. Unmount, close, submit and error all release it. */
export function usePageScrollLock(active = true) {
  useEffect(() => {
    if (!active) return;
    return lockPageScroll();
  }, [active]);
}
