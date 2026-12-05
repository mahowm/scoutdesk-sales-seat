"use client";

import { useEffect, useState } from "react";
import { adminGetClient, adminListClients, adminListUsers, type AdminUserRow } from "@/lib/admin/api";
import { branchChoices, clientChoices, roleLabel, rolesForKind, type NamedId } from "@/lib/admin/preregister";
import { approveSignup, rejectSignup } from "@/lib/admin/signup-staff";
import { APPROVALS_LATER } from "@/lib/signup/api";
import { isSelfSignup, signupChoiceError } from "@/lib/signup/flow";
import { useAdmin } from "@/components/admin/context";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export function SignupRequests({ refreshKey = 0, onChanged }: { refreshKey?: number; onChanged?: () => void }) {
  const { supabase } = useAdmin();
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [approving, setApproving] = useState<AdminUserRow | null>(null);
  const [rejecting, setRejecting] = useState<AdminUserRow | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminListUsers(supabase)
      .then((next) => {
        if (!cancelled) setRows((next ?? []).filter(isSelfSignup));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load sign-up requests.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, refreshKey]);

  function refresh() {
    onChanged?.();
  }

  return (
    <section className="grid gap-3">
      <h2 className="font-serif text-2xl">Pending requests</h2>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {unavailable ? <p className="text-sm text-muted">{APPROVALS_LATER}</p> : null}
      {rows === null && !error ? <p className="text-sm text-muted">Loading requests…</p> : null}
      {rows && rows.length === 0 ? <p className="text-sm text-muted">No pending requests.</p> : null}
      {rows && rows.length > 0 ? (
        <ul className="grid gap-3">
          {rows.map((row) => (
            <li key={row.user_id ?? row.email ?? "signup"} className="card grid gap-2 p-4">
              <p className="font-semibold">{row.email || "No email"}</p>
              <p className="text-sm">{row.name || "No name yet"}</p>
              <p className="text-sm text-muted">{row.requested_company || "No company given"}</p>
              {row.role_note ? <p className="text-sm text-muted">{row.role_note}</p> : null}
              <p className="text-xs text-muted">{formatWhen(row.created_at)}</p>
              {row.user_id ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => { setRejecting(null); setApproving(row); }}>Approve</Button>
                  <Button type="button" variant="secondary" onClick={() => { setApproving(null); setRejecting(row); }}>Reject</Button>
                </div>
              ) : null}
              {approving?.user_id === row.user_id ? (
                <ApprovePanel
                  request={row}
                  onClose={() => setApproving(null)}
                  onDone={() => { setApproving(null); refresh(); }}
                  onUnavailable={() => setUnavailable(true)}
                />
              ) : null}
              {rejecting?.user_id === row.user_id ? (
                <RejectPanel
                  request={row}
                  onClose={() => setRejecting(null)}
                  onDone={() => { setRejecting(null); refresh(); }}
                  onUnavailable={() => setUnavailable(true)}
                />
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}

function ApprovePanel({
  request,
  onClose,
  onDone,
  onUnavailable,
}: {
  request: AdminUserRow;
  onClose: () => void;
  onDone: () => void;
  onUnavailable: () => void;
}) {
  const { supabase } = useAdmin();
  const [clients, setClients] = useState<NamedId[]>([]);
  const [branches, setBranches] = useState<NamedId[]>([]);
  const [clientId, setClientId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [allBranches, setAllBranches] = useState(false);
  const [role, setRole] = useState("member");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void adminListClients(supabase)
      .then((rows) => {
        if (!cancelled) setClients(clientChoices(rows ?? []));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load clients.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  useEffect(() => {
    if (!clientId) {
      setBranches([]);
      setBranchId("");
      return;
    }
    let cancelled = false;
    void adminGetClient(supabase, clientId)
      .then((data) => {
        if (cancelled) return;
        const next = branchChoices(data);
        setBranches(next);
        setBranchId((current) => (next.some((item) => item.id === current) ? current : ""));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load branches.");
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, supabase]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!request.user_id) return;
    const problem = signupChoiceError({ clientId, branchId, allBranches, role });
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await approveSignup(supabase, {
        userId: request.user_id,
        clientId,
        branchId: allBranches ? null : branchId,
        allBranches,
        role,
        note,
      });
      if (result.available === false) {
        onUnavailable();
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The account was not approved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-2 grid gap-3 border-t border-line pt-3">
      <h3 className="font-semibold">Approve {request.name || request.email || "this account"}</h3>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Field label="Client">
        <select className="select" value={clientId} onChange={(event) => setClientId(event.target.value)}>
          <option value="">Choose a client</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>{client.name}</option>
          ))}
        </select>
      </Field>
      <Field label="Role">
        <select className="select" value={role} onChange={(event) => setRole(event.target.value)}>
          {rolesForKind("client").map((item) => (
            <option key={item} value={item}>{roleLabel(item)}</option>
          ))}
        </select>
      </Field>
      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={allBranches} onChange={(event) => setAllBranches(event.target.checked)} />
        All branches
      </label>
      <Field label="Branch">
        <select className="select" value={branchId} disabled={allBranches} onChange={(event) => setBranchId(event.target.value)}>
          <option value="">{allBranches ? "All branches" : "Choose a branch"}</option>
          {branches.map((branch) => (
            <option key={branch.id} value={branch.id}>{branch.name}</option>
          ))}
        </select>
      </Field>
      <Field label="Note" hint="Optional.">
        <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Approving…" : "Approve"}</Button>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

function RejectPanel({
  request,
  onClose,
  onDone,
  onUnavailable,
}: {
  request: AdminUserRow;
  onClose: () => void;
  onDone: () => void;
  onUnavailable: () => void;
}) {
  const { supabase } = useAdmin();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!request.user_id) return;
    setBusy(true);
    setError(null);
    try {
      const result = await rejectSignup(supabase, { userId: request.user_id, note: note.trim() });
      if (result.available === false) {
        onUnavailable();
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The account was not rejected.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-2 grid gap-3 border-t border-line pt-3">
      <h3 className="font-semibold">Reject {request.email || "this account"}</h3>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Field label="Note">
        <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="danger" disabled={busy}>{busy ? "Rejecting…" : "Reject"}</Button>
        <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}
