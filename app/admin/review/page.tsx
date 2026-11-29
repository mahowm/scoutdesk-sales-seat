"use client";

import { useEffect, useState } from "react";
import { listReviewQueue } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminReviewPage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void listReviewQueue().then((result) => {
      if (!cancelled) setComingSoon(result.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage
      title="Review queue"
      description="Leads waiting for a person to sign them off before a client seat can work them."
    >
      {comingSoon ? <ContractNote /> : null}
      <AdminTable caption="Leads pending sign-off" columns={["Company", "Client", "Submitted", "Waiting on"]} />
    </AdminPage>
  );
}
