import assert from "node:assert/strict";
import test from "node:test";
import { parseNotifications } from "@/lib/sequences/model";
import { canMarkNotifications, notificationHref } from "@/lib/sequences/notifications";

const VERSION = "22222222-2222-4222-8222-222222222222";
const CLIENT = "11111111-1111-4111-8111-111111111111";

function item(partial: Parameters<typeof notificationHref>[0]) {
  return partial;
}

test("staff notifications open the matching page and never the homepage", () => {
  const previous = process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "true";
  try {
    const pipeline = item({ kind: "sequence_submitted", ref: "SEQ-QUAL-0004", versionId: VERSION, clientId: null });
    assert.equal(notificationHref(pipeline, "staff", "admin"), `/admin/lead-pipelines/${VERSION}`);
    assert.equal(notificationHref(item({ kind: "sequence_comment", ref: "SEQ-QUAL-0001", versionId: null, clientId: null }), "staff", "admin"), null);
    assert.equal(notificationHref(item({ kind: "new_signup", ref: null, versionId: null, clientId: CLIENT }), "staff", "operator"), `/admin/clients/${CLIENT}`);
    assert.equal(notificationHref(item({ kind: "signup_failed", ref: null, versionId: null, clientId: null }), "staff", "admin"), null);
    assert.equal(notificationHref(item({ kind: "call_request", ref: null, versionId: null, clientId: CLIENT }), "staff", "admin"), `/admin/clients/${CLIENT}`);
    assert.equal(
      notificationHref(item({ kind: "client_bots_failed", ref: null, versionId: null, clientId: CLIENT }), "staff", "admin"),
      `/admin/bots?client=${CLIENT}`,
    );
    assert.equal(
      notificationHref(item({ kind: "client_bots_ready", ref: null, versionId: null, clientId: CLIENT }), "staff", "admin"),
      `/admin/bots?client=${CLIENT}`,
    );
    assert.equal(
      notificationHref(item({ kind: "client_bots_connect", ref: null, versionId: null, clientId: CLIENT }), "staff", "admin"),
      `/admin/bots?client=${CLIENT}`,
    );
    assert.equal(notificationHref(item({ kind: "client_bots_connect", ref: null, versionId: null, clientId: CLIENT }), "staff", "operator"), null);
    assert.equal(notificationHref(item({ kind: "memory_update_needs_admin", ref: "SEQ-QUAL-0004", versionId: null, clientId: null }), "staff", "admin"), null);
    assert.notEqual(notificationHref(pipeline, "staff", "admin"), "/");
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
    else process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = previous;
  }
});

test("the client bell opens the lead pipeline, and act-as cannot mark read", () => {
  assert.equal(
    notificationHref(item({ kind: "sequence_changes_requested", ref: "SEQ-QUAL-0004", versionId: VERSION, clientId: null }), "client"),
    "/lead-pipelines/SEQ-QUAL-0004",
  );
  assert.equal(notificationHref(item({ kind: "new_signup", ref: null, versionId: null, clientId: CLIENT }), "client"), null);
  assert.equal(notificationHref(item({ kind: "sequence_paused", ref: null, versionId: VERSION, clientId: null }), "client"), null);
  assert.equal(canMarkNotifications(null), true);
  assert.equal(canMarkNotifications("session-1"), false);
});

test("bot notifications keep client_id and open that client's bots page", () => {
  const previous = process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
  process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = "true";
  try {
    for (const kind of ["client_bots_connect", "client_bots_ready", "client_bots_failed"]) {
      const [row] = parseNotifications([{
        notification_id: `n-${kind}`,
        kind,
        title: "Bots",
        client_id: CLIENT,
        read_at: null,
      }]);
      assert.equal(row.clientId, CLIENT);
      assert.equal(notificationHref(row, "staff", "admin"), `/admin/bots?client=${CLIENT}`);
    }
  } finally {
    if (previous === undefined) delete process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE;
    else process.env.NEXT_PUBLIC_STAFF_BOTS_PAGE = previous;
  }
});

test("a notification keeps its read mark and the pipeline ids", () => {
  const [row] = parseNotifications([{
    notification_id: "n1",
    kind: "sequence_submitted",
    title: "SEQ-QUAL-0004 v2 is awaiting approval",
    body: "Solar Installers",
    sequence_id: "s1",
    ref: "SEQ-QUAL-0004",
    version_id: VERSION,
    read_at: "2026-12-04T12:00:00Z",
  }]);
  assert.equal(row.sequenceId, "s1");
  assert.equal(row.versionId, VERSION);
  assert.equal(row.readAt, "2026-12-04T12:00:00Z");
  assert.equal(notificationHref(row, "staff", "admin"), `/admin/lead-pipelines/${VERSION}`);
});
