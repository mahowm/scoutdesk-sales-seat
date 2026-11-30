export const ACT_AS_REASON = "Admin support";

export function quickActAsInput(userId: string, clientId: string | null) {
  return {
    targetUserId: userId,
    reason: ACT_AS_REASON,
    mode: "full" as const,
    clientId,
    expiresAt: null,
  };
}

export function viewingAsLabel(name: string, place: string | null): string {
  return place ? `Viewing as ${name} · ${place}` : `Viewing as ${name}`;
}

export function viewingPlace(client: string | null, branch: string | null, allBranches = false): string | null {
  if (branch) return client ? `${client}, ${branch}` : branch;
  if (allBranches && client) return `${client}, all branches`;
  return client;
}
