"use client";

/** Admin-only setup detail and editors for a lead pipeline. Never used on client pages. */
import { useState } from "react";
import { Button, Field, Notice } from "@/components/ui";
import { laneLabel, stepTypeLabel } from "@/lib/sequences/model";
import {
  audienceSizeText,
  confirmingWindowDays,
  DEFAULT_WINDOW_DAYS,
  editableInternal,
  EFFECTIVE_LOOKBACK_DAYS,
  GATE_NOTE,
  groupSetupSteps,
  hiddenSetupRows,
  MAX_WINDOW_DAYS,
  MIN_WINDOW_DAYS,
  parseJsonObject,
  parseWindowDays,
  prettyValue,
  requireConfirming,
  signalChainObject,
  SIGNAL_ROLE_OPTIONS,
  stepInternalRows,
  withAudienceSize,
  type SetupGroup,
  type SetupGroupItem,
  type SignalRole,
  type StaffStep,
} from "@/lib/admin/staff-pipeline";

/** What an applied step edit hands back. role and angle are set only when the admin changed them. */
export type StaffStepEdit = {
  clientSettings: Record<string, unknown>;
  internal: Record<string, unknown>;
  role?: SignalRole;
  angle?: string;
};

const BADGE_CLASS: Record<string, string> = {
  OR: "bg-sky text-ink",
  AND: "bg-ink text-white",
  NOT: "bg-warn text-white",
  "In order": "border border-line text-ink",
};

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
  role = null,
  angle = null,
  order = null,
}: {
  step: StaffStep;
  editable: boolean;
  disabled?: boolean;
  onApply: (key: string, next: StaffStepEdit) => void;
  /** Resolved signal role, for signal steps. */
  role?: SignalRole | null;
  /** The why-now angle in signal_chain.triggers, when that step has one. */
  angle?: string | null;
  /** Place in the sequential lanes, from 1. */
  order?: number | null;
}) {
  const [editing, setEditing] = useState(false);
  const [size, setSize] = useState("");
  const [settingsText, setSettingsText] = useState("");
  const [internalText, setInternalText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [roleChoice, setRoleChoice] = useState<SignalRole | null>(role);
  const [angleText, setAngleText] = useState(angle ?? "");
  const internal = step.internal;
  const isFirstLaneSignal = step.type === "signal" && step.lane === "buying_moments" && role !== null;
  const sources = Array.isArray(internal?.sources) ? internal.sources : [];
  const readiness = internal?.readiness;
  const audience = internal?.audience && typeof internal.audience === "object" ? internal.audience as Record<string, unknown> : null;
  const showsSize = step.type === "watchlist" || audience !== null;
  const setup = step.setup;

  function start() {
    setSize(audienceSizeText(internal));
    setSettingsText(JSON.stringify(step.client_settings, null, 2));
    setInternalText(JSON.stringify(editableInternal(internal), null, 2));
    setRoleChoice(role);
    setAngleText(angle ?? "");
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
          {order !== null ? <span className="mr-2 font-mono text-xs font-semibold">{order}.</span> : null}
          <span className="font-semibold">{step.client_label}</span>
          <span className="text-muted"> · {laneLabel(step.lane)} · {step.position ?? "new"} · {stepTypeLabel(step.type)} ({step.type})</span>
          {role ? <span className="ml-2 rounded-full border border-line px-2 py-0.5 text-xs">role: {role}</span> : null}
        </summary>
        <div className="mt-3 grid gap-3 text-sm">
          <dl className="grid gap-2 sm:grid-cols-3">
            <div><dt className="font-mono text-xs font-semibold">key</dt><dd className="[overflow-wrap:anywhere]">{step.key}</dd></div>
            <div><dt className="font-mono text-xs font-semibold">type</dt><dd>{step.type}</dd></div>
            <div><dt className="font-mono text-xs font-semibold">lane · position</dt><dd>{step.lane} · {step.position ?? "new"}</dd></div>
          </dl>
          {angle ? <p><span className="font-semibold">Why now: </span>{angle}</p> : null}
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
              {isFirstLaneSignal ? (
                <Field label="Signal role" hint="Writes internal.role on this step and keeps its signal_chain entry in step.">
                  <select className="select max-w-xs" aria-label="Signal role" value={roleChoice ?? "main"} onChange={(event) => setRoleChoice(event.target.value as SignalRole)}>
                    {SIGNAL_ROLE_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                    {role === "optional" ? <option value="optional">Optional (as set up)</option> : null}
                  </select>
                </Field>
              ) : null}
              {isFirstLaneSignal && angle !== null ? (
                <Field label="Why now (angle)" hint="From signal_chain.triggers. Clearing it removes the angle.">
                  <input className="input" aria-label="Why now angle" value={angleText} onChange={(event) => setAngleText(event.target.value)} />
                </Field>
              ) : null}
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
                    const edit: StaffStepEdit = { ...next };
                    if (isFirstLaneSignal && roleChoice && roleChoice !== role) {
                      edit.role = roleChoice;
                      edit.internal = { ...next.internal, role: roleChoice };
                    }
                    if (isFirstLaneSignal && angle !== null && angleText.trim() !== angle) edit.angle = angleText.trim();
                    onApply(step.key, edit);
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

function GroupHeading({ group }: { group: SetupGroup }) {
  return (
    <div className="grid gap-1">
      <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
        {group.badge ? <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${BADGE_CLASS[group.badge] ?? ""}`}>{group.badge}</span> : null}
        <span>{group.title}</span>
      </h3>
      {group.note ? <p className="text-xs text-muted">{group.note}</p> : null}
    </div>
  );
}

/** The confirming gate. Shown to admins editing an event-led draft. */
export function ConfirmingGateControls({
  settings,
  disabled,
  onChange,
  onIssue,
}: {
  settings: Record<string, unknown>;
  disabled?: boolean;
  onChange: (change: { requireConfirming?: boolean; windowDays?: number }) => void;
  /** Called with the inline error, or null, so the page can hold back Save. */
  onIssue: (issue: string | null) => void;
}) {
  const on = requireConfirming(settings);
  const chain = signalChainObject(settings);
  const [days, setDays] = useState(String(confirmingWindowDays(settings)));
  const [error, setError] = useState<string | null>(null);
  const effective = parseWindowDays(days);
  return (
    <div className="grid gap-2 rounded-xl border border-line p-3" aria-label="Confirming signal gate">
      <label className="flex items-start gap-2 text-sm">
        <input
          type="checkbox"
          className="mt-1"
          checked={on}
          disabled={disabled}
          onChange={(event) => onChange({ requireConfirming: event.target.checked })}
        />
        <span>
          <span className="font-semibold">Require confirming signal (A and B gate)</span>
          <span className="block text-xs text-muted">{GATE_NOTE}</span>
        </span>
      </label>
      <Field
        label="Confirming window (days)"
        hint={`A whole number from ${MIN_WINDOW_DAYS} to ${MAX_WINDOW_DAYS}. The default is ${DEFAULT_WINDOW_DAYS}. The effective lookback is capped at ${EFFECTIVE_LOOKBACK_DAYS} days.`}
        error={error}
      >
        <input
          className="input w-32"
          inputMode="numeric"
          aria-label="Confirming window (days)"
          value={days}
          disabled={disabled}
          onChange={(event) => {
            const typed = event.target.value;
            setDays(typed);
            const checked = parseWindowDays(typed);
            if (checked.ok) {
              setError(null);
              onIssue(null);
              onChange({ windowDays: checked.value });
            } else {
              setError(checked.error);
              onIssue(checked.error);
            }
          }}
        />
      </Field>
      {!chain && (on || effective.ok) ? <p className="text-xs text-muted">There is no signal chain object yet. Changing either setting creates one and keeps any existing triggers.</p> : null}
    </div>
  );
}

function GroupItems({
  group,
  editable,
  disabled,
  onApply,
}: {
  group: SetupGroup;
  editable: boolean;
  disabled?: boolean;
  onApply: (key: string, next: StaffStepEdit) => void;
}) {
  return (
    <ol className="grid gap-2">
      {group.items.map((entry: SetupGroupItem) => (
        <StaffStepDetail
          key={entry.step.key}
          step={entry.step}
          editable={editable}
          disabled={disabled}
          onApply={onApply}
          role={entry.role}
          angle={entry.angle}
          order={entry.order}
        />
      ))}
    </ol>
  );
}

export function StaffSetupDetail({
  steps,
  settings,
  editable,
  disabled,
  onApply,
  onGateChange,
  onGateIssue,
}: {
  steps: StaffStep[];
  settings: Record<string, unknown>;
  editable: boolean;
  disabled?: boolean;
  onApply: (key: string, next: StaffStepEdit) => void;
  onGateChange: (change: { requireConfirming?: boolean; windowDays?: number }) => void;
  onGateIssue: (issue: string | null) => void;
}) {
  const { startMode, groups } = groupSetupSteps(steps, settings);
  return (
    <section className="card grid gap-4 p-4" aria-label="Setup detail">
      <h2 className="font-serif text-2xl">Setup detail <span className="text-xs font-sans text-muted">Admin only · {startMode === "audience_led" ? "Audience-led" : "Event-led"}</span></h2>
      {steps.length === 0 ? <p className="text-sm text-muted">No steps.</p> : null}
      {editable && startMode === "event_led" ? (
        <ConfirmingGateControls settings={settings} disabled={disabled} onChange={onGateChange} onIssue={onGateIssue} />
      ) : null}
      {groups.map((group) => (
        <div key={group.id} className="grid gap-2" data-group={group.id}>
          <GroupHeading group={group} />
          <GroupItems group={group} editable={editable} disabled={disabled} onApply={onApply} />
        </div>
      ))}
    </section>
  );
}
