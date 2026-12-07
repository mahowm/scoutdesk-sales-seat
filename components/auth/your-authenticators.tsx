"use client";

import { useEffect, useRef, useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AuthenticatorPicker } from "@/components/auth/authenticator-picker";
import { Button, Field, Notice } from "@/components/ui";
import { formatDay } from "@/lib/format";
import {
  abandonedTotpIds,
  authenticatorActionError,
  challengeSelection,
  deviceNameIssue,
  factorLabel,
  factorToDropOnCancel,
  LAST_AUTHENTICATOR_REASON,
  mayUnenroll,
  nextAuthenticatorName,
  removeBlockedReason,
  type AuthenticatorFactor,
} from "@/lib/auth/authenticators";

export function AuthenticatorSection({
  factors,
  onRemove,
  onAdd,
}: {
  factors: readonly AuthenticatorFactor[];
  onRemove?: (id: string) => void;
  onAdd?: () => void;
}) {
  const reason = removeBlockedReason(factors.length);
  return (
    <div className="grid gap-3">
      <h3 className="font-serif text-xl">Your authenticators</h3>
      <p className="text-sm text-muted">Add a second one so losing a phone doesn't lock you out.</p>
      <ul className="grid gap-2">
        {factors.map((factor) => (
          <li key={factor.id} className="flex flex-wrap items-center justify-between gap-2">
            <span>
              <span className="block text-sm">{factorLabel(factor)}</span>
              <span className="block text-xs text-muted">Added {formatDay(factor.created_at)}</span>
            </span>
            <Button type="button" variant="ghost" disabled={Boolean(reason)} onClick={() => onRemove?.(factor.id)}>
              Remove
            </Button>
          </li>
        ))}
      </ul>
      {reason ? <p className="text-sm text-muted">{LAST_AUTHENTICATOR_REASON}</p> : null}
      {onAdd ? <Button type="button" onClick={onAdd}>Add another authenticator</Button> : null}
    </div>
  );
}

async function verifyFactor(supabase: SupabaseClient, factorId: string, code: string): Promise<string | null> {
  const challenge = await supabase.auth.mfa.challenge({ factorId });
  if (challenge.error || !challenge.data) return challenge.error?.message ?? "Could not start the authenticator check.";
  const verified = await supabase.auth.mfa.verify({
    factorId,
    challengeId: challenge.data.id,
    code: code.trim(),
  });
  return verified.error ? verified.error.message : null;
}

function CodeField({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Field label="Six-digit code">
      <input
        className="input"
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={value}
        onChange={(event) => onChange(event.target.value.replace(/\D/g, "").slice(0, 6))}
        required
      />
    </Field>
  );
}

export function YourAuthenticators({
  supabase,
  verified,
  allFactors,
  currentLevel,
  onChanged,
}: {
  supabase: SupabaseClient;
  verified: readonly AuthenticatorFactor[];
  allFactors: readonly AuthenticatorFactor[];
  currentLevel: string | null;
  onChanged: () => void;
}) {
  const [mode, setMode] = useState<"list" | "name" | "step-up" | "qr" | "confirm">("list");
  const [after, setAfter] = useState<"add" | "remove">("add");
  const [deviceName, setDeviceName] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [steppedUp, setSteppedUp] = useState(currentLevel === "aal2");
  const [stepFactorId, setStepFactorId] = useState("");
  const [removeId, setRemoveId] = useState<string | null>(null);
  const [enroll, setEnroll] = useState<{ factorId: string; qr: string; secret: string } | null>(null);
  const pendingRef = useRef<string | null>(null);
  const mounted = useRef(true);
  const assured = steppedUp || currentLevel === "aal2";

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      const id = pendingRef.current;
      pendingRef.current = null;
      if (!id) return;
      void supabase.auth.mfa.listFactors().then(async (listed) => {
        const drop = factorToDropOnCancel(id, listed.data?.all);
        if (drop) await supabase.auth.mfa.unenroll({ factorId: drop });
      });
    };
  }, [supabase]);

  useEffect(() => {
    if (currentLevel === "aal2") setSteppedUp(true);
  }, [currentLevel]);

  async function dropPending() {
    const id = pendingRef.current;
    pendingRef.current = null;
    if (!id) return;
    const listed = await supabase.auth.mfa.listFactors();
    const drop = factorToDropOnCancel(id, listed.data?.all);
    if (drop) await supabase.auth.mfa.unenroll({ factorId: drop });
  }

  function backToList() {
    setMode("list");
    setError(null);
    setCode("");
    setEnroll(null);
    setRemoveId(null);
  }

  async function cancel() {
    setBusy(true);
    await dropPending();
    if (!mounted.current) return;
    setBusy(false);
    backToList();
  }

  function openAdd() {
    setDeviceName(nextAuthenticatorName(allFactors.map((factor) => factor.friendly_name)));
    setError(null);
    setCode("");
    setMode("name");
  }

  function askRemove(id: string) {
    if (removeBlockedReason(verified.length)) return;
    setRemoveId(id);
    setError(null);
    setCode("");
    if (assured) {
      setMode("confirm");
      return;
    }
    const choice = challengeSelection(verified);
    setStepFactorId(choice.factor?.id ?? "");
    setAfter("remove");
    setMode("step-up");
  }

  async function startAdd(event: React.FormEvent) {
    event.preventDefault();
    const issue = deviceNameIssue(deviceName, allFactors);
    if (issue) {
      setError(issue);
      return;
    }
    setError(null);
    await createFactor(deviceName.trim());
  }

  function showStepUp(purpose: "add" | "remove") {
    const choice = challengeSelection(verified);
    setStepFactorId(choice.factor?.id ?? "");
    setCode("");
    setAfter(purpose);
    setMode("step-up");
  }

  async function createFactor(name: string) {
    setBusy(true);
    setError(null);
    const assurance = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!mounted.current) return;
    if (assurance.error) {
      setBusy(false);
      setError(authenticatorActionError(assurance.error.message));
      setMode("name");
      return;
    }
    if (assurance.data?.currentLevel !== "aal2") {
      setBusy(false);
      showStepUp("add");
      return;
    }
    const listed = await supabase.auth.mfa.listFactors();
    if (!mounted.current) return;
    if (listed.error) {
      setBusy(false);
      setError(authenticatorActionError(listed.error.message));
      setMode("name");
      return;
    }
    for (const id of abandonedTotpIds(listed.data?.all, name)) {
      await supabase.auth.mfa.unenroll({ factorId: id });
    }
    if (!mounted.current) return;
    const enrolled = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: name });
    if (!mounted.current) {
      const created = enrolled.data?.type === "totp" ? enrolled.data.id : null;
      if (created) {
        const again = await supabase.auth.mfa.listFactors();
        const drop = factorToDropOnCancel(created, again.data?.all);
        if (drop) await supabase.auth.mfa.unenroll({ factorId: drop });
      }
      return;
    }
    if (enrolled.error || !enrolled.data || enrolled.data.type !== "totp") {
      setBusy(false);
      setError(authenticatorActionError(enrolled.error?.message ?? "Could not start authenticator setup."));
      if (enrolled.error && /aal2|insufficient_aal/i.test(enrolled.error.message)) {
        showStepUp("add");
        return;
      }
      setMode("name");
      return;
    }
    pendingRef.current = enrolled.data.id;
    setEnroll({ factorId: enrolled.data.id, qr: enrolled.data.totp.qr_code, secret: enrolled.data.totp.secret });
    setCode("");
    setMode("qr");
    setBusy(false);
  }

  async function submitStepUp(event: React.FormEvent) {
    event.preventDefault();
    if (!stepFactorId) return;
    setBusy(true);
    setError(null);
    const failure = await verifyFactor(supabase, stepFactorId, code);
    if (!mounted.current) return;
    if (failure) {
      setBusy(false);
      setError(authenticatorActionError(failure));
      return;
    }
    const { data } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (!mounted.current) return;
    if (data?.currentLevel !== "aal2") {
      setBusy(false);
      setError("Confirm your authenticator, then try again.");
      return;
    }
    setSteppedUp(true);
    setCode("");
    if (after === "add") {
      await createFactor(deviceName.trim());
      return;
    }
    setBusy(false);
    setMode("confirm");
  }

  async function confirmNew(event: React.FormEvent) {
    event.preventDefault();
    if (!enroll) return;
    setBusy(true);
    setError(null);
    const failure = await verifyFactor(supabase, enroll.factorId, code);
    if (!mounted.current) return;
    if (failure) {
      setBusy(false);
      setError(authenticatorActionError(failure));
      return;
    }
    pendingRef.current = null;
    setBusy(false);
    setEnroll(null);
    setMode("list");
    onChanged();
  }

  async function confirmRemove() {
    if (!removeId) return;
    setBusy(true);
    setError(null);
    const [listed, assurance] = await Promise.all([
      supabase.auth.mfa.listFactors(),
      supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    ]);
    if (!mounted.current) return;
    if (listed.error || !listed.data) {
      setBusy(false);
      setError(authenticatorActionError(listed.error?.message));
      return;
    }
    const liveCount = listed.data.totp.length;
    if (liveCount <= 1) {
      setBusy(false);
      setError(LAST_AUTHENTICATOR_REASON);
      setMode("list");
      onChanged();
      return;
    }
    if (assurance.error || !mayUnenroll({ verifiedCount: liveCount, currentLevel: assurance.data?.currentLevel })) {
      setBusy(false);
      setError("Confirm your authenticator, then try again.");
      showStepUp("remove");
      return;
    }
    const removed = await supabase.auth.mfa.unenroll({ factorId: removeId });
    if (!mounted.current) return;
    setBusy(false);
    if (removed.error) {
      setError(authenticatorActionError(removed.error.message));
      return;
    }
    setRemoveId(null);
    setMode("list");
    onChanged();
  }

  const removing = verified.find((factor) => factor.id === removeId);

  return (
    <div className="grid gap-3">
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {mode === "list" ? <AuthenticatorSection factors={verified} onRemove={askRemove} onAdd={openAdd} /> : null}
      {mode === "name" ? (
        <form onSubmit={(event) => void startAdd(event)} className="grid gap-3">
          <h3 className="font-serif text-xl">Your authenticators</h3>
          <Field label="Device name" hint="You'll see this name when you sign in.">
            <input className="input" value={deviceName} maxLength={64} onChange={(event) => setDeviceName(event.target.value)} required />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || deviceName.trim().length === 0}>Continue</Button>
            <Button type="button" variant="ghost" onClick={() => void cancel()}>Cancel</Button>
          </div>
        </form>
      ) : null}
      {mode === "step-up" ? (
        <form onSubmit={(event) => void submitStepUp(event)} className="grid gap-3">
          <h3 className="font-serif text-xl">Your authenticators</h3>
          <p className="text-sm text-muted">
            {after === "remove"
              ? "Enter a code from an authenticator you're keeping."
              : "Enter a code from an authenticator you already have."}
          </p>
          <AuthenticatorPicker factors={verified} value={stepFactorId} onChange={setStepFactorId} />
          <CodeField value={code} onChange={setCode} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || code.length < 6}>{busy ? "Checking…" : "Continue"}</Button>
            <Button type="button" variant="ghost" onClick={() => void cancel()}>Cancel</Button>
          </div>
        </form>
      ) : null}
      {mode === "qr" && enroll ? (
        <form onSubmit={(event) => void confirmNew(event)} className="grid gap-3">
          <h3 className="font-serif text-xl">Your authenticators</h3>
          <p className="text-sm text-muted">Scan this with the new authenticator app, then enter the six-digit code.</p>
          <img src={enroll.qr} alt="Authenticator QR code" className="h-48 w-48 rounded-xl bg-white p-2" />
          <p className="text-xs text-muted">Or enter this setup key in your authenticator app.</p>
          <code className="block break-all rounded-lg bg-white px-3 py-2 text-sm">{enroll.secret}</code>
          <CodeField value={code} onChange={setCode} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || code.length < 6}>{busy ? "Checking…" : "Add authenticator"}</Button>
            <Button type="button" variant="ghost" onClick={() => void cancel()}>Cancel</Button>
          </div>
        </form>
      ) : null}
      {mode === "confirm" && removing ? (
        <div className="grid gap-3">
          <h3 className="font-serif text-xl">Your authenticators</h3>
          <p className="text-sm">Remove {factorLabel(removing)}? Codes from that app will stop working.</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="danger" disabled={busy} onClick={() => void confirmRemove()}>
              {busy ? "Removing…" : "Remove it"}
            </Button>
            <Button type="button" variant="ghost" onClick={backToList}>Keep it</Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
