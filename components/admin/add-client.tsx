"use client";

import { useState } from "react";
import { CLIENT_CREATED_PAUSED, NEW_CLIENTS_LATER, NOT_PRODUCING_LEADS, createBranch, createClient, newClientFieldError, readinessLines, type ClientReadiness } from "@/lib/admin/new-client";
import { useAdmin } from "@/components/admin/context";
import { Button, Field, Notice } from "@/components/ui";

export function AddClientButton({ onDone }: { onDone: () => void }) {
  const { supabase } = useAdmin();
  const [open, setOpen] = useState(false);
  const [company, setCompany] = useState("");
  const [website, setWebsite] = useState("");
  const [branchName, setBranchName] = useState("");
  const [postcode, setPostcode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const problem = newClientFieldError({ company, branchName, postcode });
    setError(problem);
    if (problem) return;
    setBusy(true);
    try {
      const result = await createClient(supabase, { company, website, branchName, postcode, note });
      if (!result.available) {
        setError(NEW_CLIENTS_LATER);
        return;
      }
      setNotice(CLIENT_CREATED_PAUSED);
      setOpen(false);
      setCompany("");
      setWebsite("");
      setBranchName("");
      setPostcode("");
      setNote("");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The client was not created.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <div className="grid gap-3">
        {notice ? <Notice tone="good">{notice}</Notice> : null}
        <Button type="button" onClick={() => { setError(null); setNotice(null); setOpen(true); }}>Add client</Button>
      </div>
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">Add client</h2>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Field label="Company name"><input className="input" value={company} onChange={(event) => setCompany(event.target.value)} required /></Field>
      <Field label="Website" hint="Optional."><input className="input" value={website} onChange={(event) => setWebsite(event.target.value)} /></Field>
      <Field label="First branch name" hint="For example, Head office."><input className="input" value={branchName} onChange={(event) => setBranchName(event.target.value)} required /></Field>
      <Field label="Branch postcode" hint="A UK postcode."><input className="input" value={postcode} onChange={(event) => setPostcode(event.target.value)} required /></Field>
      <Field label="Note" hint="Optional."><textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add client"}</Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

export function AddBranchButton({ clientId, onDone }: { clientId: string; onDone: () => void }) {
  const { supabase } = useAdmin();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [postcode, setPostcode] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!name.trim()) {
      setError("Branch name is required.");
      return;
    }
    if (!postcode.trim()) {
      setError("Branch postcode is required.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const result = await createBranch(supabase, { clientId, name, postcode, note });
      if (!result.available) {
        setError(NEW_CLIENTS_LATER);
        return;
      }
      setOpen(false);
      setName("");
      setPostcode("");
      setNote("");
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The branch was not created.");
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <Button type="button" onClick={() => { setError(null); setOpen(true); }}>Add branch</Button>;

  return (
    <form onSubmit={(event) => void submit(event)} className="card grid gap-3 p-4">
      <h2 className="font-serif text-2xl">Add branch</h2>
      {error ? <Notice tone="danger">{error}</Notice> : null}
      <Field label="Branch name"><input className="input" value={name} onChange={(event) => setName(event.target.value)} required /></Field>
      <Field label="Postcode" hint="A UK postcode."><input className="input" value={postcode} onChange={(event) => setPostcode(event.target.value)} required /></Field>
      <Field label="Note" hint="Optional."><textarea className="textarea" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Saving…" : "Add branch"}</Button>
        <Button type="button" variant="secondary" onClick={() => setOpen(false)}>Cancel</Button>
      </div>
    </form>
  );
}

export function ClientReadinessPanel({ readiness }: { readiness: ClientReadiness | null }) {
  if (!readiness || (readiness.engineLive && readiness.blockers.length === 0)) return null;
  const lines = readinessLines(readiness);
  return (
    <section className="card p-4">
      <h2 className="font-serif text-2xl">{NOT_PRODUCING_LEADS}</h2>
      {lines.length > 0 ? (
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
          {lines.map((line) => <li key={line}>{line}</li>)}
        </ul>
      ) : null}
    </section>
  );
}
