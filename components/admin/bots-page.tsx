"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { notFound, useSearchParams } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Notice } from "@/components/ui";
import {
  ackProvisioningAlert,
  loadClientBots,
  loadProvisioningAlerts,
  saveBotSecret,
  setClientRoutesEnabled,
} from "@/lib/admin/bots-api";
import {
  botsAlertHrefFor,
  botsAlertTitle,
  provisioningWords,
  secretFormLocked,
  secretSavedNote,
  secretsPresent,
  showSecretForm,
  stageLabel,
  statusChip,
  type BotsPayload,
  type ClientBots,
  type ProvisioningAlert,
} from "@/lib/admin/bots";

export function BotsScreen({ unavailable = false }: { unavailable?: boolean }) {
  const { supabase } = useAdmin();
  const params = useSearchParams();
  const clientParam = params.get("client");
  const [payload, setPayload] = useState<BotsPayload | null>(null);
  const [alerts, setAlerts] = useState<ProvisioningAlert[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  async function reload() {
    const [next, listed] = await Promise.all([
      loadClientBots(supabase),
      loadProvisioningAlerts(supabase).catch(() => [] as ProvisioningAlert[]),
    ]);
    setPayload(next);
    setAlerts(listed);
  }

  useEffect(() => {
    if (unavailable) return;
    let cancelled = false;
    setLoading(true);
    void reload()
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Not available yet");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // reload uses the supabase client from this render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, unavailable]);

  useEffect(() => {
    if (!clientParam || !payload) return;
    document.getElementById(`bot-client-${clientParam}`)?.scrollIntoView({ block: "start" });
  }, [clientParam, payload]);

  if (unavailable) {
    return (
      <AdminPage title="Bots" description="Webhook addresses and keys for each client's four bots. Values are write-only.">
        <p className="text-sm text-muted">Not available yet</p>
      </AdminPage>
    );
  }
  if (payload && !payload.can_set_secrets) notFound();

  return (
    <AdminPage title="Bots" description="Webhook addresses and keys for each client's four bots. Values are write-only.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {loading && !payload ? <p className="text-muted">Loading bots…</p> : null}
      {alerts.length > 0 ? (
        <ul className="grid gap-2">
          {alerts.map((alert) => {
            const href = botsAlertHrefFor("admin", alert.kind, alert.client_id);
            return (
              <li key={alert.id} className="card flex flex-wrap items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-semibold">{botsAlertTitle(alert)}</p>
                  {alert.body ? <p className="text-sm text-muted">{alert.body}</p> : null}
                </div>
                <span className="flex flex-wrap gap-2">
                  {href ? <a className="btn btn-secondary" href={href}>Open</a> : null}
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      void ackProvisioningAlert(supabase, alert.id)
                        .then(reload)
                        .catch((err: unknown) => setError(err instanceof Error ? err.message : "That alert was not cleared."));
                    }}
                  >
                    Clear
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {payload && payload.clients.length === 0 && !error ? <p className="text-sm text-muted">No clients yet.</p> : null}
      <div className="grid gap-4">
        {(payload?.clients ?? []).map((client) => (
          <ClientCard
            key={client.client_id}
            supabase={supabase}
            client={client}
            canSetSecrets={payload?.can_set_secrets === true}
            onChanged={reload}
            onError={setError}
          />
        ))}
      </div>
    </AdminPage>
  );
}

function ClientCard({
  supabase,
  client,
  canSetSecrets,
  onChanged,
  onError,
}: {
  supabase: SupabaseClient;
  client: ClientBots;
  canSetSecrets: boolean;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const present = secretsPresent(client.bots);
  const locked = secretFormLocked(client.provisioning_status);
  const form = showSecretForm(canSetSecrets, client.provisioning_status);
  const routesOn = client.client_all_enabled || client.bots.some((bot) => bot.enabled);

  async function switchRoutes(enabled: boolean) {
    setBusy(true);
    onError("");
    try {
      await setClientRoutesEnabled(supabase, { clientId: client.client_id, enabled });
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <article id={`bot-client-${client.client_id}`} className="card grid scroll-mt-6 gap-4 p-4">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-serif text-2xl">{client.client_name}</h2>
          <p className="text-sm text-muted">{client.client_code} · {provisioningWords(client.provisioning_status)}</p>
        </div>
        <p className="text-sm font-semibold">{present} of 8 secrets</p>
      </header>
      <ul className="grid gap-3">
        {client.bots.map((bot) => (
          <li key={`${client.client_id}-${bot.stage}`} className="grid gap-2 rounded-xl border border-line p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wide text-muted">{stageLabel(bot.stage)}</p>
                <p className="font-semibold">{bot.bot_name}</p>
              </div>
              <span className="rounded-full bg-paper px-2.5 py-1 text-xs font-semibold">{statusChip(bot.status)}</span>
            </div>
            <p className="text-sm">
              <span className={bot.url_present ? "text-pine" : "text-muted"}>{bot.url_present ? "URL set" : "URL not set"}</span>
              <span className="text-muted"> · </span>
              <span className={bot.key_present ? "text-pine" : "text-muted"}>{bot.key_present ? "Key set" : "Key not set"}</span>
            </p>
            {bot.url_secret || bot.key_secret ? (
              <p className="text-xs text-muted">{[bot.url_secret, bot.key_secret].filter(Boolean).join(" · ")}</p>
            ) : null}
            {form ? (
              <SecretForm
                supabase={supabase}
                clientId={client.client_id}
                stage={bot.stage}
                disabled={locked || busy}
                onChanged={onChanged}
                onError={onError}
              />
            ) : null}
          </li>
        ))}
      </ul>
      {locked ? <p className="text-sm text-muted">Bots are not built yet</p> : null}
      {canSetSecrets && client.client_all_present && !routesOn ? (
        <Button type="button" disabled={busy} onClick={() => void switchRoutes(true)}>{busy ? "Saving…" : "Switch on"}</Button>
      ) : null}
      {canSetSecrets && routesOn ? (
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void switchRoutes(false)}>{busy ? "Saving…" : "Switch off"}</Button>
      ) : null}
    </article>
  );
}

function SecretForm({
  supabase,
  clientId,
  stage,
  disabled,
  onChanged,
  onError,
}: {
  supabase: SupabaseClient;
  clientId: string;
  stage: string;
  disabled: boolean;
  onChanged: () => Promise<void>;
  onError: (message: string) => void;
}) {
  const urlRef = useRef<HTMLInputElement>(null);
  const keyRef = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  function clear() {
    if (urlRef.current) urlRef.current.value = "";
    if (keyRef.current) keyRef.current.value = "";
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    const url = urlRef.current?.value ?? "";
    const key = keyRef.current?.value ?? "";
    clear();
    setBusy(true);
    setNote("");
    try {
      const saved = await saveBotSecret(supabase, { clientId, stage, url, key });
      setNote(secretSavedNote(saved.changed));
      await onChanged();
    } catch (err) {
      onError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      clear();
      setBusy(false);
    }
  }

  return (
    <form className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]" onSubmit={(event) => void submit(event)} autoComplete="off">
      <input
        ref={urlRef}
        className="input"
        type="password"
        name={`${stage}-webhook`}
        aria-label="Webhook URL"
        placeholder="Webhook URL"
        autoComplete="new-password"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled || busy}
      />
      <input
        ref={keyRef}
        className="input"
        type="password"
        name={`${stage}-secret`}
        aria-label="Key"
        placeholder="Key"
        autoComplete="new-password"
        autoCorrect="off"
        spellCheck={false}
        disabled={disabled || busy}
      />
      <Button type="submit" disabled={disabled || busy}>{busy ? "Saving…" : "Save"}</Button>
      {note ? <p className="text-sm text-pine sm:col-span-3">{note}</p> : null}
    </form>
  );
}
