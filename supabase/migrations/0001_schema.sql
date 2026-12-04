-- COMMONS 0001: schema, constraints, RLS.
-- All booking mutations go through SECURITY DEFINER functions (0002+) that are
-- executable by the server role only. Clients never write tables directly.

create extension if not exists btree_gist;
create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- settings
create table app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
-- Production access stays OFF until an administrator configures the dormitory.
insert into app_settings (key, value) values ('access_enabled', 'false'::jsonb);

-- ---------------------------------------------------------------- identity
create table profiles (
  id uuid primary key,
  email text not null unique check (email = lower(email)),
  display_name text not null default '',
  resident_code text not null unique default upper(substr(encode(gen_random_bytes(6), 'hex'), 1, 8)),
  directory_opt_in boolean not null default false,
  notify_email boolean not null default true,
  created_at timestamptz not null default now()
);

create table allowed_email_domains (
  domain text primary key check (domain = lower(domain))
);

-- Approved resident roster. A university account alone does not make a resident.
create table resident_memberships (
  email text primary key check (email = lower(email)),
  active boolean not null default true,
  room_label text,
  note text,
  created_at timestamptz not null default now(),
  deactivated_at timestamptz
);

create table role_assignments (
  profile_id uuid not null references profiles(id) on delete cascade,
  role text not null check (role in ('moderator', 'admin')),
  granted_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  primary key (profile_id, role)
);

-- ---------------------------------------------------------------- resources
create table spaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,
  created_at timestamptz not null default now()
);

create table fairness_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

-- A resource is the smallest bookable unit OR a structural parent (area/table)
-- whose leaves carry the physical occupancy. parent_id is the resource hierarchy.
create table resources (
  id uuid primary key default gen_random_uuid(),
  space_id uuid not null references spaces(id),
  parent_id uuid references resources(id),
  fairness_group_id uuid not null references fairness_groups(id),
  name text not null,
  slug text not null unique,
  category text not null check (category in ('study', 'entertainment', 'music', 'other')),
  kind text not null check (kind in ('room', 'equipment', 'area', 'table', 'seat')),
  capacity int not null check (capacity >= 1),
  bookable boolean not null default true,
  status text not null default 'active' check (status in ('active', 'maintenance', 'hidden')),
  open_min int not null default 480 check (open_min between 0 and 1439),
  close_min int not null default 1440 check (close_min between 1 and 1440),
  equipment text[] not null default '{}',
  rules text,
  photo_url text,
  seat_label text,
  qr_token text not null unique default encode(gen_random_bytes(12), 'hex'),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  check (close_min > open_min)
);
create index resources_parent_idx on resources(parent_id);

create table hours_exceptions (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid references resources(id) on delete cascade, -- null = all resources
  on_date date not null,
  closed boolean not null default false,
  open_min int check (open_min between 0 and 1439),
  close_min int check (close_min between 1 and 1440),
  reason text,
  created_at timestamptz not null default now(),
  check (closed or (open_min is not null and close_min is not null and close_min > open_min))
);
create unique index hours_exceptions_unique on hours_exceptions (coalesce(resource_id, '00000000-0000-0000-0000-000000000000'::uuid), on_date);

-- Versioned policies with effective dates. category NULL = default for all.
create table booking_policies (
  id uuid primary key default gen_random_uuid(),
  version int not null,
  category text check (category in ('study', 'entertainment', 'music', 'other')),
  effective_from timestamptz not null,
  slot_minutes int not null default 30 check (slot_minutes > 0),
  max_minutes int not null default 180,
  chain_max_count int not null default 2,
  chain_max_minutes int not null default 180,
  chain_gap_minutes int not null default 30,
  advance_days int not null default 7,
  daily_minutes int not null default 360,
  max_outstanding int not null default 3,
  checkin_grace_minutes int not null default 15,
  checkin_early_minutes int not null default 10,
  event_threshold int not null default 5,
  event_max_minutes int not null default 360,
  waitlist_hold_minutes int not null default 10,
  note text,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  unique nulls not distinct (category, version)
);

-- ---------------------------------------------------------------- bookings
create table bookings (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id),
  organizer_id uuid not null references profiles(id),
  kind text not null default 'standard' check (kind in ('standard', 'event')),
  status text not null default 'confirmed'
    check (status in ('confirmed', 'checked_in', 'completed', 'cancelled', 'no_show')),
  start_at timestamptz not null,
  end_at timestamptz not null,
  headcount int not null check (headcount >= 1),
  policy_id uuid references booking_policies(id),
  policy_version int,
  checkin_deadline timestamptz not null,
  checked_in_at timestamptz,
  released_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by uuid references profiles(id),
  cancel_reason text,
  event_id uuid,
  idempotency_key text,
  created_at timestamptz not null default now(),
  check (end_at > start_at),
  unique (organizer_id, idempotency_key)
);
create index bookings_org_idx on bookings(organizer_id, start_at);
create index bookings_res_idx on bookings(resource_id, start_at);
create index bookings_status_idx on bookings(status, start_at);

create table booking_participants (
  booking_id uuid not null references bookings(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  role text not null check (role in ('organizer', 'participant')),
  status text not null default 'accepted' check (status in ('accepted', 'left', 'removed')),
  joined_at timestamptz not null default now(),
  primary key (booking_id, profile_id)
);

create table invitations (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings(id) on delete cascade,
  inviter_id uuid not null references profiles(id),
  invitee_id uuid not null references profiles(id),
  status text not null default 'pending'
    check (status in ('pending', 'accepted', 'declined', 'expired', 'revoked')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique (booking_id, invitee_id)
);
create index invitations_invitee_idx on invitations(invitee_id, status);

-- Canonical blocking commitments per person. The exclusion constraint makes
-- simultaneous personal bookings impossible even under concurrency.
create table person_commitments (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  resource_id uuid not null references resources(id),
  fairness_group_id uuid not null references fairness_groups(id),
  category text not null,
  counts_quota boolean not null default true,
  role text not null check (role in ('organizer', 'participant')),
  during tstzrange not null check (not isempty(during)),
  created_at timestamptz not null default now(),
  constraint person_no_overlap exclude using gist (profile_id with =, during with &&),
  unique (booking_id, profile_id)
);
create index person_commitments_group_idx on person_commitments(profile_id, fairness_group_id);

-- Canonical physical occupancy, always written on LEAF resources, so a table
-- reservation, a seat reservation and an area closure all collide correctly.
create table resource_occupancies (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id),
  booking_id uuid references bookings(id) on delete cascade,
  kind text not null check (kind in ('booking', 'event', 'closure', 'hold')),
  during tstzrange not null check (not isempty(during)),
  hold_until timestamptz,
  offer_id uuid,
  closure_id uuid,
  created_at timestamptz not null default now(),
  constraint resource_no_overlap exclude using gist (resource_id with =, during with &&)
);
create index occupancies_booking_idx on resource_occupancies(booking_id);
create index occupancies_hold_idx on resource_occupancies(hold_until) where kind = 'hold';

create table closures (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id),
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  reason text not null,
  created_by uuid not null references profiles(id),
  created_at timestamptz not null default now()
);

create table checkin_events (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references bookings(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  method text not null check (method in ('qr', 'manual')),
  actor_id uuid references profiles(id),
  reason text,
  at timestamptz not null default now()
);

-- ---------------------------------------------------------------- sanctions
create table restrictions (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id),
  kind text not null check (kind in ('warning', 'booking_ban')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text not null,
  booking_id uuid unique references bookings(id),
  status text not null default 'active' check (status in ('active', 'reversed')),
  created_by uuid references profiles(id),
  reversed_by uuid references profiles(id),
  reversed_reason text,
  reversed_at timestamptz,
  created_at timestamptz not null default now()
);
create index restrictions_profile_idx on restrictions(profile_id, status);

create table appeals (
  id uuid primary key default gen_random_uuid(),
  restriction_id uuid not null references restrictions(id),
  profile_id uuid not null references profiles(id),
  message text not null,
  status text not null default 'open' check (status in ('open', 'upheld', 'reversed')),
  decided_by uuid references profiles(id),
  decision_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index appeals_one_open on appeals(restriction_id) where status = 'open';

create table incident_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references profiles(id),
  resource_id uuid references resources(id),
  booking_id uuid references bookings(id),
  description text not null check (length(description) between 5 and 2000),
  status text not null default 'open' check (status in ('open', 'reviewed', 'closed')),
  handled_by uuid references profiles(id),
  handler_note text,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- events
create table event_proposals (
  id uuid primary key default gen_random_uuid(),
  organizer_id uuid not null references profiles(id),
  title text not null check (length(title) between 3 and 120),
  description text,
  category text not null check (category in ('match', 'film', 'birthday', 'other')),
  resource_id uuid not null references resources(id),
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  headcount int not null check (headcount >= 1),
  visibility text not null default 'resident' check (visibility in ('resident', 'invite_only')),
  status text not null default 'collecting_support'
    check (status in ('collecting_support', 'pending_decision', 'approved', 'rejected', 'withdrawn', 'completed')),
  support_threshold int not null,
  permissions_confirmed boolean not null default false,
  decided_by uuid references profiles(id),
  decision_note text,
  decided_at timestamptz,
  booking_id uuid references bookings(id),
  created_at timestamptz not null default now()
);

create table event_support (
  proposal_id uuid not null references event_proposals(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  created_at timestamptz not null default now(),
  primary key (proposal_id, profile_id)
);

create table event_attendees (
  proposal_id uuid not null references event_proposals(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  status text not null check (status in ('joined', 'waitlisted')),
  created_at timestamptz not null default now(),
  primary key (proposal_id, profile_id)
);

-- ---------------------------------------------------------------- waitlist
create table waitlist_entries (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id),
  resource_id uuid not null references resources(id),
  start_at timestamptz not null,
  end_at timestamptz not null check (end_at > start_at),
  headcount int not null check (headcount >= 1),
  status text not null default 'waiting'
    check (status in ('waiting', 'offered', 'accepted', 'expired', 'withdrawn')),
  created_at timestamptz not null default now()
);
create unique index waitlist_no_dupes on waitlist_entries(profile_id, resource_id, start_at, end_at)
  where status in ('waiting', 'offered');

create table waitlist_offers (
  id uuid primary key default gen_random_uuid(),
  entry_id uuid not null references waitlist_entries(id) on delete cascade,
  profile_id uuid not null references profiles(id),
  hold_until timestamptz not null,
  status text not null default 'offered' check (status in ('offered', 'accepted', 'declined', 'expired')),
  booking_id uuid references bookings(id),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- devices
create table devices (
  id uuid primary key default gen_random_uuid(),
  resource_id uuid not null references resources(id),
  name text not null,
  token_hash text not null unique,
  created_by uuid references profiles(id),
  revoked_at timestamptz,
  last_seen_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- notifications
create table notifications (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null default '',
  link text,
  dedupe_key text not null unique,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index notifications_profile_idx on notifications(profile_id, created_at desc);

create table notification_outbox (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid not null references profiles(id) on delete cascade,
  channel text not null default 'email' check (channel in ('email')),
  kind text not null,
  subject text not null,
  body text not null,
  dedupe_key text not null unique,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'skipped')),
  attempts int not null default 0,
  last_error text,
  send_after timestamptz not null default now(),
  sent_at timestamptz,
  created_at timestamptz not null default now()
);
create index outbox_pending_idx on notification_outbox(status, send_after);

-- ---------------------------------------------------------------- audit
create table audit_log (
  id bigserial primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  target_type text,
  target_id text,
  reason text,
  data jsonb not null default '{}'::jsonb
);
create index audit_at_idx on audit_log(at desc);

create table invite_attempts (
  profile_id uuid not null,
  at timestamptz not null default now()
);
create index invite_attempts_idx on invite_attempts(profile_id, at desc);

-- ---------------------------------------------------------------- RLS / grants
-- Default: no direct client access to anything. The server role bypasses RLS.
do $$
declare t record;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t.tablename);
  end loop;
end $$;

alter default privileges in schema public revoke execute on functions from public;

-- Minimal self-service read policies (defence in depth; the app reads through
-- the server). They are created only when Supabase roles exist.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticated') then
    revoke all on all tables in schema public from anon, authenticated;
    -- plpgsql wrapper: the migration owner may lack USAGE on schema auth (hosted Supabase), so
    -- the body must not be resolved at creation time; it is resolved as the calling role.
    create function public.app_uid() returns uuid language plpgsql stable as $f$ begin return auth.uid(); end $f$;
    grant execute on function public.app_uid() to anon, authenticated;
    create policy profiles_self on profiles for select to authenticated using (id = app_uid());
    create policy notifications_self on notifications for select to authenticated using (profile_id = app_uid());
    create policy resources_visible on resources for select to authenticated using (status <> 'hidden');
    create policy bookings_participant on bookings for select to authenticated
      using (organizer_id = app_uid() or exists (
        select 1 from booking_participants bp where bp.booking_id = bookings.id and bp.profile_id = app_uid()));
    create policy participants_self on booking_participants for select to authenticated using (profile_id = app_uid());
    grant select on profiles, notifications, resources, bookings, booking_participants to authenticated;
  end if;
end $$;
