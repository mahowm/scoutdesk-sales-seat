export const USERS_TABS = ["staff", "client", "pending"] as const;

export type UsersTab = (typeof USERS_TABS)[number];

const TYPE_TO_TAB: Record<string, UsersTab> = {
  staff: "staff",
  client: "client",
  client_user: "client",
  pending: "pending",
};

/**
 * Client users unless the address names a tab.
 * `type` wins, then `tab`, then `filter`. An empty or unknown value is not a choice.
 */
export function usersTab(params: { get(name: string): string | null }): UsersTab {
  for (const key of ["type", "tab", "filter"]) {
    const raw = (params.get(key) || "").trim().toLowerCase();
    if (!raw) continue;
    const tab = TYPE_TO_TAB[raw];
    if (tab) return tab;
  }
  return "client";
}
