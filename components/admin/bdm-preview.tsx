"use client";

import { useEffect, useState } from "react";
import { AdminApiError, adminGetLead, adminListUsers, adminPreviewLeadAs, type AdminUserRow } from "@/lib/admin/api";
import { readClientView, type LeadPreview } from "@/lib/admin/bdm-lead";
import { useAdmin } from "@/components/admin/context";
import { LeadBrief } from "@/components/lead-workspace";
import { fetchFitStatus, type ContactState, type FitStatus } from "@/lib/sales/fit";
import { Field, Notice } from "@/components/ui";
import type { LeadDetail } from "@/lib/sales/types";

export function BdmPreview({ leadId, clientId }: { leadId: string; clientId?: string | null }) {
  const { supabase } = useAdmin();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userId, setUserId] = useState("");
  const [lead, setLead] = useState<LeadDetail | null>(null);
  const [preview, setPreview] = useState<LeadPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [fit, setFit] = useState<FitStatus | "pending">("pending");

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    void adminListUsers(supabase, { clientId })
      .then((rows) => {
        if (!cancelled) setUsers((rows ?? []).filter((row) => row.type === "client_user" && row.user_id));
      })
      .catch(() => {
        if (!cancelled) setUsers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, clientId]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    const load = userId
      ? adminPreviewLeadAs(supabase, leadId, userId)
      : adminGetLead(supabase, leadId).then((detail) => {
          if (detail.client_view && typeof detail.client_view === "object") return detail.client_view as Record<string, unknown>;
          return adminPreviewLeadAs(supabase, leadId, null);
        });
    void load
      .then((payload) => {
        if (cancelled) return;
        const view = readClientView(payload);
        if (!view) {
          setLead(null);
          setPreview(null);
          setError("This lead has no client view.");
          return;
        }
        if ("error" in view) {
          setLead(null);
          setPreview(null);
          setError(view.error);
          return;
        }
        setLead(view.lead);
        setPreview(view.preview);
        setFit("pending");
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setLead(null);
        const invalid = err instanceof AdminApiError && err.code === "22023";
        setError(invalid ? "That person is not a user of this client." : err instanceof Error ? err.message : "Could not preview this lead.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, leadId, userId]);

  useEffect(() => {
    if (!lead?.lead_id) return;
    let cancelled = false;
    setFit("pending");
    void fetchFitStatus(supabase, lead.lead_id, null).then((status) => {
      if (!cancelled) setFit(status);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, lead?.lead_id]);

  const contacts: ContactState = fit === "fit" ? "open" : fit === "pending" ? "pending" : "held";

  const viewer = preview?.viewer;
  const who = [viewer?.email, viewer?.role, viewer?.all_branches ? "all branches" : viewer?.branch_name].filter(Boolean).join(" · ");

  return (
    <div className="grid gap-4 [@media(max-width:390px)]:mt-4">
      <Field label="Preview as">
        <select className="select" value={userId} onChange={(event) => setUserId(event.target.value)}>
          <option value="">Default viewer</option>
          {users.map((user) => (
            <option key={user.user_id} value={user.user_id ?? ""}>
              {user.name || user.email} · {user.role || "member"}
            </option>
          ))}
        </select>
      </Field>
      <p className="text-sm text-muted">
        Preview as {who || "the default viewer"}. Visible to this viewer: {preview?.visible_to_viewer === false ? "no" : preview ? "yes" : "…"}. Final after sign-off.
      </p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {loading && !lead ? <p className="text-muted">Loading the client view…</p> : null}
      {lead ? <LeadBrief lead={lead} contacts={contacts} showStaffNotes /> : null}
    </div>
  );
}
