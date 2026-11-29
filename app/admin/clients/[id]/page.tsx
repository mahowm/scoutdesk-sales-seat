"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import { getAdminClient } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminClientPage() {
  const params = useParams<{ id: string }>();
  const [name, setName] = useState<string | null>(null);
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void getAdminClient(params.id).then((result) => {
      if (cancelled) return;
      setName(result.client?.name ?? null);
      setComingSoon(result.branches.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, [params.id]);

  return (
    <AdminPage
      title={name ?? "Client"}
      description={
        name
          ? "Branches for this client."
          : `Branches for client ${params.id}. The name appears when the admin contract is connected.`
      }
    >
      <Link href="/admin/clients" className="text-sm text-muted hover:text-ink">
        All clients
      </Link>
      {comingSoon ? <ContractNote /> : null}
      <AdminTable caption="Branches" columns={["Branch", "Region", "Users"]} />
    </AdminPage>
  );
}
