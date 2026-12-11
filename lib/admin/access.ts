import { BRAND_NAME } from "@/lib/brand";

export type AdminCan = {
  read: boolean;
  signoff: boolean;
  lead_actions: boolean;
  manage_users: boolean;
  settings: boolean;
  publish: boolean;
  approve_sequences?: boolean;
  edit_sequences?: boolean;
  pause_sequences?: boolean;
};

export type AdminMenuItem = {
  href: string;
  label: string;
};

/** The console menu, in contract order. */
export const ADMIN_MENU: AdminMenuItem[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/tasks", label: "Tasks" },
  { href: "/admin/review", label: "Review queue" },
  { href: "/admin/leads", label: "Leads" },
  { href: "/admin/company-checks", label: "Company checks" },
  { href: "/admin/pipeline", label: "Pipeline" },
  { href: "/admin/clients", label: "Clients" },
  { href: "/admin/users", label: "Users" },
  { href: "/admin/spend", label: "Spend" },
  { href: "/admin/connections", label: "Connections" },
  { href: "/admin/lead-pipelines", label: "Lead pipelines" },
  { href: "/admin/connectors", label: "Connector queue" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/audit", label: "Activity" },
  { href: "/admin/bdm-tasks", label: "BDM tasks" },
];

export function normalizeCan(value: unknown): AdminCan {
  const can = value && typeof value === "object" ? (value as Partial<AdminCan>) : {};
  return {
    read: Boolean(can.read),
    signoff: Boolean(can.signoff),
    lead_actions: Boolean(can.lead_actions),
    manage_users: Boolean(can.manage_users),
    settings: Boolean(can.settings),
    publish: Boolean(can.publish),
    approve_sequences: Boolean(can.approve_sequences),
    edit_sequences: Boolean(can.edit_sequences),
    pause_sequences: Boolean(can.pause_sequences),
  };
}

/** Readers see the console. Bots are added for a staff admin when the flag is on. */
export function menuFor(can: AdminCan, role: string, options?: { bots?: boolean }): AdminMenuItem[] {
  if (!can.read) return [];
  const items = [...ADMIN_MENU];
  if (!options?.bots || role !== "admin") return items;
  const next = [...items];
  const clients = next.findIndex((item) => item.href === "/admin/clients");
  next.splice(clients < 0 ? next.length : clients + 1, 0, { href: "/admin/bots", label: "Bots" });
  return next;
}

export function canSignoff(can: AdminCan): boolean {
  return can.signoff;
}

export function canPublish(can: AdminCan): boolean {
  return can.publish;
}

export function canLeadActions(can: AdminCan): boolean {
  return can.lead_actions;
}

export function canManageUsers(can: AdminCan): boolean {
  return can.manage_users;
}

export function canEditSettings(can: AdminCan): boolean {
  return can.settings;
}

export function canEditClient(can: AdminCan): boolean {
  return can.manage_users;
}

export type ConfirmKind = "publish" | "requeue_phones" | "revoke";

/** Who sees a published lead. A missing name stays generic. */
export function publishConfirm(clientName?: string | null): string {
  const name = clientName?.trim();
  if (!name) return "Publishing makes this lead visible to the client's users immediately.";
  return `Publishing makes this lead visible to ${name} users immediately.`;
}

export function actionConfirm(kind: ConfirmKind, clientName?: string | null): string {
  switch (kind) {
    case "publish":
      return publishConfirm(clientName);
    case "requeue_phones":
      return "This spends FullEnrich credits.";
    case "revoke":
      return "Revoke this user's access? Their seat closes immediately. Their login is not deleted.";
  }
}

export function friendlyAdminMessage(code: string | null | undefined, message: string | null | undefined): string {
  const detail = message?.trim() || "The admin call failed.";
  switch (code) {
    case "42501":
      if (/sign-in required/i.test(detail)) return "Sign in to continue.";
      if (/mfa|aal2/i.test(detail)) return "Confirm your authenticator, then try again.";
      if (/opshand staff only/i.test(detail)) return `This console is for ${BRAND_NAME} staff.`;
      if (/needs staff role/i.test(detail)) return `Your role cannot do that. ${detail}`;
      return detail;
    case "22023":
      return detail;
    case "P0002":
      return /not found/i.test(detail) ? detail : `Not found. ${detail}`;
    case "23505":
      return /already/i.test(detail) ? detail : `That record is already linked. ${detail}`;
    case "55000":
      if (/suspended/i.test(detail)) return "This client is suspended. Re-enable sign-up before changing its status.";
      return detail;
    default:
      return detail;
  }
}

export type SettingRule = {
  kind: string | null;
  min_value: number | null;
  max_value: number | null;
  allowed: string[] | null;
  editable?: boolean;
};

export function settingError(rule: SettingRule, value: unknown): string | null {
  if (rule.editable === false) return "This setting is read-only.";
  if (rule.kind === "bool") {
    if (typeof value !== "boolean") return "Choose yes or no.";
    return null;
  }
  if (rule.kind === "int") {
    if (typeof value !== "number" || !Number.isInteger(value)) return "Enter a whole number.";
    if (rule.min_value != null && value < rule.min_value) return `The minimum is ${rule.min_value}.`;
    if (rule.max_value != null && value > rule.max_value) return `The maximum is ${rule.max_value}.`;
    return null;
  }
  if (rule.kind === "enum") {
    const allowed = rule.allowed ?? [];
    if (typeof value !== "string" || !allowed.includes(value)) {
      return allowed.length ? `Choose one of: ${allowed.join(", ")}.` : "That value is not allowed.";
    }
    return null;
  }
  return null;
}

export type AdminPhonePoint = {
  value?: string | null;
  value_withheld?: boolean | null;
  is_switchboard?: boolean | null;
};

/** A withheld phone never contributes its digits. Switchboards are office lines. */
export function adminPhoneDisplay(point: AdminPhonePoint): { label: string; number: string | null } {
  if (point.value_withheld) {
    return {
      label: point.is_switchboard ? "Office switchboard · Withheld" : "Withheld",
      number: null,
    };
  }
  if (point.is_switchboard) {
    return { label: "Office switchboard", number: point.value?.trim() || null };
  }
  return { label: "Direct line", number: point.value?.trim() || null };
}

/** Vault rows are names and present yes/no. Any secret value is dropped. */
export function vaultPresence(row: { name?: string | null; present?: boolean | null; value?: unknown }): {
  name: string;
  present: "Yes" | "No";
} {
  return { name: row.name?.trim() || "Unnamed key", present: row.present ? "Yes" : "No" };
}
