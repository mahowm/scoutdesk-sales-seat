import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { usersTab } from "./users-tab";

const root = fileURLToPath(new URL("../..", import.meta.url));

function params(query: string) {
  return new URLSearchParams(query);
}

test("users opens on client users unless a filter is named", () => {
  assert.equal(usersTab(params("")), "client");
  assert.equal(usersTab(params("client=c1")), "client");
  assert.equal(usersTab(params("type=staff")), "staff");
  assert.equal(usersTab(params("type=client_user")), "client");
  assert.equal(usersTab(params("tab=pending")), "pending");
  assert.equal(usersTab(params("filter=staff")), "staff");
  assert.equal(usersTab(params("type=nope&tab=pending")), "pending");
  assert.equal(usersTab(params("type=staff&tab=pending")), "staff");
  assert.equal(usersTab(params("type=")), "client");
  const page = readFileSync(join(root, "app/admin/users/page.tsx"), "utf8");
  assert.match(page, /useState<UsersTab>\("client"\)/);
  assert.match(page, /usersTab\(params\)/);
  assert.ok(page.indexOf("PreRegisterForm") < page.indexOf("<ActAsRecent />"));
  const menu = readFileSync(join(root, "lib/admin/access.ts"), "utf8");
  assert.equal(menu.includes('href: "/admin/act-as"'), false);
  const redirect = readFileSync(join(root, "app/admin/act-as/page.tsx"), "utf8");
  assert.match(redirect, /redirect\("\/admin\/users"\)/);
});
