"use client";

import { useEffect, useState } from "react";
import { AdminApiError } from "@/lib/admin/api";
import { readClientView, viewerVisibilityLine, type LeadPreview } from "@/lib/admin/bdm-lead";
import { cachedClientPreview, loadClientPreview, loadPreviewUsers } from "@/lib/admin/lead-preview";
import { useAdmin } from "@/components/admin/context";
import { LeadBrief } from "@/components/lead-workspace";
import { fetchFitStatus, type ContactState, type FitStatus } from "@/lib/sales/fit";
import { Field, Notice } from "@/components/ui";
import type { AdminUserRow } from "@/lib/admin/api";
import type { LeadDetail } from "@/lib/sales/types";

export type PreviewSeed = { company: string | null; headline: string | null };

function applyView(payload: Record<string, unknown>): { lead: LeadDetail; preview: LeadPreview } | { error: string } | null {
  return readClientView(payload);
}

export function BdmPreview({
  leadId,
  clientId,
  seed = null,
  prefetchIds = [],
  contacts: contactsFromList,
}: {
  leadId: string;
  clientId?: string | null;
  /** Queue columns already on screen, shown until the client view arrives. */
  seed?: PreviewSeed | null;
  prefetchIds?: string[];
  /** Fit already loaded for the queue. When omitted, this preview asks for this lead only. */
  contacts?: ContactState;
}) {
  const { supabase } = useAdmin();
  const [users, setUsers] = useState<AdminUserRow[]>([]);
  const [userId, setUserId] = useState("");
  const cached = cachedClientPreview(leadId, userId || null);
  const initial = cached ? applyView(cached) : null;
  const [lead, setLead] = useState<LeadDetail | null>(initial && !("error" in initial) ? initial.lead : null);
  const [preview, setPreview] = useState<LeadPreview | null>(initial && !("error" in initial) ? initial.preview : null);
  const [error, setError] = useState<string | null>(initial && "error" in initial ? initial.error : null);
  const [loading, setLoading] = useState(!cached);
  const [fit, setFit] = useState<FitStatus | "pending">("pending");

  useEffect(() => {
    if (!clientId) return;
    let cancelled = false;
    void loadPreviewUsers(supabase, clientId)
      .then((rows) => {
        if (!cancelled) setUsers(rows);
      })
      .catch(() => {
        if (!cancelled) setUsers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, clientId]);

  useEffect(() => {
    const ready = cachedClientPreview(leadId, userId || null);
    const controller = new AbortController();
    let cancelled = false;
    if (ready) {
      const view = applyView(ready);
      if (view && "error" in view) {
        setLead(null);
        setPreview(null);
        setError(view.error);
      } else if (view) {
        setLead(view.lead);
        setPreview(view.preview);
        setError(null);
      }
      setLoading(false);
    } else {
      setLead(null);
      setPreview(null);
      setLoading(true);
      setError(null);
    }
    void loadClientPreview(supabase, leadId, userId || null, ready ? undefined : controller.signal)
      .then((payload) => {
        if (cancelled) return;
        const view = applyView(payload);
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
        setError(null);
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
      controller.abort();
    };
  }, [supabase, leadId, userId]);

  useEffect(() => {
    if (contactsFromList) return;
    let cancelled = false;
    setFit("pending");
    void fetchFitStatus(supabase, leadId, null).then((status) => {
      if (!cancelled) setFit(status);
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, leadId, contactsFromList]);

  const prefetchKey = prefetchIds.filter((id) => id && id !== leadId).join("\n");
  useEffect(() => {
    for (const id of prefetchKey.split("\n")) {
      if (id) void loadClientPreview(supabase, id, null).catch(() => undefined);
    }
  }, [supabase, prefetchKey]);

  const contacts: ContactState = contactsFromList ?? (fit === "fit" ? "open" : fit === "pending" ? "pending" : "held");
  const viewer = preview?.viewer;
  const who = [viewer?.email, viewer?.role, viewer?.all_branches ? "all branches" : viewer?.branch_name].filter(Boolean).join(" · ");
  const visible = viewerVisibilityLine(preview?.visible_to_viewer);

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
        Preview as {who || "the default viewer"}.{visible ? ` ${visible}` : ""} Final after sign-off.
      </p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!lead && (seed?.company || seed?.headline) ? (
        <div className="grid gap-2">
          {seed.company ? <h2 className="font-serif text-3xl">{seed.company}</h2> : null}
          {seed.headline ? <p className="text-lg text-ink-soft">{seed.headline}</p> : null}
        </div>
      ) : null}
      {loading && !lead ? <p className="text-muted">Loading the client view…</p> : null}
      {lead ? <LeadBrief lead={lead} contacts={contacts} showStaffNotes /> : null}
    </div>
  );
}
