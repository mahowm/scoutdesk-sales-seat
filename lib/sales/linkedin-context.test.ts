import assert from "node:assert/strict";
import test from "node:test";
import { conversationHook, readLinkedInContext, relativeAge } from "./linkedin-context";

const NOW = new Date("2026-11-30T12:00:00.000Z");

test("recent posts keep counts and reposts, and an empty list stays hidden", () => {
  assert.equal(readLinkedInContext(undefined), null);
  const context = readLinkedInContext({
    headline: "Fleet lead",
    current_title: "Fleet lead",
    current_company: "Horticon",
    current_title_since: "2022-03-01",
    recent_posts: [
      { date: "2026-08-01", summary: "New depot", url: "https://www.linkedin.com/posts/1", reactions_count: 12, comments_count: 3, post_type: "post" },
      { date: "2026-01-02", summary: "Shared a notice", url: "https://www.linkedin.com/posts/2", post_type: "repost_with_comment" },
    ],
    posts_status: "ready",
    sources: { profile: "fullenrich", posts: "brightdata" },
    fetched_at: { profile: "2026-11-29T10:00:00.000Z", posts: "2026-11-29T11:00:00.000Z" },
  });
  assert.equal(context?.posts.length, 2);
  assert.equal(context?.posts[0]?.reactions, 12);
  assert.equal(context?.posts[0]?.comments, 3);
  assert.equal(context?.posts[1]?.repost, true);
  assert.equal(context?.posts[1]?.reactions, null);
  assert.equal(context?.postsStatus, "ready");
  assert.equal(context?.postsSource, "brightdata");
  assert.equal(relativeAge("2026-07-30", NOW), "4 months ago");
  assert.equal(conversationHook(context!, NOW), "Posted about New depot on Aug 2026");
});

test("a post older than six months falls back to a career fact", () => {
  const context = readLinkedInContext({
    current_title: "Buyer",
    current_title_since: "2019-04-01",
    recent_posts: [{ date: "2025-01-01", summary: "Old depot", url: "https://www.linkedin.com/posts/old" }],
  });
  assert.equal(conversationHook(context!, NOW), "Joined as Buyer in Apr 2019");
  assert.equal(conversationHook(readLinkedInContext({ skills: ["Fleet"] })!, NOW), null);
});
