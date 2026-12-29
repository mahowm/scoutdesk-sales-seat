"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { canPublish } from "@/lib/admin/access";
import { adminGetLead } from "@/lib/admin/api";
import { heldDecisionRole, heldDecisionsEnabled } from "@/lib/admin/held-decisions";
import { readHeldResearch } from "@/lib/admin/held-research";
import { leadIsApproved, leadIsPublished } from "@/lib/admin/signoff";
import { BdmPreview } from "@/components/admin/bdm-preview";
import { HeldLeadPageActions } from "@/components/admin/held-decisions";
import { HeldLeadPanel } from "@/components/admin/held-research";
import { LeadActions } from "@/components/admin/lead-actions";
import { useAdmin } from "@/components/admin/context";
import { StaffActionsPanel } from "@/components/admin/staff-actions";
import { AdminPage } from "@/components/admin/ui";
import { Notice } from "@/components/ui";
import { formatGbp, formatWhen, stageLabel } from "@/lib/format";

export default function AdminLeadPage() {
  const params = useParams<{ id: string }>();
  const { supabase, whoami } = useAdmin();
  const [clientId, setClientId] = useState<string | null>(null);
  const [clientName, setClientName] = useState<string | null>(null);
  const [name, setName] = useState("Lead");
  const [lead, setLead] = useState<Record<string, unknown> | null>(null);
  const [history, setHistory] = useState<Record<string, unknown>[]>([]);
  const [cost, setCost] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(() => {
    void adminGetLead(supabase, params.id)
      .then((data) => {
        const lead = (data.lead ?? {}) as Record<string, unknown>;
        const company = (data.company ?? {}) as Record<string, unknown>;
        const client = (data.client ?? {}) as Record<string, unknown>;
        setLead(data);
        setName(text(company.legal_name) || text(company.name) || text(lead.company_name) || "Lead");
        setClientId(text(lead.client_id) || text(client.client_id));
        setClientName(text(client.name) || text(client.client_name) || text(lead.client_name));
        setHistory(Array.isArray(data.state_history) ? (data.state_history as Record<string, unknown>[]) : []);
        const costs = (data.costs ?? {}) as Record<string, unknown>;
        setCost(typeof costs.total_gbp === "number" ? costs.total_gbp : null);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load this lead."));
  }, [supabase, params.id]);

  useEffect(() => {
    load();
  }, [load, tick]);

  const viewed = lead ? readHeldResearch(lead) : null;
  const loadedHeld = Boolean(lead && viewed?.held);
  const decide = loadedHeld && heldDecisionsEnabled() && heldDecisionRole(whoami.role);
  const publish = canPublish(whoami.can);

  return (
    <AdminPage
      title={name}
      description={publish
        ? "This is the lead the client's BDM will see. Approve and publish sends it to them straight away. A lead that is already approved can be published on its own."
        : "This is the lead the client's BDM will see. Approving it does not publish it."}
    >
      <Link href="/admin/leads" className="text-sm text-muted hover:text-ink">All leads</Link>
      <StaffActionsPanel entityType="lead" entityId={params.id} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {decide && viewed ? (
        <HeldLeadPageActions leadId={params.id} company={name} decision={viewed.decision} />
      ) : null}
      <LeadActions
        leadId={params.id}
        clientName={clientName}
        held={!lead || loadedHeld}
        alreadyApproved={lead ? leadIsApproved(lead) : false}
        published={lead ? leadIsPublished(lead) : false}
        onDone={() => setTick((value) => value + 1)}
      />
      {lead ? <HeldLeadPanel leadId={params.id} payload={lead} /> : null}
      <BdmPreview leadId={params.id} clientId={clientId} />
      <section>
        <h2 className="font-serif text-2xl">Timeline</h2>
        <ol className="mt-2 grid gap-2 text-sm">
          {history.length === 0 ? <li className="text-muted">No timeline on this lead.</li> : null}
          {history.map((item, index) => (
            <li key={index}>
              {stageLabel(text(item.to_state) || text(item.state))} · {formatWhen(text(item.at) || text(item.changed_at))}
            </li>
          ))}
        </ol>
      </section>
      <p className="text-sm">Cost to date {cost != null ? formatGbp(cost) : "—"}</p>
    </AdminPage>
  );
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}
