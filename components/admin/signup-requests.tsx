"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { adminGetClient, adminListClients, adminListUsers, type AdminUserRow } from "@/lib/admin/api";
import { branchChoices, clientChoices, roleLabel, rolesForKind, type NamedId } from "@/lib/admin/preregister";
import { APPROVALS_LATER, approveSignup, approveWebsiteBooking, rejectSignup, rejectWebsiteBooking } from "@/lib/signup/api";
import { isSelfSignup, isWebsiteBooking, signupChoiceError, websiteDecisionNotice, websiteRejectNoteError } from "@/lib/signup/flow";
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
  const [booking, setBooking] = useState<AdminUserRow | null>(null);
  const [rejectingBooking, setRejectingBooking] = useState<AdminUserRow | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void adminListUsers(supabase)
      .then((next) => {
        if (!cancelled) setRows((next ?? []).filter((row) => isSelfSignup(row) || isWebsiteBooking(row)));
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

  const signups = (rows ?? []).filter((row) => isSelfSignup(row));
  const bookings = (rows ?? []).filter((row) => isWebsiteBooking(row));

  return (
    <section className="grid gap-3">
      <h2 className="font-serif text-2xl">Pending requests</h2>
      {notice ? <Notice tone="good">{notice}</Notice> : null}
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {unavailable ? <p className="text-sm text-muted">{APPROVALS_LATER}</p> : null}
      {rows === null && !error ? <p className="text-sm text-muted">Loading requests…</p> : null}
      {rows && signups.length === 0 && bookings.length === 0 ? <p className="text-sm text-muted">No pending requests.</p> : null}
      {bookings.length > 0 ? (
        <ul className="grid gap-3">
          {bookings.map((row) => (
            <li key={row.request_id ?? row.booking_ref ?? row.email ?? "booking"} className="card grid gap-2 p-4">
              <p className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-sky px-2 py-1 text-xs font-semibold">Website pilot</span>
                <span className="font-semibold">{row.booking_ref || "No booking ref"}</span>
              </p>
              <p className="text-sm"><span className="text-muted">Company. </span>{row.requested_company || "No company given"}</p>
              <p className="text-sm"><span className="text-muted">Email. </span>{row.email || "No email"}</p>
              <p className="text-sm"><span className="text-muted">Name. </span>{row.name || "No name yet"}</p>
              <p className="text-sm"><span className="text-muted">Message. </span>{row.role_note || "No message"}</p>
              <p className="text-xs text-muted">{formatWhen(row.created_at)}</p>
              {row.request_id ? (
                <div className="flex flex-wrap gap-2">
                  <Button type="button" onClick={() => { setNotice(null); setError(null); setRejectingBooking(null); setBooking(row); }}>Approve</Button>
                  <Button type="button" variant="secondary" onClick={() => { setNotice(null); setError(null); setBooking(null); setRejectingBooking(row); }}>Reject</Button>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {booking?.request_id ? (
        <WebsiteApproveDialog
          request={booking}
          onClose={() => setBooking(null)}
          onDone={(message) => { setBooking(null); setNotice(message); refresh(); }}
          onUnavailable={() => setUnavailable(true)}
        />
      ) : null}
      {rejectingBooking?.request_id ? (
        <WebsiteRejectDialog
          request={rejectingBooking}
          onClose={() => setRejectingBooking(null)}
          onDone={(message) => { setRejectingBooking(null); setNotice(message); refresh(); }}
          onUnavailable={() => setUnavailable(true)}
        />
      ) : null}
      {signups.length > 0 ? (
        <ul className="grid gap-3">
          {signups.map((row) => (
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

function WebsiteApproveDialog({
  request,
  onClose,
  onDone,
  onUnavailable,
}: {
  request: AdminUserRow;
  onClose: () => void;
  onDone: (message: string) => void;
  onUnavailable: () => void;
}) {
  const { supabase } = useAdmin();
  const [clients, setClients] = useState<NamedId[] | null>(null);
  const [branches, setBranches] = useState<NamedId[]>([]);
  const [clientId, setClientId] = useState("");
  const [branchId, setBranchId] = useState("");
  const [allBranches, setAllBranches] = useState(false);
  const [role, setRole] = useState("member");
  const [displayName, setDisplayName] = useState(request.name && request.name !== request.email ? request.name : "");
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
    if (!request.request_id) return;
    if (!clients || clients.length === 0) {
      setError("Create a client first.");
      return;
    }
    const problem = signupChoiceError({ clientId, branchId, allBranches, role });
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await approveWebsiteBooking(supabase, {
        requestId: request.request_id,
        clientId,
        branchId: allBranches ? null : branchId,
        allBranches,
        role,
        displayName,
        note,
      });
      if (result.available === false) {
        onUnavailable();
        setError(APPROVALS_LATER);
        return;
      }
      onDone(websiteDecisionNotice("approved", result, { bookingRef: request.booking_ref, email: request.email }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The booking was not approved.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/40 p-4" role="presentation">
      <form onSubmit={(event) => void submit(event)} role="dialog" aria-modal="true" aria-labelledby="website-approve-title" className="card grid w-full max-w-lg gap-3 p-5">
        <h2 id="website-approve-title" className="font-serif text-2xl">Approve {request.booking_ref || "website booking"}</h2>
        <p className="text-sm text-muted">{request.requested_company || "No company given"} · {request.email || "No email"}</p>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        {clients && clients.length === 0 ? (
          <p className="text-sm">Create a client first. <Link href="/admin/clients" className="text-copper">Open clients</Link></p>
        ) : (
          <Field label="Client">
            <select className="select" value={clientId} onChange={(event) => setClientId(event.target.value)}>
              <option value="">{clients ? "Choose a client" : "Loading clients…"}</option>
              {(clients ?? []).map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
          </Field>
        )}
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
        <Field label="Display name">
          <input className="input" value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
        </Field>
        <Field label="Note" hint="Optional.">
          <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || clients?.length === 0}>{busy ? "Approving…" : "Approve"}</Button>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}

function WebsiteRejectDialog({
  request,
  onClose,
  onDone,
  onUnavailable,
}: {
  request: AdminUserRow;
  onClose: () => void;
  onDone: (message: string) => void;
  onUnavailable: () => void;
}) {
  const { supabase } = useAdmin();
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!request.request_id) return;
    const problem = websiteRejectNoteError(note);
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await rejectWebsiteBooking(supabase, { requestId: request.request_id, note });
      if (result.available === false) {
        onUnavailable();
        setError(APPROVALS_LATER);
        return;
      }
      onDone(websiteDecisionNotice("rejected", result, { bookingRef: request.booking_ref }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "The booking was not rejected.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-ink/40 p-4" role="presentation">
      <form onSubmit={(event) => void submit(event)} role="dialog" aria-modal="true" aria-labelledby="website-reject-title" className="card grid w-full max-w-md gap-3 p-5">
        <h2 id="website-reject-title" className="font-serif text-2xl">Reject {request.booking_ref || "website booking"}</h2>
        <p className="text-sm text-muted">No account is created and no email is sent.</p>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Field label="Note" hint="At least 3 characters.">
          <textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} />
        </Field>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="danger" disabled={busy}>{busy ? "Rejecting…" : "Reject"}</Button>
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
        </div>
      </form>
    </div>
  );
}
