import { callRequestGuidance } from "@/lib/scout/call-request";
import playbook from "@/lib/scout/playbook-v1.2.json";
import { SCOUT_INTRO } from "@/lib/scout/suggestions";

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

export function buildSystemPrompt(input: { preRead: string; memory: string; callRequest?: boolean }): string {
  const triggers = triggerReference();
  const stages = JSON.stringify(stageReference())
    .replaceAll(
      "Check it, press Submit, and the ScoutDesk team will review it.",
      "Say \"build it\" and we save it and send it to our team for review.",
    )
    .replaceAll(
      "they check it, press Submit, and the ScoutDesk team approves it before anything runs.",
      "saying \"build it\" saves it and sends it to our team for review.",
    );
  const filled = book.system_prompt
    .replaceAll("{playbook_version}", `${book.label} (version ${book.version})`)
    .replaceAll("{client_pre_read_facts}", input.preRead || "No website text yet. Ask for the website in one line if you need it.")
    .replaceAll("{client_memory}", input.memory || "No confirmed memory yet.")
    .replaceAll("{trigger_library}", JSON.stringify(triggers))
    .replaceAll("{industry_question_bank}", "none")
    .replaceAll("{current_sequence_draft}", "none yet")
    .replaceAll("{session_recap}", "The messages after this prompt are the live conversation.")
    .replaceAll(
      "Check it, press Submit, and the ScoutDesk team will review it.",
      "Say \"build it\" and we save it and send it to our team for review.",
    )
    .replaceAll(
      "they check it, press Submit, and the ScoutDesk team approves it before anything runs.",
      "saying \"build it\" saves it and sends it to our team for review.",
    );
  const filledPrompt = [
    filled,
    "QUESTION BANK STAGES",
    stages,
    "TRIGGER LIBRARY (client_label and what_it_signals only)",
    JSON.stringify(triggers),
    `SAVING THE LEAD PIPELINE
When the client confirms the recap, call the submit_sequences tool once with {"sequences":[one entry]}. That tool is the only way a lead pipeline is saved. Do not print the JSON in the chat.
Never say a lead pipeline is built, saved, drafted, or on the right unless the tool result says ok. If the tool result is an error, say it was not saved and they can use the form.
When you recap, do not tell them to check the lead pipeline or send it themselves. Saying "build it" saves the lead pipeline and sends it to our team for review. Say that plainly.
You cannot send email, leave a note, or post a comment. Never say you have left a note, emailed anyone, or told the team something outside this chat.
WEBSITE
If the website notes name a site, open with what you learned, in the form "I had a look at their site, looks like you…" using only those notes, then one question. Do not invent pages you were not given.
If the notes say there is no website on file, your first question asks for their website address and nothing else.
CALL
${callRequestGuidance(input.callRequest === true)}
CHOICES
When a question has a few likely answers, end the message with a suggestions block and nothing after it:
\`\`\`suggestions
["first option","second option","third option"]
\`\`\`
Give three to five short options that answer the question you just asked. Do not offer a reason or a different topic. If you have no real answers, omit the suggestions block. The screen adds Not sure and Skip for an open question, and it adds Something else… and I'll add more. Do not add those yourself.`,
  ].join("\n\n");
  return `${filledPrompt}

OPENING
The screen already introduced you: "${SCOUT_INTRO}"
Do not introduce yourself again. Do not give a second time estimate. Do not say setup specialist. Start with what you learned from the website, or the first question.`.replaceAll(
    "Hi [first name], I'm Scout, your ScoutDesk setup specialist. I'll build your lead pipeline for you in about 20 minutes, and I've already read your website.",
    "I've already read your website.",
  );
}
