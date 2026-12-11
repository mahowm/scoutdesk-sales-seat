export type DispatchRoute = {
  clientId: string | null;
  label: string;
  enabled: boolean;
  agent: string | null;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** One route. A null client id is the default team. Unknown keys are ignored. */
export function parseDispatchRoute(value: unknown): DispatchRoute | null {
  const row = asRecord(value);
  if (!row) return null;
  const clientId = text(row.client_id) || null;
  const name = text(row.client);
  return {
    clientId,
    label: clientId == null ? "Default" : name || "Client",
    enabled: row.enabled === true,
    agent: text(row.agent) || null,
  };
}

/**
 * 0160 returns an array (empty when a stage has no routes).
 * Older responses are one object. Anything else has nothing to show.
 */
export function dispatchRoutes(value: unknown): DispatchRoute[] {
  if (Array.isArray(value)) {
    return value.flatMap((item) => {
      const route = parseDispatchRoute(item);
      return route ? [route] : [];
    });
  }
  const single = parseDispatchRoute(value);
  return single ? [single] : [];
}

export function dispatchStatus(enabled: boolean): "On" | "Off" {
  return enabled ? "On" : "Off";
}
