"use client";

import { useEffect, useState } from "react";
import { adminGetClient, adminListClients, adminPreregisterUser } from "@/lib/admin/api";
import {
  ACCESS_GRANTED,
  CLIENT_CREATED_PAUSED,
  NEW_CLIENT,
  NEW_CLIENTS_LATER,
  accessNotice,
  registerNewClientUser,
  roleGrantsAllBranches,
} from "@/lib/admin/new-client";
import {
  branchChoices,
  clientChoices,
  preregisterFormError,
  preregisterRpcArgs,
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
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [branchName, setBranchName] = useState("");
  const [postcode, setPostcode] = useState("");
  const [nextStep, setNextStep] = useState<string | null>(null);
  const [createdNote, setCreatedNote] = useState<string | null>(null);
  const [access, setAccess] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const creating = kind === "client" && clientId === NEW_CLIENT;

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
    if (kind !== "client" || !clientId || clientId === NEW_CLIENT) {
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

  function clearForm() {
    setKind("client");
    setRole("member");
    setAllBranches(false);
    setBranchId("");
    setCompany("");
    setWebsite("");
    setBranchName("");
    setPostcode("");
    if (!initialClientId) setClientId("");
  }

  function keepCreatedClient(clientIdCreated: string, branchIdCreated: string | null, message: string) {
    setClients((current) => (
      current.some((item) => item.id === clientIdCreated)
        ? current
        : [...current, { id: clientIdCreated, name: company.trim() || "New client" }]
    ));
    if (branchIdCreated) {
      setBranches([{ id: branchIdCreated, name: branchName.trim() || "Head office" }]);
      setBranchId(branchIdCreated);
    }
    setClientId(clientIdCreated);
    setCreatedNote(CLIENT_CREATED_PAUSED);
    setError(message);
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const input = {
      email: String(data.get("email") || ""),
      kind,
      role,
      displayName: String(data.get("display_name") || ""),
      clientId,
      branchId,
      allBranches,
      note: String(data.get("note") || ""),
      creatingClient: creating,
      companyName: company,
      branchName,
      postcode,
    };
    const problem = preregisterFormError(input);
    setError(problem);
    setNextStep(null);
    setCreatedNote(null);
    setAccess(null);
    if (problem) return;
    setBusy(true);
    try {
      if (creating) {
        const outcome = await registerNewClientUser(
          async (name, args) => {
            const { data: payload, error: rpcError } = await supabase.schema("sales").rpc(name, args);
            if (!rpcError) return { data: payload, error: null };
            return { data: null, error: { code: rpcError.code, message: rpcError.message } };
          },
          {
            company,
            website,
            branchName,
            postcode,
            note: input.note,
            email: input.email,
            role: input.role,
            displayName: input.displayName,
            allBranches: input.allBranches,
          },
          (ids) => preregisterRpcArgs({
            email: input.email,
            kind: "client",
            role: input.role,
            displayName: input.displayName,
            clientId: ids.clientId,
            branchId: ids.branchId ?? undefined,
            allBranches: input.allBranches,
            note: input.note,
          }),
        );
        if (outcome.status === "unavailable") {
          setError(NEW_CLIENTS_LATER);
          return;
        }
        if (outcome.status === "created") {
          keepCreatedClient(outcome.clientId, outcome.branchId, outcome.error);
          return;
        }
        const notice = accessNotice(outcome.result, input.email);
        setCreatedNote(CLIENT_CREATED_PAUSED);
        setAccess(notice.state === "granted" ? ACCESS_GRANTED : notice.message);
        if (outcome.clientId) {
          setClients((current) => (
            current.some((item) => item.id === outcome.clientId)
              ? current
              : [...current, { id: outcome.clientId as string, name: company.trim() || "New client" }]
          ));
          setClientId(outcome.clientId);
        }
        form.reset();
        clearForm();
        onDone?.();
        return;
      }
      const result = await adminPreregisterUser(supabase, input);
      setNextStep(result.next_step || "Access was recorded.");
      form.reset();
      clearForm();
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
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {createdNote ? <Notice tone="good">{createdNote}</Notice> : null}
      {access ? <Notice tone="good">{access}</Notice> : null}
      {nextStep ? (
        <div className="rounded-xl border border-pine bg-moss p-4" role="status">
          <p>{nextStep}</p>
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
            setError(null);
          }}
        >
          <option value="client">Client</option>
          <option value="staff">Staff</option>
        </select>
      </Field>
      <Field label="Role">
        <select
          className="select"
          value={role}
          onChange={(event) => {
            const next = event.target.value;
            setRole(next);
            if (clientId === NEW_CLIENT) setAllBranches(roleGrantsAllBranches(next));
          }}
        >
          {rolesForKind(kind).map((item) => (
            <option key={item} value={item}>{roleLabel(item)}</option>
          ))}
        </select>
      </Field>
      <Field label="Display name"><input className="input" name="display_name" /></Field>
      {kind === "client" ? (
        <>
          <Field label="Client">
            <select
              className="select"
              value={clientId}
              onChange={(event) => {
                const value = event.target.value;
                setClientId(value);
                setError(null);
                if (value === NEW_CLIENT) setAllBranches(roleGrantsAllBranches(role));
              }}
            >
              <option value={NEW_CLIENT}>+ New client</option>
              <option value="">Select</option>
              {clients.map((client) => (
                <option key={client.id} value={client.id}>{client.name}</option>
              ))}
            </select>
          </Field>
          {creating ? (
            <>
              <Field label="Company name"><input className="input" value={company} onChange={(event) => setCompany(event.target.value)} required /></Field>
              <Field label="Website" hint="Optional."><input className="input" value={website} onChange={(event) => setWebsite(event.target.value)} /></Field>
              <Field label="First branch name" hint="For example, Head office."><input className="input" value={branchName} onChange={(event) => setBranchName(event.target.value)} required /></Field>
              <Field label="Branch postcode" hint="A UK postcode."><input className="input" value={postcode} onChange={(event) => setPostcode(event.target.value)} required /></Field>
            </>
          ) : null}
          <Field label="Branch">
            <select className="select" value={creating ? "new-branch" : branchId} disabled={allBranches || creating} onChange={(event) => setBranchId(event.target.value)}>
              <option value={creating ? "new-branch" : ""}>{creating ? (branchName.trim() || "New branch") : allBranches ? "All branches" : "Select"}</option>
              {creating ? null : branches.map((branch) => (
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
