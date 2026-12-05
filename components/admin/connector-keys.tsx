"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useAdmin } from "@/components/admin/context";
import { Button, Notice } from "@/components/ui";
import {
  loadConnectorAutoStatus,
  loadConnectorSecrets,
  markConnectorMigration,
  setConnectorAutoHold,
  submitConnectorSecret,
} from "@/lib/admin/connector-keys-api";
import {
  actionMessage,
  autoChangeSentence,
  autoOverview,
  blockerSentence,
  effectiveSentence,
  healthDetails,
  healthTick,
  managedSentence,
  mergeConnectorCards,
  migrationMarkIssue,
  migrationTick,
  secretsTick,
  statusWords,
  switchSentence,
  updatedLabel,
  verdictSentence,
  type ConnectorAutoPayload,
  type ConnectorCard,
  type ConnectorSecretsPayload,
} from "@/lib/admin/connector-keys";

async function readConnectorKeys(supabase: SupabaseClient): Promise<{
  secrets: ConnectorSecretsPayload | null;
  status: ConnectorAutoPayload | null;
  secretsNote: string | null;
  statusNote: string | null;
}> {
  const [secretResult, statusResult] = await Promise.all([
    loadConnectorSecrets(supabase).then(
      (payload) => ({ payload, note: null as string | null }),
      (err: unknown) => ({ payload: null, note: actionMessage(err) }),
    ),
    loadConnectorAutoStatus(supabase).then(
      (payload) => ({ payload, note: null as string | null }),
      (err: unknown) => ({ payload: null, note: actionMessage(err) }),
    ),
  ]);
  return {
    secrets: secretResult.payload,
    status: statusResult.payload,
    secretsNote: secretResult.note,
    statusNote: statusResult.note,
  };
}

export function ConnectorKeys() {
  const { supabase } = useAdmin();
  const [secrets, setSecrets] = useState<ConnectorSecretsPayload | null>(null);
  const [status, setStatus] = useState<ConnectorAutoPayload | null>(null);
  const [secretsNote, setSecretsNote] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  function apply(loaded: Awaited<ReturnType<typeof readConnectorKeys>>) {
    setSecrets(loaded.secrets);
    setSecretsNote(loaded.secretsNote);
    setStatus(loaded.status);
    setStatusNote(loaded.statusNote);
    setLoading(false);
  }

  async function reload() {
    apply(await readConnectorKeys(supabase));
  }

  useEffect(() => {
    let cancelled = false;
    void readConnectorKeys(supabase)
      .then((loaded) => {
        if (!cancelled) apply(loaded);
      })
      .catch(() => {
        if (cancelled) return;
        setSecretsNote("The connector list could not be loaded.");
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  return (
    <ConnectorKeysPanel
      supabase={supabase}
      loading={loading}
      secrets={secrets}
      status={status}
      secretsNote={secretsNote}
      statusNote={statusNote}
      onChanged={reload}
    />
  );
}

export function ConnectorKeysPanel({
  supabase,
  loading,
  secrets,
  status,
  secretsNote,
  statusNote,
  onChanged,
}: {
  supabase: SupabaseClient;
  loading: boolean;
  secrets: ConnectorSecretsPayload | null;
  status: ConnectorAutoPayload | null;
  secretsNote: string | null;
  statusNote: string | null;
  onChanged: () => Promise<void>;
}) {
  const cards = mergeConnectorCards(secrets, status);
  const canSet = secrets?.can_set === true;
  const canEdit = status?.can_edit === true;

  return (
    <div className="grid max-w-full min-w-0 gap-4 overflow-x-clip">
      <p className="max-w-full min-w-0 text-sm text-muted [overflow-wrap:anywhere]">
        Save each connector key in the box below. The box clears as soon as you press Save key, and the key is not shown again. The ticks say whether the migration, the keys and recent runs are in order.
      </p>
      <p className="max-w-full min-w-0 text-sm text-muted [overflow-wrap:anywhere]">
        To mark a connector connected or retired yourself, open it on the Registry tab. That is the manual override.
      </p>
      {status ? (
        <div className="grid min-w-0 gap-1 text-sm">
          {autoOverview(status.enabled, status.approval_ref_set).map((line) => (
            <p key={line} className="min-w-0 [overflow-wrap:anywhere]">{line}</p>
          ))}
        </div>
      ) : null}
      {secrets && !canSet ? <Notice>Only an admin can save a key.</Notice> : null}
      {status && !canEdit ? <Notice>Only an admin can mark a migration or hold a connector.</Notice> : null}
      {secretsNote ? <Notice tone="danger">{secretsNote}</Notice> : null}
      {statusNote ? <Notice tone="danger">{statusNote}</Notice> : null}
      {loading ? <p className="text-sm text-muted">Loading connector keys…</p> : null}
      {!loading && cards.length === 0 && !secretsNote && !statusNote ? (
        <p className="text-sm text-muted">No connector keys are listed yet.</p>
      ) : null}
      <ul className="grid min-w-0 gap-3">
        {cards.map((card) => (
          <li key={card.connector_code} className="min-w-0">
            <ConnectorCardView card={card} canSet={canSet} canEdit={canEdit} supabase={supabase} onChanged={onChanged} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConnectorCardView({
  card,
  canSet,
  canEdit,
  supabase,
  onChanged,
}: {
  card: ConnectorCard;
  canSet: boolean;
  canEdit: boolean;
  supabase: SupabaseClient;
  onChanged: () => Promise<void>;
}) {
  const auto = card.auto;
  const treated = auto ? effectiveSentence(card.connection_status, auto.effective_status) : null;
  return (
    <article className="card grid max-w-full min-w-0 gap-4 p-4">
      <header className="grid min-w-0 gap-1">
        <h2 className="font-serif text-2xl [overflow-wrap:anywhere]">{card.connector_name}</h2>
        <p className="text-sm text-muted [overflow-wrap:anywhere]">{card.connector_code}</p>
        <p className="text-sm [overflow-wrap:anywhere]">Status: {statusWords(card.connection_status || "unknown")}</p>
        {treated ? <p className="text-sm [overflow-wrap:anywhere]">{treated}</p> : null}
      </header>
      {auto ? (
        <div className="grid min-w-0 gap-2">
          <p className="text-sm [overflow-wrap:anywhere]">Verdict: {verdictSentence(auto.verdict)}</p>
          <p className="text-sm [overflow-wrap:anywhere]">{managedSentence(auto.managed, auto.hold)}</p>
          <ul className="grid min-w-0 gap-1 text-sm">
            <Tick ok={auto.migration.ok} label={migrationTick(auto.migration.ok)} />
            <Tick ok={auto.secrets.ok} label={secretsTick(auto.secrets.ok)} />
            <Tick ok={auto.health.ok} label={healthTick(auto.health)} />
          </ul>
          <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{switchSentence(auto.switch)}</p>
          {healthDetails(auto.health).map((line) => (
            <p key={line} className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{line}</p>
          ))}
          {auto.blockers.length > 0 ? (
            <ul className="grid min-w-0 gap-1 text-sm">
              {auto.blockers.map((code) => (
                <li key={code} className="min-w-0 [overflow-wrap:anywhere]">{blockerSentence(code)}</li>
              ))}
            </ul>
          ) : (
            <p className="text-sm">Nothing is blocking an automatic change.</p>
          )}
          <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{autoChangeSentence(auto.last_auto_change)}</p>
          {auto.rule ? <p className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">Rule: {auto.rule}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted">Automatic status is not listed for this connector.</p>
      )}
      {card.secrets.length > 0 ? (
        <div className="grid min-w-0 gap-3">
          <p className="text-sm">{card.all_required_set ? "All required keys are saved." : "A required key is still missing."}</p>
          {card.secrets.map((secret) => (
            <SecretBox
              key={secret.secret_name}
              supabase={supabase}
              connectorCode={card.connector_code}
              secretName={secret.secret_name}
              secretCount={card.secrets.length}
              label={secret.label}
              required={secret.required}
              set={secret.set}
              updatedAt={secret.updated_at}
              canSet={canSet}
              onChanged={onChanged}
            />
          ))}
        </div>
      ) : (
        <p className="text-sm text-muted">No key names are registered for this connector.</p>
      )}
      {auto ? (
        <div className="grid min-w-0 gap-3">
          <MigrationReview card={card} canEdit={canEdit} supabase={supabase} onChanged={onChanged} />
          <HoldControl card={card} canEdit={canEdit} supabase={supabase} onChanged={onChanged} />
        </div>
      ) : null}
    </article>
  );
}

function Tick({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li className="flex min-h-11 min-w-0 items-center gap-2">
      <span aria-hidden="true" className={ok ? "text-pine" : "text-danger"}>{ok ? "✓" : "✗"}</span>
      <span className="min-w-0 [overflow-wrap:anywhere]">{label}</span>
    </li>
  );
}

function SecretBox({
  supabase,
  connectorCode,
  secretName,
  secretCount,
  label,
  required,
  set,
  updatedAt,
  canSet,
  onChanged,
}: {
  supabase: SupabaseClient;
  connectorCode: string;
  secretName: string;
  secretCount: number;
  label: string;
  required: boolean;
  set: boolean;
  updatedAt: string | null;
  canSet: boolean;
  onChanged: () => Promise<void>;
}) {
  const fieldId = `connector-key-${connectorCode}-${secretName}`;
  const field = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function save() {
    const input = field.current;
    if (!input || !canSet || busy) return;
    setBusy(true);
    setNote(null);
    const result = await submitConnectorSecret(supabase, {
      field: input,
      connectorCode,
      secretName,
      secretCount,
    });
    if (!result.ok) {
      setNote(result.message);
      setBusy(false);
      return;
    }
    setNote("Key saved.");
    try {
      await onChanged();
    } catch (err) {
      setNote(actionMessage(err));
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void save();
  }

  return (
    <form className="grid min-w-0 gap-2" autoComplete="off" method="dialog" onSubmit={onSubmit}>
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <label htmlFor={fieldId} className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{label}</label>
        <span className={set ? "inline-flex min-h-11 items-center rounded-full bg-moss px-3 text-sm font-semibold text-pine" : "inline-flex min-h-11 items-center rounded-full bg-warn-bg px-3 text-sm font-semibold text-warn"}>
          {set ? "Set" : "Not set"}
        </span>
        <span className="text-sm text-muted">{required ? "Required" : "Optional"}</span>
      </div>
      <p className="text-sm text-muted">{updatedLabel(updatedAt)}</p>
      <input
        id={fieldId}
        ref={field}
        className="input min-h-11 w-full min-w-0"
        type="password"
        autoComplete="new-password"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
        disabled={!canSet || busy}
        maxLength={2000}
      />
      <Button type="submit" className="min-h-11 w-full sm:w-auto" disabled={!canSet || busy}>
        {busy ? "Saving…" : "Save key"}
      </Button>
      {note ? <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{note}</p> : null}
    </form>
  );
}

function MigrationReview({
  card,
  canEdit,
  supabase,
  onChanged,
}: {
  card: ConnectorCard;
  canEdit: boolean;
  supabase: SupabaseClient;
  onChanged: () => Promise<void>;
}) {
  const migration = card.auto?.migration;
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const inputId = `migration-ref-${card.connector_code}`;

  async function save(clear: boolean) {
    if (!canEdit || busy) return;
    if (!clear) {
      const issue = migrationMarkIssue(ref);
      if (issue) {
        setNote(issue);
        return;
      }
    }
    setBusy(true);
    setNote(null);
    try {
      await markConnectorMigration(supabase, { connectorCode: card.connector_code, ref, clear });
      setRef("");
      setNote(clear ? "Review cleared. This connector is handed back." : "Migration marked as reviewed.");
      await onChanged();
    } catch (err) {
      setNote(actionMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <p className="min-w-0 text-sm [overflow-wrap:anywhere]">
        {migration?.ref ? `Migration review: ${migration.ref}.` : "No migration review yet."}
        {migration?.reviewed_at ? ` Reviewed ${updatedLabel(migration.reviewed_at).replace(/^Updated /, "")}.` : ""}
        {migration?.reviewed_by ? ` By ${migration.reviewed_by}.` : ""}
      </p>
      <label htmlFor={inputId} className="text-sm font-semibold">Migration reference</label>
      <input
        id={inputId}
        className="input min-h-11 w-full min-w-0"
        value={ref}
        onChange={(event) => setRef(event.target.value)}
        autoComplete="off"
        disabled={!canEdit || busy}
        spellCheck={false}
      />
      <div className="flex min-w-0 flex-wrap gap-2">
        <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={!canEdit || busy} onClick={() => void save(false)}>
          Mark migration done
        </Button>
        <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" disabled={!canEdit || busy} onClick={() => void save(true)}>
          Clear the review
        </Button>
      </div>
      {note ? <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{note}</p> : null}
    </div>
  );
}

function HoldControl({
  card,
  canEdit,
  supabase,
  onChanged,
}: {
  card: ConnectorCard;
  canEdit: boolean;
  supabase: SupabaseClient;
  onChanged: () => Promise<void>;
}) {
  const held = card.auto?.hold === true;
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);

  async function toggle() {
    if (!canEdit || busy) return;
    setBusy(true);
    setNote(null);
    try {
      await setConnectorAutoHold(supabase, { connectorCode: card.connector_code, hold: !held });
      setNote(held ? "Hold released." : "Automatic changes are now held.");
      await onChanged();
    } catch (err) {
      setNote(actionMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      <Button type="button" variant={held ? "secondary" : "primary"} className="min-h-11 w-full sm:w-auto" disabled={!canEdit || busy} onClick={() => void toggle()}>
        {held ? "Release the hold" : "Hold automatic changes"}
      </Button>
      {note ? <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{note}</p> : null}
    </div>
  );
}
