"use client";

import { useEffect, useState } from "react";
import { canManageUsers } from "@/lib/admin/access";
import { adminListClients, adminListUsers, adminRevokeUser, type AdminUserRow } from "@/lib/admin/api";
import { clientChoices, type NamedId } from "@/lib/admin/preregister";
import { ActAsNow } from "@/components/admin/act-as-now";
import { useAdmin } from "@/components/admin/context";
import { ConfirmDialog } from "@/components/admin/confirm";
import { PreRegisterForm } from "@/components/admin/preregister-form";
import { SearchBox } from "@/components/admin/search-box";
import { AdminPage } from "@/components/admin/ui";
import { actionConfirm } from "@/lib/admin/access";
import { resendInvite } from "@/lib/signup/api";
import { canResendInvite, invitedLabel, isWebsiteBooking } from "@/lib/signup/flow";
import { SignupRequests } from "@/components/admin/signup-requests";
import { Field, Notice } from "@/components/ui";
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
  const [applied, setApplied] = useState("");
  const [clientId, setClientId] = useState("");
  const [presetClient, setPresetClient] = useState("");
  const [clients, setClients] = useState<NamedId[]>([]);
  const [includeRevoked, setIncludeRevoked] = useState(false);
  const [rows, setRows] = useState<AdminUserRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [revoke, setRevoke] = useState<AdminUserRow | null>(null);
  const [reason, setReason] = useState("");
  const [tick, setTick] = useState(0);
  const [sentAt, setSentAt] = useState<Record<string, string>>({});
  const [resendNote, setResendNote] = useState<string | null>(null);
  const manage = canManageUsers(whoami.can);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preset = params.get("client") ?? "";
    if (preset) {
      setPresetClient(preset);
      setClientId(preset);
    }
    if (window.location.hash === "#preregister") {
      document.getElementById("preregister")?.scrollIntoView();
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setApplied(search.trim()), 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    void adminListClients(supabase)
      .then((next) => {
        if (!cancelled) setClients(clientChoices(next ?? []));
      })
      .catch(() => {
        if (!cancelled) setClients([]);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase]);

  useEffect(() => {
    let cancelled = false;
    void adminListUsers(supabase, { search: applied, clientId, includeRevoked })
      .then((next) => {
        if (!cancelled) {
          setError(null);
          setRows(next ?? []);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load users.");
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, applied, clientId, includeRevoked, tick]);

  const type = TABS.find((item) => item.id === tab)?.type;
  const visible = (rows ?? []).filter((row) => row.type === type);
  const pendingCount = (rows ?? []).filter((row) => row.type === "pending").length;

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
      description="Staff, client users, sign-up requests, and people waiting for an invite."
    >
      <SignupRequests refreshKey={tick} onChanged={() => setTick((value) => value + 1)} />
      {error ? <Notice tone="danger">{error}</Notice> : null}
      {resendNote ? <Notice>{resendNote}</Notice> : null}
      <SearchBox
        label="Search"
        hint="Name or email. Results update as you type."
        value={search}
        onChange={setSearch}
        onSearch={() => setApplied(search.trim())}
        onClear={() => {
          setSearch("");
          setApplied("");
        }}
      />
      <Field label="Client">
        <select className="select" value={clientId} onChange={(event) => setClientId(event.target.value)}>
          <option value="">All clients</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>{client.name}</option>
          ))}
        </select>
      </Field>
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
            {item.id === "pending" && rows ? (
              <span className="ml-2 inline-flex min-w-5 justify-center rounded-full bg-white px-1.5 py-0.5 text-xs font-semibold text-ink">{pendingCount}</span>
            ) : null}
          </button>
        ))}
      </div>
      <p className="text-sm text-muted">{rows ? `${visible.length} shown` : "Loading users…"}</p>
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
              <tr>
                <td colSpan={7} className="px-3 py-6 text-muted">
                  {applied || clientId ? "No users match this search." : "No users in this view."}
                </td>
              </tr>
            ) : visible.map((row) => (
              <tr key={`${row.request_id ?? row.email}-${row.user_id ?? "pending"}`} className="border-b border-line last:border-0">
                <td className="px-3 py-3">
                  {row.name || "—"}
                  {isWebsiteBooking(row) ? (
                    <span className="mt-1 block text-xs">
                      <span className="rounded-full bg-sky px-2 py-0.5 font-semibold">Website pilot</span>
                      {row.booking_ref ? ` ${row.booking_ref}` : ""}
                      {row.requested_company ? ` · ${row.requested_company}` : ""}
                    </span>
                  ) : null}
                  {isWebsiteBooking(row) && row.role_note ? <span className="mt-1 block text-xs text-muted">{row.role_note}</span> : null}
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
                  {manage && canResendInvite(row) ? (
                    <button
                      type="button"
                      className="btn btn-ghost px-2"
                      onClick={() => {
                        const key = row.email ?? row.user_id ?? "";
                        void resendInvite(supabase, { userId: row.user_id, email: row.email })
                          .then((result) => {
                            if (result.available === false) {
                              setResendNote("Resend isn't available yet.");
                              return;
                            }
                            if (key) setSentAt((current) => ({ ...current, [key]: new Date().toISOString() }));
                            setResendNote(row.email ? `Invite queued for ${row.email}` : "Invite queued");
                            window.setTimeout(() => setTick((value) => value + 1), 4000);
                          })
                          .catch((err: unknown) => {
                            setError(err instanceof Error ? err.message : "Invite failed");
                          });
                      }}
                    >
                      Resend invite
                    </button>
                  ) : null}
                  <span className="block text-xs text-muted">
                    {row.mfa_enrolled ? "MFA enrolled" : "MFA not enrolled"} · {formatWhen(row.last_sign_in_at)}
                    {invitedLabel((row.email ? sentAt[row.email] : undefined) ?? row.invite_sent_at) ? (
                      <> · {invitedLabel((row.email ? sentAt[row.email] : undefined) ?? row.invite_sent_at)}</>
                    ) : null}
                    {row.invite_status === "failed" ? " · Invite failed" : null}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {manage ? (
        <PreRegisterForm initialClientId={presetClient} onDone={() => setTick((value) => value + 1)} />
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
