/** Chat markdown with no raw HTML. Only http(s) and mailto links become anchors. */

export type Inline =
  | { type: "text"; text: string }
  | { type: "bold"; children: Inline[] }
  | { type: "italic"; children: Inline[] }
  | { type: "link"; href: string; children: Inline[] }
  | { type: "break" };

export type MarkdownBlock =
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; ordered: boolean; items: Inline[][] };

const BULLET = /^[ \t]*(?:[-*+]|•|–|—)[ \t]+(.+)$/;
const NUMBERED = /^[ \t]*\d+[.)][ \t]+(.+)$/;

/** Absolute http(s) or mailto links only. Anything else stays text. */
export function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\u0000-\u0020<>"'`\\]/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  const protocol = url.protocol.toLowerCase();
  if (protocol === "http:" || protocol === "https:") return url.href;
  if (protocol === "mailto:") {
    if (!url.pathname.includes("@") || url.pathname.includes("/")) return null;
    return url.href;
  }
  return null;
}

function canOpen(text: string, index: number): boolean {
  if (index === 0) return true;
  return !/[A-Za-z0-9]/.test(text[index - 1] || "");
}

function pushText(out: Inline[], text: string) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last?.type === "text") last.text += text;
  else out.push({ type: "text", text });
}

function readSpan(text: string, index: number, marker: string): { inner: string; end: number } | null {
  if (!text.startsWith(marker, index)) return null;
  const start = index + marker.length;
  const close = text.indexOf(marker, start);
  if (close <= start) return null;
  const inner = text.slice(start, close);
  if (!inner.trim() || inner.includes("\n\n")) return null;
  return { inner, end: close + marker.length };
}

function readEmphasis(text: string, index: number, marker: string): { inner: string; end: number } | null {
  const next = text[index + 1];
  if (!next || next === marker || /\s/.test(next)) return null;
  for (let cursor = index + 1; cursor < text.length; cursor += 1) {
    if (text[cursor] !== marker || text[cursor + 1] === marker) continue;
    if (/\s/.test(text[cursor - 1] || "")) continue;
    const after = text[cursor + 1] || "";
    if (after && /[A-Za-z0-9]/.test(after)) continue;
    const inner = text.slice(index + 1, cursor);
    if (!inner.trim()) return null;
    return { inner, end: cursor + 1 };
  }
  return null;
}

function readLink(text: string, index: number): { label: string; href: string | null; end: number } | null {
  if (text[index] !== "[") return null;
  const labelEnd = text.indexOf("]", index + 1);
  if (labelEnd <= index + 1 || text[labelEnd + 1] !== "(") return null;
  let depth = 0;
  let urlEnd = -1;
  for (let cursor = labelEnd + 2; cursor < text.length; cursor += 1) {
    const char = text[cursor];
    if (char === "\n") return null;
    if (char === "(") depth += 1;
    else if (char === ")") {
      if (depth === 0) {
        urlEnd = cursor;
        break;
      }
      depth -= 1;
    }
  }
  if (urlEnd === -1) return null;
  const label = text.slice(index + 1, labelEnd);
  if (!label.trim()) return null;
  return { label, href: safeHref(text.slice(labelEnd + 2, urlEnd)), end: urlEnd + 1 };
}

function isSpecial(text: string, index: number): boolean {
  const char = text[index];
  return char === "\n" || char === "[" || char === "<" || char === "*" || char === "_";
}

function parseInlines(text: string): Inline[] {
  const out: Inline[] = [];
  let index = 0;
  while (index < text.length) {
    if (text[index] === "\n") {
      out.push({ type: "break" });
      index += 1;
      continue;
    }
    if (text[index] === "<") {
      const close = text.indexOf(">", index + 1);
      if (close !== -1) {
        const href = safeHref(text.slice(index + 1, close));
        if (href) {
          out.push({ type: "link", href, children: [{ type: "text", text: text.slice(index + 1, close) }] });
          index = close + 1;
          continue;
        }
      }
    }
    if (text[index] === "[") {
      const link = readLink(text, index);
      if (link) {
        const children = parseInlines(link.label);
        if (link.href && children.length) out.push({ type: "link", href: link.href, children });
        else out.push(...children);
        index = link.end;
        continue;
      }
    }
    const bold = canOpen(text, index) ? readSpan(text, index, "**") || readSpan(text, index, "__") : null;
    if (bold) {
      const children = parseInlines(bold.inner);
      if (children.length) out.push({ type: "bold", children });
      index = bold.end;
      continue;
    }
    const marker = text[index];
    if ((marker === "*" || marker === "_") && canOpen(text, index)) {
      const italic = readEmphasis(text, index, marker);
      if (italic) {
        const children = parseInlines(italic.inner);
        if (children.length) out.push({ type: "italic", children });
        index = italic.end;
        continue;
      }
    }
    let end = index + 1;
    while (end < text.length && !isSpecial(text, end)) end += 1;
    pushText(out, text.slice(index, end));
    index = end;
  }
  return out;
}

function listMarker(line: string): { ordered: boolean; text: string } | null {
  const numbered = line.match(NUMBERED);
  if (numbered) return { ordered: true, text: numbered[1] };
  const bullet = line.match(BULLET);
  if (bullet) return { ordered: false, text: bullet[1] };
  return null;
}

/** A sentence or a bullet that hides several " - " items becomes one item per line. */
function expandInlineLists(source: string): string {
  return source.split("\n").flatMap((line) => {
    const marker = listMarker(line);
    const body = marker && !marker.ordered ? marker.text : line;
    const parts = body.split(/\s+[-–—]\s+/);
    const min = marker && !marker.ordered ? 2 : 3;
    if (parts.length < min) return [line];
    if (marker && !marker.ordered) {
      return parts.filter((item) => item.trim()).map((item) => `- ${item.trim()}`);
    }
    const [intro, ...items] = parts;
    const lines = intro.trim() ? [intro.trim()] : [];
    for (const item of items) {
      if (item.trim()) lines.push(`- ${item.trim()}`);
    }
    return lines.length > 1 ? lines : [line];
  }).join("\n");
}

/** Paragraphs, line breaks, emphasis, lists, and safe links. */
export function parseScoutMarkdown(source: string): MarkdownBlock[] {
  const lines = expandInlineLists(source.replace(/\r\n?/g, "\n")).trim().split("\n");
  if (lines.length === 1 && !lines[0]) return [];
  const blocks: MarkdownBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    if (!lines[index].trim()) {
      index += 1;
      continue;
    }
    const marker = listMarker(lines[index]);
    if (marker) {
      const ordered = marker.ordered;
      const items: string[] = [];
      while (index < lines.length && lines[index].trim()) {
        const next = listMarker(lines[index]);
        if (!next || next.ordered !== ordered) break;
        let text = next.text;
        index += 1;
        while (index < lines.length && lines[index].trim() && !listMarker(lines[index]) && /^[ \t]/.test(lines[index])) {
          text += `\n${lines[index].trim()}`;
          index += 1;
        }
        items.push(text);
      }
      blocks.push({ type: "list", ordered, items: items.map((item) => parseInlines(item)) });
      continue;
    }
    const children = parseInlines(lines[index]);
    index += 1;
    if (children.length) blocks.push({ type: "paragraph", children });
  }
  return blocks;
}
