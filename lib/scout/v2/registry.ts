export const CONNECTOR_STATUSES = ["connected", "not_connected", "building", "broken", "retired"] as const;

export type ConnectorRow = {
  id: string;
  name: string;
  status: string;
  owner: string;
  signals: string;
  region: string;
  cadence: string;
  cost: string;
  lastRun: string | null;
  health: string;
  leads28d: number | null;
  acceptedRate: string;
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

export function parseConnectorRegistry(value: unknown): { rows: ConnectorRow[]; counts: Record<string, number>; uncovered: string[] } {
  const row = asRecord(value);
  const list = Array.isArray(value) ? value : Array.isArray(row?.connectors) ? row.connectors : Array.isArray(row?.rows) ? row.rows : [];
  const rows = list.flatMap((item) => {
    const entry = asRecord(item);
    if (!entry) return [];
    const id = text(entry.id) || text(entry.code);
    const name = text(entry.name);
    if (!id || !name) return [];
    const signals = Array.isArray(entry.signals) ? entry.signals.map((signal) => text(asRecord(signal)?.client_label) || text(signal)).filter(Boolean).join(", ") : text(entry.signals);
    return [{
      id,
      name,
      status: text(entry.connection_status) || text(entry.status) || "not_connected",
      owner: text(entry.owner),
      signals,
      region: text(entry.region),
      cadence: text(entry.cadence),
      cost: text(entry.cost),
      lastRun: text(entry.last_run_at) || text(entry.last_run) || null,
      health: text(entry.health) || "unknown",
      leads28d: typeof entry.leads_28d === "number" ? entry.leads_28d : null,
      acceptedRate: text(entry.accepted_rate),
      notes: text(entry.notes),
    }];
  });
  const counts: Record<string, number> = {};
  for (const item of rows) counts[item.status] = (counts[item.status] ?? 0) + 1;
  const uncovered = Array.isArray(row?.uncovered)
    ? row.uncovered.map((item) => text(asRecord(item)?.name) || text(item)).filter(Boolean)
    : [];
  return { rows, counts, uncovered };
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

/** Connected and retired need an explicit confirmation and a note. Nothing else flips them. */
export function connectorStatusIssue(input: { status: string; note: string; confirmed: boolean }): string | null {
  if (input.status !== "connected" && input.status !== "retired") return null;
  if (!input.confirmed) return "Compass approves a change to connected or retired. Confirm that choice.";
  if (input.note.trim().length < 3) return "Add a note for Compass.";
  return null;
}
