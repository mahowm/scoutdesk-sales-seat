"use client";

import { useState } from "react";
import { linkedInInputIssue, phoneIssue, profileRequiredIssues } from "@/lib/compliance";
import type { ProfileInput, UserProfile } from "@/lib/sales/types";
import { Button, Field, Notice } from "@/components/ui";

const REQUIRED: { key: keyof ProfileInput; label: string; hint?: string }[] = [
  { key: "display_name", label: "Name" },
  { key: "job_title", label: "Job title" },
  { key: "area_covered", label: "Your area", hint: "The area you cover. We use it in messages in place of a blank." },
];

const OPTIONAL: { key: keyof ProfileInput; label: string; hint?: string; area?: boolean }[] = [
  {
    key: "linkedin_url",
    label: "LinkedIn profile",
    hint: "Optional. A personal /in/ link, like https://www.linkedin.com/in/your-name",
  },
  { key: "phone", label: "Phone" },
  { key: "about", label: "About", area: true },
  { key: "products_focus", label: "Products focus", area: true },
  { key: "tone_preferences", label: "Tone", area: true, hint: "How you want drafts to sound." },
  { key: "sign_off", label: "Sign-off", area: true, hint: "Plain text. Links belong in the LinkedIn field." },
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
  onSubmit: (input: ProfileInput) => Promise<void>;
  onSkip?: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [languages, setLanguages] = useState(initial.languages.join(", "));
  const [errors, setErrors] = useState<Record<string, string>>({});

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
      nextErrors.sign_off = "Keep links out of the sign-off. Put LinkedIn in its own field.";
    }
    const languageList = languages
      .split(",")
      .map((item) => item.trim())
      .filter(Boolean);
    if (languageList.length > 10 || languageList.some((item) => item.length > 40)) {
      nextErrors.languages = "Up to 10 languages, 40 characters each.";
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) return;
    await onSubmit({ ...form, languages: languageList });
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="grid gap-4">
      {email ? <p className="text-sm text-muted">Signed in as {email}</p> : null}
      {missing && missing.length > 0 ? (
        <Notice tone="warn">Still needed: {missing.map((item) => item.replaceAll("_", " ")).join(", ")}.</Notice>
      ) : null}
      {recommended && recommended.length > 0 ? (
        <Notice>Worth adding when you can: {recommended.map((item) => item.replaceAll("_", " ")).join(", ")}.</Notice>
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
