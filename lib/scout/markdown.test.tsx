import assert from "node:assert/strict";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ScoutMarkdown } from "@/components/sequences/scout-markdown";
import { BUILDING_DRAFT, STALE_JOB_ERROR } from "@/lib/scout/jobs";
import { parseScoutMarkdown, safeHref } from "@/lib/scout/markdown";
import { alreadyWithTeam, savedReviewConfirmation } from "@/lib/scout/turn";

function html(text: string) {
  return renderToStaticMarkup(<ScoutMarkdown text={text} />);
}

function textOf(markup: string) {
  return markup
    .replace(/<br\/>/g, "\n")
    .replace(/<\/p>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

const RECAP = [
  "Here's what I've got.",
  "Your ideal client is roof owners.",
  "They buy when a planning application lands.",
  "Why now: the work starts this quarter.",
  "You've chosen verified, and a lead counts when they own the building.",
  "We'll never contact householders.",
].join("\n");

const BULLETED = [
  "Here's what I've got.",
  "",
  "- **Dossiers:** a researched lead with a named buyer",
  "- **Signals:** a company that just hired",
  "",
  "Say **build it** when this looks right.",
].join("\n");

test("assistant markdown renders emphasis, lists, breaks, and safe links", () => {
  const rendered = html(BULLETED);
  assert.equal(rendered.includes("**"), false);
  assert.equal(textOf(rendered).includes("**"), false);
  assert.match(rendered, /<strong>Dossiers:<\/strong> a researched lead with a named buyer/);
  assert.match(rendered, /<strong>Signals:<\/strong>/);
  assert.match(rendered, /<strong>build it<\/strong>/);
  assert.match(rendered, /<ul>[\s\S]*<li>[\s\S]*Dossiers:[\s\S]*<li>[\s\S]*Signals:/);
  assert.match(rendered, /<p>Here&#x27;s what I&#x27;ve got\.<\/p>/);
  assert.equal(rendered.includes("<script"), false);

  const numbered = html("1. Ideal client: roof owners\n2. Why now: this quarter");
  assert.match(numbered, /<ol><li>Ideal client: roof owners<\/li><li>Why now: this quarter<\/li><\/ol>/);
  assert.match(html("1) First\n2) Second"), /<ol><li>First<\/li><li>Second<\/li><\/ol>/);
  const headed = html("What the draft has now\n- Who: roof owners - Sectors: construction - Area: Yorkshire");
  assert.match(headed, /<p>What the draft has now<\/p>/);
  assert.match(headed, /<ul><li>Who: roof owners<\/li><li>Sectors: construction<\/li><li>Area: Yorkshire<\/li><\/ul>/);
  const inline = html("Here is the draft. - Roof owners in Yorkshire - A new contract starts the approach - We leave insolvent firms out");
  assert.match(inline, /<ul><li>Roof owners in Yorkshire<\/li><li>A new contract starts the approach<\/li><li>We leave insolvent firms out<\/li><\/ul>/);
  assert.equal(inline.includes(" - "), false);

  const marked = html("A *plain* note and a _short_ one.\nStill the same paragraph.\n\nNext paragraph.");
  assert.match(marked, /<em>plain<\/em>/);
  assert.match(marked, /<em>short<\/em>/);
  assert.equal(textOf(marked), "A plain note and a short one.\nStill the same paragraph.\nNext paragraph.");
  assert.match(marked, /<p>Still the same paragraph\.<\/p>/);
  assert.equal(marked.includes("<br"), false);
  assert.match(marked, /<p>Next paragraph\.<\/p>/);

  const link = html("See [the notes](https://example.com/docs) and <https://example.com/more>.");
  assert.match(link, /<a href="https:\/\/example.com\/docs" target="_blank" rel="noopener noreferrer">the notes<\/a>/);
  assert.match(link, /<a href="https:\/\/example.com\/more" target="_blank" rel="noopener noreferrer">https:\/\/example.com\/more<\/a>/);
});

test("raw html and unsafe urls stay text", () => {
  const hostile = html('Before <img src=x onerror="alert(1)"> <script>alert(1)</script> [click](javascript:alert(1)) [data](data:text/html,hi) after');
  assert.equal(hostile.includes("<img"), false);
  assert.equal(hostile.includes("<script"), false);
  assert.equal(hostile.includes("<a"), false);
  assert.equal(hostile.includes("javascript:"), false);
  assert.match(hostile, /&lt;img src=x onerror=&quot;alert\(1\)&quot;&gt;/);
  assert.match(hostile, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.equal(textOf(hostile), 'Before <img src=x onerror="alert(1)"> <script>alert(1)</script> click data after');
  assert.equal(safeHref("javascript:alert(1)"), null);
  assert.equal(safeHref("data:text/html,hi"), null);
  assert.equal(safeHref("//example.com"), null);
  assert.equal(safeHref("https://example.com/docs"), "https://example.com/docs");
  assert.equal(parseScoutMarkdown("**still open").length, 1);
});

test("job recap and fixed confirmations stay readable sentences", () => {
  const saved = savedReviewConfirmation([{ label: "Roof owners" }]);
  const both = savedReviewConfirmation([{ label: "North" }, { label: "South" }]);
  const again = alreadyWithTeam([{ label: "Roof owners" }]);
  const fixed = [
    saved,
    both,
    again,
    "Your lead pipeline is with our team for a final check.",
    "The draft is saved. Open it and press Submit when you are ready.",
    BUILDING_DRAFT,
    STALE_JOB_ERROR,
  ];
  for (const sentence of fixed) {
    const markup = html(sentence);
    assert.equal(textOf(markup), sentence);
    assert.match(markup, /^<div class="scout-markdown mr-6 min-w-0 text-sm"><p>[\s\S]*<\/p><\/div>$/);
    assert.equal(/<(ul|ol|br|strong|em|a)\b/.test(markup), false);
  }
  const named = savedReviewConfirmation([{ label: "A < B & Co" }]);
  const namedHtml = html(named);
  assert.equal(textOf(namedHtml), named);
  assert.match(namedHtml, /A &lt; B &amp; Co is saved/);

  const recap = html(RECAP);
  assert.equal(textOf(recap), RECAP);
  assert.equal(recap.includes("<ul"), false);
  assert.equal(recap.includes("<strong"), false);
  assert.match(recap, /<p>Here&#x27;s what I&#x27;ve got\.<\/p><p>Your ideal client is roof owners\.<\/p>/);
  assert.equal(recap.includes("<br"), false);
  assert.equal(recap.includes("**"), false);
});
