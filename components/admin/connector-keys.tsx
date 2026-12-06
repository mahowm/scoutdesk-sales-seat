"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { useAdmin } from "@/components/admin/context";
import { Button, Notice, cx } from "@/components/ui";
import { cardsInView, connectorCardId } from "@/lib/admin/staff-actions";
import {
  loadConnectorAutoStatus,
  loadConnectorSecrets,
  markConnectorMigration,
  saveConnectorKeySource,
  setConnectorAutoHold,
  submitConnectorSecret,
} from "@/lib/admin/connector-keys-api";
import {
  actionMessage,
  alsoUsedBy,
  applyKeySourceSave,
  autoChangeSentence,
  autoOverview,
  blockersBeyondTicks,
  cardIntro,
  effectiveSentence,
  filterConnectorCards,
  filterForConnector,
  healthDetails,
  healthTick,
  keyNameCount,
  keyStatusOf,
  keySourceHost,
  keySourceHttps,
  mergeConnectorCards,
  migrationMarkIssue,
  migrationTick,
  secretsTick,
  statusWords,
  switchSentence,
  updatedLabel,
  type KeySourceSave,
  type KeyStatusFilter,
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

export function ConnectorKeys({ focusConnector = null }: { focusConnector?: string | null }) {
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

  function onKeySourceSaved(save: KeySourceSave) {
    setSecrets((current) => (current ? applyKeySourceSave(current, save) : current));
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
      onKeySourceSaved={onKeySourceSaved}
      focusConnector={focusConnector}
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
  onKeySourceSaved,
  initialKeyStatus = "not_set",
  initialOpen = [],
  focusConnector = null,
}: {
  supabase: SupabaseClient;
  loading: boolean;
  secrets: ConnectorSecretsPayload | null;
  status: ConnectorAutoPayload | null;
  secretsNote: string | null;
  statusNote: string | null;
  onChanged: () => Promise<void>;
  onKeySourceSaved: (save: KeySourceSave) => void;
  initialKeyStatus?: KeyStatusFilter;
  initialOpen?: string[];
  focusConnector?: string | null;
}) {
  const cards = mergeConnectorCards(secrets, status);
  const [query, setQuery] = useState("");
  const [chosenStatus, setChosenStatus] = useState<KeyStatusFilter | null>(null);
  const [openCodes, setOpenCodes] = useState<string[]>(() => {
    const codes = new Set(initialOpen);
    if (focusConnector) codes.add(focusConnector);
    return [...codes];
  });
  const focusCard = focusConnector ? cards.find((card) => card.connector_code === focusConnector) ?? null : null;
  const keyStatus = chosenStatus ?? (focusCard ? filterForConnector(focusCard) : initialKeyStatus);
  const visible = cardsInView(filterConnectorCards(cards, { query, keyStatus }), cards, focusConnector);
  const focusVisible = Boolean(focusConnector && visible.some((card) => card.connector_code === focusConnector));
  useEffect(() => {
    if (!focusConnector) return;
    setOpenCodes((current) => (current.includes(focusConnector) ? current : [...current, focusConnector]));
  }, [focusConnector]);
  useEffect(() => {
    if (!focusConnector || !focusVisible) return;
    document.getElementById(connectorCardId(focusConnector))?.scrollIntoView({ block: "center" });
  }, [focusConnector, focusVisible]);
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
      <div className="grid min-w-0 gap-2">
        <label htmlFor="connector-key-search" className="text-sm font-semibold">Search</label>
        <input
          id="connector-key-search"
          className="input min-h-11 w-full min-w-0"
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Name or code"
          autoComplete="off"
          spellCheck={false}
        />
        <div className="flex flex-wrap gap-2" role="group" aria-label="Key status">
          {([
            ["not_set", "Not set"],
            ["set", "Set"],
            ["all", "All"],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              className={keyStatus === value ? "btn btn-primary min-h-11" : "btn btn-secondary min-h-11"}
              aria-pressed={keyStatus === value}
              onClick={() => setChosenStatus(value)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      {!loading && cards.length === 0 && !secretsNote && !statusNote ? (
        <p className="text-sm text-muted">No connector keys are listed yet.</p>
      ) : null}
      {!loading && cards.length > 0 && visible.length === 0 ? (
        <p className="text-sm text-muted">No connectors match.</p>
      ) : null}
      <ul className="grid min-w-0 gap-3">
        {visible.map((card) => (
          <li key={card.connector_code} className="min-w-0">
            <ConnectorCardView
              card={card}
              focused={card.connector_code === focusConnector}
              open={openCodes.includes(card.connector_code)}
              onToggle={() => setOpenCodes((current) => current.includes(card.connector_code)
                ? current.filter((code) => code !== card.connector_code)
                : [...current, card.connector_code])}
              canSet={canSet}
              canEdit={canEdit}
              supabase={supabase}
              onChanged={onChanged}
              onKeySourceSaved={onKeySourceSaved}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

function ConnectorCardView({
  card,
  focused,
  open,
  onToggle,
  canSet,
  canEdit,
  supabase,
  onChanged,
  onKeySourceSaved,
}: {
  card: ConnectorCard;
  focused: boolean;
  open: boolean;
  onToggle: () => void;
  canSet: boolean;
  canEdit: boolean;
  supabase: SupabaseClient;
  onChanged: () => Promise<void>;
  onKeySourceSaved: (save: KeySourceSave) => void;
}) {
  const auto = card.auto;
  const treated = auto ? effectiveSentence(card.connection_status, auto.effective_status) : null;
  const keys = auto ? secretsTick({ ok: auto.secrets.ok, keyNames: keyNameCount(card) }) : null;
  const extraBlockers = auto
    ? blockersBeyondTicks({
      blockers: auto.blockers,
      migrationOk: auto.migration.ok,
      secretsLabel: keys?.label ?? "",
      health: auto.health,
    })
    : [];
  const panelId = `${connectorCardId(card.connector_code)}-panel`;
  const keyState = keyStatusOf(card);
  const chip = keyState === "not_set" ? "Not set" : keyState === "set" ? "Set" : null;
  return (
    <article id={connectorCardId(card.connector_code)} data-connector={card.connector_code} className={cx("card grid max-w-full min-w-0 scroll-mt-24 gap-4 p-4", focused && "ring-2 ring-copper")}>
      <h2 className="sr-only">{card.connector_name}</h2>
      <button
        type="button"
        className="flex min-h-11 w-full min-w-0 items-center justify-between gap-3 text-left"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
      >
        <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{card.connector_name}</span>
        {chip ? (
          <span className={chip === "Set" ? "inline-flex min-h-8 shrink-0 items-center rounded-full bg-moss px-3 text-sm font-semibold text-pine" : "inline-flex min-h-8 shrink-0 items-center rounded-full bg-warn-bg px-3 text-sm font-semibold text-warn"}>
            {chip}
          </span>
        ) : null}
      </button>
      {open ? <div id={panelId} className="grid min-w-0 gap-4">
      <header className="grid min-w-0 gap-1">
        <p className="text-sm text-muted [overflow-wrap:anywhere]">{card.connector_code}</p>
        <p className="text-sm [overflow-wrap:anywhere]">Status: {statusWords(card.connection_status || "unknown")}</p>
        {treated ? <p className="text-sm [overflow-wrap:anywhere]">{treated}</p> : null}
      </header>
      {auto ? (
        <div className="grid min-w-0 gap-2">
          {cardIntro(auto).map((line) => (
            <p key={line} className="text-sm [overflow-wrap:anywhere]">{line}</p>
          ))}
          <ul className="grid min-w-0 gap-1 text-sm">
            <Tick tone={auto.migration.ok ? "good" : "bad"} label={migrationTick(auto.migration.ok)} />
            <Tick tone={keys?.tone ?? "neutral"} label={keys?.label ?? "No keys needed"} />
            <Tick tone={auto.health.ok ? "good" : "bad"} label={healthTick(auto.health)} />
          </ul>
          <p className="min-w-0 text-sm [overflow-wrap:anywhere]">
            {switchSentence(auto.switch)}
            {auto.switch.setting ? (
              <span className="mt-0.5 block text-xs text-muted [overflow-wrap:anywhere]" title={auto.switch.setting}>{auto.switch.setting}</span>
            ) : null}
          </p>
          {healthDetails(auto.health).map((line) => (
            <p key={line} className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{line}</p>
          ))}
          {auto.blockers.length === 0 ? (
            <p className="text-sm">Nothing is blocking an automatic change.</p>
          ) : extraBlockers.length > 0 ? (
            <ul className="grid min-w-0 gap-1 text-sm">
              {extraBlockers.map((sentence) => (
                <li key={sentence} className="min-w-0 [overflow-wrap:anywhere]">{sentence}</li>
              ))}
            </ul>
          ) : null}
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
              settable={secret.settable}
              set={secret.set}
              updatedAt={secret.updated_at}
              sourceUrl={secret.key_source_url}
              sourceSteps={secret.key_source_steps_list}
              sharedWith={secret.shared_with}
              canSet={canSet}
              onChanged={onChanged}
              onKeySourceSaved={onKeySourceSaved}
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
      </div> : null}
    </article>
  );
}

function Tick({ tone, label }: { tone: "good" | "bad" | "neutral"; label: string }) {
  const mark = tone === "good" ? "✓" : tone === "bad" ? "✗" : "–";
  const markClass = tone === "good" ? "text-pine" : tone === "bad" ? "text-danger" : "text-muted";
  return (
    <li className="flex min-h-11 min-w-0 items-center gap-2">
      <span aria-hidden="true" className={markClass}>{mark}</span>
      <span className={tone === "neutral" ? "min-w-0 text-muted [overflow-wrap:anywhere]" : "min-w-0 [overflow-wrap:anywhere]"}>{label}</span>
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
  settable,
  set,
  updatedAt,
  sourceUrl,
  sourceSteps,
  sharedWith,
  canSet,
  onChanged,
  onKeySourceSaved,
}: {
  supabase: SupabaseClient;
  connectorCode: string;
  secretName: string;
  secretCount: number;
  label: string;
  required: boolean;
  settable: boolean;
  set: boolean;
  updatedAt: string | null;
  sourceUrl: string | null;
  sourceSteps: string[];
  sharedWith: string[];
  canSet: boolean;
  onChanged: () => Promise<void>;
  onKeySourceSaved: (save: KeySourceSave) => void;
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
    <div className="grid min-w-0 gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{label}</span>
        <span className={set ? "inline-flex min-h-11 items-center rounded-full bg-moss px-3 text-sm font-semibold text-pine" : "inline-flex min-h-11 items-center rounded-full bg-warn-bg px-3 text-sm font-semibold text-warn"}>
          {set ? "Set" : "Not set"}
        </span>
        <span className="text-sm text-muted">{required ? "Required" : "Optional"}</span>
      </div>
      <p className="text-sm text-muted">{updatedLabel(updatedAt)}</p>
      {settable ? (
        <form className="grid min-w-0 gap-2" autoComplete="off" method="dialog" onSubmit={onSubmit}>
          <label htmlFor={fieldId} className="sr-only">{label}</label>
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
      ) : null}
      {settable ? (
        <KeySource
          supabase={supabase}
          connectorCode={connectorCode}
          secretName={secretName}
          secretCount={secretCount}
          sourceUrl={sourceUrl}
          sourceSteps={sourceSteps}
          sharedWith={sharedWith}
          canSet={canSet}
          onSaved={onKeySourceSaved}
        />
      ) : null}
    </div>
  );
}

function KeySource({
  supabase,
  connectorCode,
  secretName,
  secretCount,
  sourceUrl,
  sourceSteps,
  sharedWith,
  canSet,
  onSaved,
}: {
  supabase: SupabaseClient;
  connectorCode: string;
  secretName: string;
  secretCount: number;
  sourceUrl: string | null;
  sourceSteps: string[];
  sharedWith: string[];
  canSet: boolean;
  onSaved: (save: KeySourceSave) => void;
}) {
  const href = keySourceHttps(sourceUrl ?? "");
  const host = href ? keySourceHost(href) : null;
  const steps = sourceSteps.length > 0 ? sourceSteps : [];
  const usedBy = alsoUsedBy(sharedWith);
  const [open, setOpen] = useState(false);
  const [url, setUrl] = useState(sourceUrl ?? "");
  const [stepsText, setStepsText] = useState(steps.join("\n"));
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const urlId = `key-source-url-${connectorCode}-${secretName}`;
  const stepsId = `key-source-steps-${connectorCode}-${secretName}`;

  function showForm() {
    setUrl(sourceUrl ?? "");
    setStepsText(steps.join("\n"));
    setNote(null);
    setOpen(true);
  }

  async function save(clear: boolean) {
    if (!canSet || busy) return;
    setBusy(true);
    setNote(null);
    try {
      const saved = await saveConnectorKeySource(supabase, {
        canSet,
        connectorCode,
        secretName,
        secretCount,
        url,
        steps: stepsText,
        clear,
      });
      onSaved(saved);
      setOpen(false);
      setNote(clear || saved.cleared ? "Source cleared." : "Source saved.");
    } catch (err) {
      setNote(actionMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-2">
      {href && host ? (
        <div className="grid min-w-0 gap-1">
          <p className="text-sm font-semibold">Where to get this key:</p>
          <a className="inline-flex min-h-11 min-w-0 items-center text-copper underline [overflow-wrap:anywhere]" href={href} target="_blank" rel="noopener noreferrer">{host}</a>
          {steps.length > 0 ? (
            <ol className="grid min-w-0 list-decimal gap-1 pl-5 text-sm">
              {steps.map((step, index) => (
                <li key={`${index}-${step}`} className="min-w-0 [overflow-wrap:anywhere]">{step}</li>
              ))}
            </ol>
          ) : null}
          {usedBy ? <p className="min-w-0 text-sm text-muted [overflow-wrap:anywhere]">{usedBy}</p> : null}
        </div>
      ) : (
        <p className="text-sm text-muted">No source added yet</p>
      )}
      {canSet && !open ? (
        <button type="button" className="min-h-11 w-full text-left text-sm text-copper underline sm:w-auto" onClick={showForm}>
          {href ? "Edit where to get this key" : "Add where to get this key"}
        </button>
      ) : null}
      {canSet && open ? (
        <div className="grid min-w-0 gap-2">
          <label htmlFor={urlId} className="text-sm font-semibold">Web address</label>
          <input
            id={urlId}
            className="input min-h-11 w-full min-w-0"
            type="url"
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            maxLength={500}
          />
          <label htmlFor={stepsId} className="text-sm font-semibold">Steps, one on each line</label>
          <textarea
            id={stepsId}
            className="textarea min-h-11 w-full min-w-0"
            value={stepsText}
            onChange={(event) => setStepsText(event.target.value)}
            rows={3}
            disabled={busy}
            maxLength={400}
          />
          <div className="flex min-w-0 flex-wrap gap-2">
            <Button type="button" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => void save(false)}>
              {busy ? "Saving…" : "Save"}
            </Button>
            <Button type="button" variant="secondary" className="min-h-11 w-full sm:w-auto" disabled={busy} onClick={() => void save(true)}>
              Clear
            </Button>
          </div>
        </div>
      ) : null}
      {note ? <p className="min-w-0 text-sm [overflow-wrap:anywhere]">{note}</p> : null}
    </div>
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
