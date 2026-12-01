export const PROFILE_BANNER =
  "Add your name, job title and area so messages can use them.";

export type DeskBanner = "acting" | "profile" | "authenticator";

/** One banner at a time. A support session comes first, then the profile reminder, then the authenticator. */
export function deskBanner(input: {
  acting: boolean;
  profile: boolean;
  authenticator: boolean;
}): DeskBanner | null {
  if (input.acting) return "acting";
  if (input.profile) return "profile";
  if (input.authenticator) return "authenticator";
  return null;
}

export function profileGate(input: {
  onboardingRequired: boolean;
  skipped: boolean;
  unfilled: string[];
}): "prompt" | "banner" | "clear" {
  const needed = input.onboardingRequired || input.unfilled.length > 0;
  if (!needed) return "clear";
  if (input.skipped) return "banner";
  return "prompt";
}

export function placeholderPrompt(values: string[] | null | undefined): string[] {
  return (values ?? []).map((item) => item.trim()).filter(Boolean);
}

const HOLD_KEY = "sd_profile_hold";

export function holdProfilePrompt() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.setItem(HOLD_KEY, "1");
}

export function profilePromptHeld(): boolean {
  if (typeof sessionStorage === "undefined") return false;
  return sessionStorage.getItem(HOLD_KEY) === "1";
}

export function clearProfilePrompt() {
  if (typeof sessionStorage === "undefined") return;
  sessionStorage.removeItem(HOLD_KEY);
}
