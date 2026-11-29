"use client";

import { useState } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  clearViewingLabel,
  consumeActAsReturn,
  readActAsCookie,
  rememberActAsReturn,
  rememberRecentActAs,
  rememberViewingLabel,
  writeActAsCookie,
} from "@/lib/act-as";
import { quickActAsInput, viewingAsLabel, viewingPlace } from "@/lib/admin/act-as-quick";
import { createSalesClient } from "@/lib/sales/rpc";
import { useAdmin } from "@/components/admin/context";
import { Button } from "@/components/ui";

export async function beginActAs(
  supabase: SupabaseClient,
  input: { userId: string; clientId: string | null; name: string; place: string; returnPath: string },
) {
  const sales = createSalesClient(supabase, null);
  const existing = readActAsCookie();
  if (existing) {
    try {
      await sales.endActAs(existing);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (!/ended|not found/i.test(message)) throw err;
    }
  }
  const result = await sales.startActAs(quickActAsInput(input.userId, input.clientId));
  writeActAsCookie(result.session_id);
  rememberActAsReturn(input.returnPath);
  rememberViewingLabel(viewingAsLabel(input.name, input.place || null));
  rememberRecentActAs({
    userId: input.userId,
    name: input.name,
    place: input.place,
    clientId: input.clientId,
    at: new Date().toISOString(),
  });
  window.location.href = "/today";
}

export async function exitActAs(supabase: SupabaseClient) {
  const sales = createSalesClient(supabase, null);
  const existing = readActAsCookie();
  if (existing) {
    try {
      await sales.endActAs(existing);
    } catch (err) {
      const message = err instanceof Error ? err.message : "";
      if (!/ended|not found/i.test(message)) throw err;
    }
  }
  writeActAsCookie(null);
  clearViewingLabel();
  window.location.href = consumeActAsReturn();
}

export function ActAsNow({
  userId,
  clientId,
  name,
  clientName,
  branchName,
  allBranches = false,
}: {
  userId: string;
  clientId: string | null;
  name: string;
  clientName?: string | null;
  branchName?: string | null;
  allBranches?: boolean;
}) {
  const { supabase } = useAdmin();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      await beginActAs(supabase, {
        userId,
        clientId,
        name,
        place: viewingPlace(clientName ?? null, branchName ?? null, allBranches) ?? "",
        returnPath: window.location.pathname,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not open that seat.");
      setBusy(false);
    }
  }

  return (
    <span className="inline-flex flex-col items-start">
      <Button onClick={() => void go()} disabled={busy || !userId}>
        {busy ? "Opening…" : "Act as"}
      </Button>
      {error ? <span className="mt-1 text-xs text-danger">{error}</span> : null}
    </span>
  );
}
