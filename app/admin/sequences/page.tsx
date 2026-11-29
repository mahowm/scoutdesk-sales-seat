"use client";

import { useEffect, useState } from "react";
import { listSequences } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminSequencesPage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listSequences().then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage title="Sequences" description="Outreach sequences and how many steps each one contains.">
      {comingSoon ? <ContractNote /> : null}
      <AdminTable caption="Sequences" columns={["Name", "Steps", "Status"]} />
    </AdminPage>
  );
}
