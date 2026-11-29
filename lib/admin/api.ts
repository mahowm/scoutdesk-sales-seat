/**
 * Staff admin console data access.
 *
 * TODO(0053): each function below is a stub. When the engine contract arrives,
 * implement it with supabase.schema("sales").rpc(<name from the contract>, args).
 * That call POSTs. The session must already be aal2. If a function takes
 * p_act_as_session, it is the last argument. Do not invent RPC names here,
 * and do not call a function that the contract has not named.
 *
 * Stubs return no rows and comingSoon, so the screens stay empty rather than
 * showing made-up leads, users, or spend.
 */

export type ComingSoon<T> = {
  rows: T[];
  comingSoon: true;
};

export type AdminLeadFilters = {
  clientId: string | null;
  branchId: string | null;
  stage: string | null;
  status: string | null;
  from: string | null;
  to: string | null;
  search: string | null;
};

export type AdminLeadRow = {
  publishedLeadId: string;
  companyName: string;
  clientName: string;
  branchName: string | null;
  stage: string;
  status: string;
  updatedAt: string;
};

export type ReviewQueueRow = {
  publishedLeadId: string;
  companyName: string;
  clientName: string;
  submittedAt: string;
  waitingOn: string;
};

export type AdminClientRow = {
  clientId: string;
  name: string;
  branchCount: number;
  userCount: number;
  status: string;
};

export type AdminBranchRow = {
  branchId: string;
  name: string;
  region: string | null;
  userCount: number;
};

export type AdminClientDetail = {
  client: { clientId: string; name: string | null } | null;
  branches: ComingSoon<AdminBranchRow>;
};

export type StaffUserRow = {
  userId: string;
  name: string;
  email: string;
  role: string;
  mfa: string;
};

export type ClientUserRow = {
  userId: string;
  name: string;
  email: string;
  clientName: string;
  branchName: string | null;
  role: string;
};

export type PendingInviteRow = {
  inviteId: string;
  email: string;
  clientName: string;
  invitedAt: string;
  expiresAt: string | null;
};

export type PipelineStageRow = {
  stageId: string;
  name: string;
  position: number;
  terminal: boolean;
  leadCount: number;
};

export type SequenceRow = {
  sequenceId: string;
  name: string;
  stepCount: number;
  status: string;
};

export type ScoutConnectionRow = {
  scoutId: string;
  name: string;
  status: string;
  lastRunAt: string | null;
};

export type ProviderConnectionRow = {
  providerId: string;
  name: string;
  status: string;
  lastSuccessAt: string | null;
};

export type JobRow = {
  jobId: string;
  name: string;
  providerName: string;
  status: string;
  startedAt: string | null;
};

export type SpendFilters = {
  providerId: string | null;
  clientId: string | null;
  leadId: string | null;
};

export type SpendRow = {
  providerName: string;
  clientName: string;
  leadLabel: string | null;
  credits: number;
  amountGbp: number;
  period: string;
};

export type CapRow = {
  capId: string;
  name: string;
  scope: string;
  limit: string;
  used: string;
};

export type ActAsUserOption = {
  userId: string;
  name: string;
  email: string;
  clientName: string;
  branchName: string | null;
};

export type DashboardSummary = {
  comingSoon: true;
};

function empty<T>(): ComingSoon<T> {
  return { rows: [], comingSoon: true };
}

export function dashboardSummary(): Promise<DashboardSummary> {
  // TODO(0053): wire the contract's dashboard read.
  return Promise.resolve({ comingSoon: true });
}

export function listAdminLeads(_filters: AdminLeadFilters): Promise<ComingSoon<AdminLeadRow>> {
  // TODO(0053): wire the contract's all-leads read. Pass the filter fields it defines.
  return Promise.resolve(empty());
}

export function listReviewQueue(): Promise<ComingSoon<ReviewQueueRow>> {
  // TODO(0053): wire the contract's sign-off queue read.
  return Promise.resolve(empty());
}

export function listAdminClients(): Promise<ComingSoon<AdminClientRow>> {
  // TODO(0053): wire the contract's client list.
  return Promise.resolve(empty());
}

export function getAdminClient(clientId: string): Promise<AdminClientDetail> {
  // TODO(0053): wire the contract's client detail, including its branches.
  return Promise.resolve({
    client: { clientId, name: null },
    branches: empty(),
  });
}

export function listStaffUsers(): Promise<ComingSoon<StaffUserRow>> {
  // TODO(0053): wire the contract's staff directory.
  return Promise.resolve(empty());
}

export function listClientUsers(): Promise<ComingSoon<ClientUserRow>> {
  // TODO(0053): wire the contract's client-user directory.
  return Promise.resolve(empty());
}

export function listPendingInvites(): Promise<ComingSoon<PendingInviteRow>> {
  // TODO(0053): wire the contract's pending-invite list.
  return Promise.resolve(empty());
}

export function listPipelineStages(): Promise<ComingSoon<PipelineStageRow>> {
  // TODO(0053): wire the contract's pipeline-stage list.
  return Promise.resolve(empty());
}

export function listSequences(): Promise<ComingSoon<SequenceRow>> {
  // TODO(0053): wire the contract's sequence list.
  return Promise.resolve(empty());
}

export function listScouts(): Promise<ComingSoon<ScoutConnectionRow>> {
  // TODO(0053): wire the contract's scout connections.
  return Promise.resolve(empty());
}

export function listProviders(): Promise<ComingSoon<ProviderConnectionRow>> {
  // TODO(0053): wire the contract's provider connections.
  return Promise.resolve(empty());
}

export function listJobs(): Promise<ComingSoon<JobRow>> {
  // TODO(0053): wire the contract's jobs list.
  return Promise.resolve(empty());
}

export function listSpend(_filters: SpendFilters): Promise<ComingSoon<SpendRow>> {
  // TODO(0053): wire the contract's spend read (credits and GBP by provider, client, and lead).
  return Promise.resolve(empty());
}

export function listCaps(): Promise<ComingSoon<CapRow>> {
  // TODO(0053): wire the contract's cap settings.
  return Promise.resolve(empty());
}

export function listActAsUsers(_search: string): Promise<ComingSoon<ActAsUserOption>> {
  // TODO(0053): wire the contract's user search for the act-as picker (name, email, client, branch).
  return Promise.resolve(empty());
}
