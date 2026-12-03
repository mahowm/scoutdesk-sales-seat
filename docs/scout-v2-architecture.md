# Scout v2: consultant architecture

For: Compass (decisions), Senior Developer (engine and DB), Sales Seat (portal UI and Scout runtime), ScoutDesk Connectors (adapters).
Status: design approved, updated 3 Dec 2026 09:55 UK. Offer any real public signal, and only build a connection once an order needs it. The approved runtime prompt is `lib/scout/v2/system-prompt.md` (verbatim, 09:55 text).

Nothing in this branch is deployed to the live client app. `SCOUT_PLAYBOOK` stays unset on live.

## 0. In one paragraph

Scout v2 does its homework before it says hello, brings a view, and asks the client only about their own business. Pipelines are flexible: a sequence can start from an event or from an audience (a watchlist that is then monitored). Scout sees a short industry shortlist and searches the full library through `search_signals` when it needs more. Admin gets one connector registry, with a gap list. Phase 1 includes target lists (audience-led watchlists, cap 2,000, refreshed weekly, enforced in the engine) and the connector registry. There is no single pilot: once Compass gives a go-ahead, existing and new clients start a new chat with v2 Scout, and old chats stay as they are.

## 6.3 Tools Scout calls

| Tool | Runs as | Backed by | Phase 1 portal behaviour |
|---|---|---|---|
| `research_company` | service role, max 5 per session | `core.research_company` | Called during homework. Missing RPC: continue with the website brief. |
| `search_signals` | service role, max 4 per session | `core.kb_search_signals` | Tool result stays with the model. Fifth call is refused and does not hit the database. |
| `propose_memory_update` / `confirm_memory_update` | client JWT | 0067 RPCs | Tool is offered. Missing RPC returns "not available yet". |
| `note_for_team` | service role | `core.scout_propose_internal_note` | Staff only. Missing RPC returns "not available yet". |
| `update_draft` | portal | session draft | Does not save a sequence. |
| `submit_sequences` | client JWT | `sales.scout_create_sequence` | `maxItems: 1`. Resolves `internal.signal_ids` before the RPC. |
| Request a call | portal button | 0075 | Unchanged. |

## 6.7 Start modes

`settings.start_mode`: `event_led` | `audience_led`. Absent means event-led, so an event-led draft without the field still saves.
`settings.watchlist_action`: `wait_for_signal` | `enrich_now`. Only for audience-led.
Step type `watchlist` in lane `buying_moments`. The client sees `client_settings.summary` only.
Signal roles: `main`, `monitor`, `confirming`, `optional`, `suppressor`.
The buying-moments lane is labelled "Who we watch, and when" for an audience-led sequence. There is no fifth lane.
Watchlist cap 2,000 and weekly refresh are engine rules, not chat rules.
Vocabulary (`core.seq_vocabulary`) must be on staging before a watchlist step can be saved. Until then the portal still builds the draft and the save is rejected by the engine, not corrupted.

## 6.8 search_signals

Input: `query` (3–200 chars), optional `role`, `lane`, `region`, `limit` 1–10 (default 8).
Output: `results[]` of `signal_id`, `name`, `client_label`, `detects`, `roles`, `lane`, `coverage`, `freshness`, `source_type_id`, `connection_status` (`connected` | `not_connected` | `building` | `broken`), `weight`, plus `total_matches` and `note`. Retired sources are omitted. There is no `availability` field.
No vendor name or directory code is returned to the model. `connection_status` is for the model and the team only. It does not gate what Scout offers.
`{{industry_shortlist}}` is at most 15 hits of the same shape, ranked by relevance. `not_connected` rows, including planning, may appear.
The portal resolves each `internal.signal_ids` value through `core.kb_resolve_signal_ids` before `sales.scout_create_sequence`. If that RPC is missing, no directory code is invented.

## 6.9 Connector registry

`/admin/connectors` tabs, no new route:

1. Registry (default): all directory sources from `sales.admin_connector_registry`, with a `connection_status` chip. Filters: connection status, owner, region. A strip counts sources by connection status. A detail editor.
2. Requests: the existing `admin_connector_queue` screen.
3. Gaps: `sales.admin_signal_gaps` and `sales.admin_update_signal_gap`.
4. Health: link to `/admin/connections`.

`sales.admin_connector_registry` is called with `p_connection_status`, `p_owner`, `p_search` and `p_include_unregistered`. `sales.admin_set_connector_status(p_id, p_status, p_note)` is offered to staff. Connected or retired needs Compass's confirmation and a note of at least 10 characters. Any other status needs a note of at least 3. The note is never sent as null. The UI does not auto-flip a status. `sales.admin_update_signal_gap` takes `p_notes`.

## 6.10 Build on order

When a step's source is `not_connected`, `building` or `broken`, the approval screen (staff only) badges it with `connection_status`, the linked queue request, and any key Compass must obtain. The client sees the friendly step name with "Setting up, usually about a week" (or the queue row's estimate). The line does not name the source or the status. It disappears when the step is `connected`. Sequence cards show the same line when the start is waiting. Approval still switches the sequence live. Recommended partial run: connected steps run; waiting steps do not, and switch on when the source becomes `connected`. If the start itself is waiting, the client-facing status is "Setting up".

## 8. Review reasons

Separate from the eight lead-reject reasons. Required for request-changes and reject:

wrong ideal client; wrong buying moments; missing buying moment; source not usable; too broad; too narrow; client-facing wording; other (note required).

The picker blocks the action until one is chosen. If the RPC does not yet accept `p_review_reason_code`, the portal retries with the reason written into the note.

## 10.1 Placeholders

| Placeholder | Filled from |
|---|---|
| `{{today}}` | Europe/London date |
| `{{client_profile}}` | client-safe context fields, or "none yet" |
| `{{website_summary}}` | website brief, or empty |
| `{{industry_guide}}` | "none yet" until `core.kb_industry_playbooks` is readable |
| `{{industry_shortlist}}` | top 10–15 by relevance, including `not_connected` and planning, or "none yet" |
| `{{client_memory}}` | context memory, or "none yet" |
| `{{current_draft}}` | the session draft, or "none yet" |
| `{{call_help_line}}` | `callRequestGuidance` |

`{{trigger_library}}` and `{{filter_library}}` are not injected.

## Rollout

`SCOUT_PLAYBOOK=v2` chooses the edition of a new chat. A chat that already has Scout's replies stays on v1 unless it was started as v2. With the flag unset, every chat stays on v1. The v1.2 playbook in this branch no longer contains "Finance up for renewal" / "Asset finance ending (proposed)".

## RPCs this portal calls, and what happens when they are missing

| RPC | Used for | If missing |
|---|---|---|
| `sales.scout_industry_shortlist` | `{{industry_shortlist}}` | Empty shortlist ("none yet"). Asks for 15 rows. |
| `sales.scout_search_signals` | `search_signals`, counted for the session | Needs a client or a session. The portal refuses the fifth search before the database does. |
| `sales.scout_resolve_signal_ids` | submit resolver | Directory codes are copied onto the save payload only. The model result never includes them. |
| `sales.scout_research_company` | homework once per chat, and the research tool | Cached with the shortlist until the company or industry changes. A missing call uses the website brief, or says research is capped or unavailable. |
| `sales.admin_connector_registry` | Registry tab (`p_connection_status`, `p_owner`, `p_search`, `p_include_unregistered`) | "The registry is not on this database yet." |
| `sales.admin_set_connector_status` | status editor | Message that status changes are not available. Connected and retired need a confirmed note of 10 characters. Other statuses need 3. The note is never null. |
| `sales.admin_signal_gaps` | Gaps tab | "The gap list is not on this database yet." |
| `sales.admin_update_signal_gap` | gap actions | The row stays as it was. |
| `sales.admin_request_sequence_changes` / `sales.admin_reject_sequence_version` | review | Reason is required in the UI. Unknown `p_review_reason_code` is retried inside the note. |

These shapes were not confirmed against staging project `cwjfwoepwuqyusumwfqn` in this change. No migration was applied. No service-role key was used.
