"use client";

import { useEffect, useState } from "react";
import { listJobs, listProviders, listScouts } from "@/lib/admin/api";
import { AdminPage, AdminTable, ContractNote } from "@/components/admin/ui";

export default function AdminConnectionsPage() {
  const [comingSoon, setComingSoon] = useState(true);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listScouts(), listProviders(), listJobs()]).then(([scouts, providers, jobs]) => {
      if (cancelled) return;
      setComingSoon(scouts.comingSoon && providers.comingSoon && jobs.comingSoon);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <AdminPage
      title="Connections"
      description="Scouts, providers, and the jobs that run between them."
    >
      {comingSoon ? <ContractNote /> : null}
      <section className="grid gap-3" aria-labelledby="connections-scouts">
        <h2 id="connections-scouts" className="font-serif text-2xl">
          Scouts
        </h2>
        <AdminTable caption="Scouts" columns={["Name", "Status", "Last run"]} />
      </section>
      <section className="grid gap-3" aria-labelledby="connections-providers">
        <h2 id="connections-providers" className="font-serif text-2xl">
          Providers
        </h2>
        <AdminTable caption="Providers" columns={["Provider", "Status", "Last success"]} />
      </section>
      <section className="grid gap-3" aria-labelledby="connections-jobs">
        <h2 id="connections-jobs" className="font-serif text-2xl">
          Jobs
        </h2>
        <AdminTable caption="Jobs" columns={["Job", "Provider", "Status", "Started"]} />
      </section>
    </AdminPage>
  );
}
