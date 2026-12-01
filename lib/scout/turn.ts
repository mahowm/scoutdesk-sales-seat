import type { SupabaseClient } from "@supabase/supabase-js";
import sampleHandoff from "@/lib/scout/__fixtures__/qualintro-roof-owners.json";
import { clientStepLabels, extractHandoff, handoffPayloads, type HandoffSequence } from "@/lib/scout/handoff";
import { scoutHttpError } from "@/lib/scout/http";
import { completeScout, readScoutLlm } from "@/lib/scout/llm";
import { messageTooLong, scoutLimits, sharedLimiter, trimHistory, type ScoutMessage } from "@/lib/scout/limiter";
import { buildSystemPrompt } from "@/lib/scout/prompt";
import { stripForClient, stripHidden } from "@/lib/scout/redact";
import { readPublicWebsite } from "@/lib/scout/website";

const CONFIRMATION = "Your sequence is with our team for a final check.";
const OPENING = "The client opened Talk to Scout from their Sequences page. Start at stage 1. One question.";

export type ScoutTurnResult = {
  status: number;
  body: {
    error?: string;
    manual?: boolean;
    reply?: string;
    handoff?: boolean;
    sequences?: Array<{ ref: string; label: string; steps: string[] }>;
  };
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function cleanMessages(value: unknown): ScoutMessage[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const row = asRecord(item);
    const role = row?.role === "assistant" ? "assistant" : row?.role === "user" ? "user" : null;
    const content = typeof row?.content === "string" ? row.content : "";
    return role && content.trim() ? [{ role, content }] : [];
  });
}

function websiteFrom(context: unknown, latestUser: string): string {
  const client = asRecord(asRecord(context)?.client);
  const recorded = typeof client?.website === "string" ? client.website.trim() : "";
  if (recorded) return recorded.startsWith("http") ? recorded : `https://${recorded}`;
  const mentioned = latestUser.match(/https?:\/\/[^\s)]+/i);
  return mentioned ? mentioned[0].replace(/[.,]$/, "") : "";
}

function stubReply(messages: ScoutMessage[]): string {
  const last = [...messages].reverse().find((item) => item.role === "user")?.content || "";
  if (/warehouse|factor|roof|own the building|build it|go ahead/i.test(last)) {
    return `Here is the draft.\n\n\`\`\`json\n${JSON.stringify(sampleHandoff)}\n\`\`\``;
  }
  return "Who is your ideal client?";
}

async function saveHandoff(
  supabase: SupabaseClient,
  clientId: string,
  actAs: string | null,
  sequences: HandoffSequence[],
): Promise<{ saved: Array<{ ref: string; label: string; steps: string[] }>; submitted: boolean }> {
  const saved: Array<{ ref: string; label: string; steps: string[] }> = [];
  let submitted = true;
  for (const payload of handoffPayloads(sequences)) {
    const created = await supabase.schema("sales").rpc("scout_create_sequence", {
      p_client_id: clientId,
      p_handoff: payload,
      p_act_as_session: actAs,
    });
    if (created.error) throw new Error(created.error.message);
    const row = asRecord(created.data);
    const ref = typeof row?.ref === "string" ? row.ref : "";
    const versionId = typeof row?.version_id === "string" ? row.version_id : "";
    const entry = payload.sequences[0];
    const label = typeof entry?.client_label === "string" ? entry.client_label : typeof entry?.name === "string" ? entry.name : "Sequence";
    saved.push({ ref, label, steps: clientStepLabels(entry) });
    if (!versionId) {
      submitted = false;
      continue;
    }
    const sent = await supabase.schema("sales").rpc("submit_sequence_for_approval", {
      p_version_id: versionId,
      p_note: "Sent from the Scout chat.",
      p_act_as_session: actAs,
    });
    if (sent.error) submitted = false;
  }
  return { saved, submitted };
}

export async function runScoutTurn(input: {
  supabase: SupabaseClient;
  userId: string;
  body: unknown;
  env?: Record<string, string | undefined>;
}): Promise<ScoutTurnResult> {
  const limits = scoutLimits(input.env);
  const llm = readScoutLlm(input.env);
  if (llm.missing) return scoutHttpError("missing_key");

  const body = asRecord(input.body) ?? {};
  const messages = trimHistory(cleanMessages(body.messages), limits.maxHistory);
  const latestUser = [...messages].reverse().find((item) => item.role === "user");
  if (latestUser && messageTooLong(latestUser.content, limits.maxChars)) return scoutHttpError("too_long");

  const limit = sharedLimiter(limits).take(input.userId);
  if (!limit.ok) return scoutHttpError("rate");

  const actAs = typeof body.actAsSession === "string" && body.actAsSession ? body.actAsSession : null;
  const profileCall = await input.supabase.schema("sales").rpc("get_my_profile", { p_act_as_session: actAs });
  if (profileCall.error) return { status: 403, body: { error: "This sign-in cannot open Scout.", manual: true } };
  const memberships = Array.isArray(asRecord(profileCall.data)?.memberships) ? asRecord(profileCall.data)?.memberships as unknown[] : [];
  const ids = memberships.flatMap((item) => {
    const id = asRecord(item)?.client_id;
    return typeof id === "string" ? [id] : [];
  });
  const requested = typeof body.clientId === "string" ? body.clientId : "";
  const clientId = requested && ids.includes(requested) ? requested : ids[0] || "";
  if (!clientId) return { status: 403, body: { error: "This sign-in is not linked to a client.", manual: true } };

  const contextCall = await input.supabase.schema("sales").rpc("scout_get_context", {
    p_client_id: clientId,
    p_act_as_session: actAs,
  });
  const context = contextCall.error ? null : contextCall.data;
  const site = websiteFrom(context, latestUser?.content || "");
  let preRead = "";
  const firstTurn = !messages.some((item) => item.role === "assistant");
  if (site && (firstTurn || /https?:\/\//i.test(latestUser?.content || ""))) {
    try {
      preRead = await readPublicWebsite(site);
    } catch {
      preRead = "";
    }
  }
  if (!preRead) preRead = "No website text yet. Ask for the website in one line if you need it.";

  const memory = JSON.stringify(stripHidden(context) ?? {}).slice(0, 8000);
  const system = buildSystemPrompt({ preRead, memory });
  const modelMessages = messages.length > 0 ? messages : [{ role: "user" as const, content: OPENING }];

  let completion = "";
  try {
    completion = llm.stub
      ? stubReply(modelMessages)
      : await completeScout({
        provider: llm.provider,
        apiKey: llm.apiKey,
        model: llm.model,
        system,
        messages: modelMessages,
        effort: llm.effort,
      });
  } catch {
    return { status: 502, body: { error: "Scout could not reply just now. You can fill in the form instead.", manual: true } };
  }

  const extracted = extractHandoff(completion);
  const visible = stripForClient(extracted.visible);
  if (extracted.sequences.length === 0) {
    return { status: 200, body: { reply: visible || "Who is your ideal client?", handoff: false, manual: false } };
  }

  try {
    const saved = await saveHandoff(input.supabase, clientId, actAs, extracted.sequences);
    const reply = [visible, saved.submitted ? CONFIRMATION : "The draft is saved. Open it and press Submit when you are ready."].filter(Boolean).join("\n\n");
    return {
      status: 200,
      body: {
        reply,
        handoff: saved.submitted,
        manual: false,
        sequences: saved.saved,
      },
    };
  } catch {
    return {
      status: 200,
      body: {
        reply: `${visible}\n\nScout could not save that sequence. You can fill in the form instead.`.trim(),
        handoff: false,
        manual: true,
      },
    };
  }
}
