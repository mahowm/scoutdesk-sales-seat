import type { SupabaseClient } from "@supabase/supabase-js";

/** Names live here so the backend contract can move without a UI rewrite. */
export const CLIENT_ADMIN_RPC = {
  createClientAndUser: "admin_create_client_and_user",
  createClient: "admin_create_client",
  createBranch: "admin_create_branch",
  clientReadiness: "admin_client_readiness",
} as const;

export const NEW_CLIENT = "new";
export const NEW_CLIENTS_LATER = "New clients arrive shortly";
export const CLIENT_CREATED_PAUSED = "Client created (paused)";
export const ACCESS_GRANTED = "Access granted";
export const NOT_PRODUCING_LEADS = "Not producing leads yet";

export type NewClientFields = {
  company: string;
  website?: string;
  branchName: string;
  postcode?: string;
  note?: string;
};

export type NewClientUserInput = NewClientFields & {
  email: string;
  role: string;
  displayName?: string;
  allBranches: boolean;
};

type RpcError = { code?: string | null; message?: string | null };
type RpcResult = { data: unknown; error: RpcError | null };

export function isMissingClientRpc(error: RpcError | null | undefined): boolean {
  const code = error?.code ?? "";
  const message = error?.message ?? "";
  if (code === "PGRST202" || code === "42883") return true;
  return /could not find the function|schema cache|function .+ does not exist/i.test(message);
}

/** A client admin or approver covers every branch unless the form says otherwise. */
export function roleGrantsAllBranches(role: string): boolean {
  return role === "admin" || role === "approver";
}

export function newClientFieldError(input: { company: string; branchName: string; postcode?: string }): string | null {
  if (!input.company.trim()) return "Company name is required.";
  if (!input.branchName.trim()) return "First branch name is required.";
  if (!input.postcode?.trim()) return "Branch postcode is required.";
  return null;
}

export function clientWriteError(error: RpcError | null | undefined, fallback = "The client was not created."): string {
  const code = error?.code ?? "";
  const message = error?.message?.trim() ?? "";
  if (code === "23505") {
    if (/email|linked/i.test(message)) return "That email is already linked";
    if (/branch/i.test(message)) return "This client already has a branch with that name";
    return "A client with that name already exists";
  }
  if (code === "22023") return message || fallback;
  if (code === "42501") return "You need to be a staff admin with MFA";
  return message || fallback;
}

export function createClientArgs(input: NewClientFields): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_name: input.company.trim(),
    p_first_branch_name: input.branchName.trim(),
  };
  if (input.website?.trim()) args.p_website = input.website.trim();
  if (input.postcode?.trim()) args.p_first_branch_postcode = input.postcode.trim();
  if (input.note?.trim()) args.p_note = input.note.trim();
  return args;
}

/** One transaction: client, first branch, and the pre-registered user. */
export function createClientAndUserArgs(input: NewClientUserInput): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_name: input.company.trim(),
    p_email: input.email.trim(),
    p_role: input.role || "admin",
    p_first_branch_name: input.branchName.trim(),
    p_all_branches: input.allBranches,
  };
  if (input.displayName?.trim()) args.p_display_name = input.displayName.trim();
  if (input.website?.trim()) args.p_website = input.website.trim();
  if (input.postcode?.trim()) args.p_first_branch_postcode = input.postcode.trim();
  if (input.note?.trim()) args.p_user_note = input.note.trim();
  return args;
}

/** Lat and lng stay unset. The engine geocodes the postcode. */
export function createBranchArgs(input: { clientId: string; name: string; postcode?: string; note?: string }): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_client_id: input.clientId,
    p_name: input.name.trim(),
  };
  if (input.postcode?.trim()) args.p_postcode = input.postcode.trim();
  if (input.note?.trim()) args.p_note = input.note.trim();
  return args;
}

function asRecord(data: unknown): Record<string, unknown> | null {
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  return data as Record<string, unknown>;
}

export function createdClientIds(data: unknown): { clientId: string; branchId: string | null } | null {
  const row = asRecord(data);
  if (!row) return null;
  const clientId = typeof row.client_id === "string" ? row.client_id : "";
  const branchId = typeof row.branch_id === "string" && row.branch_id ? row.branch_id : null;
  if (!clientId) return null;
  return { clientId, branchId };
}

export type AccessNotice = { state: "granted" | "queued" | "failed"; message: string };

/**
 * Invite columns are absent on a database without 0063, and 0065 then returns them null
 * (or invite_sent false with no status). Say access was granted and do not claim an email.
 */
export function accessNotice(result: unknown, email: string): AccessNotice {
  const row = asRecord(result);
  const sent = row?.invite_sent;
  const status = typeof row?.invite_status === "string" && row.invite_status.trim() ? row.invite_status.trim() : null;
  const known = sent === true || sent === false || status != null;
  if (!known) return { state: "granted", message: ACCESS_GRANTED };
  if (status === "failed") return { state: "failed", message: "Invite failed" };
  if (sent === true) return { state: "queued", message: `Invite queued for ${email.trim()}` };
  if (sent === false && status && status !== "not_needed") return { state: "failed", message: "Invite failed" };
  return { state: "granted", message: ACCESS_GRANTED };
}

export type ClientReadiness = {
  engineLive: boolean;
  readyToActivate: boolean;
  blockers: string[];
  warnings: string[];
};

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

export function parseReadiness(data: unknown): ClientReadiness | null {
  const row = asRecord(data);
  if (!row) return null;
  if (typeof row.engine_live !== "boolean" && !Array.isArray(row.blockers)) return null;
  return {
    engineLive: row.engine_live === true,
    readyToActivate: row.ready_to_activate === true,
    blockers: stringList(row.blockers),
    warnings: stringList(row.warnings),
  };
}

/** Turn an engine blocker into a sentence a staff admin can act on. */
export function plainBlocker(text: string): string {
  const value = text.trim();
  if (/^targeting:/i.test(value)) return "No products or contract types are set, so no leads are matched.";
  if (/^branches:\s*no\b/i.test(value)) return "No branch has been added.";
  if (/^branches:/i.test(value)) return "A branch does not have a map location yet.";
  if (/^messaging code:/i.test(value)) return "Outreach wording still expects Dawsongroup, so drafts for this client would fail review.";
  if (/^providers:/i.test(value)) return "No phone and email lookup account is connected for this client.";
  if (/^competitor group:/i.test(value)) return "This client is not in a competitor group.";
  if (/^users:/i.test(value)) return "No one at this client has signed in yet.";
  if (/^BDM profiles:/i.test(value)) return "A user is missing a name, job title, or phone.";
  if (/^monthly_lead_target/i.test(value)) return "No monthly lead target is set.";
  if (/^status is /i.test(value)) return "This client is paused, so the engine skips it until it is set to active.";
  return value.replace(/\bcore\.[a-z0-9_.]+\b/gi, "").replace(/\s{2,}/g, " ").trim();
}

export function readinessLines(readiness: ClientReadiness): string[] {
  const lines = readiness.blockers.map(plainBlocker);
  if (!readiness.engineLive && lines.length === 0) lines.push("This client is paused.");
  return lines;
}

export type RegisterNewClientResult =
  | { status: "unavailable" }
  | { status: "done"; result: unknown; clientId?: string; branchId?: string | null }
  | { status: "created"; clientId: string; branchId: string | null; error: string };

export async function registerNewClientUser(
  rpc: (name: string, args: Record<string, unknown>) => Promise<RpcResult>,
  input: NewClientUserInput,
  preregisterArgs: (ids: { clientId: string; branchId: string | null }) => Record<string, unknown>,
): Promise<RegisterNewClientResult> {
  const combined = await rpc(CLIENT_ADMIN_RPC.createClientAndUser, createClientAndUserArgs(input));
  if (!combined.error) {
    const ids = createdClientIds(combined.data);
    return { status: "done", result: combined.data, clientId: ids?.clientId, branchId: ids?.branchId ?? null };
  }
  if (!isMissingClientRpc(combined.error)) throw new Error(clientWriteError(combined.error));

  const created = await rpc(CLIENT_ADMIN_RPC.createClient, createClientArgs(input));
  if (created.error) {
    if (isMissingClientRpc(created.error)) return { status: "unavailable" };
    throw new Error(clientWriteError(created.error));
  }
  const ids = createdClientIds(created.data);
  if (!ids) throw new Error("The client was created, but its id was not returned.");
  const registered = await rpc("admin_preregister_user", preregisterArgs(ids));
  if (registered.error) return { status: "created", ...ids, error: clientWriteError(registered.error, "The user was not pre-registered.") };
  return { status: "done", result: registered.data, ...ids };
}

async function callRpc(supabase: SupabaseClient, name: string, args: Record<string, unknown>): Promise<RpcResult> {
  const { data, error } = await supabase.schema("sales").rpc(name, args);
  if (!error) return { data, error: null };
  return { data: null, error: { code: error.code, message: error.message } };
}

export function createClient(supabase: SupabaseClient, input: NewClientFields) {
  return callRpc(supabase, CLIENT_ADMIN_RPC.createClient, createClientArgs(input)).then((result) => {
    if (result.error) {
      if (isMissingClientRpc(result.error)) return { available: false as const };
      throw new Error(clientWriteError(result.error));
    }
    const ids = createdClientIds(result.data);
    if (!ids) throw new Error("The client was created, but its id was not returned.");
    return { available: true as const, ...ids, readiness: parseReadiness(asRecord(result.data)?.readiness) };
  });
}

export function createBranch(supabase: SupabaseClient, input: { clientId: string; name: string; postcode?: string; note?: string }) {
  return callRpc(supabase, CLIENT_ADMIN_RPC.createBranch, createBranchArgs(input)).then((result) => {
    if (result.error) {
      if (isMissingClientRpc(result.error)) return { available: false as const };
      throw new Error(clientWriteError(result.error, "The branch was not created."));
    }
    return { available: true as const, data: result.data };
  });
}

export function loadClientReadiness(supabase: SupabaseClient, clientId: string) {
  return callRpc(supabase, CLIENT_ADMIN_RPC.clientReadiness, { p_client_id: clientId }).then((result) => {
    if (result.error) return null;
    return parseReadiness(result.data);
  });
}
