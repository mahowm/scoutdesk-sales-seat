"use client";

import { SecureAccountCard } from "@/components/auth/secure-account";
import { PreferencesEditor } from "@/components/preferences-editor";

export default function PreferencesPage() {
  return (
    <div className="grid gap-6">
      <SecureAccountCard />
      <PreferencesEditor />
    </div>
  );
}
