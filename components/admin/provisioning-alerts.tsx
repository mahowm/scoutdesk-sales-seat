"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "@/components/admin/context";
import { loadProvisioningAlerts } from "@/lib/admin/bots-api";
import { botsAlertHrefFor, botsAlertTitle, staffBotsPageEnabled, type ProvisioningAlert } from "@/lib/admin/bots";

/** Staff see the text. Only a staff admin gets the link, and only while the page is on. */
export function ProvisioningAlerts() {
  const { supabase, whoami } = useAdmin();
  const [alerts, setAlerts] = useState<ProvisioningAlert[] | null>(null);
  const enabled = staffBotsPageEnabled();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadProvisioningAlerts(supabase)
      .then((next) => {
        if (!cancelled) setAlerts(next);
      })
      .catch(() => {
        if (!cancelled) setAlerts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, enabled]);

  if (!enabled || !alerts || alerts.length === 0) return null;
  return (
    <ul className="grid gap-2">
      {alerts.map((alert) => {
        const href = botsAlertHrefFor(whoami.role, alert.kind, alert.client_id);
        return (
          <li key={alert.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
            <div>
              <p className="font-semibold">{botsAlertTitle(alert)}</p>
              {alert.body ? <p className="text-sm text-muted">{alert.body}</p> : null}
            </div>
            {href ? <a className="btn btn-secondary" href={href}>Open</a> : null}
          </li>
        );
      })}
    </ul>
  );
}
