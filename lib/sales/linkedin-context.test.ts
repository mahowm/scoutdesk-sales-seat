import assert from "node:assert/strict";
import test from "node:test";
import { readLinkedInContext } from "./linkedin-context";

test("linkedin context hides when absent and ignores reaction counts", () => {
  assert.equal(readLinkedInContext(undefined), null);
  assert.equal(readLinkedInContext(null), null);
  const context = readLinkedInContext({
    headline: "Fleet lead",
    current_title: "Fleet lead",
    current_company: "Horticon",
    current_title_since: "2022-03-01",
    about_summary: "Runs the vans.",
    previous_roles: [{ company: "Northwind", title: "Buyer", from: "2018-01", to: "2022-02" }],
    skills: ["Fleet"],
    education: [{ school: "Leeds", degree: "BA" }],
    recent_posts: [{ date: "2026-11-01", summary: "New depot", url: "https://www.linkedin.com/posts/1", reactions_count: 40 }],
    sources: { profile: "fullenrich" },
    fetched_at: { profile: "2026-11-29T10:00:00.000Z" },
    stale: false,
  });
  assert.ok(context);
  assert.equal(context?.roleLine, "Fleet lead at Horticon · since Mar 2022");
  assert.equal(context?.posts[0]?.summary, "New depot");
  assert.equal(JSON.stringify(context?.posts).includes("reactions"), false);
  assert.equal(context?.source, "fullenrich");
});
