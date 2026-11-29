"use client";

import { useEffect, useState } from "react";
import { canManageUsers } from "@/lib/admin/access";
import { adminListUsers, adminPreregisterUser, adminRevokeUser, type AdminUserRow } from "@/lib/admin/api";
import { ActAsNow } from "@/components/admin/act-as-now";
import { useAdmin } from "@/components/admin/context";
import { ConfirmDialog } from "@/components/admin/confirm";
import { AdminPage } from "@/components/admin/ui";
import { actionConfirm } from "@/lib/admin/access";
import { Button, Field, Notice } from "@/components/ui";
import { formatWhen } from "@/lib/format";

const TABS = [
  { id: "staff", label: "Staff", type: "staff" },
  { id: "client", label: "Client users", type: "client_user" },
  { id: "pending", label: "Pending", type: "pending" },
] as const;

export default function AdminUsersPage() {
  const { supabase, whoami } = useAdmin();
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("staff");
  const [search, setSearch] = useState("");
  const [clientId, setClientId] = useState("");
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nextStep, setNextStep] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<AdminUserRow | null>(null);
  const [reason, setReason] = useState("");
  const [tick, setTick] = useState(0);
  const manage = canManageUsers(whoami.can);

  useEffect(() => {
    let cancelled = false;
    const timer = setTimeout(() => {
      void adminListUsers(supabase, { search, clientId, includeRevoked })
        .then((next) => {
          if (!cancelled) setRows(next ?? []);
        })
        .catch((err: unknown) => {
          if (!cancelled) setError(err instanceof Error ? err.message : "Could not load users.");
        });
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [supabase, search, clientId, includeRevoked, tick]);

  const type = TABS.find((item) => item.id === tab)?.type;
  const visible = (rows ?? []).filter((row) => row.type === type);

  async function preregister(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setError(null);
    setNextStep(null);
    try {
      const result = await adminPreregisterUser(supabase, {
        email: String(form.get("email") || ""),
        kind: String(form.get("kind") || "client") as "staff" | "client",
        role: String(form.get("role") || ""),
        displayName: String(form.get("display_name") || ""),
        clientId: String(form.get("client_id") || ""),
        branchId: String(form.get("branch_id") || ""),
        allBranches: form.get("all_branches") === "on",
        note: String(form.get("note") || ""),
      });
      setNextStep(result.next_step || "Access was recorded. No email was sent.");
      setTick((value) => value + 1);
      event.currentTarget.reset();
    } catch (err) {
      setError(err instanceof Error ? err.message : "The user was not pre-registered.");
    }
  }

  async function confirmRevoke() {
    if (!revoke) return;
    if (reason.trim().length < 3) {
      setError("A reason of at least 3 characters is required.");
      return;
    }
    try {
      await adminRevokeUser(supabase, { reason: reason.trim(), userId: revoke.user_id, email: revoke.email });
      setRevoke(null);
      setReason("");
      setTick((value) => value + 1);
    } catch (err) {
      setError(err instanceof Error ? err.message : "The user was not revoked.");
      setRevoke(null);
    }
  }

  return (
    <AdminPage
      title="Users"
      description="Staff, client users and people waiting for an invite. Pre-register does not send email."
    >
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {nextStep ? (
        <div className="card border-pine bg-moss p-4">
          <p className="text-sm font-semibold text-pine">Next step for Compass</p>
          <p className="mt-1">{nextStep}</p>
        </div>
      ) : null}
      <div className="grid gap-3 md:grid-cols-2">
        <Field label="Search" hint="Name or email">
          <input className="input" value={search} onChange={(event) => setSearch(event.target.value)} />
        </Field>
        <Field label="Client id">
          <input className="input" value={clientId} onChange={(event) => setClientId(event.target.value)} />
        </Field>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={includeRevoked} onChange={(event) => setIncludeRevoked(event.target.checked)} />
        Include revoked
      </label>
      <div role="tablist" aria-label="User types" className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            aria-selected={tab === item.id}
            className={tab === item.id ? "btn btn-primary" : "btn btn-secondary"}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className="card overflow-x-auto">
        <table className="w-full min-w-[48rem] text-left text-sm">
          <caption className="sr-only">{TABS.find((item) => item.id === tab)?.label}</caption>
          <thead className="border-b border-line text-muted">
            <tr>
              {["Name", "Email", "Type", "Role", "Client", "Branch", "Status"].map((column) => (
                <th key={column} scope="col" className="px-3 py-2 font-medium">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.length === 0 ? (
              <tr><td colSpan={7} className="px-3 py-6 text-muted">No users in this view.</td></tr>
            ) : visible.map((row) => (
              <tr key={`${row.email}-${row.user_id ?? "pending"}`} className="border-b border-line last:border-0">
                <td className="px-3 py-3">
                  {row.name || "—"}
                  {row.type === "client_user" && row.user_id ? (
                    <span className="mt-2 block">
                      <ActAsNow
                        userId={row.user_id}
                        clientId={row.client_id}
                        name={row.name || row.email || "this user"}
                        clientName={row.client_name}
                        branchName={row.branch_name}
                        allBranches={Boolean(row.all_branches)}
                      />
                    </span>
                  ) : null}
                </td>
                <td className="px-3 py-3">{row.email || "—"}</td>
                <td className="px-3 py-3"><TypeBadge type={row.type} /></td>
                <td className="px-3 py-3">{row.role || "—"}</td>
                <td className="px-3 py-3">{row.client_name || "—"}</td>
                <td className="px-3 py-3">{row.all_branches ? "All branches" : row.branch_name || "—"}</td>
                <td className="px-3 py-3">
                  {row.status || "—"}
                  {manage && row.user_id !== whoami.user_id ? (
                    <button type="button" className="btn btn-ghost px-2 text-danger" onClick={() => { setReason(""); setRevoke(row); }}>
                      Revoke
                    </button>
                  ) : null}
                  <span className="block text-xs text-muted">{row.mfa_enrolled ? "MFA enrolled" : "MFA not enrolled"} · {formatWhen(row.last_sign_in_at)}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {manage ? (
        <form onSubmit={(event) => void preregister(event)} className="card grid gap-3 p-4">
          <h2 className="font-serif text-2xl">Pre-register</h2>
          <p className="text-sm text-muted">This grants access only. Compass sends the invite from Supabase Auth.</p>
          <Field label="Email"><input className="input" name="email" type="email" required /></Field>
          <Field label="Kind">
            <select className="select" name="kind" defaultValue="client">
              <option value="staff">Staff</option>
              <option value="client">Client</option>
            </select>
          </Field>
          <Field label="Role" hint="Staff: admin, operator, qa. Client: admin, member, approver.">
            <input className="input" name="role" required />
          </Field>
          <Field label="Display name"><input className="input" name="display_name" /></Field>
          <Field label="Client id" hint="Required for a client user."><input className="input" name="client_id" /></Field>
          <Field label="Branch id" hint="One branch, unless all branches is ticked."><input className="input" name="branch_id" /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="all_branches" /> All branches</label>
          <Field label="Note"><textarea className="textarea" name="note" /></Field>
          <Button type="submit">Pre-register</Button>
        </form>
      ) : (
        <p className="text-sm text-muted">Pre-register and revoke are for staff admins.</p>
      )}
      {revoke ? (
        <ConfirmDialog
          message={actionConfirm("revoke")}
          onCancel={() => setRevoke(null)}
          onConfirm={() => void confirmRevoke()}
        >
          <div className="mt-3">
            <Field label="Reason">
              <textarea className="textarea" value={reason} onChange={(event) => setReason(event.target.value)} />
            </Field>
          </div>
        </ConfirmDialog>
      ) : null}
    </AdminPage>
  );
}

function TypeBadge({ type }: { type: string | null }) {
  const label = type === "client_user" ? "Client user" : type === "staff" ? "Staff" : type === "pending" ? "Pending" : type || "Unknown";
  return <span className="rounded-full bg-paper px-2 py-1 text-xs font-semibold">{label}</span>;
}
