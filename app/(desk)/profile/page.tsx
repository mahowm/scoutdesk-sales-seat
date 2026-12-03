"use client";

import { useEffect, useState } from "react";
import { ProfileForm, profileToInput } from "@/components/profile-form";
import { useDesk } from "@/components/desk-provider";
import { formatWhen } from "@/lib/format";
import { sidebarIdentity } from "@/lib/sales/routing";
import { SeatIdentity } from "@/components/seat-identity";

export default function ProfilePage() {
  const { profile, sales, readOnly, reloadProfile } = useDesk();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [websiteOn, setWebsiteOn] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void fetch("/api/profile/website")
      .then((response) => response.json())
      .then((body: { enabled?: boolean }) => {
        if (!cancelled && body?.enabled === true) setWebsiteOn(true);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  if (!profile) return null;
  const person = sidebarIdentity({
    displayName: profile.profile?.display_name,
    role: null,
    companyName: null,
  }).person;
  const websites = websiteOn
    ? (profile.memberships ?? []).filter((item) => item.can_edit_website).map((item) => ({
      clientId: item.client_id,
      clientName: item.client_name,
      website: item.client_website ?? "",
    }))
    : undefined;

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
        <div>
          <SeatIdentity person={person} tone="light" />
          <ul className="mt-3 grid gap-3">
            {profile.memberships.map((membership) => {
              const identity = sidebarIdentity({
                displayName: profile.profile?.display_name,
                role: membership.role,
                companyName: membership.client_name,
              });
              return (
                <li key={membership.client_id}>
                  <SeatIdentity role={identity.role} company={identity.company} extra={membership.branch_name} tone="light" />
                </li>
              );
            })}
          </ul>
        </div>
      ) : (
        <SeatIdentity person={person} tone="light" />
      )}
      {readOnly ? <p className="text-sm text-warn">This act-as session is read only, so the profile cannot be saved.</p> : null}
      {saved ? <p className="text-sm text-pine">Profile saved.</p> : null}
      <ProfileForm
        key={`${profile.user_id}:${profile.profile?.updated_at ?? "new"}:${websiteOn ? "web" : "plain"}`}
        initial={profileToInput(profile.profile)}
        email={profile.email}
        missing={profile.missing_required}
        recommended={profile.missing_recommended}
        busy={busy}
        serverError={error}
        submitLabel="Save profile"
        websites={websites}
        onSubmit={async (input, companySites) => {
          if (readOnly) {
            setError("This act-as session is read only.");
            return;
          }
          setBusy(true);
          setSaved(false);
          setError(null);
          try {
            const [first, ...rest] = companySites ?? [];
            const result = await sales.upsertMyProfile(input, first ? { enabled: true, value: first.website, clientId: first.clientId } : undefined);
            if (result.applied) {
              for (const site of rest) {
                const next = await sales.setClientWebsite(site.clientId, site.website.trim() ? site.website : "");
                if (!next.applied) {
                  setError(next.errors?.join(" ") || next.error || "The website was not saved.");
                  return;
                }
              }
            }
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
