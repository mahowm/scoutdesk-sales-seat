"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useAdmin } from "@/components/admin/context";
import { ackProvisioningAlert, loadProvisioningAlerts } from "@/lib/admin/bots-api";
import { botsAlertHrefFor, botsAlertTitle, staffBotsPageEnabled, type ProvisioningAlert } from "@/lib/admin/bots";
import { NOTIFICATIONS_CHANGED, notifyNotificationsChanged } from "@/lib/sequences/notifications";

/** Staff see the text. Only a staff admin gets the link, and only while the page is on. */
export function ProvisioningAlerts() {
  const { supabase, whoami } = useAdmin();
  const [alerts, setAlerts] = useState<ProvisioningAlert[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const enabled = staffBotsPageEnabled();

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void loadProvisioningAlerts(supabase)
      .then((next) => {
        if (!cancelled) {
          setAlerts(next);
          setError(null);
        }
      })
      .catch(() => {
        if (!cancelled) setAlerts([]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, enabled, reloadKey]);

  useEffect(() => {
    if (!enabled) return;
    const onChange = () => setReloadKey((value) => value + 1);
    window.addEventListener(NOTIFICATIONS_CHANGED, onChange);
    return () => window.removeEventListener(NOTIFICATIONS_CHANGED, onChange);
  }, [enabled]);

  async function acknowledge(id: string | null) {
    setError(null);
    try {
      await ackProvisioningAlert(supabase, id);
      notifyNotificationsChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "That alert was not marked as read.");
    }
  }

  if (!enabled || !alerts || alerts.length === 0) {
    return error ? <p className="text-sm text-danger">{error}</p> : null;
  }
  return (
    <div className="grid min-w-0 gap-2">
      {error ? <p className="text-sm text-danger [overflow-wrap:anywhere]">{error}</p> : null}
      <button type="button" className="min-h-11 justify-self-start text-sm text-copper" onClick={() => void acknowledge(null)}>
        Mark all as read
      </button>
      <ul className="grid min-w-0 gap-2">
        {alerts.map((alert) => {
          const href = botsAlertHrefFor(whoami.role, alert.kind, alert.client_id);
          const text = (
            <>
              <p className="font-semibold [overflow-wrap:anywhere]">{botsAlertTitle(alert)}</p>
              {alert.body ? <p className="mt-1 text-sm text-muted [overflow-wrap:anywhere]">{alert.body}</p> : null}
            </>
          );
          return (
            <li key={alert.id} className="card min-w-0">
              {href ? (
                <Link href={href} className="block min-h-11 min-w-0 p-4" onClick={() => void acknowledge(alert.id)}>
                  {text}
                </Link>
              ) : (
                <div className="min-w-0 p-4">{text}</div>
              )}
              <div className="px-4 pb-4">
                <button type="button" className="btn btn-secondary min-h-11" onClick={() => void acknowledge(alert.id)}>
                  Mark as read
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
