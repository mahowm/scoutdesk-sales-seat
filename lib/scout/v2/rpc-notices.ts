/**
 * Plain strings an engine RPC already returned.
 * Field names for the new runnability warnings are not fixed yet, so this
 * only copies strings. It does not decide which step failed.
 */

function record(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function stringsFrom(value: unknown): string[] {
  if (typeof value === "string") return value.trim() ? [value.trim()] : [];
  if (!Array.isArray(value)) return [];
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      if (item.trim()) out.push(item.trim());
      continue;
    }
    const row = record(item);
    const text = row?.message ?? row?.text ?? row?.reason;
    if (typeof text === "string" && text.trim()) out.push(text.trim());
  }
  return out;
}

/** Warnings and issues on a successful save, update or submit payload. */
export function plainRpcStrings(value: unknown): string[] {
  const row = record(value);
  if (!row) return [];
  return [
    ...stringsFrom(row.warnings),
    ...stringsFrom(row.issues),
    ...stringsFrom(row.problems),
    ...stringsFrom(row.warning),
    ...stringsFrom(row.issue),
  ];
}
