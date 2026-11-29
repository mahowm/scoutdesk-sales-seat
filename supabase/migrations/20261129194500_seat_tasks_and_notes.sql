-- Seat-only tables for the ScoutDesk sales seat.
-- This file is NOT applied by the app and must not be run against the
-- sales project from the client. Apply it yourself, in a separate step,
-- then expose the `seat` schema to the Data API for `authenticated` only.
-- Until then the seat keeps tasks and notes in the browser.

create schema if not exists seat;

create table seat.tasks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  published_lead_id uuid not null,
  title text not null,
  due_on date,
  done_at timestamptz,
  created_at timestamptz not null default now(),
  constraint tasks_title_length check (char_length(title) between 1 and 200)
);

create table seat.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  published_lead_id uuid not null,
  body text not null,
  created_at timestamptz not null default now(),
  constraint notes_body_length check (char_length(body) between 1 and 4000)
);

comment on table seat.tasks is
  'Tasks belonging to one sales seat user. published_lead_id is the sales published lead id, with no foreign key into the sales schema.';
comment on table seat.notes is
  'Notes belonging to one sales seat user. published_lead_id is the sales published lead id, with no foreign key into the sales schema.';

create index tasks_user_lead_idx on seat.tasks (user_id, published_lead_id);
create index notes_user_lead_idx on seat.notes (user_id, published_lead_id);

alter table seat.tasks enable row level security;
alter table seat.notes enable row level security;
alter table seat.tasks force row level security;
alter table seat.notes force row level security;

create policy tasks_owner_all
  on seat.tasks
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy notes_owner_all
  on seat.notes
  for all
  to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

revoke all on schema seat from public, anon;
revoke all on seat.tasks from public, anon;
revoke all on seat.notes from public, anon;

grant usage on schema seat to authenticated;
grant select, insert, update, delete on seat.tasks to authenticated;
grant select, insert, update, delete on seat.notes to authenticated;
