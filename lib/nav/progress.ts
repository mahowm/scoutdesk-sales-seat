export type NavClick = {
  /** Next.js Link calls preventDefault before the event bubbles. That must not hide the bar. */
  defaultPrevented?: boolean;
  button: number;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  target: (EventTarget & { closest?(selector: string): NavAnchor | null }) | { closest(selector: string): NavAnchor | null } | null;
};

export type NavAnchor = {
  target?: string;
  getAttribute(name: string): string | null;
};

/**
 * The anchor a progress bar should mark, or null.
 * defaultPrevented is ignored: a Next Link click has already cancelled the browser navigation.
 */
export function pendingLinkFromClick(event: NavClick, currentHref: string): NavAnchor | null {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const target = event.target;
  const link = target && typeof target.closest === "function" ? target.closest("a") : null;
  if (!link) return null;
  if ((link.target || link.getAttribute("target")) === "_blank") return null;
  if (link.getAttribute("download") !== null) return null;
  const href = link.getAttribute("href");
  if (!href || href.startsWith("#")) return null;
  let next: URL;
  try {
    next = new URL(href, currentHref);
  } catch {
    return null;
  }
  const current = new URL(currentHref);
  if (next.origin !== current.origin) return null;
  if (next.pathname === current.pathname && next.search === current.search) return null;
  return link;
}
