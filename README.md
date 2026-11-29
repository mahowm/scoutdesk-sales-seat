# ScoutDesk sales seat

Client sales portal for a ScoutDesk trial. A seat holder signs in, confirms with an authenticator app, and works the leads allocated to their client: pipeline, drafts, outcomes, a daily LinkedIn queue, profile, preferences, and (for the right role) act-as.

The sales data lives in the existing Supabase `sales` schema. This app only calls those functions. It does not migrate that database.

## Requirements

- Node.js 22 or newer
- A Supabase project where the `sales` schema is already exposed to the Data API
- Users created in Supabase Auth (this app does not sign up new people)

## Setup

```bash
npm install
cp .env.example .env.local
```

Fill `.env.local` with the public values only:

| Name | Purpose |
| --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Public anon or publishable key. Never a service-role or secret key. |
| `NEXT_PUBLIC_SITE_URL` | Site origin, no trailing slash. Locally `http://localhost:3000`. For the trial `https://app.scoutdesk.co.uk`. |

`NEXT_PUBLIC_*` values are inlined when Next.js builds. Set them in the host before `npm run build`, not only at runtime.

```bash
npm run dev
```

Open `http://localhost:3000`. Sign in, then enrol or enter the authenticator code. Data pages stay closed until the session is AAL2.

## Supabase Auth

In Authentication → URL configuration:

- Site URL: `https://app.scoutdesk.co.uk`
- Redirect URLs:
  - `https://app.scoutdesk.co.uk/auth/callback`
  - `http://localhost:3000/auth/callback`

Additional redirect URLs are required for any other origin, including a Netlify deploy preview, if that origin should be able to finish a magic link.

Magic link and email code both use `signInWithOtp`. The link returns to `/auth/callback`, which exchanges the PKCE `code` (or a `token_hash`) and sends the person to `/mfa`.

If you customise the magic-link email template, this callback also accepts:

```text
{{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=magiclink
```

The default template works when the redirect allow-list includes `/auth/callback`, because the app sets `emailRedirectTo` to that path.

MFA is TOTP via `supabase.auth.mfa`. A session at AAL1 is sent to `/mfa` before any sales call. Every sales function requires AAL2.

Turn on MFA for the project (Authentication → Multi-factor) so enrolment is allowed.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Local dev server |
| `npm run build` | Production build. Output directory is `.next`. |
| `npm start` | Serves the production build |
| `npm test` | Checks allocation warnings, email and phone visibility, opt-out text, and mailto length |

There is no static `out/` export. Netlify runs this Next.js app natively. `netlify.toml` sets the build command to `npm run build`. The build output is `.next`. Do not add `@netlify/plugin-nextjs`, and do not add an SPA catch-all redirect.

## Deploy on Netlify

The site is `scoutdesk-app`. Production `NEXT_PUBLIC_SITE_URL` is `https://app.scoutdesk.co.uk`.

1. Connect the Git repository to the Netlify site. The build command is `npm run build`, from `netlify.toml`. Leave the publish directory unset so Netlify's Next.js runtime serves the app, including `/auth/callback`.
2. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `NEXT_PUBLIC_SITE_URL` (`https://app.scoutdesk.co.uk`) in the site's environment before the production build. These public values are inlined at build time.
3. Add each deploy-preview origin's `/auth/callback` to the Supabase redirect allow-list before relying on magic links there.
4. Deploy. The trial host is `https://app.scoutdesk.co.uk`.

Do not add a service-role key, a database password, or any secret to this project.

## Routes

| Path | Who |
| --- | --- |
| `/login` | Email magic link or one-time code |
| `/auth/callback` | Finishes the email link |
| `/mfa` | TOTP enrolment or verification |
| `/onboarding` | Required profile. Can be skipped until the next sign-in |
| `/leads` | Pipeline board and table, with stage filters |
| `/leads/[id]` | Company, signals and sources, contacts, drafts, outcomes, activity, tasks, notes |
| `/queue` | Up to 10 LinkedIn notes for the London day |
| `/profile` | Profile fields used to fill draft placeholders |
| `/preferences` | Personal and client preferences |
| `/admin` | Staff console. Staff land here after MFA. Client users are sent back to their leads |
| `/admin` | Staff overview from `admin_dashboard`. Menu follows `admin_whoami.can` |
| `/admin/review` | Sign-off queue. Publish asks for confirmation |
| `/admin/leads` and `/admin/leads/[id]` | All leads, filters, paging, and detail |
| `/admin/company-checks` | Companies House match reviews |
| `/admin/pipeline` | Read-only stages and pathways |
| `/admin/clients` and `/admin/clients/[id]` | Clients, branches, and admin-only settings |
| `/admin/users` | Staff, client users, and pending invites. Pre-register does not email |
| `/admin/act-as` | Act-as picker from client users, with a user id fallback. Ending a session returns here |
| `/admin/spend` | Credits and pounds |
| `/admin/connections` | Scouts, providers, vault key presence. Values are not shown |
| `/admin/sequences` | Empty until sequences exist |
| `/admin/settings` | Caps and switches. Edits need a reason |
| `/admin/audit` | Staff audit log |
| `/act-as/history` and `/act-as/history/[sessionId]` | Client admins see act-as sessions on their client. Hidden when the call is refused |

While a staff admin is acting as someone, a banner reads **Acting as {name}** with **End**. The session id is stored in the `sd_act_as` cookie and sent as `p_act_as_session` on every sales call. Read-only sessions disable writes.

## Sales functions

All names and arguments are in `lib/sales/rpc.ts`. Calls go through `supabase.schema("sales").rpc(...)`, which POSTs. `request_redraft` is named there and refused: the control is hidden because the backend has it switched off.

`get_my_profile` decides onboarding. Required fields are name, job title, area covered, and a LinkedIn `/in/` URL. Optional fields are phone, about, products focus, tone, sign-off, and languages. Saves call `upsert_my_profile`.

`get_lead` supplies `locked`, `acting_as`, drafts with sender placeholders filled, and `sender.unfilled_placeholders`.

`record_outcome` takes the published lead, event, reason, note, deal value, time, and person. `bad_data` and `opted_out` require the person. `bad_data` with reason `bounced` is how the backend suppresses that email.

Allocation badges use days left. **80 days or fewer** is a watch. **60 days or fewer** is urgent.

## Sending

Every draft is reviewed and sent by a person.

- Email uses the own-mailbox sender: copy the body, then a `mailto:` link. Open tracking is not part of this seat.
- `lib/sender` is the plug-in point. Warmed mailbox and Instantly are mock adapters. They report that nothing was sent.
- The LinkedIn queue is the day's notes, ready to review and send from the seat holder's own LinkedIn.
- **Mark sent** records `contacted`.

## What the screen shows

- Email is shown only when the lead has `email_permitted` and the address is `provider_verified` or `published`.
- A phone number is shown only when it is TPS/CTPS clear and callable. Registered, unchecked, expired, and masked values stay in the payload and are not rendered.
- A company switchboard arrives as a phone row on the top-ranked contact, flagged with `type`, `kind`, or `is_switchboard`. It is labelled **Office switchboard** on the company, and it is never shown as that person's direct line.
- A first email or LinkedIn note keeps its opt-out. If the draft has none, the seat appends a transparency line and opt-out before copying.
- **Record opt-out** calls `opted_out` for that contact.

## Tasks, notes, and the activity list

`supabase/migrations/20261129194500_seat_tasks_and_notes.sql` creates a `seat` schema with tasks and notes, RLS forced, and policies so a signed-in user can only touch their own rows. **Do not run it from this app, and do not apply it to the sales project as part of the client.** Until someone applies it and exposes `seat` on the Data API, tasks and notes stay in the browser (`localStorage`).

The activity list shows the lead's current stage from `get_lead`, plus outcomes recorded in this browser. `record_outcome` does not return a history, and there is no sales function that lists past outcomes.

The LinkedIn "already sent" memory and the day's queue pin are also browser-only.

## Trial note

Accounts must already exist. An unknown email is not created. After the magic link or code, the authenticator step is mandatory.
