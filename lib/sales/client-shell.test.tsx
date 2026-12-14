import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ClientSidebar } from "@/components/client-sidebar";
import { gettingStartedCards } from "@/lib/sales/getting-started";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

function signOutBlock(source: string): string {
  const match = source.match(/<div className=\{cx\("px-4 pb-6", menuOpen \? "block" : "hidden md:block"\)\}>[\s\S]*?<\/button>\s*<\/div>/);
  assert.ok(match, "sign out block");
  return match[0].replace(/\s+/g, " ").trim();
}

test("lead pipelines and get started open the same chat as Start a new lead pipeline", () => {
  const list = readFileSync(path.join(root, "components/sequences/sequence-list.tsx"), "utf8");
  assert.match(
    list,
    /<Button type="button" onClick=\{\(\) => \{ setManual\(false\); setChat\(true\); \}\}>Start a new lead pipeline<\/Button>/,
  );
  assert.equal(list.includes("Talk to Scout"), false);
  const scout = gettingStartedCards({ profileDone: false, toldScout: false }).find((card) => card.id === "scout");
  assert.ok(scout);
  assert.equal(scout.action, "Start a new lead pipeline");
  assert.equal(scout.href, "/lead-pipelines?scout=1");

  const chat = path.join(root, "components/sequences/scout-chat.tsx");
  const hits = [
    ...walk(path.join(root, "components")),
    ...walk(path.join(root, "app")),
    ...walk(path.join(root, "lib/sales")),
  ].filter((file) => file !== chat && readFileSync(file, "utf8").includes("Talk to Scout"));
  assert.deepEqual(hits.map((file) => path.relative(root, file)), []);
});

test("client sign out follows the menu, using the admin sidebar control", () => {
  const identity = { person: "Ada", role: "Account owner", company: "North Roofs" };
  const html = renderToStaticMarkup(createElement(ClientSidebar, {
    menuOpen: true,
    onToggleMenu: () => undefined,
    signOut: () => undefined,
    identity,
    children: createElement("nav", { "aria-label": "Desk" }, "Preferences"),
  }));
  const navAt = html.indexOf("<nav");
  assert.equal(html.slice(0, navAt).includes("Sign out"), false);
  assert.ok(html.indexOf("North Roofs") < navAt);
  assert.ok(html.indexOf("Preferences") < html.indexOf("Sign out"));
  assert.match(html, /class="px-4 pb-6 block"/);
  assert.match(html, /class="btn btn-ghost px-0 text-sm text-paper"/);

  const closed = renderToStaticMarkup(createElement(ClientSidebar, {
    menuOpen: false,
    onToggleMenu: () => undefined,
    signOut: () => undefined,
    identity,
    children: createElement("nav", null, "Preferences"),
  }));
  assert.match(closed, /class="px-4 pb-6 hidden md:block"/);
  assert.equal(closed.slice(0, closed.indexOf("<nav")).includes("Sign out"), false);

  const admin = readFileSync(path.join(root, "components/admin/shell.tsx"), "utf8");
  const client = readFileSync(path.join(root, "components/client-sidebar.tsx"), "utf8");
  assert.equal(signOutBlock(client), signOutBlock(admin));
});
