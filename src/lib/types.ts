/**
 * Shared domain types for AgentPlus Gate.
 * These mirror the `gate_*` Postgres schema and are the single source of truth
 * for the API contracts in `src/lib/types.ts` consumers (REST + UI).
 */

export type GatewayStatus =
  | 'pending_approval'
  | 'approved'
  | 'online'
  | 'offline'
  | 'degraded'
  | 'revoked';

export type DevicePlatform = 'web' | 'windows' | 'macos' | 'linux' | 'android' | 'ios';
export type DeviceStatus = 'pending' | 'approved' | 'suspended' | 'revoked';
export type AccessMode = 'private_network' | 'home_internet';
export type ConnectionState =
  | 'requested'
  | 'authenticating'
  | 'active'
  | 'degraded'
  | 'ended'
  | 'failed';
export type Severity = 'info' | 'warning' | 'critical';
export type Plan = 'free' | 'pro' | 'business';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  country: string | null;
  timezone: string;
  onboarding_completed: boolean;
  marketing_opt_in: boolean;
  created_at: string;
}

export interface Network {
  id: string;
  owner_id: string;
  name: string;
  description: string | null;
  home_country: string | null;
  home_city: string | null;
  lan_subnet: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Gateway {
  id: string;
  network_id: string;
  owner_id: string;
  name: string;
  hardware_id: string;
  identity_public_key: string;
  wg_public_key: string | null;
  wg_interface_address: string | null;
  agent_version: string | null;
  os_name: string | null;
  os_version: string | null;
  status: GatewayStatus;
  last_seen_at: string | null;
  heartbeat_interval_sec: number;
  health: GatewayHealth;
  enrolled_at: string | null;
  approved_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface GatewayHealth {
  cpu_percent?: number;
  memory_percent?: number;
  disk_percent?: number;
  uptime_seconds?: number;
  wg_peer_count?: number;
  wan_ip?: string;
  latency_ms?: number;
  interface_up?: boolean;
  reported_at?: string;
}

export interface Device {
  id: string;
  owner_id: string;
  network_id: string;
  name: string;
  platform: DevicePlatform;
  device_public_key: string | null;
  hardware_fingerprint: string | null;
  os_version: string | null;
  app_version: string | null;
  status: DeviceStatus;
  approved_by: string | null;
  approved_at: string | null;
  last_seen_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface Permission {
  id: string;
  network_id: string;
  device_id: string;
  mode: AccessMode;
  resource: string;
  allowed: boolean;
  granted_by: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface Connection {
  id: string;
  owner_id: string;
  network_id: string;
  gateway_id: string | null;
  device_id: string | null;
  mode: AccessMode;
  state: ConnectionState;
  relay_used: boolean;
  client_public_key: string | null;
  assigned_ip: string | null;
  exit_ip: string | null;
  consent_granted_at: string | null;
  started_at: string;
  activated_at: string | null;
  ended_at: string | null;
  bytes_in: number;
  bytes_out: number;
  last_error: string | null;
}

export interface ActivityLog {
  id: number;
  owner_id: string | null;
  network_id: string | null;
  gateway_id: string | null;
  device_id: string | null;
  actor_type: 'user' | 'gateway' | 'device' | 'system';
  action: string;
  severity: Severity;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface Notification {
  id: string;
  owner_id: string;
  title: string;
  body: string;
  level: Severity;
  link: string | null;
  read_at: string | null;
  created_at: string;
}

export interface Subscription {
  id: string;
  owner_id: string;
  plan: Plan;
  status: 'trialing' | 'active' | 'past_due' | 'canceled';
  seats: number;
  max_networks: number;
  max_devices: number;
  home_internet_allowed: boolean;
  current_period_end: string | null;
}

export interface DashboardSummary {
  networks: { total: number; active: number };
  gateways: {
    total: number;
    online: number;
    degraded: number;
    pending: number;
    revoked: number;
    stale: number;
  };
  devices: { total: number; approved: number; pending: number; revoked: number; recently_seen: number };
  connections: {
    total: number;
    active: number;
    home_internet_active: number;
    total_bytes: number;
    last_connected_at: string | null;
  };
  permissions: { total: number; allowed: number };
  activity: { events_7d: number };
  generated_at: string;
}

/** Envelope every /api/v1 response uses. */
export type ApiSuccess<T> = { ok: true; data: T };
export type ApiFailure = {
  ok: false;
  error: { code: string; message: string; details?: unknown; requestId?: string };
};
export type ApiResult<T> = ApiSuccess<T> | ApiFailure;
