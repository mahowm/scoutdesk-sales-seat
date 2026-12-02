import assert from "node:assert/strict";
import test from "node:test";
import { pendingLinkFromClick, type NavAnchor, type NavClick } from "./progress";

const HERE = "https://app.scoutdesk.co.uk/today";

function anchor(href: string, extra: Partial<NavAnchor> & { download?: string | null; targetAttr?: string | null } = {}): NavAnchor {
  const attrs: Record<string, string | null> = {
    href,
    target: extra.targetAttr ?? null,
    download: extra.download ?? null,
  };
  return {
    target: extra.target ?? "",
    getAttribute(name) {
      return attrs[name] ?? null;
    },
  };
}

function click(link: NavAnchor | null, patch: Partial<NavClick> = {}): NavClick {
  return {
    defaultPrevented: false,
    button: 0,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    target: { closest: () => link },
    ...patch,
  };
}

test("a Next Link click still starts the progress bar", () => {
  const link = anchor("/leads");
  const nextClick = click(link, { defaultPrevented: true });
  assert.equal(pendingLinkFromClick(nextClick, HERE), link);
  assert.equal(pendingLinkFromClick(click(anchor("/leads?stage=open"), { defaultPrevented: true }), HERE)?.getAttribute("href"), "/leads?stage=open");
  assert.equal(pendingLinkFromClick(click(anchor("https://app.scoutdesk.co.uk/sequences")), HERE)?.getAttribute("href"), "https://app.scoutdesk.co.uk/sequences");
});

test("modifier keys, new tabs, downloads and the current page stay quiet", () => {
  const link = anchor("/leads");
  assert.equal(pendingLinkFromClick(click(link, { metaKey: true, defaultPrevented: true }), HERE), null);
  assert.equal(pendingLinkFromClick(click(link, { ctrlKey: true }), HERE), null);
  assert.equal(pendingLinkFromClick(click(link, { shiftKey: true }), HERE), null);
  assert.equal(pendingLinkFromClick(click(link, { altKey: true }), HERE), null);
  assert.equal(pendingLinkFromClick(click(link, { button: 1 }), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("/leads", { target: "_blank" })), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("/leads", { targetAttr: "_blank" })), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("/leads", { download: "" })), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("#tasks")), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("https://example.com/leads")), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("/today")), HERE), null);
  assert.equal(pendingLinkFromClick(click(anchor("/today?scout=1"), { defaultPrevented: true }), "https://app.scoutdesk.co.uk/today?scout=1"), null);
  assert.equal(pendingLinkFromClick(click(null), HERE), null);
});
