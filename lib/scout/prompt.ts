import playbook from "@/lib/scout/playbook-v1.2.json";

type Stage = {
  kind?: string;
  stage?: number;
  name?: string;
  minutes?: number;
  must_capture?: string;
  questions?: unknown;
  move_on_when?: string;
};

type Trigger = {
  client_label?: string;
  what_it_signals?: string;
};

const book = playbook as {
  label: string;
  version: number;
  system_prompt: string;
  question_bank: Stage[];
  trigger_library: Trigger[];
};

/** Client-facing trigger names only. Staff source fields stay out of this list. */
export function triggerReference(): Array<{ client_label: string; what_it_signals: string }> {
  return book.trigger_library.map((item) => ({
    client_label: item.client_label || "",
    what_it_signals: item.what_it_signals || "",
  }));
}

export function stageReference(): Stage[] {
  return book.question_bank.filter((item) => item.kind === "stage");
}

export function buildSystemPrompt(input: { preRead: string; memory: string }): string {
  const triggers = triggerReference();
  const stages = stageReference();
  const filled = book.system_prompt
    .replaceAll("{playbook_version}", `${book.label} (version ${book.version})`)
    .replaceAll("{client_pre_read_facts}", input.preRead || "No website text yet. Ask for the website in one line if you need it.")
    .replaceAll("{client_memory}", input.memory || "No confirmed memory yet.")
    .replaceAll("{trigger_library}", JSON.stringify(triggers))
    .replaceAll("{industry_question_bank}", "none")
    .replaceAll("{current_sequence_draft}", "none yet")
    .replaceAll("{session_recap}", "The messages after this prompt are the live conversation.");
  return [
    filled,
    "QUESTION BANK STAGES",
    JSON.stringify(stages),
    "TRIGGER LIBRARY (client_label and what_it_signals only)",
    JSON.stringify(triggers),
  ].join("\n\n");
}
