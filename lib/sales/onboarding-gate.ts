/**
 * Whether a desk page should open on profile setup.
 * Unknown means the profile has not been read yet, so the page is not gated.
 * A skip, or a finished profile, stays on the page the person asked for.
 * Lead placeholders do not change this: they are a reminder, not a second redirect.
 */
export function deskOnboardingRedirect(input: {
  onboardingRequired: boolean | null;
  skipped: boolean;
}): "/onboarding" | null {
  if (input.skipped) return null;
  if (input.onboardingRequired !== true) return null;
  return "/onboarding";
}
