"use client";

import { useEffect, useState } from "react";
import { listClientUsers, listPendingInvites, listStaffUsers } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";
import { cx } from "@/components/ui";

const TABS = [
  { id: "staff", label: "Staff" },
  { id: "client", label: "Client users" },
  { id: "invites", label: "Pending invites" },
] as const;

type TabId = (typeof TABS)[number]["id"];

const COLUMNS: Record<TabId, string[]> = {
  staff: ["Name", "Email", "Role", "MFA"],
  client: ["Name", "Email", "Client", "Branch", "Role"],
  invites: ["Email", "Client", "Invited", "Expires"],
};

export default function AdminUsersPage() {
  const [tab, setTab] = useState<TabId>("staff");
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const load =
      tab === "staff" ? listStaffUsers() : tab === "client" ? listClientUsers() : listPendingInvites();
    void load.then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, [tab]);

  return (
    <AdminPage title="Users" description="ScoutDesk staff, people on a client seat, and invites that have not been accepted.">
      {comingSoon ? <ContractNote /> : null}
      <div role="tablist" aria-label="User directories" className="flex flex-wrap gap-2">
        {TABS.map((item) => (
          <button
            key={item.id}
            type="button"
            role="tab"
            id={`users-tab-${item.id}`}
            aria-selected={tab === item.id}
            aria-controls={`users-panel-${item.id}`}
            className={cx("btn", tab === item.id ? "btn-primary" : "btn-secondary")}
            onClick={() => setTab(item.id)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`users-panel-${tab}`} aria-labelledby={`users-tab-${tab}`}>
        <AdminTable caption={TABS.find((item) => item.id === tab)?.label ?? "Users"} columns={COLUMNS[tab]} />
      </div>
    </AdminPage>
  );
}
