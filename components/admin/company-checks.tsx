"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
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
  chNumberIssue,
  configSaveAllowed,
  draftFromConfig,
  draftPayload,
  foundCompanies,
  leadSide,
  matchAction,
  normaliseChNumber,
  matchSummaryLines,
  nextStatusForFocus,
  noteIssue,
  outcomeChip,
  outcomeChipClass,
  reviewFocusId,
  resolveInput,
  resolvedMessage,
  reviewInRows,
  scoreForReview,
  showMatchSettings,
  signalClass,
  uniqueMessages,
  type CompanyMatchConfig,
  type CompanyMatchScore,
  type CompanyMatchSummary,
  type FoundCompany,
  type ResolveDecision,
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

  function resolve(reviewId: string, decision: ResolveDecision, chNumber: string, note: string) {
    // Errors and the confirmation show on the card itself, next to the button that was tapped.
    return adminResolveCompanyReview(supabase, { reviewId, decision, chNumber, note });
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
  onResolve: (reviewId: string, decision: ResolveDecision, chNumber: string, note: string) => Promise<unknown>;
}) {
  const reviewId = typeof row.review_id === "string" ? row.review_id : "";
  const lead = leadSide(row);
  const companies = foundCompanies(row, score);
  const best = companies[0]?.best ? companies[0] : null;
  const others = best ? companies.slice(1) : companies;
  const [chNumber, setChNumber] = useState(best ? normaliseChNumber(best.ch_number) : "");
  const [touched, setTouched] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const chip = score ? outcomeChip(score) : null;
  const action = matchAction(chNumber, companies);
  const open = row.status === "open";
  const domId = reviewId ? companyCheckDomId(reviewId) : undefined;

  async function submit(decision: ResolveDecision, number: string, target: { title: string; number: string } | null) {
    if (busy) return;
    if (decision === "match") {
      const issue = chNumberIssue(number);
      if (issue) {
        setTouched(true);
        setError(issue);
        return;
      }
    }
    const input = resolveInput(reviewId, decision, number, note);
    setBusy(true);
    setError(null);
    try {
      const result = await onResolve(input.reviewId, input.decision, input.chNumber ?? "", input.note ?? "");
      setDone(resolvedMessage(decision, result, target));
    } catch (err) {
      setError(err instanceof Error ? err.message : "That company check was not resolved. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const frame = cx("card scroll-mt-24 p-4 text-sm outline-none", focused && "ring-2 ring-copper");
  if (done) {
    return (
      <article id={domId} data-review-id={reviewId || undefined} tabIndex={focused ? -1 : undefined} className={frame} aria-live="polite">
        <p className="[overflow-wrap:anywhere]">
          <span className="font-semibold">{lead.name || "Company"}</span>
          <span className="text-muted"> · Done</span>
        </p>
        <p className="mt-1 rounded-xl bg-moss px-3 py-2 text-pine [overflow-wrap:anywhere]" role="status">{done}</p>
      </article>
    );
  }

  return (
    <article id={domId} data-review-id={reviewId || undefined} tabIndex={focused ? -1 : undefined} className={frame}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold [overflow-wrap:anywhere]">{lead.name || "Company"}</h2>
        {chip && score ? <span className={cx("inline-flex min-h-8 items-center rounded-full px-2 text-xs font-semibold", outcomeChipClass(score.outcome))}>{chip}</span> : null}
      </div>
      {score?.reason ? <p className="mt-1 text-muted [overflow-wrap:anywhere]">{score.reason}</p> : null}
      {score?.apply_error ? <p className="mt-1 text-danger [overflow-wrap:anywhere]">{score.apply_error}</p> : null}

      <div className="mt-3 grid gap-3 md:grid-cols-2" data-testid="match-compare">
        <CompareBox heading="Lead">
          <CompareRow label="Name" value={lead.name} strong />
          <CompareRow label="Postcode" value={lead.postcode} />
          <CompareRow label="Address" value="" />
          {lead.searchedAs ? <CompareRow label="Searched as" value={lead.searchedAs} /> : null}
          <CompareRow label="Why it needs a check" value={lead.why} />
          <CompareRow label="Status" value={lead.status} />
          <CompareRow label="Opened" value={lead.opened ? formatWhen(lead.opened) : ""} />
          {lead.waiting ? <CompareRow label="Waiting" value={lead.waiting} /> : null}
        </CompareBox>
        {best ? (
          <FoundBox company={best} heading="Company we found" />
        ) : (
          <CompareBox heading="Company we found">
            <p className="text-muted">
              {companies.length > 0 ? "No single best match. Pick one below, or enter a number." : `${String(row.candidate_count ?? 0)} candidates. Enter a number if you know the right company.`}
            </p>
          </CompareBox>
        )}
      </div>

      {canResolve && open ? (
        <form
          className="mt-3 grid gap-2"
          aria-label="Resolve this company check"
          onSubmit={(event) => {
            event.preventDefault();
            void submit("match", action.number, { title: action.target?.title ?? "", number: action.number });
          }}
        >
          <Field
            label="Companies House number"
            hint={best ? "Filled in from the company we found. Change it if that is the wrong company." : "8 characters, like 01234567 or SC123456."}
            error={touched && action.issue ? action.issue : null}
          >
            <input
              className="input"
              inputMode="text"
              autoCapitalize="characters"
              autoComplete="off"
              spellCheck={false}
              aria-invalid={Boolean(touched && action.issue)}
              value={chNumber}
              disabled={busy}
              onChange={(event) => {
                setChNumber(event.target.value);
                setTouched(true);
                setError(null);
              }}
            />
          </Field>
          <Field label="Note" hint="Optional.">
            <textarea className="textarea" value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Button type="submit" disabled={busy || Boolean(action.issue)} className="w-full [overflow-wrap:anywhere]">
            {busy ? "Saving…" : action.label}
          </Button>
          {error ? <p className="text-sm text-danger [overflow-wrap:anywhere]" role="alert">{error}</p> : null}

          {others.length > 0 ? (
            <div className="mt-2 grid gap-2">
              <h3 className="font-semibold">{best ? "Other possible matches" : "Possible matches"}</h3>
              {others.map((company, index) => {
                const number = normaliseChNumber(company.ch_number);
                const usable = !chNumberIssue(number);
                return (
                  <div key={`${company.ch_number}-${index}`} className="grid gap-2">
                    <FoundBox company={company} heading="Possible match" />
                    <Button
                      variant="secondary"
                      disabled={busy || !usable}
                      className="w-full [overflow-wrap:anywhere]"
                      onClick={() => void submit("match", number, { title: company.title, number })}
                    >
                      {`Match to ${company.title || number}`}
                    </Button>
                  </div>
                );
              })}
            </div>
          ) : null}

          <details className="mt-2 rounded-xl border border-line p-3">
            <summary className="cursor-pointer font-semibold">Not this company?</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <Button variant="secondary" disabled={busy} onClick={() => void submit("not_found", "", null)}>Not on Companies House</Button>
              <Button variant="secondary" disabled={busy} onClick={() => void submit("not_a_company", "", null)}>Not a company</Button>
            </div>
            <p className="mt-2 text-xs text-muted">Either one closes the check and sends any held leads back into the lead pipeline without a number.</p>
          </details>
        </form>
      ) : null}
    </article>
  );
}

function CompareBox({ heading, children, extra }: { heading: string; children: ReactNode; extra?: ReactNode }) {
  return (
    <section className="grid content-start gap-2 rounded-xl border border-line p-3" aria-label={heading}>
      <h3 className="text-xs font-semibold uppercase tracking-wide text-muted">{heading}</h3>
      <dl className="grid gap-1">{children}</dl>
      {extra}
    </section>
  );
}

function CompareRow({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-2">
      <dt className="text-muted">{label}</dt>
      <dd className={cx("[overflow-wrap:anywhere]", strong && "font-semibold", !value && "text-muted")}>{value || "Not held"}</dd>
    </div>
  );
}

function FoundBox({ company, heading }: { company: FoundCompany; heading: string }) {
  return (
    <CompareBox
      extra={company.signals.length > 0 ? (
        <ul className="mt-1 flex flex-wrap gap-1">
          {company.signals.map((signal, index) => (
            <li key={`${signal.signal}-${index}`} className={cx("rounded-full px-2 py-1 text-xs", signalClass(signal.points))}>
              {signal.label}
            </li>
          ))}
        </ul>
      ) : null}
      heading={company.best ? `${heading} · best match` : heading}>
      <CompareRow label="Name" value={company.title} strong />
      <CompareRow label="Postcode" value={company.postcode} />
      <CompareRow label="Address" value={company.address} />
      <CompareRow label="Companies House number" value={company.ch_number} />
      <CompareRow label="Status" value={company.status} />
      {company.incorporated ? <CompareRow label="Incorporated" value={formatDay(company.incorporated)} /> : null}
      {company.score != null ? <CompareRow label="Score" value={String(company.score)} /> : null}
    </CompareBox>
  );
}

function formatDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Europe/London" });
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
