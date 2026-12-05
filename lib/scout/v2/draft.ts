import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { draftChoiceLines } from "@/lib/scout/v2/pipeline-settings";
import { clientVisibleStep } from "@/lib/scout/v2/submit";

export type ScoutDraft = {
  name: string;
  audience: string;
  steps: string[];
  choices?: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A suppressor, from the step role or the signal chain. Nothing else is invented. */
export function stepIsSuppressor(step: unknown, sequence: Record<string, unknown> | null): boolean {
  const row = asRecord(step);
  if (!row) return false;
  const internal = asRecord(row.internal);
  const role = (text(row.role) || text(internal?.role)).toLowerCase();
  if (role === "suppressor") return true;
  const key = text(row.key);
  const settings = asRecord(sequence?.settings);
  const triggers = asRecord(settings?.signal_chain)?.triggers;
  if (!key || !Array.isArray(triggers)) return false;
  return triggers.some((item) => {
    const trigger = asRecord(item);
    return text(trigger?.step_key) === key && text(trigger?.role).toLowerCase() === "suppressor";
  });
}

/** Plain British English for a step that rules a company out. */
export function exclusionLabel(label: string): string {
  const raw = label.trim().replace(/\.+$/, "");
  if (/^leaves out\b/i.test(raw)) return raw.charAt(0).toUpperCase() + raw.slice(1);
  if (/^leave out\b/i.test(raw)) {
    const rest = raw.replace(/^leave out\s+/i, "");
    if (!rest) return "Leaves out";
    return `Leaves out ${rest.charAt(0).toLowerCase()}${rest.slice(1)}`;
  }
  let body = raw;
  if (/^company in /i.test(body)) body = `companies in ${body.slice("company in ".length)}`;
  else if (/^dissolved$/i.test(body)) body = "dissolved companies";
  else body = body.charAt(0).toLowerCase() + body.slice(1);
  return `Leaves out ${body}`;
}

export function isExclusionLabel(label: string): boolean {
  return /^leaves out\b/i.test(label.trim());
}

export function splitDraftSteps(steps: string[]): { targets: string[]; exclusions: string[] } {
  const targets: string[] = [];
  const exclusions: string[] = [];
  for (const step of steps) {
    if (isExclusionLabel(step)) exclusions.push(step);
    else targets.push(step);
  }
  return { targets, exclusions };
}

/** The client-visible draft. Internal fields are dropped. An empty payload is not shown. */
export function visibleDraft(input: unknown): { draft: ScoutDraft | null; error: string | null } {
  const root = asRecord(input);
  const fromList = Array.isArray(root?.sequences) ? asRecord(root.sequences[0]) : null;
  const sequence = fromList ?? asRecord(root?.sequence) ?? root;
  if (!sequence) return { draft: null, error: "The draft needs a name, an audience, or a step." };
  const name = (text(sequence.client_label) || text(sequence.name)).slice(0, 200);
  const audience = (text(sequence.audience_summary) || text(sequence.audience)).slice(0, 800);
  const steps = (Array.isArray(sequence.steps) ? sequence.steps : [])
    .map((step) => {
      const label = clientVisibleStep(step).trim();
      if (!label) return "";
      return stepIsSuppressor(step, sequence) ? exclusionLabel(label) : label;
    })
    .filter((step) => step && !clientSurfaceLeak(step))
    .slice(0, 40);
  const choices = draftChoiceLines(sequence.settings).filter((line) => !clientSurfaceLeak(line)).slice(0, 4);
  if (!name && !audience && steps.length === 0) {
    return { draft: null, error: "The draft needs a name, an audience, or a step." };
  }
  return { draft: { name, audience, steps, ...(choices.length ? { choices } : {}) }, error: null };
}

export function parseStoredDraft(value: unknown): ScoutDraft | null {
  const row = asRecord(value);
  if (!row) return null;
  const name = text(row.name).slice(0, 200);
  const audience = text(row.audience).slice(0, 800);
  const steps = Array.isArray(row.steps)
    ? row.steps.flatMap((step) => (typeof step === "string" && step.trim() ? [step.trim().slice(0, 300)] : [])).slice(0, 40)
    : [];
  const choices = Array.isArray(row.choices)
    ? row.choices.flatMap((step) => (typeof step === "string" && step.trim() && !clientSurfaceLeak(step) ? [step.trim().slice(0, 300)] : [])).slice(0, 4)
    : [];
  if (!name && !audience && steps.length === 0) return null;
  return { name, audience, steps, ...(choices.length ? { choices } : {}) };
}

const DRAFT_FENCE = /```scoutdraft\s*([\s\S]*?)```/gi;

export function appendDraftFence(reply: string, draft: ScoutDraft | null): string {
  const text = reply.trim();
  if (!draft) return text;
  return `${text}\n\n\`\`\`scoutdraft\n${JSON.stringify(draft)}\n\`\`\``.trim();
}

/** The words the client reads, plus the latest draft fence in this message. */
export function splitStoredDraft(text: string): { reply: string; draft: ScoutDraft | null } {
  let draft: ScoutDraft | null = null;
  const reply = text.replace(DRAFT_FENCE, (_match, json: string) => {
    try {
      const parsed = parseStoredDraft(JSON.parse(json));
      if (parsed) draft = parsed;
    } catch {
      draft = draft;
    }
    return "";
  }).replace(/\n{3,}/g, "\n\n").trim();
  return { reply, draft };
}

export function latestStoredDraft(messages: Array<{ content?: string }>): ScoutDraft | null {
  let draft: ScoutDraft | null = null;
  for (const message of messages) {
    const split = splitStoredDraft(message.content || "");
    if (split.draft) draft = split.draft;
  }
  return draft;
}
