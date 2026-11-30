# Staff admin API contract (migrations 0053 to 0056), plus the client glance counts and BDM tasks

**Status:** live on `acfiaikhcinohretgtks` (opshand-leads) and staging `cwjfwoepwuqyusumwfqn`, 29 Nov 2026 about 22:00 UK.
Smoke test `supabase/tests/smoke_test_0053_admin_api.sql` passed **33/33 on both**. It rolls back, so it leaves no rows behind.
Migration: `supabase/migrations/0053_staff_admin_api.sql`.
**0054** (`0054_admin_client_view_counts.sql`) is live and on staging from about 22:55 UK on 29 Nov. It adds `admin_preview_lead_as`, `admin_get_lead.client_view` and `contact_counts`, plus the contact counts on the queue and list. Smoke test `smoke_test_0054_admin_client_view.sql` passed 16/16 on both. The phase-0 (210) and 0050 (23) suites give identical results on staging before and after.
**0055** (`0055_client_glance_counts.sql`) went live and onto staging at about 23:32 UK on 29 Nov. It adds the glance counts to the client endpoint `sales.list_leads` and `decision_makers` to the admin counts. Smoke test `smoke_test_0055_client_glance_counts.sql` passed 14/14 on both.
**0056** (`0056_bdm_tasks.sql`) went live and onto staging at about 23:35 UK on 29 Nov. It adds the BDM tasks API, `record_outcome(p_follow_up_at)`, `list_leads.next_follow_up_at` and `admin_list_tasks`. Smoke test `smoke_test_0056_bdm_tasks.sql` passed 19/19 on both.
**0057** is live. `contact.linkedin_context` is on `get_lead`, `admin_preview_lead_as`, `admin_get_lead.client_view` contacts and `admin_get_lead.contacts`. `has_career_history` is on `admin_list_leads` and `admin_review_queue`. It is not on `sales.list_leads` until 0058, where it will be the last column.
After 0056, these all still pass: 0053 (33/33), 0054 (16/16) and 0055 (14/14) on both projects, and phase-0 (210/210) and 0050 (23/23) on staging. Phase-0's results are identical to before. 0050 differs only in the order of two preferences that share a timestamp, which was already non-deterministic. Phase-0's privilege check now names the new 9-argument `record_outcome`.

## Rules for every function
- They all live in the `sales` schema, the one the portal already calls (`lib/sales/rpc.ts`). Call them with
  `supabase.schema('sales').rpc('<name>', { ...args })`, which sends a POST. Arg names are the SQL names, `p_*`. Leave optional args out to use their defaults.
- Every one is `SECURITY DEFINER` with `search_path = ''`, and only `authenticated` can EXECUTE it. `anon` and `service_role` can't.
- Each one first calls `core.admin_assert()`, which needs all three of these: a signed-in user, a JWT with `aal = aal2`, and an **active** `core.staff_users` row.
- What each staff role can do:

| Ability | admin | operator | qa |
|---|---|---|---|
| All reads | ✓ | ✓ | ✓ |
| Sign-off, Companies House (CH) reviews | ✓ | ✓ | ✓ |
| Lead actions (stop, reopen, undo rejection, phone re-check) | ✓ | ✓ | – |
| Users, settings, client settings, publish | ✓ | – | – |

  Use `admin_whoami().can` to decide which buttons to show.
- Errors come back as PostgREST errors with a Postgres code:

| Code | Meaning | Messages |
|---|---|---|
| `42501` | Access refused | `sign-in required`, `MFA (aal2) required`, `Opshand staff only`, `needs staff role …` |
| `22023` | Bad input | |
| `P0002` | Not found | |
| `23505` | Already linked | |

  Show `error.message` to the user.
- Every write adds a row to `core.audit_log` (`actor_type='staff'`, `actor_id` = the staff user id, `after.by` = their name). `admin_audit_log` reads these rows.
- **No function sends email.** Compass sends invites himself from Supabase Auth → Users.
- **No secret values are ever returned.** Vault shows key names and present yes/no only. A phone that isn't cleared to call (not TPS/CTPS-screened, or listed) comes back masked with `value_withheld: true`.
- Times are `timestamptz` (ISO, UTC). "Today" and "this month" are counted from London midnight.

```ts
const { data, error } = await supabase.schema('sales').rpc('admin_dashboard');
```

---

## 1. `admin_whoami()` → jsonb
Returns `{ user_id, email, display_name, role, can: { read, signoff, lead_actions, manage_users, settings, publish } }`.
Call it once after sign-in to build the menu. A non-staff user gets `42501 Opshand staff only`, so the portal should send them to the client desk.

## 2. `admin_dashboard()` → jsonb
```jsonc
{ "generated_at": "…",
  "leads_by_state": { "enriching": 47, "ready_to_publish": 25, "on_hold": 4, … },
  "leads_created": { "today": 0, "this_month": 78, "total": 78 },
  "published": { "today": 0, "this_month": 0, "current_total": 0 },
  "review": { "awaiting_signoff": 25, "approved_awaiting_publish": 0, "on_hold": 4, "company_reviews_open": 45, "draft_feedback_needing_review": 0 },
  "spend_gbp": { "today": 0.00, "this_month": 16.10, "this_month_by_provider": { "fullenrich": …, "tpscheck": …, "grok_bot_web": … } },
  "providers": { /* core.provider_status(false): verdict, fullenrich{state,detail…}, tpscheck{…}, credits used/cap */ },
  "credit_caps": { "fullenrich_daily_cap": 710, "fullenrich_used_24h": …, "fullenrich_month_cap": 1000, "tpscheck_month_cap": 9500,
                   "tps_checks_this_month": …, "daily_cap_override": { …reason, reverts… } },
  "switches": { "provider_enrichment_enabled": true, "agent_dispatch_enabled": false, "ch_worker_enabled": true, "task_echo_mode": "warn" },
  "work_queue": [ { "stage_key": "contact_find", "state": "queued", "items": 3, "oldest": "…" } ],
  "failures_24h": { "work_items_dead_lettered": 0, "work_items_with_error": 0, "provider_jobs_failed": 0, "agent_runs_failed": 0,
                    "cron_runs_failed": 0, "stage_tokens_submit_errors": 0 },
  "clients": 1, "users": { "staff_active": 1, "client_users": 0, "pending_preregistrations": 2 } }
```

## 3. Clients
### `admin_list_clients()` → rows
Each row has: `client_id, name, slug, status, signed_up_at, monthly_lead_target, cost_cap_per_lead_gbp, branches, users, pending_users, leads_total, leads_open, awaiting_signoff, published_current, published_this_month, spend_this_month_gbp, spend_total_gbp`.

### `admin_get_client({ p_client_id })` → jsonb
Returns `{ client, branches[{branch_id,name,postcode,address,users,published_current}], leads_by_state{}, targeting_profiles[], competitor_groups[], exclusions{total,by_reason}, allocations_active, feedback_by_event{}, cost_rollup_30d{…ops.client_cost_rollup}, spend_this_month_gbp, users[ same rows as admin_list_users ] }`.

### `admin_update_client({ p_client_id, p_reason, p_status?, p_monthly_lead_target?, p_cost_cap_per_lead_gbp? })` → `{ ok, client }`
Admin only. Limits:
- `status` is one of onboarding, active, paused or churned.
- Target is 0 to 10,000.
- Per-lead cap is £0 to £50.
- `p_reason` needs at least 3 characters.

## 4. Users
### `admin_list_users({ p_search?, p_client_id?, p_include_revoked? = false, p_include_unlinked? = false })` → rows
The Act-as picker uses this too. Filter the rows to `type === 'client_user'` for it.

| column | notes |
|---|---|
| `user_id` | Auth uid. **null** for `pending` and `revoked` pre-registrations |
| `name` | Staff display name, else profile display name, else Auth `full_name`, else email |
| `email` | lower-case |
| `type` | `'staff'`, `'client_user'` or `'pending'`. Also `'revoked'` with `p_include_revoked`, and `'unlinked'` with `p_include_unlinked`, meaning an Auth account with no staff or client row |
| `status` | staff: `active` or `inactive`. client_user: `active`. pending: `invited` (an Auth account exists but isn't accepted yet) or `not_invited`. Also `revoked`. unlinked: `invited` or `no_access` |
| `role` | staff: admin, operator or qa. client: admin, member or approver |
| `client_id`, `client_name` | null for staff |
| `branch_id`, `branch_name` | null when `all_branches` |
| `all_branches` | true when the user sees every branch: the `all_branches` flag is set, or they're a client admin or approver with no branch |
| `last_sign_in_at` | from `auth.users` |
| `mfa_enrolled` | true when they have a verified `auth.mfa_factors` row |
| `invited_at`, `created_at`, `note` | |

`p_search` matches name or email with `ilike '%…%'`. `p_client_id` limits the rows to that client's users and pre-registrations.
```ts
await supabase.schema('sales').rpc('admin_list_users', { p_search: 'andy', p_client_id: clientId });
```

### `admin_preregister_user({ p_email, p_kind, p_role, p_display_name?, p_client_id?, p_branch_id?, p_all_branches? = false, p_note? })` → jsonb
Admin only. It writes `core.user_preregistrations`.
- `p_kind` is `'staff'` (role admin, operator or qa, with no client or branch) or `'client'` (role admin, member or approver, needs `p_client_id`). For a client user, give either one `p_branch_id` or `p_all_branches: true`.
- If the email already has a **confirmed** Auth account, access is linked straight away (`linked: true`). Otherwise it waits until the user accepts Compass's invite.
- Calling it again for a pending or revoked email replaces that row. A revoked staff member is reactivated.
- It refuses (`23505`) an email that is already linked and active. Revoke it first to change that user's access.
- It returns `{ ok, email, kind, role, linked, user_id?, apply_result?, next_step }`. `next_step` tells Compass whether he still has to send the invite. **No email is sent.**

### `admin_revoke_user({ p_reason, p_user_id? | p_email? })` → jsonb
Admin only.
- It sets the staff row inactive, deletes the user's `client_users` rows (the deleted rows are kept in the audit log), marks the pre-registration revoked and ends any open act-as sessions that involve the user.
- You can't revoke yourself or the last active staff admin.
- The Auth account is not deleted. Its existing tokens expire on their own, but every function re-checks membership, so data access stops at once.
- It returns `{ ok, email, user_id, staff_deactivated, client_memberships_removed, preregistration_revoked, act_as_sessions_ended, note }`.

## 5. Leads
### `admin_list_leads({ p_states?, p_client_id?, p_source?, p_lead_type?, p_from?, p_to?, p_search?, p_review_only? = false, p_limit? = 50, p_offset? = 0 })` → rows
Args:
- `p_states` is a text[] of lead states.
- `p_source` is a scout source code: `fts` or `contracts_finder`.
- `p_from` and `p_to` filter on `created_at`.
- `p_search` matches company name (ilike), an exact CH number or a lead id.
- `p_review_only` limits the list to ready_to_publish and on_hold.
- `p_limit` can be at most 500.

Rows are sorted newest state change first. Each row has: `lead_id, client_id, client_name, company_id, company_name, companies_house_number, lead_type, state, state_changed_at, created_at, source_codes[], nearest_branch, headline, draft_version, qa_verdict, qa_confidence, signoff_decision, published_lead_id, contacts, emails, callable_phones, cost_to_date_gbp, rework_count, hold_reason, linkedin_profiles, verified_emails, callable_mobiles, office_switchboard, withheld_phones, total_count`. The contact counts are defined in [Contact counts](#contact-counts-0054). `total_count` is the total before paging, for the pager.

### `admin_get_lead({ p_lead_id })` → jsonb
Returns everything about one lead: `{ lead (row incl. attributes.research / contacts_summary / nearest_branch / signoff), client, company, pathway, signals[{source, payload, procurement_award}], contacts[{person_id,name,job_title,persona,rank,linkedin_url, contact_points[{kind,value,value_withheld,callable,is_switchboard,verification_status,tps_ctps_status,tps_checked_at,tps_expires_at,opted_out_at}]}], drafts[all versions, newest first, with layer_a_warnings], qa_reviews[], signoffs[], state_history[] (the timeline), work_items[], provider_jobs[] (no request bodies), costs{total_gbp,budget_cap_gbp,by_provider}, published[], feedback[], allocation, company_reviews[], evidence[], audit[last 100], client_view, contact_counts }`.
- `client_view` (0054) is exactly what `admin_preview_lead_as(p_lead_id)` returns for the default viewer; see below. If it can't be built it holds `{ error, sqlstate }`, and the rest of the response still comes back.
- `contact_counts` is the same object as the counts in the list and queue rows.
- A phone that isn't cleared to call comes back masked (`value_withheld: true`).
- Switchboards have `is_switchboard: true`. Label them "Office switchboard".

## 6. Review queue and actions
### `admin_review_queue({ p_client_id? })` → rows
Lists every `ready_to_publish` and `on_hold` lead, oldest first, with on_hold leads last.
`queue` is `awaiting_signoff`, `approved_awaiting_publish` or `on_hold`.
Each row also has: `lead_id, client_id, client_name, company_name, state, headline, qa_verdict, qa_confidence, draft_version, layer_a_warnings[], signoff_decision, signed_off_by, signed_off_at, hold_reason, contacts, callable_phones, emails, cost_to_date_gbp, nearest_branch, ready_since, linkedin_profiles, verified_emails, callable_mobiles, office_switchboard, withheld_phones`. The counts are defined in [Contact counts](#contact-counts-0054).

### `admin_signoff_lead({ p_lead_id, p_decision, p_note?, p_rework_stage? = 'draft_card' })` → jsonb
This wraps `core.signoff_lead`. `p_decision` is one of three values:
- `approve`: the lead must be ready_to_publish and have a draft.
- `revise`: sends the lead back to `p_rework_stage`. Needs a note of at least 5 characters.
- `reject`: stops the lead and releases its allocation. Needs a note of at least 5 characters.

The reviewer is always the signed-in staff member; the portal can't supply it. Returns `{ ok, signoff_id, lead_state, requeued_work_item_id }`. **Approving does not publish.**

### `admin_publish_lead({ p_lead_id })` → jsonb
Admin only. It runs `core.publish_lead(lead,'human','{}',staff)`, which needs an approved sign-off of the latest draft. The lead becomes visible to the client's BDMs straight away.
Returns `{ ok, published_lead_id, version, branch_id, email_permitted, lead_state }`.

### `admin_lead_action({ p_lead_id, p_action, p_note })` → jsonb
Admin and operator. `p_note` needs at least 5 characters. `p_action` is one of:
- `stop`: moves the lead to discarded and releases its allocation.
- `reopen`: a discarded lead goes back to enriching and re-queues `fleet_investigate`.
- `undo_rejection`: undoes a client rejection, within 7 days.
- `requeue_phones`: a mobile re-check. **It spends FullEnrich credits**, inside the daily, monthly and per-lead caps.

### `admin_company_reviews({ p_status? = 'open' })` → jsonb[]
Lists Companies House match reviews, the SD-6 screen: `[{ review_id, company_id, company_name, postcode, reason, status, query, candidates, candidate_count, decision, chosen_ch_number, resolved_by, resolved_at, note, created_at, waiting_leads[] }]`. Pass `p_status: null` to get all of them.

### `admin_resolve_company_review({ p_review_id, p_decision, p_ch_number?, p_note? })` → jsonb
`p_decision` is `match` (needs `p_ch_number`), `not_found` or `not_a_company`. It wraps `core.resolve_company_review`, and `resolved_by` is the signed-in staff member.

### `admin_preview_lead_as({ p_lead_id, p_user_id? })` → jsonb (0054)
This returns **the `sales.get_lead` payload a client user would see**, for any lead, published or not. It has the same keys and values: `company_card, headline, why_now, talking_points, suggested_message, public_source_urls, email_permitted` (the PECR hide by company type), `pack, allocation, locked, contacts[]` (with `email_withheld_reason`, `phone_status`, `phones_on_file`, and assets filled with that user's sender details), `sender{display_name, job_title, onboarding_required, filled[], unfilled_placeholders[]}` and `my_redraft`. It adds one key, `preview`:
```jsonc
"preview": { "source": "published" | "would_publish",
             "viewer": { "user_id", "email", "role", "all_branches", "branch_id", "branch_name", "defaulted" },
             "visible_to_viewer": true,      // core.user_can_see_as: would this user see it in their own desk?
             "headline_missing": false,      // true = publish would refuse ("headline required")
             "note": "…" }
```
- **Published lead:** it uses the current stored `published_leads` row, so the output is identical to `sales.get_lead` for that user, apart from `computed_at` and `preview`.
- **Unpublished lead:** it builds the row `core.publish_lead` would insert right now, using the same function publish uses (`core.build_published_row`). Fields that only exist once a lead is published come back null or with their pre-publish value: `published_lead_id`, `version`, `is_current`, `current_version`, `published_at`, `lead_state`, `state_changed_at`. `pack.signoff` reflects the sign-off as it stands, so preview after approving to see the final pack.
- **Viewer:**
  - Pass `p_user_id` to preview as a specific user. It must be a client user of the lead's client, otherwise you get `22023`.
  - Without it, the default viewer is a client user who can see the lead's branch. The order of preference is: that branch's BDM, then whole-client (`all_branches`) members, then approvers and admins. If none of those can see it, the client's first user is used. Leads have no per-BDM assignment yet, so there is no "allocated BDM" to choose; for Dawsongroup today the default is Andy.
- **It writes nothing.** No publish, no state change, no act-as session, no audit row. Any active staff role can call it.
```ts
const { data } = await supabase.schema('sales').rpc('admin_preview_lead_as', { p_lead_id: leadId }); // as the default BDM
```

### Contact counts (0054)
These are counted over the lead's `core.lead_contacts`, then their people, then their `contact_points`. The same numbers appear in `admin_list_leads`, `admin_review_queue` and `admin_get_lead.contact_counts`.

| field | exact meaning |
|---|---|
| `contacts` | People attached to the lead. |
| `decision_makers` (0055) | People attached to the lead who are **not opted out**. `contacts` counts every person attached. On `sales.list_leads` this is the decision-maker count. |
| `emails` | Email contact points that are not opted out, **any verification status**, so unverified addresses count too. It is not what the BDM sees. |
| `verified_emails` | Email contact points that are not opted out with `verification_status` `provider_verified` or `published`. These are the only emails a BDM can ever be shown. They are still hidden when `email_permitted` is not true (sole trader, partnership or unknown company type) or when the address or domain is suppressed. |
| `callable_phones` | Phone contact points that pass `core.is_phone_callable`: TPS/CTPS status `clear`, a screen that hasn't expired (28 days), and not opted out. **This includes office switchboards and landlines.** |
| `callable_mobiles` | Callable phones that are mobiles (`+447…`, or provider-labelled `found_mobile`), **switchboards excluded**. |
| `office_switchboard` | true when a company switchboard (`found_switchboard`) is on file and not opted out, whatever its TPS state. It is stored on the top-ranked contact. |
| `withheld_phones` | Phone contact points that are not opted out and **not** callable: TPS/CTPS-listed, not yet screened, an error, or an expired screen. They are never shown to a BDM. |
| `linkedin_profiles` | People with a LinkedIn URL who are not opted out. |

The BDM view shows **at most one email and one phone per person**: the best verified email, and the most recently screened callable phone, which can be a switchboard. So the counts can be higher than what one contact card shows.

## 7. `admin_pipeline_stages()` → jsonb
```jsonc
{ "lead_states": [ { "state": "new", "count": 0, "terminal": false, "next_states": ["enriching", …] }, … ],
  "pathways": [ { "pathway_id", "lead_type", "name", "version", "status", "is_default", "qa_level", "auto_publish_threshold", "leads",
                  "stages": [ { "stage_id", "position", "stage_key", "name", "owner_kind", "lead_state_on_start", "max_attempts", "lease_seconds",
                                "budget_share_gbp", "work": { "queued", "claimed", "dead_letter", "completed_24h", "oldest_queued" },
                                "dispatch": { "enabled", "agent", "max_in_flight", "max_per_tick", "daily_cap" } } ] } ] }
```
It's read-only. Editing stages isn't exposed on purpose: a wrong edit could break the engine.

## 8. `admin_spend({ p_from? = start of London month, p_to? = now, p_client_id? })` → jsonb
The figures come from the provider ledger, `core.cost_events`.
```jsonc
{ "from", "to", "client_id", "total_gbp", "estimated_gbp",
  "by_provider": [ { "provider", "units", "gbp", "events" } ],
  "by_day": [ { "day": "2026-11-29", "gbp", "by_provider": { "fullenrich": … } } ],     // London dates
  "by_client": [ { "client_id", "client_name", "gbp" } ],
  "by_lead_top100": [ { "lead_id", "company_name", "client_name", "state", "gbp", "lead_total_gbp" } ],
  "per_lead": { "leads_with_cost", "avg_gbp", "max_gbp" },
  "provider_credits": { "fullenrich_credits_in_period", "tps_checks_in_period", "latest_balances": { "fullenrich": {ok,checked_at,detail}, … } },
  "client_rollup": [ /* ops.client_cost_rollup: leads_published, cost_per_lead, meetings, cost_per_meeting, won, won_value, rejected */ ] }
```

## 9. `admin_connections()` → jsonb
```jsonc
{ "agents": [ { "agent_id", "name", "kind", "is_active", "grok_bot_id", "latest_version": {version,model,prompt_version,released_at},
                "api_keys": { "active", "last_used_at", "next_expiry" }, "runs_24h": { "total", "failed", "last_started_at" }, "last_run": {…} } ],
  "stage_dispatch": [ { "stage_key", "agent", "enabled", "max_in_flight", "max_per_tick", "daily_cap", "webhook_configured", "tokens_24h": {issued,used,submit_errors} } ],
  "agent_dispatch_enabled": false,
  "sources": [ { "code": "fts", "name", "is_active", "signals_total", "signals_24h", "signals_7d", "last_signal_at", "last_fetch_job": {…} } ],
  "providers": [ { "provider", "ok", "http_status", "checked_at", "detail", "blocked" } ],
  "companies_house": { "calls_1h", "lookups_by_status": {…} },
  "vault_keys": [ { "name": "opshand_tpscheck_key", "present": true, "updated_at" } ],   // names + yes/no only
  "cron_jobs": [ { "name", "schedule", "active", "last_run": { status, start_time, end_time, message (failed runs only) }, "failed_24h" } ],
  "auth_email": { "note": "Auth SMTP (Brevo) and URL settings live in the Supabase dashboard; not readable from SQL." } }
```

## 10. `admin_sequences()` → jsonb
For now it always returns `{ available: false, sequences: [], note }`. **There are no outreach sequence tables yet.** Outreach today is the drafted opener for each lead plus the outcomes the client records. The page should show the note as an empty state.

## 11. Settings
### `admin_settings_get()` → rows
Each row has: `key, value (jsonb), updated_at, editable, kind ('bool'|'int'|'enum'|null), min_value, max_value, allowed[], description`. Editable keys come first. The rest show as read-only. Prices per credit and `provider_phones_without_tps` are read-only on purpose.

These keys can be edited:

| Kind | Keys |
|---|---|
| bool | `provider_enrichment_enabled` (the kill switch for paid lookups), `agent_dispatch_enabled`, `ch_worker_enabled`, `personal_redraft_enabled` |
| int | `provider_daily_credit_cap` (0–2000), `fullenrich_month_credit_cap` (0–20000), `tpscheck_month_check_cap` (0–10000), `tpscheck_daily_check_cap` (0–10000), `provider_search_jobs_per_lead` (0–10), `provider_enrich_jobs_per_lead` (0–20), `ch_budget_per_5min` (0–600), `personal_redraft_user_daily_cap`, `personal_redraft_client_daily_cap`, `preference_user_cap`, `preference_client_cap` |
| enum | `task_echo_mode` (`warn` or `enforce`) |

### `admin_settings_set({ p_key, p_value, p_reason })` → `{ ok, key, old_value, value, warning? }`
Admin only.
- `p_value` must be JSON of the right type, for example `400`, `true` or `"enforce"`.
- A wrong type or a value out of range gives `22023`. A key that can't be edited gives `42501`.
- Each change is audited. If `provider_daily_credit_cap` is changed while the 7 Dec revert cron is active, the response includes a `warning`.
```ts
await supabase.schema('sales').rpc('admin_settings_set', { p_key: 'provider_daily_credit_cap', p_value: 500, p_reason: 'Monday catch-up' });
```

## 12. `admin_audit_log({ p_entity_type?, p_entity_id?, p_action?, p_actor_type?, p_limit? = 100, p_offset? = 0 })` → rows
Each row has: `id, at, actor_type, actor_id, actor_label, action, entity_type, entity_id, before, after, total_count`.
- `p_action` matches as a prefix, so `'admin_'` returns every console action.
- `key_hash` is always stripped out.

---

## 13. Client endpoint: glance counts on `sales.list_leads` (0055)
`sales.list_leads({ p_since?, p_act_as_session? })` keeps the same arguments and the same first 20 columns. It adds these trailing columns: `decision_makers int, linkedin_profiles int, verified_emails int, callable_mobiles int, office_switchboard boolean, withheld_phones int`, then `next_follow_up_at timestamptz` (from 0056).

The counts are computed from the published row after the same visibility rules as `sales.get_lead`. They never use the internal contact tables directly. On live, Andy's 2 published leads are Horticon (4 decision-makers, 3 LinkedIn, 4 emails, 1 mobile, switchboard, 0 withheld) and Munnings (3, 3, 0, 1, no switchboard, 0 withheld).

| field | counts, over the cards the BDM sees |
|---|---|
| `decision_makers` | Cards not marked `opted_out`. |
| `linkedin_profiles` | Cards that show a `linkedin_url`. |
| `verified_emails` | Cards that show an `email`. Emails hidden by the company-type rule are not counted. |
| `callable_mobiles` | Cards whose shown phone is a mobile and not a switchboard. |
| `office_switchboard` | true when a shown phone is the company switchboard. |
| `withheld_phones` | Cards that have a phone on file but show none. |

Expired leads show only names, so `decision_makers` is the number of names and every other count is 0. `contacts_total` is unchanged and is not the decision-maker count.

## 14. BDM tasks (0056)
`sales.list_tasks`, `create_task`, `update_task` and `delete_task` need a signed-in client user at aal2. `p_act_as_session` is the last argument. Tasks live in `core.bdm_tasks`. Do not apply the old `seat` draft.

`list_tasks({ p_due_before?, p_status?, p_act_as_session? })` accepts `p_status` of `open`, `done` or `snoozed`. `p_due_before` filters `effective_due_at`.

`create_task({ p_lead_id?, p_title, p_due_at?, p_type? = 'other', p_note?, p_act_as_session? })`. `p_lead_id` accepts a published lead id or a core lead id. `p_type` is `call`, `email`, `linkedin`, `follow_up` or `other`.

`update_task({ p_task_id, p_status?, p_due_at?, p_snoozed_until?, p_title?, p_note?, p_act_as_session? })`. A null or omitted argument is unchanged. `p_snoozed_until` on its own snoozes. `done` sets `done_at`. `open` clears `done_at` and the snooze. A read-only act-as session returns `{ applied: false, error: 'read_only act-as session: writes are refused' }`.

`delete_task({ p_task_id, p_act_as_session? })` is a hard delete by the owner.

`record_outcome` gains optional trailing `p_follow_up_at` after `p_act_as_session`. When set, it creates a `follow_up` task and returns `follow_up_task_id` and `next_follow_up_at`. `list_leads.next_follow_up_at` is the earliest effective due time of the caller's open or snoozed follow-up tasks on that lead.

## 15. `admin_list_tasks({ p_client_id?, p_user_id?, p_lead_id?, p_status?, p_due_before?, p_limit? = 200, p_offset? = 0 })` → rows
Staff only and read-only. `p_lead_id` accepts a lead id or a published lead id. `decision_makers` is also on `admin_list_leads`, `admin_review_queue` and `admin_get_lead.contact_counts`.

## 16. Self sign-up (0063, staging)
`sales.my_access_status()` works before MFA. It returns `{ status: pending|approved|rejected, kind, email, client_name?, requested_company?, role_note?, profile{display_name,phone,job_title}, mfa_enrolled, aal, next_step }`. Route on `next_step`, not on a local guess:

| `next_step` | Screen |
|---|---|
| `set_up_profile` | Name, phone and job title via `sales.set_signup_profile(p_display_name, p_phone, p_job_title)`. Do not call `upsert_my_profile`; it refuses a pending account. |
| `request_access` | Company and optional "Your role" via `sales.request_access(p_company, p_role_note default null)`. |
| `set_up_totp` or `verify_totp` | The existing authenticator page. |
| `wait_for_approval` | "We're getting your account ready." Poll `my_access_status` on load and every 30 seconds. |
| `contact_opshand` | A short message that the account was not approved. |
| `open_desk` | The existing seat or admin console. |

The email-code request uses the Supabase Auth captcha when `NEXT_PUBLIC_CAPTCHA_SITE_KEY` is set, and hides it when that variable is empty.

`admin_list_users` gains trailing columns `signup`, `requested_company`, `role_note`, `phone`, `invite_status`, `invite_sent_at`. A self sign-up is `type = 'pending'` and `status = 'awaiting_approval'` with `signup = true`.

`admin_approve_signup(p_user_id, p_client_id, p_branch_ids uuid[] default null, p_all_branches bool default false, p_role default 'member', p_note default null)`. At most one branch id. A member needs that one id or `p_all_branches: true`.

`admin_reject_signup(p_user_id, p_note)`.

`admin_preregister_user` now also returns `invite_sent` (queued, not delivered), `sent_at`, `invite_status`, `invite_kind`, `invite_id` and `invite_error`. The call does not fail because the invite failed. Show "Invite queued for {email}", then read `admin_list_users` a few seconds later. If `invite_status` is `failed`, show "Invite failed" and Resend.

`admin_resend_invite(p_user_id default null, p_email default null)` only works for a pending pre-registration (`signup` is false). Pass the email when the row has no user id.

`admin_dashboard().users` adds `pending_signups`, `pending_signups_with_request`, `oldest_pending_signup_at` and `signups_today`. `invites` is `{ enabled, sent_24h, queued, failed_or_not_sent_24h, last_error }`. The overview count card reads `users.pending_signups`.

## 17. `sales.move_lead_stage` (0064, staging)
`move_lead_stage(p_published_lead_id uuid, p_to_state text, p_reason_code text default null, p_occurred_at timestamptz default null, p_note text default null, p_act_as_session uuid default null, p_deal_value_gbp numeric default null)` returns jsonb.

`p_to_state` is one of `published` (the New column), `accepted`, `in_outreach`, `meeting_arranged`, `won`, `lost`, `rejected`. Success is `{ applied: true, from_state, to_state, feedback_id, event, lead_state, allocation, next_follow_up_at }`. A refusal writes nothing and returns `{ applied: false, error, message, allowed_to_states[] }`. `P0002` means the lead was not found. `42501` is an auth failure. Calling it with the lead's current state is a dry refusal and still returns `allowed_to_states`.

Lost and Rejected need `p_reason_code`. Meeting arranged needs `p_occurred_at`. Won may take `p_deal_value_gbp` (zero or more). `event` is a normal client outcome when one already makes that move, and `stage_moved` when it does not. The seat timeline shows `stage_moved` as "Moved from X to Y".

Rejected stays staff-undo only. Won and expired are locked. A lost lead can return to In outreach while its allocation is still active and no other open lead exists for the company.

## 18. Create a client (0065, staging)
`admin_create_client_and_user(p_name, p_email, p_role default 'admin', p_display_name, p_trading_name, p_website, p_first_branch_name, p_first_branch_postcode, p_all_branches, p_client_note, p_user_note)` is one transaction. It returns the client, the user, the invite fields and `readiness`. A client admin or approver defaults to all branches when `p_all_branches` is omitted. The pre-register form sends the checkbox, which starts ticked for those roles. This is the primary path when Kind is Client and the dropdown is "+ New client".

`admin_create_client(p_name, p_trading_name, p_website, p_first_branch_name, p_first_branch_postcode, p_note)` returns `{ ok, client_id, branch_id, slug, status: 'paused', readiness, next_step }`. The Clients page Add client button uses this and shows "Client created (paused)". A first branch needs both a name and a UK postcode.

`admin_create_branch(p_client_id, p_name, p_postcode, p_note, p_lat, p_lng)`. The seat omits lat and lng.

`admin_client_readiness(p_client_id)` returns `{ engine_live, ready_to_activate, blockers[], warnings[], checks{} }`. The client page shows "Not producing leads yet" and the blockers in plain words.

`23505` is "A client with that name already exists" or "That email is already linked". `22023` is shown as the database wrote it, including "not a valid UK postcode". `42501` is "You need to be a staff admin with MFA". If the create functions are missing, the form says "New clients arrive shortly". If invite fields come back null, the form says "Access granted" and does not claim an email was sent.

## 22. Website pilot bookings (0071, staging)
`admin_list_users` adds trailing columns `request_id`, `source` and `booking_ref`. A website booking has `source = 'website_pilot'`, `user_id` null, `type = 'pending'` and `status = 'awaiting_approval'`. `name` is the contact, `requested_company` is the company, and `role_note` is the message. `admin_dashboard().users.pending_signups` counts these with the app sign-ups. `pending_website_bookings` is the booking count on its own.

`admin_approve_website_booking(p_request_id, p_client_id, p_role default 'member', p_branch_id default null, p_all_branches default false, p_display_name default null, p_note default null)` pre-registers the email on the chosen client and returns `{ ok, request_id, booking_ref, email, status: 'approved', client_id, preregistration }`. The client must already exist. A member needs one branch or all branches. An empty display name keeps the contact name.

`admin_reject_website_booking(p_request_id, p_note)` returns `{ ok, request_id, booking_ref, email, status: 'rejected', note }`. The note must be at least 3 characters. No account is created and no email is sent. `P0002` is an unknown booking. `22023` is shown as written, including a booking that was already decided.

## LinkedIn context (0057, live shape)
`contact.linkedin_context` is on `get_lead`, `admin_preview_lead_as`, `admin_get_lead.client_view` contacts and `admin_get_lead.contacts`. The key is absent when there is no profile, the person opted out, or the card is locked. Nulls are stripped, so a missing key inside the object is null.

`{ headline, about_summary, current_title, current_company, current_title_since, seniority, previous_roles[{company,title,from,to}], skills[], education[{school,degree,to}], recent_posts[], sources{profile}, fetched_at{profile}, stale }`. There is no `posting_frequency`. `sources` and `fetched_at` have only `profile`. `recent_posts` is empty for now. Do not show reaction or comment counts. `has_career_history` is on `admin_list_leads` and `admin_review_queue`. It is not on `sales.list_leads` until 0058, where it will be the last column.

## Suggested admin menu
| Menu item | Page | Functions |
|---|---|---|
| **Overview** | KPI tiles, review counts, spend today and this month, provider health, failures, switches | `admin_dashboard`, `admin_whoami` |
| **Review queue** | A table of awaiting sign-off, approved awaiting publish and on hold, with contact-count chips. A detail drawer with an "As the BDM sees it" tab and Approve, Send back, Reject and Publish | `admin_review_queue`, `admin_get_lead` (`client_view`), `admin_preview_lead_as`, `admin_signoff_lead`, `admin_publish_lead` |
| **Leads** | All leads, with filters for stage, client, source, date and search, plus paging. The detail page shows research, contacts with TPS flags, drafts, QA, the timeline, costs and actions | `admin_list_leads`, `admin_get_lead`, `admin_lead_action` |
| **Company checks** | Companies House match reviews | `admin_company_reviews`, `admin_resolve_company_review` |
| **Pipeline** | Lead states with counts, and pathway stages with queue depth and dispatch | `admin_pipeline_stages` |
| **Clients** | A client list, then a client page with branches, users, targeting, exclusions, outcomes, spend and settings | `admin_list_clients`, `admin_get_client`, `admin_update_client` |
| **Users** | Staff, client users and pending users, with search. "Pre-register" and "Revoke" buttons. A note to send invites from Supabase Auth | `admin_list_users`, `admin_preregister_user`, `admin_revoke_user` |
| **Act as** (existing) | A picker fed by `admin_list_users` with `type='client_user'` | `admin_list_users`, `start_act_as`, `end_act_as`, `list_act_as_sessions` |
| **Spend** | Totals, by provider, by day (chart), by client, top leads and credit balances | `admin_spend` |
| **Connections** | Agents, stage dispatch, scouts and sources, providers, Vault key presence and cron jobs | `admin_connections` |
| **Sequences** | Empty state for now | `admin_sequences` |
| **Settings** | Caps and switches, each edit with a reason | `admin_settings_get`, `admin_settings_set` |
| **Activity** | The audit log, filtered | `admin_audit_log` |
| **Tasks** | Every BDM's tasks, by client, user or lead | `admin_list_tasks` |

## Gaps and notes
- **No sequences yet.** There are no outreach sequence or cadence tables. `admin_sequences` returns an empty set until we design them.
- **Auth settings can't be read from SQL.** That covers SMTP, URL configuration and MFA policy, which are managed in the Supabase dashboard.
- **Pipeline stages are read-only.** Stage definitions can't be edited from the console on purpose.
- **0063 queues invite emails.** `admin_preregister_user` does not fail when the invite cannot be sent. `invite_sent` means queued. Resend with `admin_resend_invite` for a pending pre-registration.
- **`admin_lead_action('requeue_phones')` costs money.** It spends FullEnrich credits within the caps.
- **Publishing makes leads visible to the client's BDMs straight away.** As of 23:36 UK on 29 Nov, 2 leads are published on live (Munnings Construction at 22:22 and Horticon at 22:40) and 23 are ready. 0055 and 0056 published nothing, and `core.bdm_tasks` was empty on live at that time.
- **`sales.list_leads` glance columns (0055, plus `next_follow_up_at` from 0056):** `decision_makers`, `linkedin_profiles`, `verified_emails`, `callable_mobiles`, `office_switchboard`, `withheld_phones`, `next_follow_up_at`. These are computed from the published cards the BDM sees. `contacts_total` is not the decision-maker count.
- **BDM tasks (0056)** live in `core.bdm_tasks` and are reached only through `sales.list_tasks`, `create_task`, `update_task` and `delete_task`. `p_act_as_session` is the last argument. `p_lead_id` accepts a published lead id. `record_outcome` takes optional `p_follow_up_at` after `p_act_as_session`.
- **LinkedIn context (0057, live shape).** Present on a contact only when a profile was fetched and the card is not opted out or locked. Null keys are omitted. `{ headline, about_summary, current_title, current_company, current_title_since, seniority, previous_roles[{company,title,from,to}], skills[], education[{school,degree,to}], recent_posts[], sources{profile}, fetched_at{profile}, stale }`. There is no `posting_frequency`. `recent_posts` is empty for now. Do not show reaction or comment counts. `has_career_history` is on the admin lists now and will be the last `sales.list_leads` column in 0058.
