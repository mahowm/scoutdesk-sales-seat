"use client";

import { useState, type ReactNode } from "react";
import { actionConfirm, type ConfirmKind } from "@/lib/admin/access";
import { PageScrollLock } from "@/components/admin/scroll-lock";
import { Button } from "@/components/ui";

export function ConfirmDialog({
  message,
  busy,
  children,
  onConfirm,
  onCancel,
}: {
  message: string;
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto overscroll-none bg-ink/40 p-4 touch-pan-y" role="presentation">
      <PageScrollLock />
      <div role="dialog" aria-modal="true" aria-labelledby="admin-confirm-title" className="card w-full max-w-md p-5">
        <h2 id="admin-confirm-title" className="font-serif text-2xl">
          Please confirm
        </h2>
        <p className="mt-3">{message}</p>
        {children}
        <div className="mt-5 flex flex-wrap gap-2">
          <Button className="min-h-11" onClick={onConfirm} disabled={busy}>
            {busy ? "Working…" : "Confirm"}
          </Button>
          <Button className="min-h-11" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        </div>
      </div>
    </div>
  );
}

export function useActionConfirm() {
  const [pending, setPending] = useState<null | { message: string; run: () => void }>(null);

  function ask(kind: ConfirmKind, run: () => void, clientName?: string | null) {
    setPending({ message: actionConfirm(kind, clientName), run });
  }

  const dialog = pending ? (
    <ConfirmDialog
      message={pending.message}
      onCancel={() => setPending(null)}
      onConfirm={() => {
        const run = pending.run;
        setPending(null);
        run();
      }}
    />
  ) : null;

  return { ask, dialog };
}
