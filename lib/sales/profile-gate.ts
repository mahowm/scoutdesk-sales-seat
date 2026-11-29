export const PROFILE_BANNER =
  "Complete your profile. Your drafts use it, so placeholders such as [BDM name] stay in the message until you fill them in.";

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
