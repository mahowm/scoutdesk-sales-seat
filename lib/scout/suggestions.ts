export const SCOUT_INTRO =
  "Hi, I'm Scout, from ScoutDesk. It takes about 20 minutes to draft your lead pipeline, and a person checks it before anything goes live.";

export const SOMETHING_ELSE = "Something else…";
export const TELL_ME_MORE = "I'll add more";
export const NOT_SURE = "Not sure";
export const SKIP = "Skip";
const LEGACY_ADD_MORE = "Tell me more";

/** A short yes that means save the sequence, not a new question. */
export function isBuildIntent(text: string): boolean {
  const trimmed = text.trim().toLowerCase().replace(/[.!]+$/g, "");
  if (!trimmed || trimmed.length > 160) return false;
  return /\b(build it|build the sequence|build the lead pipeline|save it|save the sequence|save the lead pipeline|submit it|go ahead and build|please build)\b/.test(trimmed)
    || /^(yes[, ]+)?(please[, ]+)?(go ahead|build it|save it|do it)$/.test(trimmed);
}

const FIXED_CHIPS = new Set([SOMETHING_ELSE, TELL_ME_MORE, LEGACY_ADD_MORE, NOT_SURE, SKIP]);

/** These answers are the whole set. The screen does not add Anything else. */
const EXACT_CHIP_SETS = [
  ["Yes, that's us", "Close, but…", "Not really"],
  ["I'll paste the website", "I'll describe it", "We don't have a site"],
  ["Yes, let's go", "What will we cover?", "Not just now"],
  ["Yes, let's go", "Not just now"],
];

function exactChipSet(options: string[]): string[] | null {
  for (const set of EXACT_CHIP_SETS) {
    if (options.length === set.length && options.every((item, index) => item === set[index])) return [...set];
  }
  return null;
}

function openQuestionChips(reply: string): string[] {
  return /\?\s*$/.test(reply) ? [NOT_SURE, SKIP, SOMETHING_ELSE, TELL_ME_MORE] : [];
}

/**
 * Which greeting card to paint. Nothing while history is loading, and never a
 * second card once that greeting is already in the transcript.
 */
export function staticIntro(input: {
  booting: boolean;
  edition: "v1" | "v2" | null;
  hasAssistant: boolean;
  hasLockedIntro: boolean;
}): "loading" | "v1" | "v2" | null {
  if (input.booting) return "loading";
  if (input.edition === "v1" && !input.hasAssistant) return "v1";
  return null;
}

/** Pull a suggestions block out of Scout's reply. The screen adds the fixed chips. */
export function splitSuggestions(text: string): { reply: string; suggestions: string[] } {
  const match = text.match(/```suggestions\s*([\s\S]*?)```/i);
  if (!match) {
    const reply = text.trim();
    return { reply, suggestions: openQuestionChips(reply) };
  }
  let options: string[] = [];
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (Array.isArray(parsed)) {
      options = parsed.flatMap((item) => (typeof item === "string" && item.trim() ? [item.trim()] : []));
    }
  } catch {
    options = [];
  }
  options = options.filter((item) => !FIXED_CHIPS.has(item)).slice(0, 5);
  const reply = text.replace(match[0], "").trim();
  const exact = exactChipSet(options);
  if (exact) return { reply, suggestions: exact };
  if (options.length === 0) return { reply, suggestions: openQuestionChips(reply) };
  return { reply, suggestions: [...options, SOMETHING_ELSE, TELL_ME_MORE] };
}
