"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { adminListClients, adminSequences } from "@/lib/admin/api";
import { PIPELINE_VIEWS, pipelineCardCounts, pipelineCardItems, pipelineCardVersion, withPipelineTabs } from "@/lib/admin/staff-pipeline";
import { pipelineListHref, pipelineListFilters, pipelineReviewHref } from "@/lib/admin/pipeline-list";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";
import { EmptyState, Notice } from "@/components/ui";
import { BuildPlanList } from "@/components/admin/runnability-notice";
import { IntakeEditor, IntakeLine } from "@/components/sequences/intake-line";
import { intakeFromStaffSave } from "@/lib/sequences/intake";
import { adminSequenceQueue, setDailyIntakeLimit } from "@/lib/admin/sequence-staff";
import { mapRunnability, type StepRunnabilityInfo } from "@/lib/scout/v2/pipeline-settings";
import { queueCoverageBadge } from "@/lib/scout/v2/coverage";
import {
  displayTitle,
  parseCard,
  queueTabs,
  refVersion,
  type SequenceCard,
} from "@/lib/sequences/model";

type QueueItem = {
  id: string;
  card: SequenceCard;
  versionId: string;
  version: number | null;
  summary: string;
  own: boolean;
  coverage: "Thin coverage" | "No coverage" | null;
  buildPlan: StepRunnabilityInfo[];
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function parseItems(value: unknown): { items: QueueItem[]; counts: unknown } {
  const row = asRecord(value);
  const raw = Array.isArray(row.items) ? row.items : [];
  const items = raw.map((item, index) => {
    const entry = asRecord(item);
    const version = asRecord(entry.version);
    const card = parseCard(entry.sequence);
    if (!card) return null;
    const versionId = typeof version.version_id === "string" ? version.version_id : "";
    const summary = asRecord(entry.diff_summary);
    const added = typeof summary.added === "number" ? summary.added : 0;
    const removed = typeof summary.removed === "number" ? summary.removed : 0;
    const changed = typeof summary.changed === "number" ? summary.changed : 0;
    return {
      id: versionId || `${card.ref}-${index}`,
      card,
      versionId,
      version: typeof version.version === "number" ? version.version : card.latest_version,
      summary: [added ? `${added} added` : "", removed ? `${removed} removed` : "", changed ? `${changed} changed` : ""].filter(Boolean).join(", "),
      own: entry.is_own_submission === true,
      coverage: queueCoverageBadge(entry),
      buildPlan: mapRunnability(entry.build_plan),
    };
  }).filter((item): item is QueueItem => item !== null && item.versionId !== "");
  return { items, counts: row.counts };
}

/** Paused and All come from admin_sequences: one card per lead pipeline. */
function parsePipelineItems(value: unknown, view: "paused" | "all", clientId: string): QueueItem[] {
  return pipelineCardItems(value, view, clientId).flatMap((entry) => {
    const card = parseCard(entry.raw);
    if (!card) return [];
    return [{
      id: `${entry.sequenceId || card.ref}-${entry.versionId}`,
      card,
      versionId: entry.versionId,
      version: pipelineCardVersion(entry) ?? card.latest_version,
      summary: "",
      own: false,
      coverage: null,
      buildPlan: [],
    }];
  });
}

export function SequenceQueue() {
  const { supabase } = useAdmin();
  const router = useRouter();
  const params = useSearchParams();
  const filters = pipelineListFilters(params);
  const { status, clientId } = filters;
  const [clients, setClients] = useState<Array<{ id: string; name: string }>>([]);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [baseTabs, setBaseTabs] = useState(queueTabs(null));
  const [pipelineCounts, setPipelineCounts] = useState<{ paused: number; all: number } | null>(null);
  const [pausedIds, setPausedIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadToken, setReloadToken] = useState(0);
  const savedLimits = useRef<Record<string, { limit: number; reason: string }>>({});

  useEffect(() => {
    void adminListClients(supabase)
      .then((rows) => {
        setClients((rows ?? []).map((row) => ({
          id: String(row.client_id || ""),
          name: String(row.name || "Client"),
        })).filter((row) => row.id));
      })
      .catch(() => setClients([]));
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const pipelines = adminSequences(supabase).catch(() => null);
    const view = PIPELINE_VIEWS.has(status) ? (status as "paused" | "all") : null;
    void (view ? pipelines.then((result) => {
      if (result === null) throw new Error("The lead pipelines could not be loaded.");
      return { items: parsePipelineItems(result, view, clientId), counts: undefined as unknown, all: result };
    }) : Promise.all([adminSequenceQueue(supabase, status, clientId || null), pipelines]).then(([result, all]) => ({ ...parseItems(result), all })))
      .then((parsed) => {
        if (cancelled) return;
        if (parsed.all) {
          setPipelineCounts(pipelineCardCounts(parsed.all, clientId));
          setPausedIds(new Set(pipelineCardItems(parsed.all, "paused").map((item) => item.sequenceId)));
        }
        setItems(parsed.items.map((item) => {
          const saved = savedLimits.current[item.card.sequence_id];
          if (!saved || !item.card.intake) return item;
          if (item.card.intake.dailyLimit === saved.limit) {
            delete savedLimits.current[item.card.sequence_id];
            return item;
          }
          return { ...item, card: { ...item.card, intake: intakeFromStaffSave(item.card.intake, saved.limit, saved.reason, null) } };
        }));
        if (!view) setBaseTabs(queueTabs(parsed.counts));
        setError(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setItems([]);
        setError(err instanceof Error ? err.message : "The queue could not be loaded.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, reloadToken, status, supabase]);

  const tabs = withPipelineTabs(baseTabs, pipelineCounts);
  return (
    <AdminPage title="Lead pipelines" description="Versions waiting for a decision, plus every lead pipeline under All. Approving puts that version live.">
      <div className="flex flex-wrap items-center gap-2">
        <label className="text-sm text-muted" htmlFor="sequence-client">Client</label>
        <select
          id="sequence-client"
          className="select max-w-xs"
          value={clientId}
          onChange={(event) => router.replace(pipelineListHref({ status, clientId: event.target.value }))}
        >
          <option value="">All clients</option>
          {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
        </select>
      </div>
      <div className="flex gap-2 overflow-x-auto" role="tablist" aria-label="Queue status">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={status === tab.id}
            className={status === tab.id ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => router.replace(pipelineListHref({ status: tab.id, clientId }))}
          >
            {tab.label} {tab.count}
          </button>
        ))}
      </div>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {loading ? <p className="text-sm text-muted">Loading the queue…</p> : null}
      {!loading && !error && items.length === 0 ? <EmptyState title="Nothing in this tab" body={status === "all" ? "No lead pipelines yet." : status === "paused" ? "No lead pipelines are paused." : "No lead pipeline versions have this status."} /> : null}
      <ul className="grid gap-3">
        {items.map((item) => (
          <PipelineQueueCard
            key={item.id}
            item={item}
            paused={pausedIds.has(item.card.sequence_id) || item.card.status === "paused"}
            showStatus={status === "all"}
            href={pipelineReviewHref(item.versionId, filters)}
            disabled={loading}
            onSaveLimit={async (limit, reason) => {
              const returned = await setDailyIntakeLimit(supabase, { sequenceId: item.card.sequence_id, limit, reason });
              savedLimits.current[item.card.sequence_id] = { limit, reason };
              setItems((current) => current.map((row) => row.card.sequence_id === item.card.sequence_id && row.card.intake
                ? { ...row, card: { ...row.card, intake: intakeFromStaffSave(row.card.intake, limit, reason, returned) } }
                : row));
              setReloadToken((token) => token + 1);
            }}
          />
        ))}
      </ul>
    </AdminPage>
  );
}

export function PipelineQueueCard({
  item,
  href,
  disabled,
  paused = false,
  showStatus = false,
  onSaveLimit,
}: {
  item: QueueItem;
  paused?: boolean;
  showStatus?: boolean;
  href: string;
  disabled?: boolean;
  onSaveLimit: (limit: number, reason: string) => Promise<void>;
}) {
  const settings = Boolean(item.card.intake || item.buildPlan.length > 0);
  return (
    <li className="card grid gap-4 p-4">
      <Link href={href} className="block hover:text-ink">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h2 className="font-serif text-2xl">{displayTitle(item.card)}</h2>
          <span className="text-xs text-muted">{item.card.client_name}</span>
        </div>
        {paused || showStatus ? (
          <p className="mt-1 flex flex-wrap gap-2 text-xs">
            {paused ? <span className="rounded-full bg-sky px-2 py-0.5 font-semibold">Paused</span> : null}
            {showStatus && !paused ? <span className="rounded-full border border-line px-2 py-0.5">{item.card.status_label || item.card.status}</span> : null}
            {showStatus && item.card.latest_status && item.card.latest_status !== item.card.status ? <span className="rounded-full border border-line px-2 py-0.5">Latest version: {item.card.latest_status.replaceAll("_", " ")}</span> : null}
          </p>
        ) : null}
        <p className="mt-1 text-xs text-muted">{refVersion({ ...item.card, latest_version: item.version })}</p>
        {item.coverage ? <p className="mt-2 text-xs text-warn">{item.coverage}</p> : null}
        {item.summary ? <p className="mt-2 text-sm">{item.summary}</p> : null}
        {item.own ? <p className="mt-2 text-sm">You submitted this. You can still approve it.</p> : null}
      </Link>
      {settings ? (
        <div className="grid gap-3 border-t border-line pt-4">
          <IntakeLine intake={item.card.intake} staff />
          {item.card.intake && item.card.sequence_id ? (
            <IntakeEditor intake={item.card.intake} disabled={disabled} onSave={onSaveLimit} />
          ) : null}
          <BuildPlanList steps={item.buildPlan} framed={false} />
        </div>
      ) : null}
    </li>
  );
}
