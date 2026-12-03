import type { ProfileInput } from "@/lib/sales/types";

/** Off unless PROFILE_WEBSITE_ENABLED is true or 1. Live must stay off until p_website exists. */
export function profileWebsiteEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const value = (env.PROFILE_WEBSITE_ENABLED || "").trim().toLowerCase();
  return value === "1" || value === "true";
}

export type CompanyWebsiteField = { clientId: string; clientName: string; website: string };

/**
 * One field per company on the profile. The flag decides whether the form
 * shows them. can_edit_website is not required: a missing flag hid the field
 * even when PROFILE_WEBSITE_ENABLED was on.
 */
export function companyWebsiteFields(memberships: Array<{ client_id?: string | null; client_name?: string | null; client_website?: string | null }> | null | undefined): CompanyWebsiteField[] {
  return (memberships ?? []).flatMap((item) => {
    const clientId = item.client_id?.trim() || "";
    if (!clientId) return [];
    return [{ clientId, clientName: item.client_name?.trim() || "Company", website: item.client_website ?? "" }];
  });
}

/** Empty stays empty so a clear is sent as ''. A bare host gets https://. */
export function normaliseWebsite(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) return "";
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export function websiteInputIssue(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const url = normaliseWebsite(trimmed);
  if (url.length > 200) return "Use a website address under 200 characters.";
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "Use an http or https website address.";
  } catch {
    return "Use a website address like https://yoursite.co.uk.";
  }
  return null;
}

export function upsertProfileArgs(
  input: ProfileInput,
  session: string | null,
  website?: { enabled: boolean; value?: string | null; clientId?: string | null },
): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_display_name: input.display_name,
    p_job_title: input.job_title,
    p_area_covered: input.area_covered,
    p_phone: input.phone,
    p_linkedin_url: input.linkedin_url,
    p_about: input.about,
    p_products_focus: input.products_focus,
    p_tone_preferences: input.tone_preferences,
    p_sign_off: input.sign_off,
    p_languages: input.languages,
    p_act_as_session: session,
  };
  if (website?.enabled && website.value !== undefined && website.value !== null) {
    args.p_website = normaliseWebsite(website.value);
    if (website.clientId) args.p_client_id = website.clientId;
  }
  return args;
}
