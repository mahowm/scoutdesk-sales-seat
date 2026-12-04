# Staff bots page

The page is `/admin/bots`. It is hidden unless `NEXT_PUBLIC_STAFF_BOTS_PAGE` is exactly `true`. Leave that unset on live. Set it only on the staging site. With the flag off, the nav entry is absent and `/admin/bots` is a 404.

The page calls these sales RPCs from the browser, on the staff member's own session:

- `admin_client_bots`
- `admin_set_client_bot_secret`
- `admin_set_client_routes_enabled` with `p_client_id`, `p_enabled` and `p_reason` (the function on staging has no `p_note` and no act-as argument)
- `admin_list_provisioning_alerts`
- `admin_ack_provisioning_alert`

Webhook URLs and keys are password fields. They are cleared as soon as Save is pressed, are not put in the address bar, and are not written to the console. After a save the page shows only "URL saved" and "Key saved".

`client_bots_connect` and `client_bots_ready` open `/admin/bots?client=<id>`. The query string is the client id only.
