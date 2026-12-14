import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { DispatchRoutes } from "@/components/admin/pipeline-dispatch";
import { dispatchRoutes } from "./pipeline-dispatch";

const routes = [
  { client_id: null, client: null, enabled: false, agent: "seq-research-agent", max_in_flight: 2, daily_cap: 40, extra: true },
  { client_id: "c1", client: "Qualintro", enabled: true, agent: "qualintro-research", max_per_tick: 5 },
  { client_id: "c2", client: "CPS <b>Ltd</b>", enabled: true, agent: "cps-research" },
];

test("dispatch shows Default and each client, and a dash when there are no routes", () => {
  assert.deepEqual(dispatchRoutes(routes).map((route) => [route.label, route.enabled, route.agent]), [
    ["Default", false, "seq-research-agent"],
    ["Qualintro", true, "qualintro-research"],
    ["CPS <b>Ltd</b>", true, "cps-research"],
  ]);
  const html = renderToStaticMarkup(<DispatchRoutes value={routes} />);
  assert.match(html, /Default: Off/);
  assert.match(html, /Qualintro: On/);
  assert.match(html, /CPS &lt;b&gt;Ltd&lt;\/b&gt;: On/);
  assert.match(html, /title="seq-research-agent"/);
  assert.match(html, /title="qualintro-research"/);
  assert.match(html, /title="cps-research"/);
  assert.equal(html.includes("40"), false);
  assert.equal(html.includes("max_in_flight"), false);
  assert.equal(html.includes("<b>"), false);
  assert.equal(renderToStaticMarkup(<DispatchRoutes value={[]} />), "—");
  assert.equal(renderToStaticMarkup(<DispatchRoutes value={null} />), "—");
});

test("a legacy dispatch object is the default route", () => {
  const html = renderToStaticMarkup(
    <DispatchRoutes value={{ enabled: true, agent: "seq-research-agent", daily_cap: 9 }} />,
  );
  assert.match(html, /Default: On/);
  assert.match(html, /title="seq-research-agent"/);
  assert.equal(html.includes("9"), false);
  assert.equal(renderToStaticMarkup(<DispatchRoutes value={{ enabled: false }} />).includes("Default: Off"), true);
});
