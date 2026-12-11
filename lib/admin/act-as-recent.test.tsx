import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { RecentActAsList } from "@/components/admin/act-as-recent";
import { AdminProvider } from "@/components/admin/context";
import { recentActAsView, sessionsAfterHistoryError, staffSkipsActAsHistory } from "@/lib/admin/act-as-recent";
import type { AdminCan } from "@/lib/admin/access";
import type { ActAsSessionRow } from "@/lib/sales/types";

const can: AdminCan = {
  read: true,
  signoff: true,
  lead_actions: true,
  manage_users: true,
  settings: true,
  publish: true,
};

function session(partial: Partial<ActAsSessionRow> = {}): ActAsSessionRow {
  return {
    session_id: "s1",
    client_id: "c1",
    staff_user_id: "staff",
    staff_label: "Ada",
    target_user_id: "u1",
    target_email: "ada@client.example",
    target_role: "member",
    mode: "full",
    reason: "help",
    started_at: "2026-12-06T12:00:00.000Z",
    expires_at: null,
    ended_at: null,
    status: "ended",
    call_count: 1,
    last_call_at: null,
    ...partial,
  };
}

function html(sessions: ActAsSessionRow[] | null, local: { userId: string; name: string; place: string; clientId: string | null; at: string }[]) {
  return renderToStaticMarkup(
    <AdminProvider value={{ supabase: {} as SupabaseClient, whoami: { user_id: "staff", email: null, display_name: null, role: "admin", can } }}>
      <RecentActAsList sessions={sessions} local={local} />
    </AdminProvider>,
  );
}

test("staff do not call list_act_as_sessions", () => {
  assert.equal(staffSkipsActAsHistory("admin"), true);
  assert.equal(staffSkipsActAsHistory("operator"), true);
  assert.equal(staffSkipsActAsHistory("qa"), true);
  assert.equal(staffSkipsActAsHistory("QA"), true);
  assert.equal(staffSkipsActAsHistory("member"), false);
  assert.equal(staffSkipsActAsHistory(null), false);
});

test("recent sessions prefer the server list and fall back after a refusal", () => {
  const server = [session(), session({ session_id: "s2", target_email: "bee@client.example" })];
  const listed = recentActAsView(server, []);
  assert.equal(listed.kind, "server");
  assert.equal(listed.kind === "server" ? listed.rows.length : 0, 2);
  assert.equal(recentActAsView([], [{ userId: "u1", name: "Ada", place: "Qualintro", clientId: "c1", at: "2026-12-06T12:00:00.000Z" }]).kind, "local");
  assert.equal(recentActAsView(null, []).kind, "empty");
  assert.deepEqual(sessionsAfterHistoryError("not a client user"), []);
  assert.deepEqual(sessionsAfterHistoryError("client admins only"), []);
  assert.equal(sessionsAfterHistoryError("lead not found"), null);
  const shown = html(server, []);
  assert.match(shown, /ada@client.example/);
  assert.match(shown, /Recent/);
  assert.match(shown, /Act as/);
  const local = html([], [{ userId: "u9", name: "Pat <b>Lee</b>", place: "North", clientId: null, at: "2026-12-06T12:00:00.000Z" }]);
  assert.match(local, /Pat &lt;b&gt;Lee&lt;\/b&gt;/);
  assert.equal(local.includes("<b>"), false);
  const empty = html([], []);
  assert.match(empty, /People you open will be listed here/);
});
