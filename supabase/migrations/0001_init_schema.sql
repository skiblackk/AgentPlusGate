-- ============================================================================
-- AgentPlus Gate :: 0001_init_schema
-- Core schema. Namespace: gate_*  (co-exists safely with legacy agentplus_* data)
--
-- Key security invariants encoded here:
--   * No private networking keys are ever stored. Only public keys exist.
--   * Secrets (gateway enrolment tokens, pairing codes, API tokens) are stored
--     as SHA-256 hashes only.
--   * Home Internet mode cannot exist without recorded user consent.
-- ============================================================================

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- enums
do $$ begin
  create type gate_gateway_status as enum
    ('pending_approval','approved','online','offline','degraded','revoked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_device_platform as enum
    ('web','windows','macos','linux','android','ios');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_device_status as enum
    ('pending','approved','suspended','revoked');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_access_mode as enum ('private_network','home_internet');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_connection_state as enum
    ('requested','authenticating','active','degraded','ended','failed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_actor_type as enum ('user','gateway','device','system');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_severity as enum ('info','warning','critical');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_plan as enum ('free','pro','business');
exception when duplicate_object then null; end $$;

do $$ begin
  create type gate_subscription_status as enum
    ('trialing','active','past_due','canceled');
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------- profiles
create table if not exists public.gate_profiles (
  id                   uuid primary key references auth.users(id) on delete cascade,
  email                text not null,
  full_name            text,
  avatar_url           text,
  country              text,
  timezone             text not null default 'Africa/Nairobi',
  onboarding_completed boolean not null default false,
  marketing_opt_in     boolean not null default false,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  constraint gate_profiles_email_format check (position('@' in email) > 1),
  constraint gate_profiles_full_name_len check (full_name is null or char_length(full_name) <= 120)
);

-- ---------------------------------------------------------------- networks
create table if not exists public.gate_networks (
  id            uuid primary key default gen_random_uuid(),
  owner_id      uuid not null references auth.users(id) on delete cascade,
  name          text not null,
  description   text,
  home_country  text,
  home_city     text,
  lan_subnet    cidr,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint gate_networks_name_len check (char_length(name) between 2 and 80),
  constraint gate_networks_desc_len check (description is null or char_length(description) <= 500),
  constraint gate_networks_owner_name_uniq unique (owner_id, name)
);

-- ---------------------------------------------------------------- gateways
create table if not exists public.gate_gateways (
  id                     uuid primary key default gen_random_uuid(),
  network_id             uuid not null references public.gate_networks(id) on delete cascade,
  owner_id               uuid not null references auth.users(id) on delete cascade,
  name                   text not null,
  hardware_id            text not null,
  identity_public_key    text not null,
  wg_public_key          text,
  wg_interface_address   cidr,
  agent_version          text,
  os_name                text,
  os_version             text,
  status                 gate_gateway_status not null default 'pending_approval',
  last_seen_at           timestamptz,
  heartbeat_interval_sec integer not null default 30,
  health                 jsonb not null default '{}'::jsonb,
  enrolled_at            timestamptz,
  approved_at            timestamptz,
  revoked_at             timestamptz,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  constraint gate_gateways_name_len check (char_length(name) between 2 and 80),
  constraint gate_gateways_hw_uniq unique (hardware_id),
  constraint gate_gateways_heartbeat_range check (heartbeat_interval_sec between 10 and 300),
  constraint gate_gateways_revoked_consistency
    check (status <> 'revoked' or revoked_at is not null)
);

-- ------------------------------------------------- gateway enrolments
-- token_hash only: the plaintext enrolment token is shown once and never stored.
create table if not exists public.gate_gateway_enrollments (
  id                   uuid primary key default gen_random_uuid(),
  network_id           uuid not null references public.gate_networks(id) on delete cascade,
  owner_id             uuid not null references auth.users(id) on delete cascade,
  token_hash           text not null unique,
  label                text,
  expires_at           timestamptz not null,
  used_at              timestamptz,
  consumed_by_gateway  uuid references public.gate_gateways(id) on delete set null,
  created_at           timestamptz not null default now(),
  constraint gate_gw_enroll_expiry check (expires_at > created_at)
);

-- ---------------------------------------------------------------- devices
create table if not exists public.gate_devices (
  id                  uuid primary key default gen_random_uuid(),
  owner_id            uuid not null references auth.users(id) on delete cascade,
  network_id          uuid not null references public.gate_networks(id) on delete cascade,
  name                text not null,
  platform            gate_device_platform not null,
  device_public_key   text,
  hardware_fingerprint text,
  os_version          text,
  app_version         text,
  status              gate_device_status not null default 'pending',
  approved_by         uuid references auth.users(id) on delete set null,
  approved_at         timestamptz,
  last_seen_at        timestamptz,
  revoked_at          timestamptz,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  constraint gate_devices_name_len check (char_length(name) between 2 and 80),
  constraint gate_devices_approved_consistency
    check (status <> 'approved' or approved_at is not null),
  constraint gate_devices_revoked_consistency
    check (status <> 'revoked' or revoked_at is not null),
  constraint gate_devices_fingerprint_uniq unique (network_id, hardware_fingerprint)
);

-- ------------------------------------------------------ device pairing
create table if not exists public.gate_pairing_codes (
  id          uuid primary key default gen_random_uuid(),
  owner_id    uuid not null references auth.users(id) on delete cascade,
  network_id  uuid not null references public.gate_networks(id) on delete cascade,
  code_hash   text not null unique,
  platform    gate_device_platform not null,
  expires_at  timestamptz not null,
  used_at     timestamptz,
  consumed_by_device uuid references public.gate_devices(id) on delete set null,
  created_at  timestamptz not null default now(),
  constraint gate_pairing_expiry check (expires_at > created_at)
);

-- ------------------------------------------------------------ permissions
-- Deny-by-default: a row with allowed=false is an explicit denial and wins.
create table if not exists public.gate_permissions (
  id          uuid primary key default gen_random_uuid(),
  network_id  uuid not null references public.gate_networks(id) on delete cascade,
  device_id   uuid not null references public.gate_devices(id) on delete cascade,
  mode        gate_access_mode not null,
  resource    text not null default 'lan',
  allowed     boolean not null default false,
  granted_by  uuid references auth.users(id) on delete set null,
  expires_at  timestamptz,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  constraint gate_permissions_resource_len check (char_length(resource) between 1 and 120),
  constraint gate_permissions_uniq unique (device_id, mode, resource)
);

-- ------------------------------------------------------------ connections
create table if not exists public.gate_connections (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references auth.users(id) on delete cascade,
  network_id         uuid not null references public.gate_networks(id) on delete cascade,
  gateway_id         uuid references public.gate_gateways(id) on delete set null,
  device_id          uuid references public.gate_devices(id) on delete set null,
  mode               gate_access_mode not null,
  state              gate_connection_state not null default 'requested',
  relay_used         boolean not null default false,
  client_public_key  text,
  assigned_ip        inet,
  exit_ip            inet,
  consent_granted_at timestamptz,
  started_at         timestamptz not null default now(),
  activated_at       timestamptz,
  ended_at           timestamptz,
  bytes_in           bigint not null default 0,
  bytes_out          bigint not null default 0,
  last_error         text,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint gate_connections_bytes_positive check (bytes_in >= 0 and bytes_out >= 0),
  -- Home Internet may only be created by an explicit consent record.
  constraint gate_connections_home_internet_consent
    check (mode <> 'home_internet' or consent_granted_at is not null),
  constraint gate_connections_ended_consistency
    check (state <> 'ended' or ended_at is not null)
);

-- --------------------------------------------------------- activity logs
create table if not exists public.gate_activity_logs (
  id            bigint generated always as identity primary key,
  owner_id      uuid references auth.users(id) on delete set null,
  network_id    uuid references public.gate_networks(id) on delete set null,
  gateway_id    uuid references public.gate_gateways(id) on delete set null,
  device_id     uuid references public.gate_devices(id) on delete set null,
  actor_type    gate_actor_type not null default 'user',
  action        text not null,
  severity      gate_severity not null default 'info',
  metadata      jsonb not null default '{}'::jsonb,
  ip_address    inet,
  created_at    timestamptz not null default now(),
  constraint gate_activity_action_len check (char_length(action) between 3 and 120)
);

-- --------------------------------------------------------- notifications
create table if not exists public.gate_notifications (
  id         uuid primary key default gen_random_uuid(),
  owner_id   uuid not null references auth.users(id) on delete cascade,
  title      text not null,
  body       text not null,
  level      gate_severity not null default 'info',
  link       text,
  read_at    timestamptz,
  created_at timestamptz not null default now()
);

-- --------------------------------------------------------- subscriptions
create table if not exists public.gate_subscriptions (
  id                 uuid primary key default gen_random_uuid(),
  owner_id           uuid not null references auth.users(id) on delete cascade unique,
  plan               gate_plan not null default 'free',
  status             gate_subscription_status not null default 'active',
  seats              integer not null default 1,
  max_networks       integer not null default 1,
  max_devices        integer not null default 3,
  home_internet_allowed boolean not null default false,
  current_period_end timestamptz,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  constraint gate_subscriptions_seats check (seats between 1 and 500)
);

-- ------------------------------------------------------------ API tokens
-- Used by the Go gateway agent and native clients. Hash only.
create table if not exists public.gate_api_tokens (
  id           uuid primary key default gen_random_uuid(),
  owner_id     uuid references auth.users(id) on delete cascade,
  subject_type text not null check (subject_type in ('gateway','device')),
  subject_id   uuid not null,
  token_hash   text not null unique,
  scopes       text[] not null default '{}',
  label        text,
  expires_at   timestamptz,
  revoked_at   timestamptz,
  last_used_at timestamptz,
  created_at   timestamptz not null default now()
);

-- ----------------------------------------------------------- rate limits
create table if not exists public.gate_rate_limits (
  bucket       text not null,
  key          text not null,
  window_start timestamptz not null,
  hits         integer not null default 1,
  primary key (bucket, key, window_start)
);

-- --------------------------------------------------------------- indexes
create index if not exists gate_networks_owner_idx        on public.gate_networks(owner_id);
create index if not exists gate_gateways_owner_idx        on public.gate_gateways(owner_id);
create index if not exists gate_gateways_network_idx      on public.gate_gateways(network_id);
create index if not exists gate_gateways_status_idx       on public.gate_gateways(status, last_seen_at desc);
create index if not exists gate_gw_enroll_owner_idx       on public.gate_gateway_enrollments(owner_id);
create index if not exists gate_gw_enroll_expiry_idx      on public.gate_gateway_enrollments(expires_at);
create index if not exists gate_devices_owner_idx         on public.gate_devices(owner_id);
create index if not exists gate_devices_network_idx       on public.gate_devices(network_id, status);
create index if not exists gate_pairing_owner_idx         on public.gate_pairing_codes(owner_id);
create index if not exists gate_permissions_network_idx   on public.gate_permissions(network_id);
create index if not exists gate_permissions_device_idx    on public.gate_permissions(device_id);
create index if not exists gate_connections_owner_idx     on public.gate_connections(owner_id, started_at desc);
create index if not exists gate_connections_active_idx    on public.gate_connections(owner_id) where state in ('requested','authenticating','active','degraded');
create index if not exists gate_connections_network_idx   on public.gate_connections(network_id, started_at desc);
create index if not exists gate_activity_owner_idx        on public.gate_activity_logs(owner_id, created_at desc);
create index if not exists gate_activity_network_idx      on public.gate_activity_logs(network_id, created_at desc);
create index if not exists gate_notifications_owner_idx   on public.gate_notifications(owner_id, created_at desc);
create index if not exists gate_notifications_unread_idx  on public.gate_notifications(owner_id) where read_at is null;
create index if not exists gate_api_tokens_subject_idx    on public.gate_api_tokens(subject_type, subject_id);
create index if not exists gate_rate_limits_window_idx    on public.gate_rate_limits(window_start);
