export const STAFF_ROLES = ["admin", "operator", "qa"] as const;
export const CLIENT_ROLES = ["admin", "member", "approver"] as const;

export type UserKind = "staff" | "client";

export function rolesForKind(kind: UserKind): readonly string[] {
  return kind === "staff" ? STAFF_ROLES : CLIENT_ROLES;
}

export function defaultRole(kind: UserKind): string {
  return kind === "staff" ? "admin" : "member";
}

export function roleForKind(kind: UserKind, current: string): string {
  return rolesForKind(kind).includes(current) ? current : defaultRole(kind);
}

export function roleLabel(role: string): string {
  if (role === "qa") return "QA";
  return role.charAt(0).toUpperCase() + role.slice(1);
}

export type NamedId = { id: string; name: string };

export function clientChoices(rows: Record<string, unknown>[]): NamedId[] {
  const choices: NamedId[] = [];
  for (const row of rows) {
    const id = typeof row.client_id === "string" ? row.client_id : "";
    if (!id) continue;
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : typeof row.slug === "string" && row.slug.trim() ? row.slug.trim() : "Unnamed client";
    choices.push({ id, name });
  }
  return choices.sort((a, b) => a.name.localeCompare(b.name));
}

export function branchChoices(client: Record<string, unknown> | null): NamedId[] {
  const rows = Array.isArray(client?.branches) ? client.branches : [];
  const choices: NamedId[] = [];
  for (const item of rows) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    const id = typeof row.branch_id === "string" ? row.branch_id : "";
    if (!id) continue;
    const name = typeof row.name === "string" && row.name.trim() ? row.name.trim() : "Unnamed branch";
    choices.push({ id, name });
  }
  return choices.sort((a, b) => a.name.localeCompare(b.name));
}

export function preregisterFormError(input: {
  email: string;
  kind: UserKind;
  role: string;
  clientId: string;
  branchId: string;
  allBranches: boolean;
  creatingClient?: boolean;
  companyName?: string;
  branchName?: string;
  postcode?: string;
}): string | null {
  if (!input.email.trim()) return "Email is required.";
  if (!rolesForKind(input.kind).includes(input.role)) return "Choose a role.";
  if (input.kind === "staff") return null;
  if (input.creatingClient) {
    if (!input.companyName?.trim()) return "Company name is required.";
    if (!input.branchName?.trim()) return "First branch name is required.";
    if (!input.postcode?.trim()) return "Branch postcode is required.";
    return null;
  }
  if (!input.clientId) return "Choose a client.";
  if (!input.allBranches && !input.branchId) return "Choose a branch, or tick all branches.";
  return null;
}

export function preregisterRpcArgs(input: {
  email: string;
  kind: UserKind;
  role: string;
  displayName?: string;
  clientId?: string;
  branchId?: string;
  allBranches?: boolean;
  note?: string;
}): Record<string, unknown> {
  const args: Record<string, unknown> = {
    p_email: input.email.trim(),
    p_kind: input.kind,
    p_role: input.role,
  };
  if (input.displayName?.trim()) args.p_display_name = input.displayName.trim();
  if (input.note?.trim()) args.p_note = input.note.trim();
  if (input.kind === "client") {
    args.p_client_id = input.clientId;
    args.p_all_branches = Boolean(input.allBranches);
    if (!input.allBranches && input.branchId) args.p_branch_id = input.branchId;
  }
  return args;
}
