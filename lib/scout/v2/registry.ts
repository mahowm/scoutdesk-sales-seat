export const CONNECTOR_STATUSES = ["connected", "not_connected", "building", "broken", "retired"] as const;

export type ConnectorRow = {
  id: string;
  /** Connector code for staff actions. Falls back to id when the registry has not sent a separate code. */
  code: string;
  name: string;
  status: string;
  owner: string;
  signals: string;
  region: string;
  cadence: string;
  cost: string;
  lastRun: string | null;
  health: string;
  outcomes28d: number | null;
  notes: string;
};

export type GapRow = {
  id: string;
  need: string;
  timesSeen: number;
  queueId: string | null;
  status: string;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function nameList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => text(asRecord(item)?.name) || text(item)).filter(Boolean);
}

/** cost_kind and cost_note. A bare cost string is not the live shape. */
function costLabel(entry: Record<string, unknown>): string {
  return [text(entry.cost_kind), text(entry.cost_note)].filter(Boolean).join(" · ");
}

/** Health is an object. A status and a note are the parts the screen can say. */
function healthLabel(value: unknown): string {
  const row = asRecord(value);
  if (!row) return "";
  return [text(row.status) || text(row.state), text(row.note) || text(row.message)].filter(Boolean).join(" · ");
}

/** The live registry function. p_status is not an argument. */
export function connectorRegistryArgs(input: {
  connectionStatus?: string | null;
  owner?: string | null;
  search?: string | null;
  includeUnregistered?: boolean;
} = {}): Record<string, unknown> {
  return {
    p_connection_status: input.connectionStatus || null,
    p_owner: input.owner || null,
    p_search: input.search || null,
    p_include_unregistered: input.includeUnregistered !== false,
  };
}

/** A required note is the trimmed text. Never null. */
export function connectorStatusArgs(input: { id: string; status: string; note: string }): Record<string, unknown> {
  return { p_id: input.id, p_status: input.status, p_note: input.note.trim() };
}

/** The live gap update takes p_notes. */
export function signalGapArgs(input: { id: string; status: string; notes: string }): Record<string, unknown> {
  return { p_id: input.id, p_status: input.status, p_notes: input.notes.trim() };
}

export function parseConnectorRegistry(value: unknown): { rows: ConnectorRow[]; counts: Record<string, number>; unregistered: string[] } {
  const row = asRecord(value);
  const list = Array.isArray(value) ? value : Array.isArray(row?.connectors) ? row.connectors : Array.isArray(row?.rows) ? row.rows : [];
  const rows = list.flatMap((item) => {
    const entry = asRecord(item);
    if (!entry) return [];
    const id = text(entry.id) || text(entry.code);
    const code = text(entry.code) || id;
    const name = text(entry.name);
    if (!id || !name) return [];
    const signals = Array.isArray(entry.signals) ? entry.signals.map((signal) => text(asRecord(signal)?.client_label) || text(signal)).filter(Boolean).join(", ") : text(entry.signals);
    return [{
      id,
      code,
      name,
      status: text(entry.connection_status) || text(entry.status) || "not_connected",
      owner: text(entry.owner),
      signals,
      region: text(entry.region),
      cadence: text(entry.cadence),
      cost: costLabel(entry),
      lastRun: text(entry.last_run_at) || text(entry.last_run) || null,
      health: healthLabel(entry.health),
      outcomes28d: typeof entry.outcomes_28d === "number" ? entry.outcomes_28d : null,
      notes: text(entry.notes),
    }];
  });
  const counts: Record<string, number> = {};
  for (const item of rows) counts[item.status] = (counts[item.status] ?? 0) + 1;
  return { rows, counts, unregistered: nameList(row?.unregistered) };
}

export function parseSignalGaps(value: unknown): GapRow[] {
  const row = asRecord(value);
  const list = Array.isArray(value) ? value : Array.isArray(row?.gaps) ? row.gaps : [];
  return list.flatMap((item) => {
    const entry = asRecord(item);
    if (!entry) return [];
    const id = text(entry.id);
    const need = text(entry.need_text) || text(entry.need);
    if (!id || !need) return [];
    return [{
      id,
      need,
      timesSeen: typeof entry.times_seen === "number" ? entry.times_seen : 0,
      queueId: text(entry.queue_id) || null,
      status: text(entry.status) || "open",
    }];
  }).sort((a, b) => b.timesSeen - a.timesSeen);
}

/** Connected and retired need Compass's confirmation and a note of 10 characters. Every other status needs 3. */
export function connectorStatusIssue(input: { status: string; note: string; confirmed: boolean }): string | null {
  const note = input.note.trim();
  if (input.status === "connected" || input.status === "retired") {
    if (!input.confirmed) return "Compass approves a change to connected or retired. Confirm that choice.";
    if (note.length < 10) return "Add a note of at least 10 characters for Compass.";
    return null;
  }
  if (note.length < 3) return "Add a note of at least 3 characters.";
  return null;
}
