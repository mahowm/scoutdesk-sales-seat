import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { PipelineQueueCard } from "@/components/admin/sequence-queue";
import { parseCard } from "@/lib/sequences/model";
import {
  pipelineClientView,
  pipelineListFilters,
  pipelineListHref,
  pipelineReviewHref,
  queueClientParam,
  queueStatusParam,
} from "./pipeline-list";

const root = fileURLToPath(new URL("../..", import.meta.url));
const CLIENT = "11111111-1111-4111-8111-111111111111";

test("the list address keeps the tab and client, and the detail link carries them back", () => {
  assert.equal(queueStatusParam(null), "awaiting_approval");
  assert.equal(queueStatusParam("draft"), "draft");
  assert.equal(queueStatusParam("../admin"), "awaiting_approval");
  assert.equal(queueClientParam(CLIENT), CLIENT);
  assert.equal(queueClientParam("all"), "");
  const filters = pipelineListFilters(new URLSearchParams(`status=changes_requested&client=${CLIENT}`));
  assert.deepEqual(filters, { status: "changes_requested", clientId: CLIENT });
  assert.equal(pipelineListHref({ status: "awaiting_approval", clientId: "" }), "/admin/lead-pipelines");
  assert.equal(
    pipelineListHref(filters),
    `/admin/lead-pipelines?status=changes_requested&client=${CLIENT}`,
  );
  assert.equal(
    pipelineReviewHref("ver-1", filters),
    `/admin/lead-pipelines/ver-1?status=changes_requested&client=${CLIENT}`,
  );
  const queue = readFileSync(join(root, "components/admin/sequence-queue.tsx"), "utf8");
  assert.match(queue, /router\.replace\(pipelineListHref/);
  assert.equal(queue.includes("router.push"), false);
  const review = readFileSync(join(root, "components/admin/sequence-review.tsx"), "utf8");
  assert.match(review, /Back to lead pipelines/);
  assert.match(review, /listHref/);
});

test("a pipeline is one card, with its limit and steps inside it", () => {
  const card = parseCard({
    sequence_id: "seq-1",
    ref: "SEQ-1",
    name: "Roofing",
    client_label: "Roofing",
    client_id: CLIENT,
    client_name: "Qualintro",
    status: "draft",
    latest_version: { version: 3, status: "draft" },
    intake: { daily_limit: 50, today_count: 2 },
  });
  assert.ok(card);
  const html = renderToStaticMarkup(
    <PipelineQueueCard
      href={pipelineReviewHref("ver-3", { status: "draft", clientId: CLIENT })}
      disabled={false}
      onSaveLimit={async () => undefined}
      item={{
        id: "ver-3",
        card,
        versionId: "ver-3",
        version: 3,
        summary: "14 added",
        own: false,
        coverage: null,
        buildPlan: [{ step_key: "site", status: "needs_build", reason: "Waiting on the source", client_label: "Check the site" }],
      }}
    />,
  );
  assert.equal((html.match(/class="card/g) || []).length, 1);
  assert.match(html, /Roofing/);
  assert.match(html, /14 added/);
  assert.match(html, /Up to 50 new leads a day/);
  assert.match(html, /New leads a day/);
  assert.match(html, /Steps still to connect or build/);
  assert.match(html, /href="\/admin\/lead-pipelines\/ver-3\?status=draft&amp;client=11111111-1111-4111-8111-111111111111"/);
  assert.match(html, /<\/a>[\s\S]*New leads a day/);
});

test("the detail page links the owning client, and does not invent an id", () => {
  const view = pipelineClientView({
    client_id: CLIENT,
    client_name: "Qualintro",
    created_by: "Ada <script>",
  });
  assert.deepEqual(view, {
    href: `/admin/clients/${CLIENT}`,
    name: "Qualintro",
    creator: "Ada <script>",
  });
  assert.equal(pipelineClientView({ client_name: "Qualintro", created_by: "Ada" }), null);
  assert.equal(pipelineClientView({ client_id: CLIENT, client_label: "Roofing" })?.name, "Roofing");
  assert.equal(pipelineClientView({ client_id: CLIENT, client_name: "Qualintro" })?.creator, null);
});
