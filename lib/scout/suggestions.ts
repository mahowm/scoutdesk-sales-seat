export const SCOUT_INTRO =
  "Hi, I'm Scout. In the next 15 to 20 minutes we'll work out the signals we can track, the moments in a business's life that make it likely to need you, so we can find your ideal clients at the right time. You'll get a draft sequence at the end that our team checks before anything goes live.";

export const SOMETHING_ELSE = "Something else…";
export const TELL_ME_MORE = "Tell me more";

/** A short yes that means save the sequence, not a new question. */
export function isBuildIntent(text: string): boolean {
  const trimmed = text.trim().toLowerCase().replace(/[.!]+$/g, "");
  if (!trimmed || trimmed.length > 160) return false;
  return /\b(build it|build the sequence|save it|save the sequence|submit it|go ahead and build|please build)\b/.test(trimmed)
    || /^(yes[, ]+)?(please[, ]+)?(go ahead|build it|save it|do it)$/.test(trimmed);
}

/** Pull a suggestions block out of Scout's reply. The screen adds the two fixed chips. */
export function splitSuggestions(text: string): { reply: string; suggestions: string[] } {
  const match = text.match(/```suggestions\s*([\s\S]*?)```/i);
  if (!match) return { reply: text.trim(), suggestions: [] };
  let options: string[] = [];
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (Array.isArray(parsed)) {
      options = parsed.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
    }
  } catch {
    options = [];
  }
  options = options
    .filter((item) => item !== SOMETHING_ELSE && item !== TELL_ME_MORE)
    .slice(0, 5);
  const reply = text.replace(match[0], "").trim();
  if (options.length === 0) return { reply, suggestions: [] };
  return { reply, suggestions: [...options, SOMETHING_ELSE, TELL_ME_MORE] };
}
