"use client";

import { useEffect, useState } from "react";
import { listPipelineStages } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminPipelinePage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listPipelineStages().then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage title="Pipeline stages" description="The stages a lead moves through, in order, and which of them close the lead.">
      {comingSoon ? <ContractNote /> : null}
      <AdminTable caption="Pipeline stages" columns={["Stage", "Order", "Terminal", "Leads"]} />
    </AdminPage>
  );
}
