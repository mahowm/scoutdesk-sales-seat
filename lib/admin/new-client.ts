import type { SupabaseClient } from "@supabase/supabase-js";

/** Names live here so the backend contract can move without a UI rewrite. */
export const CLIENT_ADMIN_RPC = {
  createClientAndUser: "admin_create_client_and_user",
  createClient: "admin_create_client",
  createBranch: "admin_create_branch",
} as const;

export const NEW_CLIENT = "new";
export const NEW_CLIENTS_LATER = "New clients arrive shortly";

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

export function newClientFieldError(input: { company: string; branchName: string }): string | null {
  if (!input.company.trim()) return "Company name is required.";
  if (!input.branchName.trim()) return "First branch name is required.";
  return null;
}

export function createClientArgs(input: NewClientFields): Record<string, unknown> {
  const name = input.company.trim();
  const args: Record<string, unknown> = {
    p_name: name,
    p_trading_name: name,
    p_first_branch_name: input.branchName.trim(),
  };
  if (input.website?.trim()) args.p_website = input.website.trim();
  if (input.postcode?.trim()) args.p_first_branch_postcode = input.postcode.trim();
  if (input.note?.trim()) args.p_note = input.note.trim();
  return args;
}

export function createClientAndUserArgs(input: NewClientUserInput): Record<string, unknown> {
  const args: Record<string, unknown> = {
    ...createClientArgs(input),
    p_email: input.email.trim(),
    p_kind: "client",
    p_role: input.role,
    p_all_branches: input.allBranches,
  };
  if (input.displayName?.trim()) args.p_display_name = input.displayName.trim();
  return args;
}

export function createBranchArgs(input: { clientId: string; name: string; postcode?: string; note?: string }): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_client_id: input.clientId,
    p_name: input.name.trim(),
  };
  if (input.postcode?.trim()) args.p_postcode = input.postcode.trim();
  if (input.note?.trim()) args.p_note = input.note.trim();
  return args;
}

export function createdClientIds(data: unknown): { clientId: string; branchId: string } | null {
  if (!data || typeof data !== "object") return null;
  const row = data as Record<string, unknown>;
  const clientId = typeof row.client_id === "string" ? row.client_id : "";
  const branchId = typeof row.branch_id === "string" ? row.branch_id : "";
  if (!clientId || !branchId) return null;
  return { clientId, branchId };
}

export type RegisterNewClientResult =
  | { status: "unavailable" }
  | { status: "done"; result: unknown; clientId?: string; branchId?: string }
  | { status: "created"; clientId: string; branchId: string; error: string };

export async function registerNewClientUser(
  rpc: (name: string, args: Record<string, unknown>) => Promise<RpcResult>,
  input: NewClientUserInput,
  preregisterArgs: (ids: { clientId: string; branchId: string }) => Record<string, unknown>,
): Promise<RegisterNewClientResult> {
  const combined = await rpc(CLIENT_ADMIN_RPC.createClientAndUser, createClientAndUserArgs(input));
  if (!combined.error) {
    const ids = createdClientIds(combined.data);
    return { status: "done", result: combined.data, clientId: ids?.clientId, branchId: ids?.branchId };
  }
  if (!isMissingClientRpc(combined.error)) throw new Error(combined.error.message || "The client was not created.");

  const created = await rpc(CLIENT_ADMIN_RPC.createClient, createClientArgs(input));
  if (created.error) {
    if (isMissingClientRpc(created.error)) return { status: "unavailable" };
    throw new Error(created.error.message || "The client was not created.");
  }
  const ids = createdClientIds(created.data);
  if (!ids) throw new Error("The client was created, but its ids were not returned.");
  const registered = await rpc("admin_preregister_user", preregisterArgs(ids));
  if (registered.error) return { status: "created", ...ids, error: registered.error.message || "The user was not pre-registered." };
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
      throw new Error(result.error.message || "The client was not created.");
    }
    const ids = createdClientIds(result.data);
    if (!ids) throw new Error("The client was created, but its ids were not returned.");
    return { available: true as const, ...ids };
  });
}

export function createBranch(supabase: SupabaseClient, input: { clientId: string; name: string; postcode?: string; note?: string }) {
  return callRpc(supabase, CLIENT_ADMIN_RPC.createBranch, createBranchArgs(input)).then((result) => {
    if (result.error) {
      if (isMissingClientRpc(result.error)) return { available: false as const };
      throw new Error(result.error.message || "The branch was not created.");
    }
    return { available: true as const, data: result.data };
  });
}
