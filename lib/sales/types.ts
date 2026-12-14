export type OutcomeEvent =
  | "accepted"
  | "rejected"
  | "contacted"
  | "replied"
  | "no_response"
  | "meeting_arranged"
  | "proposal_sent"
  | "sale_done"
  | "lost"
  | "bad_data"
  | "opted_out";

export type FeedbackAsset =
  | "overall"
  | "email"
  | "linkedin_connect"
  | "linkedin_followup"
  | "phone_card"
  | "headline"
  | "talking_points"
  | "why_now";

export type ActingAs = {
  session_id: string;
  target_user_id: string;
  mode: string;
};

export type Membership = {
  client_id: string;
  client_name: string;
  role: string;
  branch_id?: string | null;
  branch_name?: string | null;
  all_branches?: boolean | null;
  client_website?: string | null;
  can_edit_website?: boolean | null;
};

export type UserProfile = {
  display_name: string | null;
  job_title: string | null;
  area_covered: string | null;
  phone: string | null;
  linkedin_url: string | null;
  about: string | null;
  products_focus: string | null;
  tone_preferences: string | null;
  sign_off: string | null;
  languages: string[] | null;
  profile_completed_at: string | null;
  updated_at: string | null;
};

export type MyProfile = {
  user_id: string;
  email: string | null;
  memberships: Membership[];
  profile: UserProfile | null;
  onboarding_required: boolean;
  missing_required: string[];
  missing_recommended: string[];
  acting_as: ActingAs | null;
};

export type ProfileInput = {
  display_name: string;
  job_title: string;
  area_covered: string;
  phone: string;
  linkedin_url: string;
  about: string;
  products_focus: string;
  tone_preferences: string;
  sign_off: string;
  languages: string[];
};

export type ProfileWriteResult = {
  applied: boolean;
  error?: string;
  errors?: string[];
  onboarding_required?: boolean;
  missing_required?: string[];
  profile_completed_at?: string | null;
  linkedin_url?: string | null;
};

export type LeadSummary = {
  published_lead_id: string;
  lead_id: string;
  client_id: string;
  version: number;
  published_at: string;
  lead_type: string | null;
  company_name: string | null;
  companies_house_number: string | null;
  company_type: string | null;
  email_permitted: boolean;
  headline: string | null;
  lead_state: string;
  state_changed_at: string | null;
  allocation_expires_at: string | null;
  allocation_released_at: string | null;
  allocation_release_reason: string | null;
  allocation_days_left: number | null;
  contacts_total: number | null;
  contacts_with_email: number | null;
  contacts_with_phone: number | null;
  decision_makers?: number | null;
  linkedin_profiles?: number | null;
  verified_emails?: number | null;
  callable_mobiles?: number | null;
  office_switchboard?: boolean | null;
  withheld_phones?: number | null;
  next_follow_up_at?: string | null;
  has_career_history?: boolean | null;
};

export type Allocation = {
  expires_at?: string | null;
  released_at?: string | null;
  release_reason?: string | null;
  days_left?: number | null;
};

export type AssetBundle = {
  email_subject?: string | null;
  email_body_plaintext?: string | null;
  linkedin_connect_note?: string | null;
  linkedin_followup_msg?: string | null;
  phone_briefing_card?: string | null;
  linkedin_connect_note_over_300?: boolean;
};

export type Contact = {
  person_id?: string;
  name?: unknown;
  job_title?: unknown;
  persona?: string | null;
  rank?: number | null;
  locked?: boolean;
  email?: string | null;
  email_status?: string | null;
  email_withheld_reason?: string | null;
  /** A diallable string, or a phone object with value/type/tps fields. */
  phone?: unknown;
  /** Phone rows. A switchboard is flagged on the row, often on the top-ranked contact. */
  phones?: unknown;
  phone_status?: string | null;
  phone_type?: string | null;
  phone_kind?: string | null;
  is_switchboard?: boolean | null;
  phones_on_file?: number | null;
  linkedin_url?: string | null;
  linkedin_context?: unknown;
  opted_out?: boolean | null;
  assets?: AssetBundle | null;
};

export type LeadDetail = {
  published_lead_id: string;
  lead_id: string;
  client_id: string;
  branch_id?: string | null;
  branch_name?: string | null;
  version?: number;
  is_current?: boolean;
  current_version?: number | null;
  published_at?: string;
  lead_type?: string | null;
  company_name?: string | null;
  companies_house_number?: string | null;
  company_type?: string | null;
  email_permitted?: boolean;
  /** 0189: kind, status and emailing note, computed live. */
  company_facts?: unknown;
  /** 0189: the facts' warnings as {code, level, message}. */
  lead_warnings?: unknown;
  company_card?: unknown;
  headline?: string | null;
  why_now?: unknown;
  talking_points?: unknown;
  suggested_message?: unknown;
  public_source_urls?: string[] | null;
  lead_state?: string;
  state_changed_at?: string | null;
  locked?: boolean;
  allocation?: Allocation | null;
  pack?: {
    company_assets?: AssetBundle[] | null;
    draft_version?: number | null;
    signals?: unknown;
  } | null;
  contacts?: Contact[] | null;
  acting_as?: ActingAs | null;
  computed_at?: string;
  sender?: {
    display_name?: string | null;
    job_title?: string | null;
    onboarding_required?: boolean;
    filled?: string[] | null;
    unfilled_placeholders?: string[] | null;
  } | null;
};

export type BdmTaskType = "call" | "email" | "linkedin" | "follow_up" | "other";

export type BdmTask = {
  task_id: string;
  owner_user_id: string;
  owner_name: string | null;
  is_mine: boolean;
  can_edit: boolean;
  client_id: string;
  branch_id: string | null;
  lead_id: string | null;
  published_lead_id: string | null;
  company_name: string | null;
  title: string;
  type: BdmTaskType;
  note: string | null;
  status: "open" | "done" | "snoozed";
  due_at: string | null;
  snoozed_until: string | null;
  effective_due_at: string | null;
  done_at: string | null;
  source: string | null;
  created_at: string;
  updated_at: string | null;
};

export type OutcomeInput = {
  publishedLeadId: string;
  event: OutcomeEvent;
  reasonCode?: string | null;
  note?: string | null;
  dealValueGbp?: number | null;
  occurredAt?: string | null;
  personId?: string | null;
  followUpAt?: string | null;
};

export type MoveLeadStageResult = {
  applied: boolean;
  from_state?: string;
  to_state?: string;
  error?: string | null;
  message?: string | null;
  feedback_id?: string;
  event?: string;
  lead_state?: string;
  allowed_to_states?: string[] | null;
  next_follow_up_at?: string | null;
};

export type OutcomeResult = {
  applied: boolean;
  error?: string;
  feedback_id?: string;
  lead_state_before?: string;
  lead_state?: string;
  state_changed?: boolean;
  follow_up_task_id?: string | null;
  next_follow_up_at?: string | null;
  person_id?: string | null;
  allocation?: Allocation | null;
};

export type Preference = {
  preference_id: string;
  scope: string;
  client_id: string;
  instruction: string;
  active: boolean;
  source_feedback_id?: string | null;
  superseded_by?: string | null;
  created_at?: string;
  updated_at?: string;
  deactivated_at?: string | null;
  added_by_opshand?: boolean;
};

export type PreferenceList = {
  client_id: string;
  can_edit_client_preferences: boolean;
  limits: { user: number; client: number; max_chars: number };
  user: Preference[];
  client: Preference[];
};

export type PreferenceWriteResult = {
  applied: boolean;
  error?: string;
  preference_id?: string;
  deduped?: boolean;
  superseded?: string;
};

export type DraftFeedbackInput = {
  publishedLeadId: string;
  rating?: number | null;
  thumbs?: "up" | "down" | null;
  categories?: string[];
  comment?: string | null;
  suggestedRewrite?: string | null;
  applyAsPreference?: boolean;
  preferenceText?: string | null;
  personId?: string | null;
  asset?: FeedbackAsset;
};

export type DraftFeedbackResult = {
  applied: boolean;
  error?: string;
  detail?: string;
  feedback_id?: string;
  draft_version?: number | null;
  preference?: PreferenceWriteResult | null;
  needs_staff_review?: boolean;
};

export type ActAsStartInput = {
  targetUserId: string;
  reason: string;
  mode?: "full" | "read_only";
  clientId?: string | null;
  expiresAt?: string | null;
};

export type ActAsStartResult = {
  session_id: string;
  target_user_id: string;
  client_id: string;
  mode: string;
  reason: string;
  started_at: string;
  expires_at: string | null;
};

export type ActAsEndResult = {
  session_id: string;
  ended_at: string;
  already_ended: boolean;
};

export type ActAsSessionRow = {
  session_id: string;
  client_id: string;
  staff_user_id: string;
  staff_label: string | null;
  target_user_id: string;
  target_email: string | null;
  target_role: string | null;
  mode: string;
  reason: string;
  started_at: string;
  expires_at: string | null;
  ended_at: string | null;
  status: string;
  call_count: number;
  last_call_at: string | null;
};

export type ActAsAuditRow = {
  at: string;
  function_name: string;
  args: Record<string, unknown> | null;
  applied: boolean;
  result: string | null;
  staff_user_id: string;
  target_user_id: string;
};
