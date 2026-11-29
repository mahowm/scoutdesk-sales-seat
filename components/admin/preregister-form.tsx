"use client";

import { useEffect, useState } from "react";
import { adminGetClient, adminListClients, adminPreregisterUser } from "@/lib/admin/api";
import {
  branchChoices,
  clientChoices,
  preregisterFormError,
  roleForKind,
  roleLabel,
  rolesForKind,
  type NamedId,
  type UserKind,
} from "@/lib/admin/preregister";
import { useAdmin } from "@/components/admin/context";
import { Button, Field, Notice } from "@/components/ui";

export function PreRegisterForm({ initialClientId = "", onDone }: { initialClientId?: string; onDone?: () => void }) {
  const { supabase } = useAdmin();
  const [kind, setKind] = useState<UserKind>("client");
  const [role, setRole] = useState("member");
  const [clients, setClients] = useState<NamedId[]>([]);
  const [branches, setBranches] = useState<NamedId[]>([]);
  const [clientId, setClientId] = useState(initialClientId);
  const [branchId, setBranchId] = useState("");
  const [allBranches, setAllBranches] = useState(false);
  const [nextStep, setNextStep] = useState<string | null>(null);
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
    if (initialClientId) setClientId(initialClientId);
  }, [initialClientId]);

  useEffect(() => {
    if (kind !== "client" || !clientId) {
      setBranches([]);
      return;
    }
    let cancelled = false;
    void adminGetClient(supabase, clientId)
      .then((data) => {
        if (cancelled) return;
        const next = branchChoices(data);
        setBranches(next);
        setBranchId((current) => (next.some((item) => item.id === current) ? current : next.length === 1 ? next[0].id : ""));
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load branches.");
      });
    return () => {
      cancelled = true;
    };
  }, [clientId, kind, supabase]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input = {
      email: String(form.get("email") || ""),
      kind,
      role,
      displayName: String(form.get("display_name") || ""),
      clientId,
      branchId,
      allBranches,
      note: String(form.get("note") || ""),
    };
    const problem = preregisterFormError(input);
    setError(problem);
    setNextStep(null);
    if (problem) return;
    setBusy(true);
    try {
      const result = await adminPreregisterUser(supabase, input);
      setNextStep(result.next_step || "Access was recorded. No email was sent.");
      event.currentTarget.reset();
      setKind("client");
      setRole("member");
      setAllBranches(false);
      setBranchId("");
      if (!initialClientId) setClientId("");
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The user was not pre-registered.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form id="preregister" onSubmit={(event) => void submit(event)} className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">Pre-register</h2>
      <p className="text-sm text-muted">This grants access only. Compass sends the invite from Supabase Auth.</p>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {nextStep ? (
        <div className="rounded-xl border border-pine bg-moss p-4" role="status">
          <p className="font-semibold text-pine">Next step</p>
          <p className="mt-1">{nextStep}</p>
        </div>
      ) : null}
      <Field label="Email"><input className="input" name="email" type="email" required autoComplete="off" /></Field>
      <Field label="Kind">
        <select
          className="select"
          value={kind}
          onChange={(event) => {
            const next = event.target.value as UserKind;
            setKind(next);
            setRole((current) => roleForKind(next, current));
          }}
        >
          <option value="client">Client</option>
          <option value="staff">Staff</option>
        </select>
      </Field>
      <Field label="Role">
        <select className="select" value={role} onChange={(event) => setRole(event.target.value)}>
          {rolesForKind(kind).map((item) => (
            <option key={item} value={item}>{roleLabel(item)}</option>
          ))}
        </select>
      </Field>
      <Field label="Display name"><input className="input" name="display_name" /></Field>
      {kind === "client" ? (
        <>
          <Field label="Client">
            <select className="select" value={clientId} onChange={(event) => setClientId(event.target.value)}>
              <option value="">Choose a client</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
          </Field>
          <Field label="Branch">
            <select className="select" value={branchId} disabled={allBranches} onChange={(event) => setBranchId(event.target.value)}>
              <option value="">{allBranches ? "All branches" : "Choose a branch"}</option>
              {branches.map((branch) => (
                <option key={branch.id} value={branch.id}>{branch.name}</option>
              ))}
            </select>
          </Field>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={allBranches} onChange={(event) => setAllBranches(event.target.checked)} />
            All branches
          </label>
        </>
      ) : null}
      <Field label="Note"><textarea className="textarea" name="note" /></Field>
      <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Pre-register"}</Button>
    </form>
  );
}
