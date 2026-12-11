"use client";

/** Admin-only setup detail and editors for a lead pipeline. Never used on client pages. */
import { useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { laneLabel, stepTypeLabel } from "@/lib/sequences/model";
import {
  audienceSizeText,
  editableInternal,
  hiddenSetupRows,
  parseJsonObject,
  prettyValue,
  stepInternalRows,
  withAudienceSize,
  type StaffStep,
} from "@/lib/admin/staff-pipeline";

function Value({ value }: { value: unknown }) {
  const shown = prettyValue(value);
  if (typeof value === "object" && value !== null) {
    return <pre className="max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-paper p-2 text-xs [overflow-wrap:anywhere]">{shown}</pre>;
  }
  return <span className="[overflow-wrap:anywhere]">{shown}</span>;
}

function Rows({ rows }: { rows: Array<{ label: string; value: unknown }> }) {
  if (rows.length === 0) return <p className="text-sm text-muted">Nothing recorded.</p>;
  return (
    <dl className="grid gap-2 text-sm">
      {rows.map((row) => (
        <div key={row.label} className="grid gap-1">
          <dt className="font-mono text-xs font-semibold">{row.label}</dt>
          <dd><Value value={row.value} /></dd>
        </div>
      ))}
    </dl>
  );
}

/** internal_settings and the staff-side settings, collapsed by default. */
export function HiddenSetupPanel({
  internalSettings,
  settings,
  editable,
  disabled,
  onApply,
}: {
  internalSettings: Record<string, unknown>;
  settings: Record<string, unknown>;
  editable: boolean;
  disabled?: boolean;
  onApply: (next: Record<string, unknown>) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const rows = hiddenSetupRows(internalSettings, settings);
  return (
    <details className="card p-4">
      <summary className="cursor-pointer font-semibold">Hidden setup <span className="text-xs font-normal text-muted">Admin only · internal_settings and staff settings</span></summary>
      <div className="mt-3 grid gap-3">
        <Rows rows={rows} />
        {editable ? (
          draft === null ? (
            <Button type="button" variant="secondary" disabled={disabled} onClick={() => { setDraft(JSON.stringify(internalSettings, null, 2)); setError(null); }}>
              Edit internal_settings
            </Button>
          ) : (
            <div className="grid gap-2">
              <Field label="internal_settings (JSON)" hint="Saved with the draft. Invalid JSON cannot be applied." error={error}>
                <textarea
                  className="textarea min-h-48 font-mono text-xs"
                  value={draft}
                  aria-label="internal_settings JSON"
                  onChange={(event) => {
                    setDraft(event.target.value);
                    const checked = parseJsonObject(event.target.value, "internal_settings");
                    setError(checked.ok ? null : checked.error);
                  }}
                />
              </Field>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={disabled || error !== null}
                  onClick={() => {
                    const checked = parseJsonObject(draft, "internal_settings");
                    if (!checked.ok) {
                      setError(checked.error);
                      return;
                    }
                    onApply(checked.value);
                    setDraft(null);
                  }}
                >
                  Apply to draft
                </Button>
                <Button type="button" variant="ghost" onClick={() => { setDraft(null); setError(null); }}>Cancel</Button>
              </div>
            </div>
          )
        ) : null}
      </div>
    </details>
  );
}

function sourceLine(item: unknown): string {
  const row = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
  const directory = row.directory_source && typeof row.directory_source === "object" ? row.directory_source as Record<string, unknown> : null;
  const custom = row.custom_source && typeof row.custom_source === "object" ? row.custom_source as Record<string, unknown> : null;
  const name = directory ? `${String(directory.name || directory.code || "Directory source")}${directory.code ? ` (${String(directory.code)})` : ""}`
    : custom ? `Custom: ${String(custom.name || "Unnamed")}`
      : row.provider ? `Provider: ${String(row.provider)}` : "Source";
  const status = row.adapter_status ? ` · ${String(row.adapter_status).replaceAll("_", " ")}` : "";
  return `${name}${status}`;
}

/** One step, expandable, with every field the engine keeps. Editable only on a draft. */
export function StaffStepDetail({
  step,
  editable,
  disabled,
  onApply,
}: {
  step: StaffStep;
  editable: boolean;
  disabled?: boolean;
  onApply: (key: string, next: { clientSettings: Record<string, unknown>; internal: Record<string, unknown> }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [size, setSize] = useState("");
  const [settingsText, setSettingsText] = useState("");
  const [internalText, setInternalText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const internal = step.internal;
  const sources = Array.isArray(internal?.sources) ? internal.sources : [];
  const readiness = internal?.readiness;
  const audience = internal?.audience && typeof internal.audience === "object" ? internal.audience as Record<string, unknown> : null;
  const showsSize = step.type === "watchlist" || audience !== null;
  const setup = step.setup;

  function start() {
    setSize(audienceSizeText(internal));
    setSettingsText(JSON.stringify(step.client_settings, null, 2));
    setInternalText(JSON.stringify(editableInternal(internal), null, 2));
    setError(null);
    setEditing(true);
  }

  function check(nextSize: string, nextSettings: string, nextInternal: string) {
    const settings = parseJsonObject(nextSettings, "client_settings");
    if (!settings.ok) return { error: settings.error };
    const parsed = parseJsonObject(nextInternal, "internal");
    if (!parsed.ok) return { error: parsed.error };
    if (!showsSize) return { clientSettings: settings.value, internal: parsed.value };
    const sized = withAudienceSize(parsed.value, nextSize);
    if (!sized.ok) return { error: sized.error };
    return { clientSettings: settings.value, internal: sized.internal };
  }

  return (
    <li>
      <details className="rounded-xl border border-line p-3">
        <summary className="cursor-pointer text-sm">
          <span className="font-semibold">{step.client_label}</span>
          <span className="text-muted"> · {laneLabel(step.lane)} · {step.position ?? "new"} · {stepTypeLabel(step.type)} ({step.type})</span>
        </summary>
        <div className="mt-3 grid gap-3 text-sm">
          <dl className="grid gap-2 sm:grid-cols-3">
            <div><dt className="font-mono text-xs font-semibold">key</dt><dd className="[overflow-wrap:anywhere]">{step.key}</dd></div>
            <div><dt className="font-mono text-xs font-semibold">type</dt><dd>{step.type}</dd></div>
            <div><dt className="font-mono text-xs font-semibold">lane · position</dt><dd>{step.lane} · {step.position ?? "new"}</dd></div>
          </dl>
          {showsSize ? (
            <p>
              <span className="font-semibold">Companies to watch (audience.max_size): </span>
              {audienceSizeText(internal) || "Not set"}
            </p>
          ) : null}
          <div>
            <p className="font-mono text-xs font-semibold">client_settings</p>
            <Value value={step.client_settings} />
          </div>
          <div>
            <p className="font-mono text-xs font-semibold">internal</p>
            {internal ? <Rows rows={stepInternalRows(internal)} /> : <p className="text-muted">Nothing yet. This step is new.</p>}
          </div>
          <div>
            <p className="font-mono text-xs font-semibold">sources</p>
            {sources.length ? <ul className="grid gap-1">{sources.map((item, index) => <li key={index}>{sourceLine(item)}</li>)}</ul> : <p className="text-muted">No sources.</p>}
          </div>
          {readiness !== undefined ? (
            <div>
              <p className="font-mono text-xs font-semibold">readiness</p>
              <Value value={readiness} />
            </div>
          ) : null}
          {setup.connectionStatus || setup.queueId || setup.keyNeeded || setup.queueRequests.length ? (
            <div>
              <p className="font-mono text-xs font-semibold">build status</p>
              <p>
                {setup.connectionStatus ? `Connection: ${setup.connectionStatus.replaceAll("_", " ")}` : "Connection: not reported"}
                {setup.queueId ? ` · queue ${setup.queueId}` : ""}
                {setup.queueRequest ? ` · ${setup.queueRequest}` : ""}
                {setup.keyNeeded ? ` · ${setup.keyNeeded}` : ""}
              </p>
              {setup.queueRequests.length ? <Value value={setup.queueRequests} /> : null}
            </div>
          ) : null}

          {editable && !editing ? (
            <Button type="button" variant="secondary" disabled={disabled} onClick={start}>Edit setup</Button>
          ) : null}
          {editable && editing ? (
            <div className="grid gap-2 rounded-lg border border-line p-3">
              {showsSize ? (
                <Field label="Companies to watch" hint="A whole number from 1 to 2,000, or No limit. Leave empty for none set.">
                  <input
                    className="input w-48"
                    value={size}
                    aria-label="Companies to watch"
                    onChange={(event) => {
                      setSize(event.target.value);
                      const next = check(event.target.value, settingsText, internalText);
                      setError("error" in next ? next.error ?? null : null);
                    }}
                  />
                </Field>
              ) : null}
              <Field label="client_settings (JSON)">
                <textarea
                  className="textarea min-h-32 font-mono text-xs"
                  value={settingsText}
                  aria-label="client_settings JSON"
                  onChange={(event) => {
                    setSettingsText(event.target.value);
                    const next = check(size, event.target.value, internalText);
                    setError("error" in next ? next.error ?? null : null);
                  }}
                />
              </Field>
              <Field label="internal (JSON)" hint="readiness and sources are worked out by the engine, so they are not edited here. Sources are kept.">
                <textarea
                  className="textarea min-h-48 font-mono text-xs"
                  value={internalText}
                  aria-label="internal JSON"
                  onChange={(event) => {
                    setInternalText(event.target.value);
                    const next = check(size, settingsText, event.target.value);
                    setError("error" in next ? next.error ?? null : null);
                  }}
                />
              </Field>
              {error ? <Notice tone="danger">{error}</Notice> : null}
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  disabled={disabled || error !== null}
                  onClick={() => {
                    const next = check(size, settingsText, internalText);
                    if ("error" in next) {
                      setError(next.error ?? "That setup cannot be applied.");
                      return;
                    }
                    onApply(step.key, next);
                    setEditing(false);
                  }}
                >
                  Apply to draft
                </Button>
                <Button type="button" variant="ghost" onClick={() => { setEditing(false); setError(null); }}>Cancel</Button>
              </div>
            </div>
          ) : null}
        </div>
      </details>
    </li>
  );
}

export function StaffSetupDetail({
  steps,
  editable,
  disabled,
  onApply,
}: {
  steps: StaffStep[];
  editable: boolean;
  disabled?: boolean;
  onApply: (key: string, next: { clientSettings: Record<string, unknown>; internal: Record<string, unknown> }) => void;
}) {
  return (
    <section className="card grid gap-3 p-4" aria-label="Setup detail">
      <h2 className="font-serif text-2xl">Setup detail <span className="text-xs font-sans text-muted">Admin only</span></h2>
      {steps.length === 0 ? <p className="text-sm text-muted">No steps.</p> : null}
      <ol className="grid gap-2">
        {steps.map((step) => <StaffStepDetail key={step.key} step={step} editable={editable} disabled={disabled} onApply={onApply} />)}
      </ol>
    </section>
  );
}
