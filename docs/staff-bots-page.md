# Staff bots page

The page is `/admin/bots`, for staff admins only. It is hidden unless `NEXT_PUBLIC_STAFF_BOTS_PAGE` is exactly `true`. Leave that unset on live. Set it only on the staging site.

Before the page renders, the server reads the caller's session. They must be signed in at aal2, with no act-as cookie, and `admin_whoami().role` must be `admin` (the staff role `core.admin_assert(array['admin'])` enforces). It then calls `admin_client_bots` with that same session. `can_set_secrets` false, or any other refusal, is a 404. A missing RPC shows "Not available yet". Clients, signed-out people, operators and act-as sessions get a 404, not a redirect. The nav entry is shown only to staff admins, and only while the flag is on. Operators can read a provisioning alert, but the link to this page is only on an admin's alert.

The page calls these sales RPCs from the browser, on the staff member's own session:

- `admin_client_bots`
- `admin_set_client_bot_secret`
- `admin_set_client_routes_enabled` with `p_client_id`, `p_enabled` and `p_reason` (the function on staging has no `p_note` and no act-as argument)
- `admin_list_provisioning_alerts`
- `admin_ack_provisioning_alert`

Webhook URLs and keys are password fields. They are cleared as soon as Save is pressed, are not put in the address bar, and are not written to the console. After a save the page shows only "URL saved" and "Key saved".

`client_bots_connect`, `client_bots_ready` and `client_bots_failed` open `/admin/bots?client=<id>` for a staff admin while the page is on. The query string is the client id only.
