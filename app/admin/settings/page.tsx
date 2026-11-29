"use client";

import { useEffect, useState } from "react";
import { listCaps } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminSettingsPage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listCaps().then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage title="Settings" description="Caps on spend, volume, and other limits the engine enforces.">
      {comingSoon ? <ContractNote /> : null}
      <AdminTable caption="Caps" columns={["Cap", "Scope", "Limit", "Used"]} />
    </AdminPage>
  );
}
