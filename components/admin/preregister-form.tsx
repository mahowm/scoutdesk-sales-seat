"use client";

import { useEffect, useState } from "react";
import { adminGetClient, adminListClients, adminListUsers, adminPreregisterUser } from "@/lib/admin/api";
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
import {
  ACCESS_GRANTED,
  CLIENT_CREATED_PAUSED,
  NEW_CLIENT,
  NEW_CLIENTS_LATER,
  accessNotice,
  registerNewClientUser,
  roleGrantsAllBranches,
} from "@/lib/admin/new-client";
import { preregisterRpcArgs } from "@/lib/admin/preregister";
import { useAdmin } from "@/components/admin/context";
import { resendInvite } from "@/lib/signup/api";
import { inviteNotice, safeFormReset } from "@/lib/signup/flow";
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
  const [invite, setInvite] = useState<{ state: "queued" | "failed" | "live"; message: string } | null>(null);
  const [lastInput, setLastInput] = useState<{
    email: string;
    kind: UserKind;
    role: string;
    displayName: string;
    clientId: string;
    branchId: string;
    allBranches: boolean;
    note: string;
  } | null>(null);
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [branchName, setBranchName] = useState("");
  const [postcode, setPostcode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [createdNote, setCreatedNote] = useState<string | null>(null);
  const creating = kind === "client" && clientId === NEW_CLIENT;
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
    if (kind !== "client" || !clientId || clientId === NEW_CLIENT) {
      if (clientId === NEW_CLIENT) setBranches([]);
      else setBranches([]);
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

  async function sendNew(
    input: {
      email: string;
      kind: UserKind;
      role: string;
      displayName: string;
      clientId: string;
      branchId: string;
      allBranches: boolean;
      note: string;
    },
    form: HTMLFormElement | null,
  ) {
    setBusy(true);
    setError(null);
    try {
      const outcome = await registerNewClientUser(
        async (name, args) => {
          const { data, error: rpcError } = await supabase.schema("sales").rpc(name, args);
          if (!rpcError) return { data, error: null };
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
      const saved = {
        ...input,
        clientId: outcome.clientId || input.clientId,
        branchId: outcome.branchId || input.branchId,
      };
      setLastInput(saved);
      if (outcome.clientId) {
        setClients((current) => (
          current.some((item) => item.id === outcome.clientId)
            ? current
            : [...current, { id: outcome.clientId as string, name: company.trim() || "New client" }]
        ));
        if (outcome.branchId) {
          setBranches([{ id: outcome.branchId, name: branchName.trim() || "Head office" }]);
          setBranchId(outcome.branchId);
        }
        setClientId(outcome.clientId);
      }
      if (notice.state === "failed") {
        setInvite({ state: "failed", message: notice.message });
        return;
      }
      if (notice.state === "queued") {
        setInvite({ state: "queued", message: notice.message });
        const email = input.email.trim().toLowerCase();
        window.setTimeout(() => {
          void adminListUsers(supabase, { search: input.email })
            .then((rows) => {
              const match = (rows ?? []).find((row) => row.email?.toLowerCase() === email);
              if (match?.invite_status === "failed") setInvite({ state: "failed", message: "Invite failed" });
            })
            .catch(() => undefined);
        }, 4000);
      } else {
        setInvite({ state: "live", message: notice.message || ACCESS_GRANTED });
      }
      safeFormReset(form);
      clearForm();
      onDone?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The client was not created.");
    } finally {
      setBusy(false);
    }
  }

  function clearForm() {
    setKind("client");
    setRole("member");
    setAllBranches(false);
    setBranchId("");
    if (!initialClientId) setClientId("");
  }

  async function send(
    input: {
      email: string;
      kind: UserKind;
      role: string;
      displayName: string;
      clientId: string;
      branchId: string;
      allBranches: boolean;
      note: string;
    },
    form: HTMLFormElement | null,
  ) {
    setBusy(true);
    setError(null);
    setLastInput(input);
    try {
      const result = await adminPreregisterUser(supabase, input);
      const notice = inviteNotice(result, input.email);
      setInvite(notice);
      if (notice.state !== "failed") {
        safeFormReset(form);
        clearForm();
        onDone?.();
      }
      if (notice.state === "queued") {
        const email = input.email.trim().toLowerCase();
        window.setTimeout(() => {
          void adminListUsers(supabase, { search: input.email })
            .then((rows) => {
              const match = (rows ?? []).find((row) => row.email?.toLowerCase() === email);
              if (match?.invite_status === "failed") setInvite({ state: "failed", message: "Invite failed" });
            })
            .catch(() => undefined);
        }, 4000);
      }
    } catch (err) {
      setInvite(null);
      setError(err instanceof Error ? err.message : "The user was not pre-registered.");
    } finally {
      setBusy(false);
    }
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
    };
    const problem = preregisterFormError({
      ...input,
      creatingClient: creating,
      companyName: company,
      branchName,
      postcode,
    });
    setError(problem);
    setCreatedNote(null);
    if (problem) return;
    if (creating) {
      await sendNew(input, form);
      return;
    }
    await send(input, form);
  }

  return (
    <form id="preregister" onSubmit={(event) => void submit(event)} className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">Pre-register</h2>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {createdNote ? <Notice tone="good">{createdNote}</Notice> : null}
      {invite ? (
        <div role="status">
          <Notice tone={invite.state === "failed" ? "danger" : "good"}>{invite.message}</Notice>
          {invite.state === "failed" && lastInput ? (
            <Button
              className="mt-3"
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void resendInvite(supabase, { email: lastInput.email })
                  .then((result) => {
                    if (result.available === false) {
                      setError("Resend isn't available yet.");
                      return;
                    }
                    setInvite({ state: "queued", message: `Invite queued for ${lastInput.email.trim()}` });
                  })
                  .catch((err: unknown) => setError(err instanceof Error ? err.message : "Invite failed"))
                  .finally(() => setBusy(false));
              }}
            >
              Resend
            </Button>
          ) : null}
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
              <Field label="Company name">
                <input className="input" value={company} onChange={(event) => setCompany(event.target.value)} required />
              </Field>
              <Field label="Website" hint="Optional.">
                <input className="input" value={website} onChange={(event) => setWebsite(event.target.value)} />
              </Field>
              <Field label="First branch name" hint="For example, Head office.">
                <input className="input" value={branchName} onChange={(event) => setBranchName(event.target.value)} required />
              </Field>
              <Field label="Branch postcode" hint="A UK postcode.">
                <input className="input" value={postcode} onChange={(event) => setPostcode(event.target.value)} required />
              </Field>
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
