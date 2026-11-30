"use client";

import { useEffect, useState } from "react";
import { adminGetClient, adminListClients } from "@/lib/admin/api";
import { branchChoices, clientChoices, roleLabel, rolesForKind, type NamedId } from "@/lib/admin/preregister";
import { APPROVALS_LATER, approveSignup, listSignupRequests, rejectSignup, type SignupRequest } from "@/lib/signup/api";
import { signupChoiceError } from "@/lib/signup/flow";
import { useAdmin } from "@/components/admin/context";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

export function SignupRequests({ onChanged }: { onChanged?: () => void }) {
  const { supabase } = useAdmin();
  const [available, setAvailable] = useState(true);
  const [rows, setRows] = useState<SignupRequest[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [approving, setApproving] = useState<SignupRequest | null>(null);
  const [rejecting, setRejecting] = useState<SignupRequest | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void listSignupRequests(supabase)
      .then((result) => {
        if (cancelled) return;
        setAvailable(result.available);
        setRows(result.rows);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load sign-up requests.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, tick]);

  function refresh() {
    setTick((value) => value + 1);
    onChanged?.();
  }

  return (
    <section className="grid gap-3">
      <h2 className="font-serif text-2xl">Pending requests</h2>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {!available ? <p className="text-sm text-muted">{APPROVALS_LATER}</p> : null}
      {available && rows === null && !error ? <p className="text-sm text-muted">Loading requests…</p> : null}
      {available && rows && rows.length === 0 ? <p className="text-sm text-muted">No pending requests.</p> : null}
      {available && rows && rows.length > 0 ? (
        <ul className="grid gap-3">
          {rows.map((row) => (
            <li key={row.userId} className="card grid gap-2 p-4">
              <p className="font-semibold">{row.email || "No email"}</p>
              <p className="text-sm">{row.name || "No name yet"}</p>
              <p className="text-sm text-muted">{row.company || "No company given"}</p>
              <p className="text-xs text-muted">{formatWhen(row.signedUpAt)}</p>
              <div className="flex flex-wrap gap-2">
                <Button type="button" onClick={() => { setRejecting(null); setApproving(row); }}>Approve</Button>
                <Button type="button" variant="secondary" onClick={() => { setApproving(null); setRejecting(row); }}>Reject</Button>
              </div>
              {approving?.userId === row.userId ? (
                <ApprovePanel
                  request={row}
                  onClose={() => setApproving(null)}
                  onDone={() => {
                    setApproving(null);
                    refresh();
                  }}
                  onUnavailable={() => setAvailable(false)}
                />
              ) : null}
              {rejecting?.userId === row.userId ? (
                <RejectPanel
                  request={row}
                  onClose={() => setRejecting(null)}
                  onDone={() => {
                    setRejecting(null);
                    refresh();
                  }}
                  onUnavailable={() => setAvailable(false)}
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
  request: SignupRequest;
  onClose: () => void;
  onDone: () => void;
  onUnavailable: () => void;
}) {
  const { supabase } = useAdmin();
  const [clients, setClients] = useState<NamedId[]>([]);
  const [branches, setBranches] = useState<NamedId[]>([]);
  const [clientId, setClientId] = useState("");
  const [branchIds, setBranchIds] = useState<string[]>([]);
  const [allBranches, setAllBranches] = useState(false);
  const [role, setRole] = useState("member");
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
      setBranchIds([]);
      return;
    }
    let cancelled = false;
    void adminGetClient(supabase, clientId)
      .then((data) => {
        if (!cancelled) setBranches(branchChoices(data));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load branches.");
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, supabase]);

  function toggleBranch(id: string) {
    setBranchIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const problem = signupChoiceError({ clientId, branchIds, allBranches, role });
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await approveSignup(supabase, { userId: request.userId, clientId, branchIds, allBranches, role });
      if (!result.available) {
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
        <select className="select" value={clientId} onChange={(event) => { setClientId(event.target.value); setBranchIds([]); }}>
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
        <input
          type="checkbox"
          checked={allBranches}
          onChange={(event) => {
            setAllBranches(event.target.checked);
            if (event.target.checked) setBranchIds([]);
          }}
        />
        All branches
      </label>
      {!allBranches ? (
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">Branches</legend>
          {branches.length === 0 ? <p className="text-sm text-muted">Choose a client to see its branches.</p> : null}
          {branches.map((branch) => (
            <label key={branch.id} className="flex min-h-11 items-center gap-2 text-sm">
              <input type="checkbox" checked={branchIds.includes(branch.id)} onChange={() => toggleBranch(branch.id)} />
              {branch.name}
            </label>
          ))}
        </fieldset>
      ) : null}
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
  request: SignupRequest;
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
    setBusy(true);
    setError(null);
    try {
      const result = await rejectSignup(supabase, { userId: request.userId, note: note.trim() });
      if (!result.available) {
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
