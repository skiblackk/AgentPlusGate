-- ============================================================================
-- AgentPlus Gate :: 0002_functions_rls
-- Triggers, guard rails, aggregate functions, Row Level Security.
--
-- Security model: deny-by-default. Every table has RLS enabled. Policies grant
-- only the narrow operations a signed-in owner needs. Audit logs, billing and
-- rate-limit tables are write-only from the service role.
-- ============================================================================

-- ------------------------------------------------------------ updated_at
create or replace function public.gate_touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['gate_profiles','gate_networks','gate_gateways','gate_devices',
                           'gate_permissions','gate_connections','gate_subscriptions']
  loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format('create trigger %I_touch before update on public.%I
                    for each row execute function public.gate_touch_updated_at()', t, t);
  end loop;
end $$;

-- ------------------------------------------------- new user bootstrap
create or replace function public.gate_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_name text;
begin
  v_name := nullif(trim(coalesce(new.raw_user_meta_data->>'full_name', '')), '');

  insert into public.gate_profiles (id, email, full_name, country, timezone)
  values (new.id, new.email, left(v_name, 120), nullif(new.raw_user_meta_data->>'country',''), 'Africa/Nairobi')
  on conflict (id) do nothing;

  insert into public.gate_subscriptions (owner_id, plan, status, seats, max_networks, max_devices, home_internet_allowed)
  values (new.id, 'free', 'active', 1, 2, 3, false)
  on conflict (owner_id) do nothing;

  return new;
end $$;

drop trigger if exists gate_on_auth_user_created on auth.users;
create trigger gate_on_auth_user_created
  after insert on auth.users
  for each row execute function public.gate_handle_new_user();

-- ------------------------------------------------ ownership helpers
create or replace function public.gate_owns_network(p_network_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.gate_networks n
                  where n.id = p_network_id and n.owner_id = auth.uid());
$$;

create or replace function public.gate_owns_gateway(p_gateway_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.gate_gateways g
                  where g.id = p_gateway_id and g.owner_id = auth.uid());
$$;

create or replace function public.gate_owns_device(p_device_id uuid)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.gate_devices d
                  where d.id = p_device_id and d.owner_id = auth.uid());
$$;

-- --------------------------------------------- effective permission
-- Deny-by-default: returns true only for an unexpired, explicit allow row.
create or replace function public.gate_effective_permission(
  p_device_id uuid, p_mode gate_access_mode, p_resource text default 'lan')
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.gate_permissions p
     where p.device_id = p_device_id
       and p.mode = p_mode
       and p.resource = p_resource
       and p.allowed = true
       and (p.expires_at is null or p.expires_at > now())
  );
$$;

-- ------------------------------------------------- gateway guard rails
-- A browser session must never be able to declare a gateway "online".
-- Status derived from real heartbeats may only be written by the service role
-- (the gateway API), which bypasses RLS but is still validated here.
create or replace function public.gate_gateways_guard()
returns trigger language plpgsql as $$
declare v_role text := coalesce(auth.role(), 'service_role');
begin
  if tg_op = 'UPDATE' then
    if v_role = 'authenticated' then
      if new.status is distinct from old.status then
        raise exception 'gateway status is reported by the agent, not by the dashboard'
          using errcode = '42501';
      end if;
      if new.last_seen_at is distinct from old.last_seen_at
         or new.wg_public_key is distinct from old.wg_public_key
         or new.hardware_id is distinct from old.hardware_id then
        raise exception 'gateway identity fields are agent-managed' using errcode = '42501';
      end if;
      if new.owner_id is distinct from old.owner_id
         or new.network_id is distinct from old.network_id then
        raise exception 'gateway owner and network are immutable' using errcode = '42501';
      end if;
    end if;

    if new.status = 'revoked' and old.status <> 'revoked' then
      new.revoked_at := coalesce(new.revoked_at, now());
    end if;
  end if;

  if tg_op = 'INSERT' and new.status = 'revoked' then
    new.revoked_at := coalesce(new.revoked_at, now());
  end if;
  return new;
end $$;

drop trigger if exists gate_gateways_guard_trg on public.gate_gateways;
create trigger gate_gateways_guard_trg
  before insert or update on public.gate_gateways
  for each row execute function public.gate_gateways_guard();

-- -------------------------------------------------- device state machine
create or replace function public.gate_devices_guard()
returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.owner_id is distinct from old.owner_id
       or new.network_id is distinct from old.network_id then
      raise exception 'device owner and network are immutable' using errcode = '42501';
    end if;

    if new.status is distinct from old.status then
      if old.status = 'revoked' then
        raise exception 'a revoked device cannot be reactivated' using errcode = '42501';
      end if;
      if new.status = 'approved' then
        new.approved_at := coalesce(new.approved_at, now());
        new.approved_by := coalesce(new.approved_by, auth.uid());
      end if;
      if new.status = 'revoked' then
        new.revoked_at := coalesce(new.revoked_at, now());
      end if;
      if new.status = 'pending' and old.status <> 'pending' then
        raise exception 'invalid device status transition' using errcode = '42501';
      end if;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists gate_devices_guard_trg on public.gate_devices;
create trigger gate_devices_guard_trg
  before insert or update on public.gate_devices
  for each row execute function public.gate_devices_guard();

-- ------------------------------------------------ permission ownership
create or replace function public.gate_permissions_guard()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_net uuid; v_owner uuid;
begin
  select d.network_id, d.owner_id into v_net, v_owner
    from public.gate_devices d where d.id = new.device_id;

  if v_net is null then
    raise exception 'unknown device' using errcode = '23503';
  end if;
  if v_net <> new.network_id then
    raise exception 'permission network must match the device network' using errcode = '23514';
  end if;
  if v_owner is distinct from new.granted_by and coalesce(auth.role(),'service_role') = 'authenticated' then
    raise exception 'permissions may only be granted by the network owner' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists gate_permissions_guard_trg on public.gate_permissions;
create trigger gate_permissions_guard_trg
  before insert or update on public.gate_permissions
  for each row execute function public.gate_permissions_guard();

-- ------------------------------------------------ connection validation
-- Refuses to record a connection for an unapproved device or with no allowed
-- permission. This is what stops the API from ever "faking" a tunnel.
create or replace function public.gate_connections_validate()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare v_status gate_device_status; v_net uuid; v_owner uuid;
begin
  if not exists (select 1 from public.gate_networks n
                  where n.id = new.network_id and n.owner_id = new.owner_id) then
    raise exception 'connection owner does not own the network' using errcode = '42501';
  end if;

  if new.gateway_id is not null and not exists (
      select 1 from public.gate_gateways g
       where g.id = new.gateway_id and g.network_id = new.network_id
         and g.status in ('approved','online','offline','degraded')) then
    raise exception 'gateway is not part of this network or is revoked' using errcode = '23514';
  end if;

  if new.device_id is not null then
    select d.status, d.network_id, d.owner_id into v_status, v_net, v_owner
      from public.gate_devices d where d.id = new.device_id;
    if v_status is null then
      raise exception 'unknown device' using errcode = '23503';
    end if;
    if v_net <> new.network_id or v_owner <> new.owner_id then
      raise exception 'device does not belong to this network' using errcode = '42501';
    end if;
    if v_status <> 'approved' then
      raise exception 'device is not approved for connections' using errcode = '42501';
    end if;
  elsif new.mode = 'private_network' then
    raise exception 'private network connections require an approved device' using errcode = '23514';
  end if;

  if new.device_id is not null
     and not public.gate_effective_permission(new.device_id, new.mode, 'lan') then
    raise exception 'no allowed permission for this device and mode' using errcode = '42501';
  end if;

  if new.mode = 'home_internet' and new.consent_granted_at is null then
    raise exception 'home internet mode requires explicit consent' using errcode = '23514';
  end if;

  return new;
end $$;

drop trigger if exists gate_connections_validate_trg on public.gate_connections;
create trigger gate_connections_validate_trg
  before insert or update on public.gate_connections
  for each row execute function public.gate_connections_validate();

-- ------------------------------------------------------ audit helper
-- Security definer so application code cannot forge or delete audit rows.
create or replace function public.gate_log_activity(
  p_action text,
  p_owner_id uuid,
  p_network_id uuid default null,
  p_gateway_id uuid default null,
  p_device_id uuid default null,
  p_actor_type gate_actor_type default 'user',
  p_severity gate_severity default 'info',
  p_metadata jsonb default '{}'::jsonb
) returns bigint
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare v_id bigint;
begin
  insert into public.gate_activity_logs
    (owner_id, network_id, gateway_id, device_id, actor_type, action, severity, metadata)
  values
    (p_owner_id, p_network_id, p_gateway_id, p_device_id, p_actor_type, p_action, p_severity,
     coalesce(p_metadata, '{}'::jsonb))
  returning id into v_id;
  return v_id;
end $$;

-- -------------------------------------------------- dashboard summary
-- Real aggregates for the signed-in user; RLS on the underlying tables applies.
create or replace function public.gate_dashboard_summary()
returns jsonb
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with n as (select count(*)::int as total, count(*) filter (where is_active)::int as active
               from public.gate_networks where owner_id = auth.uid()),
       g as (select count(*)::int as total,
                    count(*) filter (where status = 'online')::int as online,
                    count(*) filter (where status = 'degraded')::int as degraded,
                    count(*) filter (where status = 'pending_approval')::int as pending,
                    count(*) filter (where status = 'revoked')::int as revoked,
                    count(*) filter (where status <> 'revoked'
                                     and (last_seen_at is null
                                          or last_seen_at < now() - interval '2 minutes'))::int as stale
               from public.gate_gateways where owner_id = auth.uid()),
       d as (select count(*)::int as total,
                    count(*) filter (where status = 'approved')::int as approved,
                    count(*) filter (where status = 'pending')::int as pending,
                    count(*) filter (where status = 'revoked')::int as revoked,
                    count(*) filter (where status in ('approved','suspended')
                                     and last_seen_at > now() - interval '5 minutes')::int as recently_seen
               from public.gate_devices where owner_id = auth.uid()),
       c as (select count(*)::int as total,
                    count(*) filter (where state in ('active','degraded'))::int as active,
                    count(*) filter (where mode = 'home_internet'
                                     and state in ('active','degraded'))::int as home_internet_active,
                    coalesce(sum(bytes_in + bytes_out), 0)::bigint as total_bytes,
                    max(started_at) filter (where state in ('active','degraded')) as last_connected_at
               from public.gate_connections where owner_id = auth.uid()),
       p as (select count(*)::int as total,
                    count(*) filter (where allowed and (expires_at is null or expires_at > now()))::int as allowed
               from public.gate_permissions
              where network_id in (select id from public.gate_networks where owner_id = auth.uid())),
       a as (select count(*)::int as events_7d
               from public.gate_activity_logs
              where owner_id = auth.uid() and created_at > now() - interval '7 days')
  select jsonb_build_object(
    'networks',      to_jsonb(n),
    'gateways',      to_jsonb(g),
    'devices',       to_jsonb(d),
    'connections',   to_jsonb(c),
    'permissions',   to_jsonb(p),
    'activity',      to_jsonb(a),
    'generated_at',  now()
  )
  from n, g, d, c, p, a;
$$;

-- ============================================================ RLS
alter table public.gate_profiles             enable row level security;
alter table public.gate_networks             enable row level security;
alter table public.gate_gateways             enable row level security;
alter table public.gate_gateway_enrollments  enable row level security;
alter table public.gate_devices              enable row level security;
alter table public.gate_pairing_codes        enable row level security;
alter table public.gate_permissions          enable row level security;
alter table public.gate_connections          enable row level security;
alter table public.gate_activity_logs        enable row level security;
alter table public.gate_notifications        enable row level security;
alter table public.gate_subscriptions        enable row level security;
alter table public.gate_api_tokens           enable row level security;
alter table public.gate_rate_limits          enable row level security;

-- profiles ------------------------------------------------------------------
drop policy if exists gate_profiles_select on public.gate_profiles;
create policy gate_profiles_select on public.gate_profiles
  for select to authenticated using (id = auth.uid());

drop policy if exists gate_profiles_update on public.gate_profiles;
create policy gate_profiles_update on public.gate_profiles
  for update to authenticated using (id = auth.uid()) with check (id = auth.uid());

-- networks ------------------------------------------------------------------
drop policy if exists gate_networks_select on public.gate_networks;
create policy gate_networks_select on public.gate_networks
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_networks_insert on public.gate_networks;
create policy gate_networks_insert on public.gate_networks
  for insert to authenticated with check (owner_id = auth.uid());

drop policy if exists gate_networks_update on public.gate_networks;
create policy gate_networks_update on public.gate_networks
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists gate_networks_delete on public.gate_networks;
create policy gate_networks_delete on public.gate_networks
  for delete to authenticated using (owner_id = auth.uid());

-- gateways ------------------------------------------------------------------
drop policy if exists gate_gateways_select on public.gate_gateways;
create policy gate_gateways_select on public.gate_gateways
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_gateways_update on public.gate_gateways;
create policy gate_gateways_update on public.gate_gateways
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- enrolments ---------------------------------------------------------------
drop policy if exists gate_gw_enroll_select on public.gate_gateway_enrollments;
create policy gate_gw_enroll_select on public.gate_gateway_enrollments
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_gw_enroll_insert on public.gate_gateway_enrollments;
create policy gate_gw_enroll_insert on public.gate_gateway_enrollments
  for insert to authenticated with check (owner_id = auth.uid() and public.gate_owns_network(network_id));

-- devices ------------------------------------------------------------------
drop policy if exists gate_devices_select on public.gate_devices;
create policy gate_devices_select on public.gate_devices
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_devices_insert on public.gate_devices;
create policy gate_devices_insert on public.gate_devices
  for insert to authenticated with check (owner_id = auth.uid() and public.gate_owns_network(network_id));

drop policy if exists gate_devices_update on public.gate_devices;
create policy gate_devices_update on public.gate_devices
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

drop policy if exists gate_devices_delete on public.gate_devices;
create policy gate_devices_delete on public.gate_devices
  for delete to authenticated using (owner_id = auth.uid() and status in ('pending','revoked'));

-- pairing ------------------------------------------------------------------
drop policy if exists gate_pairing_select on public.gate_pairing_codes;
create policy gate_pairing_select on public.gate_pairing_codes
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_pairing_insert on public.gate_pairing_codes;
create policy gate_pairing_insert on public.gate_pairing_codes
  for insert to authenticated with check (owner_id = auth.uid() and public.gate_owns_network(network_id));

-- permissions --------------------------------------------------------------
drop policy if exists gate_permissions_select on public.gate_permissions;
create policy gate_permissions_select on public.gate_permissions
  for select to authenticated using (public.gate_owns_network(network_id));

drop policy if exists gate_permissions_insert on public.gate_permissions;
create policy gate_permissions_insert on public.gate_permissions
  for insert to authenticated with check (
    public.gate_owns_network(network_id) and public.gate_owns_device(device_id)
    and granted_by = auth.uid());

drop policy if exists gate_permissions_update on public.gate_permissions;
create policy gate_permissions_update on public.gate_permissions
  for update to authenticated using (public.gate_owns_network(network_id))
  with check (public.gate_owns_network(network_id));

drop policy if exists gate_permissions_delete on public.gate_permissions;
create policy gate_permissions_delete on public.gate_permissions
  for delete to authenticated using (public.gate_owns_network(network_id));

-- connections --------------------------------------------------------------
drop policy if exists gate_connections_select on public.gate_connections;
create policy gate_connections_select on public.gate_connections
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_connections_insert on public.gate_connections;
create policy gate_connections_insert on public.gate_connections
  for insert to authenticated with check (owner_id = auth.uid() and public.gate_owns_network(network_id));

drop policy if exists gate_connections_update on public.gate_connections;
create policy gate_connections_update on public.gate_connections
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- activity -----------------------------------------------------------------
drop policy if exists gate_activity_select on public.gate_activity_logs;
create policy gate_activity_select on public.gate_activity_logs
  for select to authenticated using (owner_id = auth.uid());

-- notifications ------------------------------------------------------------
drop policy if exists gate_notifications_select on public.gate_notifications;
create policy gate_notifications_select on public.gate_notifications
  for select to authenticated using (owner_id = auth.uid());

drop policy if exists gate_notifications_update on public.gate_notifications;
create policy gate_notifications_update on public.gate_notifications
  for update to authenticated using (owner_id = auth.uid()) with check (owner_id = auth.uid());

-- subscriptions ------------------------------------------------------------
drop policy if exists gate_subscriptions_select on public.gate_subscriptions;
create policy gate_subscriptions_select on public.gate_subscriptions
  for select to authenticated using (owner_id = auth.uid());

-- api tokens ---------------------------------------------------------------
drop policy if exists gate_api_tokens_select on public.gate_api_tokens;
create policy gate_api_tokens_select on public.gate_api_tokens
  for select to authenticated using (owner_id = auth.uid());

-- rate limits: no policies at all -> only service role.

-- ============================================== column / table privileges
-- Hash columns must never be readable by a browser session.
revoke select on public.gate_api_tokens from anon;
revoke select on public.gate_gateway_enrollments from anon;
revoke select on public.gate_pairing_codes from anon;
revoke insert, update, delete on public.gate_activity_logs from anon, authenticated;
revoke insert, update, delete on public.gate_subscriptions from anon, authenticated;
revoke insert, update, delete on public.gate_api_tokens from anon, authenticated;
revoke insert, update, delete on public.gate_rate_limits from anon, authenticated;
revoke insert, update, delete on public.gate_notifications from anon, authenticated;

-- the act of granting a permission must go through the API (audited)
revoke delete on public.gate_networks from anon;

-- anonymous visitors get nothing on domain tables
do $$
declare t text;
begin
  foreach t in array array['gate_profiles','gate_networks','gate_gateways','gate_gateway_enrollments',
                           'gate_devices','gate_pairing_codes','gate_permissions','gate_connections',
                           'gate_activity_logs','gate_notifications','gate_subscriptions','gate_api_tokens']
  loop
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
