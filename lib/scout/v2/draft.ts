import { clientSurfaceLeak } from "@/lib/scout/v2/guard";
import { draftChoiceLines } from "@/lib/scout/v2/pipeline-settings";
import { clientVisibleStep } from "@/lib/scout/v2/submit";
import { readsAsExclusion, withSuppressorRole } from "@/lib/scout/v2/suppressor";

export type ScoutDraftStep = {
  label: string;
  role: string | null;
};

export type ScoutDraft = {
  name: string;
  audience: string;
  steps: ScoutDraftStep[];
  choices?: string[];
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** Plain British English for a step that rules a company out. The stored label stays as it was. */
export function exclusionLabel(label: string): string {
  const raw = label.trim().replace(/\.+$/, "");
  if (/^leaves out\b/i.test(raw)) return raw.charAt(0).toUpperCase() + raw.slice(1);
  const lower = raw.toLowerCase();
  if (/\binsolvenc/.test(lower)) return "Leaves out companies in insolvency";
  if (/\bdissolv/.test(lower)) return "Leaves out dissolved companies";
  if (/\bliquidat/.test(lower)) return "Leaves out companies in liquidation";
  if (/\b(?:in|under) administration\b|\badministration order\b/.test(lower)) return "Leaves out companies in administration";
  if (/struck[-\s]?off|strike[-\s]?off/.test(lower)) return "Leaves out struck-off companies";
  if (/winding[-\s]?up|wound up/.test(lower)) return "Leaves out companies being wound up";
  if (/\breceivership\b|\bbankrupt/.test(lower)) return "Leaves out companies in insolvency";
  // A label that already says "Leave out ..." or "Leaves out ..." must not be doubled.
  const bare = raw.replace(/^(?:please\s+)?(?:leaves?|leaving)\s+out\s+/i, "").replace(/^(?:exclude|excludes|excluding|omit|omits|omitting)\s+/i, "");
  const body = bare.charAt(0).toLowerCase() + bare.slice(1);
  return `Leaves out ${body}`;
}

export function draftStepLabel(step: string | ScoutDraftStep): string {
  return typeof step === "string" ? step.trim() : step.label;
}

export function draftStepIsExclusion(step: string | ScoutDraftStep): boolean {
  if (typeof step === "string") return readsAsExclusion(step);
  const role = (step.role || "").trim().toLowerCase();
  if (role === "suppressor") return true;
  if (role) return false;
  return readsAsExclusion(step.label);
}

export function displayDraftStep(step: string | ScoutDraftStep): string {
  const label = draftStepLabel(step);
  return draftStepIsExclusion(step) ? exclusionLabel(label) : label;
}

export function splitDraftSteps(steps: Array<string | ScoutDraftStep>): { targets: string[]; exclusions: string[] } {
  const targets: string[] = [];
  const exclusions: string[] = [];
  for (const step of steps) {
    const shown = displayDraftStep(step);
    if (!shown) continue;
    if (draftStepIsExclusion(step)) exclusions.push(shown);
    else targets.push(shown);
  }
  return { targets, exclusions };
}

function storedStep(step: unknown, sequence: Record<string, unknown> | null): ScoutDraftStep | null {
  if (typeof step === "string") {
    const label = step.trim().slice(0, 300);
    if (!label) return null;
    return { label, role: null };
  }
  const marked = withSuppressorRole(step, sequence);
  const row = asRecord(marked);
  if (!row) return null;
  const label = (clientVisibleStep(marked).trim() || text(row.label)).slice(0, 300);
  if (!label) return null;
  const role = text(row.role);
  return { label, role: role.toLowerCase() === "suppressor" ? "suppressor" : (role || null) };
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
    .flatMap((step) => {
      const stored = storedStep(step, sequence);
      return stored ? [stored] : [];
    })
    .filter((step) => step.label && !clientSurfaceLeak(step.label))
    .slice(0, 40);
  const choices = draftChoiceLines(sequence.settings).filter((line) => !clientSurfaceLeak(line)).slice(0, 6);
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
    ? row.steps.flatMap((step) => {
      const stored = storedStep(step, null);
      return stored ? [stored] : [];
    }).slice(0, 40)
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
