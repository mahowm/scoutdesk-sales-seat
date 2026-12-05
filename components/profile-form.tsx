"use client";

import { useState } from "react";
import { linkedInInputIssue, normaliseLinkedInPage, phoneIssue, profileRequiredIssues } from "@/lib/compliance";
import { WEBSITE_READ_ONLY, websiteInputIssue, websitesToSave } from "@/lib/sales/profile-website";
import type { ProfileInput, UserProfile } from "@/lib/sales/types";

export type CompanyWebsite = { clientId: string; clientName: string; website: string; canEdit: boolean };
import { Button, Field, Notice } from "@/components/ui";
import { stillNeededLabels } from "@/lib/sales/getting-started";
import { emailSignatureExample, profileExtraLabel } from "@/lib/sales/sign-off";

const REQUIRED: { key: keyof ProfileInput; label: string; hint?: string }[] = [
  { key: "display_name", label: "Your name" },
  { key: "job_title", label: "Job title" },
];

const OPTIONAL: { key: keyof ProfileInput; label: string; hint?: string; area?: boolean }[] = [
  { key: "area_covered", label: "Areas you cover", hint: "Optional. You can skip this." },
  {
    key: "linkedin_url",
    label: "Your LinkedIn page address",
    hint: "Optional. A linkedin.com/in/ or /company/ address. You can skip this.",
  },
  { key: "phone", label: "Phone" },
  { key: "about", label: "About", area: true },
  { key: "products_focus", label: "Products focus", area: true },
  { key: "tone_preferences", label: "Tone", area: true, hint: "How you want drafts to sound." },
  { key: "sign_off", label: "Email signature", area: true, hint: "This is the signature drafts end with. Plain text. Links belong in the LinkedIn field." },
];

export function emptyProfile(): ProfileInput {
  return {
    display_name: "",
    job_title: "",
    area_covered: "",
    phone: "",
    linkedin_url: "",
    about: "",
    products_focus: "",
    tone_preferences: "",
    sign_off: "",
    languages: [],
  };
}

export function profileToInput(profile: UserProfile | null): ProfileInput {
  return {
    display_name: profile?.display_name ?? "",
    job_title: profile?.job_title ?? "",
    area_covered: profile?.area_covered ?? "",
    phone: profile?.phone ?? "",
    linkedin_url: profile?.linkedin_url ?? "",
    about: profile?.about ?? "",
    products_focus: profile?.products_focus ?? "",
    tone_preferences: profile?.tone_preferences ?? "",
    sign_off: profile?.sign_off ?? "",
    languages: profile?.languages ?? [],
  };
}

export function ProfileForm({
  initial,
  email,
  missing,
  recommended,
  busy,
  serverError,
  submitLabel,
  websites,
  companyName,
  onSubmit,
  onSkip,
}: {
  initial: ProfileInput;
  email?: string | null;
  missing?: string[];
  recommended?: string[];
  busy?: boolean;
  serverError?: string | null;
  submitLabel: string;
  websites?: CompanyWebsite[];
  companyName?: string | null;
  onSubmit: (input: ProfileInput, websites?: { clientId: string; website: string }[]) => Promise<void>;
  onSkip?: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [languages, setLanguages] = useState(initial.languages.join(", "));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sites, setSites] = useState(websites ?? []);

  function set<K extends keyof ProfileInput>(key: K, value: ProfileInput[K]) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    const nextErrors = profileRequiredIssues(form);
    const linked = linkedInInputIssue(form.linkedin_url);
    if (linked) nextErrors.linkedin_url = linked;
    const phone = phoneIssue(form.phone);
    if (phone) nextErrors.phone = phone;
    if (form.sign_off && /https?:\/\/|www\./i.test(form.sign_off)) {
      nextErrors.sign_off = "Keep links out of the signature. Put LinkedIn in its own field.";
    }
    const languageList = languages
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (languageList.length > 10 || languageList.some((item) => item.length > 40)) {
      nextErrors.languages = "Up to 10 languages, 40 characters each.";
    }
    const writable = websitesToSave(sites);
    for (const site of writable) {
      const issue = websiteInputIssue(site.website);
      if (issue) nextErrors[`website:${site.clientId}`] = issue;
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    const linkedin = normaliseLinkedInPage(form.linkedin_url);
    await onSubmit(
      { ...form, linkedin_url: linkedin ?? form.linkedin_url.trim(), languages: languageList },
      writable.length ? writable : undefined,
    );
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      {email ? <p className="text-sm text-muted">Signed in as {email}</p> : null}
      {stillNeededLabels(missing).length > 0 ? (
        <Notice tone="warn">Still needed: {stillNeededLabels(missing).join(", ")}.</Notice>
      ) : null}
      {recommended && recommended.length > 0 ? (
        <Notice>Worth adding when you can: {recommended.map((item) => profileExtraLabel(item)).join(", ")}.</Notice>
      ) : null}
      {serverError ? <Notice tone="danger">{serverError}</Notice> : null}
      {Object.keys(errors).length > 0 ? <Notice tone="warn">Please fill in the required fields below.</Notice> : null}
      {REQUIRED.map((field) => (
        <Field key={field.key} label={`${field.label} (required)`} hint={field.hint} error={errors[field.key]}>
          <input
            className="input"
            value={form[field.key] as string}
            aria-invalid={errors[field.key] ? true : undefined}
            onChange={(event) => set(field.key, event.target.value)}
          />
        </Field>
      ))}
      {OPTIONAL.map((field) => (
        <Field key={field.key} label={field.label} hint={field.hint} error={errors[field.key]}>
          {field.area ? (
            <textarea
              className="textarea"
              value={form[field.key] as string}
              placeholder={field.key === "sign_off" ? emailSignatureExample({ name: form.display_name, title: form.job_title, company: companyName }) : undefined}
              onChange={(event) => set(field.key, event.target.value)}
            />
          ) : (
            <input
              className="input"
              value={form[field.key] as string}
              onChange={(event) => set(field.key, event.target.value)}
            />
          )}
        </Field>
      ))}
      {sites.map((site) => (
        <Field
          key={site.clientId}
          label={sites.length > 1 ? `Company website · ${site.clientName}` : "Company website"}
          hint={site.canEdit ? "Optional. https:// is added if you leave it off. Clear the field to remove it." : WEBSITE_READ_ONLY}
          error={errors[`website:${site.clientId}`]}
        >
          <input
            className="input"
            inputMode="url"
            value={site.website}
            disabled={!site.canEdit}
            readOnly={!site.canEdit}
            onChange={(event) => {
              if (!site.canEdit) return;
              setSites((current) => current.map((item) => item.clientId === site.clientId ? { ...item, website: event.target.value } : item));
            }}
          />
        </Field>
      ))}
      <Field label="Languages" hint="Optional. Separate them with commas." error={errors.languages}>
        <input className="input" value={languages} onChange={(event) => setLanguages(event.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-3 pt-2">
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : submitLabel}
        </Button>
        {onSkip ? (
          <Button type="button" variant="secondary" onClick={onSkip}>
            Skip for now
          </Button>
        ) : null}
      </div>
    </form>
  );
}
