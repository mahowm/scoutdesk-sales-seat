"use client";

import { ReviewBoard } from "@/components/admin/review-board";
import { AdminPage } from "@/components/admin/ui";

export default function AdminReviewPage() {
  return (
    <AdminPage
      title="Review queue"
      description="Check each lead before it goes to the client. Approve to sign it off, then Publish to send it to the client's BDMs."
    >
      <ReviewBoard />
    </AdminPage>
  );
}
