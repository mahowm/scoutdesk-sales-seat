"use client";

import { canPublish } from "@/lib/admin/access";
import { ReviewBoard } from "@/components/admin/review-board";
import { useAdmin } from "@/components/admin/context";
import { AdminPage } from "@/components/admin/ui";

export default function AdminReviewPage() {
  const { whoami } = useAdmin();
  const publish = canPublish(whoami.can);
  return (
    <AdminPage
      title="Review queue"
      description={publish
        ? "Check each lead before it goes to the client. Approve and publish sends it to the client's BDMs in one step. Leads already approved are under Approved, not published."
        : "Check each lead before it goes to the client. Approve signs it off. An admin publishes it afterwards."}
    >
      <ReviewBoard />
    </AdminPage>
  );
}
