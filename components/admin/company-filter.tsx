"use client";

import { useCallback, useEffect, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { Button, Field } from "@/components/ui";
import {
  FILTER_FAMILIES_NOTE,
  SOURCE_LABELS,
  STATUS_MODE_LABELS,
  companyFilterReasonIssue,
  describeFilter,
  loadCompanyFilter,
  sameFilter,
  saveCompanyFilter,
  statusModeOf,
  withEntityToggle,
  withStatusMode,
  type CompanyFilterState,
  type CompanyFilterValue,
  type FilterOption,
  type FilterScope,
  type StatusMode,
} from "@/lib/admin/company-filter";
import { formatWhen } from "@/lib/format";

/**
 * Admin only. Which companies a lead pipeline works through, and whether every
 * email address is shown. The engine finds and enriches everything; this only
 * narrows it. Shows where the effective value comes from, and needs a reason.
 */
export function CompanyFilterPanel({
  supabase,
  scope,
  title = "Company filter",
  disabled,
}: {
  supabase: SupabaseClient;
  scope: FilterScope;
  title?: string;
  disabled?: boolean;
}) {
  const scopeKey = "sequenceId" in scope ? `s:${scope.sequenceId}` : `c:${scope.clientId}`;
  const [state, setState] = useState<CompanyFilterState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setState(await loadCompanyFilter(supabase, scope));
      setLoadError(null);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "The company filter could not be loaded.");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supabase, scopeKey]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loadError || !state) {
    return (
      <section className="card grid gap-2 p-4" aria-label={title}>
        <h2 className="font-semibold">{title}</h2>
        {loadError ? <p className="text-sm text-danger">{loadError}</p> : <p className="text-sm text-muted">Loading…</p>}
      </section>
    );
  }
  return (
    <CompanyFilterEditor
      key={`${state.source}|${state.setAt ?? ""}|${JSON.stringify(state.effective)}`}
      state={state}
      title={title}
      disabled={disabled}
      onSave={async (filter, reason) => {
        await saveCompanyFilter(supabase, { scope, filter, reason });
        await load();
      }}
    />
  );
}

/** The panel's body. It takes the read and a save callback, so it renders without a connection. */
export function CompanyFilterEditor({
  state,
  title = "Company filter",
  disabled,
  onSave,
}: {
  state: CompanyFilterState;
  title?: string;
  disabled?: boolean;
  onSave: (filter: CompanyFilterValue | null, reason: string) => Promise<void>;
}) {
  const [value, setValue] = useState<CompanyFilterValue>(state.effective);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const locked = busy || disabled;

  async function commit(filter: CompanyFilterValue | null) {
    if (locked) return;
    const issue = companyFilterReasonIssue(reason);
    if (issue) {
      setError(issue);
      return;
    }
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      await onSave(filter, reason);
      setReason("");
      setMessage(filter ? "Company filter saved." : "Adjustment cleared.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  const mode = statusModeOf(value);
  const changed = !sameFilter(value, state.effective);
  const entityOptions = state.entityOptions;

  return (
    <section className="card grid gap-4 p-4" aria-label={title}>
      <div className="grid gap-1">
        <h2 className="font-semibold">{title}</h2>
        <p className="text-sm text-muted">
          We find and enrich every company. This only narrows which ones are worked through.
        </p>
      </div>

      <div className="grid gap-1 text-sm" data-testid="company-filter-effective">
        <p className="font-semibold">In force now</p>
        <ul className="grid gap-0.5">
          {describeFilter(state.effective, state).map((line) => <li key={line}>{line}</li>)}
        </ul>
        <p className="text-muted">Source: {SOURCE_LABELS[state.source]}.</p>
        {state.source === "adjusted" && (state.setBy || state.setAt) ? (
          <p className="text-muted">
            {[state.setBy ? `Set by ${state.setBy}` : null, state.setAt ? formatWhen(state.setAt) : null].filter(Boolean).join(" · ")}
            {state.reason ? `. Reason: ${state.reason}` : ""}
          </p>
        ) : null}
        {state.adjustment && state.pipelineValue ? (
          <p className="text-muted">Without the adjustment: {describeFilter(state.pipelineValue, state).join(". ")}.</p>
        ) : null}
        {state.adjustment ? <p className="text-muted">Clearing the adjustment goes back to the lead pipeline's own setting.</p> : null}
      </div>

      <form
        className="grid gap-4"
        aria-label={`${title} editor`}
        onSubmit={(event) => {
          event.preventDefault();
          void commit(value);
        }}
      >
        <EntityChoices
          legend="Only work with these company types"
          hint="Leave all unticked to work with every kind of company."
          options={entityOptions}
          selected={value.entityTypes}
          disabled={locked}
          onToggle={(code) => setValue((current) => withEntityToggle(current, "include", code))}
        />
        <EntityChoices
          legend="Leave out these company types"
          hint={FILTER_FAMILIES_NOTE}
          options={entityOptions}
          selected={value.excludeEntityTypes}
          disabled={locked}
          onToggle={(code) => setValue((current) => withEntityToggle(current, "exclude", code))}
        />
        <Field label="Company status">
          <select
            className="select"
            value={mode}
            disabled={locked}
            aria-label="Company status"
            onChange={(event) => {
              const next = event.target.value as StatusMode;
              if (next === "custom") return;
              setValue((current) => withStatusMode(current, next));
            }}
          >
            {(Object.keys(STATUS_MODE_LABELS) as Array<keyof typeof STATUS_MODE_LABELS>).map((key) => (
              <option key={key} value={key}>{STATUS_MODE_LABELS[key]}</option>
            ))}
            {mode === "custom" ? <option value="custom">As currently set</option> : null}
          </select>
        </Field>
        <label className="flex items-start gap-3 text-sm">
          <input
            type="checkbox"
            role="switch"
            className="mt-1 h-5 w-5 shrink-0"
            checked={value.emailPolicy === "corporate_only"}
            disabled={locked}
            aria-label="Only show emails for limited companies and other corporate subscribers"
            onChange={(event) => setValue((current) => ({ ...current, emailPolicy: event.target.checked ? "corporate_only" : "show_all" }))}
          />
          <span>
            <span className="font-semibold">Only show emails for limited companies and other corporate subscribers</span>
            <span className="block text-muted">Off: every address is shown, with a note on partnerships and sole traders.</span>
          </span>
        </label>
        <Field label="Reason" hint="At least 5 characters. It goes in the audit log.">
          <input
            className="input"
            value={reason}
            disabled={locked}
            aria-label={`Reason for ${title}`}
            onChange={(event) => setReason(event.target.value)}
          />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" disabled={locked || (!changed && state.source === "adjusted")}>Save company filter</Button>
          {state.adjustment ? (
            <Button type="button" variant="ghost" disabled={locked} onClick={() => void commit(null)}>Clear adjustment</Button>
          ) : null}
        </div>
        {error ? <p className="text-sm text-warn" role="alert">{error}</p> : null}
        {message ? <p className="text-sm text-pine" role="status">{message}</p> : null}
      </form>
    </section>
  );
}

function EntityChoices({
  legend,
  hint,
  options,
  selected,
  disabled,
  onToggle,
}: {
  legend: string;
  hint: string;
  options: FilterOption[];
  selected: string[];
  disabled?: boolean;
  onToggle: (code: string) => void;
}) {
  return (
    <fieldset className="grid gap-2">
      <legend className="text-sm font-semibold">{legend}</legend>
      <p className="text-xs text-muted">{hint}</p>
      <div className="grid gap-1 sm:grid-cols-2">
        {options.map((option) => (
          <label key={option.value} className="flex min-h-[44px] items-center gap-2 text-sm sm:min-h-0">
            <input
              type="checkbox"
              className="h-5 w-5 shrink-0"
              checked={selected.includes(option.value)}
              disabled={disabled}
              onChange={() => onToggle(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
