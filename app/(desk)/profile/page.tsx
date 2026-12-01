"use client";

import { useState } from "react";
import { ProfileForm, profileToInput } from "@/components/profile-form";
import { useDesk } from "@/components/desk-provider";
import { formatWhen } from "@/lib/format";
import { clientRoleLabel } from "@/lib/sales/routing";

export default function ProfilePage() {
  const { profile, sales, readOnly, reloadProfile } = useDesk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  if (!profile) return null;

  return (
    <div className="grid max-w-2xl gap-5">
      <header>
        <h1 className="font-serif text-4xl">Profile</h1>
        <p className="mt-2 text-muted">
          Drafts fill your name, job title, area, and LinkedIn from here.
          {profile.profile?.profile_completed_at
            ? ` Completed ${formatWhen(profile.profile.profile_completed_at)}.`
            : ""}
        </p>
      </header>
      {(profile.memberships ?? []).length > 0 ? (
        <ul className="text-sm text-muted">
          {profile.memberships.map((membership) => (
            <li key={membership.client_id}>
              {membership.client_name} · {clientRoleLabel(membership.role)}
              {membership.branch_name ? ` · ${membership.branch_name}` : ""}
            </li>
          ))}
        </ul>
      ) : null}
      {readOnly ? <p className="text-sm text-warn">This act-as session is read only, so the profile cannot be saved.</p> : null}
      {saved ? <p className="text-sm text-pine">Profile saved.</p> : null}
      <ProfileForm
        key={`${profile.user_id}:${profile.profile?.updated_at ?? "new"}`}
        initial={profileToInput(profile.profile)}
        email={profile.email}
        missing={profile.missing_required}
        recommended={profile.missing_recommended}
        busy={busy}
        serverError={error}
        submitLabel="Save profile"
        onSubmit={async (input) => {
          if (readOnly) {
            setError("This act-as session is read only.");
            return;
          }
          setBusy(true);
          setSaved(false);
          setError(null);
          try {
            const result = await sales.upsertMyProfile(input);
            if (!result.applied) {
              setError(result.errors?.join(" ") || result.error || "The profile was not saved.");
              return;
            }
            await reloadProfile();
            setSaved(true);
          } catch (err) {
            setError(err instanceof Error ? err.message : "The profile was not saved.");
          } finally {
            setBusy(false);
          }
        }}
      />
    </div>
  );
}
