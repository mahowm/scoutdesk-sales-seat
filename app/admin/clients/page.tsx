"use client";

import { useEffect, useState } from "react";
import { listAdminClients } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminClientsPage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listAdminClients().then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage
      title="Clients"
      description="Each client and the branches under it. Open a client to see its branches once the directory is connected."
    >
      {comingSoon ? <ContractNote /> : null}
      <AdminTable caption="Clients" columns={["Client", "Branches", "Users", "Status"]} />
    </AdminPage>
  );
}
