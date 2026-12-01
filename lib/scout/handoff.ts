export type HandoffSequence = Record<string, unknown>;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function looksLikeSequence(value: unknown): value is HandoffSequence {
  const row = asRecord(value);
  if (!row) return false;
  return typeof row.name === "string"
    || typeof row.client_label === "string"
    || Array.isArray(row.steps)
    || Array.isArray(row.source_ids);
}

function sequencesFrom(value: unknown): HandoffSequence[] {
  const row = asRecord(value);
  if (!row) return [];
  if (Array.isArray(row.sequences)) return row.sequences.filter(looksLikeSequence);
  if (looksLikeSequence(row)) return [row];
  return [];
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** First balanced `{...}` object in a string, respecting strings. */
export function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  if (start < 0) return null;
  let depth = 0;
  let quote = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const char = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === "\"") quote = false;
      continue;
    }
    if (char === "\"") quote = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Pull a Scout handoff out of a model reply.
 * Accepts a fenced json block, a HANDOFF marker, or a bare JSON object.
 * The returned text is what the client may see.
 */
export function extractHandoff(text: string): { visible: string; sequences: HandoffSequence[] } {
  const blocks: string[] = [];
  let visible = text.replace(/```(?:json)?\s*([\s\S]*?)```/gi, (full, inner: string) => {
    const raw = inner.trim();
    const parsed = parseJson(raw);
    if (sequencesFrom(parsed).length === 0) return full;
    blocks.push(raw);
    return "";
  });

  visible = visible.replace(/(?:^|\n)\s*HANDOFF\b[ \t]*:?[ \t]*([\s\S]*)$/i, (full, rest: string) => {
    const raw = extractJsonObject(rest);
    if (!raw) return full;
    const parsed = parseJson(raw);
    if (sequencesFrom(parsed).length === 0) return full;
    blocks.push(raw);
    const markerAt = full.lastIndexOf(rest);
    const prefix = markerAt >= 0 ? full.slice(0, markerAt) : "";
    return prefix.replace(/(?:^|\n)\s*HANDOFF\b[ \t]*:?[ \t]*$/i, "");
  });

  if (blocks.length === 0) {
    const raw = extractJsonObject(visible);
    if (raw) {
      const parsed = parseJson(raw);
      if (sequencesFrom(parsed).length > 0) {
        blocks.push(raw);
        visible = visible.replace(raw, "");
      }
    }
  }

  const sequences = blocks.flatMap((block) => sequencesFrom(parseJson(block)));
  return { visible: visible.trim(), sequences };
}

/** One RPC body per sequence. The live function accepts exactly one entry. */
export function handoffPayloads(sequences: HandoffSequence[]): Array<{ sequences: HandoffSequence[] }> {
  return sequences.map((entry) => ({ sequences: [entry] }));
}

/** Friendly step names only. Internal step fields stay on the server. */
export function clientStepLabels(sequence: HandoffSequence): string[] {
  if (!Array.isArray(sequence.steps)) return [];
  return sequence.steps.flatMap((step) => {
    const row = asRecord(step);
    const label = row && typeof row.client_label === "string" ? row.client_label.trim() : "";
    return label ? [label] : [];
  });
}
