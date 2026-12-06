"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useSearchParams } from "next/navigation";
import { canSignoff } from "@/lib/admin/access";
import { adminCompanyReviews, adminResolveCompanyReview } from "@/lib/admin/api";
import {
  adminCompanyMatchConfig,
  adminCompanyMatchScores,
  adminCompanyMatchSummary,
  adminSetCompanyMatchConfig,
} from "@/lib/admin/company-match-api";
import {
  THRESHOLD_FIELDS,
  clientOverrideLines,
  companyCheckDomId,
  configSaveAllowed,
  draftFromConfig,
  draftPayload,
  initialResolution,
  matchSummaryLines,
  nextStatusForFocus,
  noteIssue,
  outcomeChip,
  outcomeChipClass,
  reviewFocusId,
  reviewInRows,
  scoreForReview,
  showMatchSettings,
  signalClass,
  uniqueMessages,
  type CompanyMatchConfig,
  type CompanyMatchScore,
  type CompanyMatchSummary,
  type MatchDraft,
} from "@/lib/admin/company-match";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { Button, Field, Notice, cx } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export function CompanyChecksScreen() {
  const { supabase, whoami } = useAdmin();
  const params = useSearchParams();
  const focus = reviewFocusId(params.get("review"));
  const widened = useRef(false);
  const [status, setStatus] = useState<"open" | "all">("open");
  const [rows, setRows] = useState<Record<string, unknown>[] | null>(null);
  const [scores, setScores] = useState<CompanyMatchScore[]>([]);
  const [summary, setSummary] = useState<CompanyMatchSummary | null>(null);
  const [config, setConfig] = useState<CompanyMatchConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [matchErrors, setMatchErrors] = useState<string[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void Promise.all([
      adminCompanyReviews(supabase, status)
        .then((next) => ({ rows: next ?? [] }))
        .catch((err: unknown) => ({ rowsError: err instanceof Error ? err.message : "Could not load company checks." })),
      adminCompanyMatchScores(supabase, status)
        .then((next) => ({ scores: next }))
        .catch((err: unknown) => ({ scoresError: err instanceof Error ? err.message : "Could not load match scores." })),
      adminCompanyMatchSummary(supabase)
        .then((next) => ({ summary: next }))
        .catch((err: unknown) => ({ summaryError: err instanceof Error ? err.message : "Could not load the matching summary." })),
      adminCompanyMatchConfig(supabase)
        .then((next) => ({ config: next }))
        .catch((err: unknown) => ({ configError: err instanceof Error ? err.message : "Could not load matching settings." })),
    ]).then((parts) => {
      if (cancelled) return;
      const merged = Object.assign({}, ...parts) as {
        rows?: Record<string, unknown>[];
        rowsError?: string;
        scores?: CompanyMatchScore[];
        scoresError?: string;
        summary?: CompanyMatchSummary;
        summaryError?: string;
        config?: CompanyMatchConfig;
        configError?: string;
      };
      setRows(merged.rowsError ? [] : (merged.rows ?? []));
      setScores(merged.scores ?? []);
      setSummary(merged.summary ?? null);
      setConfig(merged.config ?? null);
      setError(merged.rowsError ?? null);
      setMatchErrors(uniqueMessages([merged.scoresError, merged.summaryError, merged.configError]));
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, status, tick]);

  useEffect(() => {
    if (!focus || !rows) return;
    if (!widened.current) {
      const next = nextStatusForFocus(status, rows, focus);
      if (next !== status) {
        widened.current = true;
        setLoading(true);
        setStatus(next);
        return;
      }
    }
    if (!reviewInRows(rows, focus)) return;
    const node = document.getElementById(companyCheckDomId(focus));
    node?.scrollIntoView({ block: "start" });
    if (node instanceof HTMLElement) node.focus({ preventScroll: true });
  }, [focus, rows, status]);

  async function resolve(reviewId: string, decision: "match" | "not_found" | "not_a_company", chNumber: string, note: string) {
    setError(null);
    setMessage(null);
    if (decision === "match" && !chNumber.trim()) {
      setError("A Companies House number is required for a match.");
      return;
    }
    try {
      await adminResolveCompanyReview(supabase, { reviewId, decision, chNumber, note });
      setMessage("Review resolved.");
      setTick((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The review was not resolved.");
    }
  }

  const focusMissing = Boolean(focus && rows && !loading && !reviewInRows(rows, focus) && (status === "all" || widened.current));

  return (
    <AdminPage title="Company checks" description="Companies House match reviews. Resolving one records you as the reviewer.">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {matchErrors.map((item) => <Notice key={item} tone="danger">{item}</Notice>)}
      {message ? <Notice tone="good">{message}</Notice> : null}
      {summary ? <CompanyMatchHeader summary={summary} /> : null}
      {showMatchSettings(config) && config ? (
        <CompanyMatchSettings
          config={config}
          onPreview={(payload) => adminCompanyMatchSummary(supabase, payload)}
          onSave={async (payload, note) => {
            await adminSetCompanyMatchConfig(supabase, { config: payload, note });
            setMessage("Matching settings saved.");
            setTick((value) => value + 1);
          }}
        />
      ) : null}
      <Field label="Status">
        <select className="select max-w-xs" value={status} onChange={(event) => setStatus(event.target.value as "open" | "all")}>
          <option value="open">Open</option>
          <option value="all">All</option>
        </select>
      </Field>
      {focusMissing ? <p className="text-sm text-muted">That company check is not in this view.</p> : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No reviews in this view.</p> : null}
      <div className="grid gap-3">
        {(rows ?? []).map((row) => {
          const reviewId = typeof row.review_id === "string" ? row.review_id : "";
          return (
            <CompanyCheckCard
              key={reviewId || String(row.company_name)}
              row={row}
              score={scoreForReview(scores, reviewId)}
              canResolve={canSignoff(whoami.can)}
              focused={Boolean(focus && reviewId.toLowerCase() === focus)}
              onResolve={resolve}
            />
          );
        })}
      </div>
    </AdminPage>
  );
}

export function CompanyMatchHeader({ summary }: { summary: CompanyMatchSummary }) {
  const lines = matchSummaryLines(summary);
  return (
    <section className="card grid gap-1 p-4 text-sm" aria-label="Company matching">
      <h2 className="font-semibold">Automatic matching</h2>
      <p>{lines.mode}</p>
      <p>{lines.split}</p>
      <p>{lines.agreement}</p>
      {summary.checked_at ? <p className="text-muted">Checked {formatWhen(summary.checked_at)}</p> : null}
    </section>
  );
}

export function CompanyCheckCard({
  row,
  score,
  canResolve,
  focused,
  onResolve,
}: {
  row: Record<string, unknown>;
  score: CompanyMatchScore | null;
  canResolve: boolean;
  focused: boolean;
  onResolve: (reviewId: string, decision: "match" | "not_found" | "not_a_company", chNumber: string, note: string) => Promise<void>;
}) {
  const reviewId = typeof row.review_id === "string" ? row.review_id : "";
  const starting = initialResolution(score);
  const [decision, setDecision] = useState(starting.decision);
  const [chNumber, setChNumber] = useState(starting.chNumber);
  const [note, setNote] = useState("");
  const chip = score ? outcomeChip(score) : null;
  return (
    <article
      id={reviewId ? companyCheckDomId(reviewId) : undefined}
      data-review-id={reviewId || undefined}
      tabIndex={focused ? -1 : undefined}
      className={cx("card scroll-mt-24 p-4 text-sm outline-none", focused && "ring-2 ring-copper")}
    >
      <h2 className="font-semibold [overflow-wrap:anywhere]">{String(row.company_name || "Company")}</h2>
      <p className="text-muted [overflow-wrap:anywhere]">
        {String(row.postcode || "No postcode")} · {String(row.reason || "")} · {String(row.status || "")} · opened {formatWhen(typeof row.created_at === "string" ? row.created_at : null)}
      </p>
      {score ? (
        <div className="mt-3 grid gap-2">
          {chip ? <p><span className={cx("inline-flex min-h-8 items-center rounded-full px-2 text-xs font-semibold", outcomeChipClass(score.outcome))}>{chip}</span></p> : null}
          {score.reason ? <p className="[overflow-wrap:anywhere]">{score.reason}</p> : null}
          {score.apply_error ? <p className="text-danger [overflow-wrap:anywhere]">{score.apply_error}</p> : null}
          <ul className="grid gap-2">
            {score.candidates.map((candidate, candidateIndex) => {
              const proposed = score.outcome === "accept" && candidate.ch_number !== "" && candidate.ch_number === score.proposed_ch_number;
              return (
                <li key={`${candidate.ch_number}-${candidate.rank ?? candidateIndex}`} className="grid gap-1">
                  <p className="[overflow-wrap:anywhere]">
                    <span className="font-semibold">{candidate.title || candidate.ch_number || "Candidate"}</span>
                    {candidate.ch_number ? <span> {candidate.ch_number}</span> : null}
                    {candidate.postcode ? <span className="text-muted"> · {candidate.postcode}</span> : null}
                    {candidate.score != null ? <span> · Score {candidate.score}</span> : null}
                    {proposed ? <span> · Proposed</span> : null}
                  </p>
                  {candidate.signals.length > 0 ? (
                    <ul className="flex flex-wrap gap-1">
                      {candidate.signals.map((signal, index) => (
                        <li key={`${signal.signal}-${index}`} className={cx("rounded-full px-2 py-1 text-xs", signalClass(signal.points))}>
                          {signal.label}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <p className="mt-1">{String(row.candidate_count ?? 0)} candidates</p>
      )}
      {canResolve && row.status === "open" ? (
        <form
          className="mt-3 grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void onResolve(reviewId, decision, chNumber, note);
          }}
        >
          <Field label="Decision">
            <select className="select" value={decision} onChange={(event) => setDecision(event.target.value as typeof decision)}>
              <option value="match">Match</option>
              <option value="not_found">Not found</option>
              <option value="not_a_company">Not a company</option>
            </select>
          </Field>
          {decision === "match" ? (
            <Field label="Companies House number">
              <input className="input" value={chNumber} onChange={(event) => setChNumber(event.target.value)} required />
            </Field>
          ) : null}
          <Field label="Note">
            <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Button type="submit">Resolve</Button>
        </form>
      ) : null}
    </article>
  );
}

export function CompanyMatchSettings({
  config,
  onPreview,
  onSave,
}: {
  config: CompanyMatchConfig;
  onPreview: (payload: Record<string, unknown>) => Promise<CompanyMatchSummary>;
  onSave: (payload: Record<string, unknown>, note: string) => Promise<void>;
}) {
  const savedKey = JSON.stringify(draftFromConfig(config.platform.config));
  const [draft, setDraft] = useState<MatchDraft>(() => draftFromConfig(config.platform.config));
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<CompanyMatchSummary | null>(null);
  const [previewed, setPreviewed] = useState<Record<string, unknown> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setDraft(draftFromConfig(config.platform.config));
    setNote("");
    setPreview(null);
    setPreviewed(null);
    setError(null);
    // savedKey is that draft, so a reload with the same settings does not wipe an edit.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedKey]);

  function change(next: MatchDraft) {
    setDraft(next);
    setPreview(null);
    setPreviewed(null);
    setError(null);
  }

  const built = draftPayload(draft);
  const ready = built.ok && configSaveAllowed(built.payload, previewed);

  async function previewChange() {
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const summary = await onPreview(built.payload);
      setPreview(summary);
      setPreviewed(built.payload);
    } catch (err) {
      setPreview(null);
      setPreviewed(null);
      setError(err instanceof Error ? err.message : "That could not be previewed.");
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!built.ok) {
      setError(built.error);
      return;
    }
    const noteProblem = noteIssue(note);
    if (noteProblem) {
      setError(noteProblem);
      return;
    }
    if (!configSaveAllowed(built.payload, previewed)) {
      setError("Preview the change before saving.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave(built.payload, note.trim());
      setNote("");
      setPreview(null);
      setPreviewed(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "That was not saved.");
    } finally {
      setBusy(false);
    }
  }

  const overrides = clientOverrideLines(config.clients);
  return (
    <form className="card grid gap-3 p-4" aria-label="Matching settings" onSubmit={(event) => void save(event)}>
      <h2 className="font-semibold">Matching settings</h2>
      <Field label="Mode" hint="Switching to live is Compass's decision.">
        <select
          className="select max-w-xs"
          aria-label="Mode"
          value={draft.mode}
          disabled={busy}
          onChange={(event) => change({ ...draft, mode: event.target.value })}
        >
          {draft.mode !== "off" && draft.mode !== "watch" && draft.mode !== "live" ? <option value={draft.mode}>Not set</option> : null}
          <option value="off">Off</option>
          <option value="watch">Watch</option>
          <option value="live">Live</option>
        </select>
      </Field>
      {THRESHOLD_FIELDS.map((field) => (
        <Field key={field.key} label={field.label}>
          <input
            className="input max-w-xs"
            inputMode="decimal"
            aria-label={field.label}
            value={draft[field.key]}
            disabled={busy}
            onChange={(event) => change({ ...draft, [field.key]: event.target.value })}
          />
        </Field>
      ))}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={draft.accept_inactive}
          disabled={busy}
          onChange={(event) => change({ ...draft, accept_inactive: event.target.checked })}
        />
        Allow a match when the company is not active
      </label>
      <Field label="Note" hint="Optional. Up to 500 characters.">
        <textarea
          className="textarea"
          aria-label="Note"
          value={note}
          disabled={busy}
          onChange={(event) => setNote(event.target.value)}
        />
      </Field>
      {preview ? (
        <div aria-label="Matching preview">
          <p className="text-sm">Preview of open checks. Nothing is saved yet.</p>
          <p className="text-sm">{matchSummaryLines(preview).split}</p>
        </div>
      ) : null}
      {overrides.length > 0 ? (
        <div className="grid gap-1">
          <h3 className="font-semibold">Client overrides</h3>
          <ul className="grid gap-1 text-sm">
            {overrides.map((line) => <li key={line} className="[overflow-wrap:anywhere]">{line}</li>)}
          </ul>
        </div>
      ) : null}
      {error ? <p className="text-sm text-danger [overflow-wrap:anywhere]">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void previewChange()}>Preview</Button>
        <Button type="submit" disabled={busy || !ready}>Save</Button>
      </div>
    </form>
  );
}
