import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PageHeader, StatCard } from '@/components/dashboard/ui';
import { ConnectionsManager } from '@/components/dashboard/connections-manager';
import { formatBytes } from '@/lib/cn';

export const metadata = { title: 'Connections' };
export const dynamic = 'force-dynamic';

export default async function ConnectionsPage() {
  const supabase = await createSupabaseServerClient();

  const [connRes, netRes, gwRes, devRes, permRes, subRes] = await Promise.all([
    supabase.from('gate_connections').select('*').order('started_at', { ascending: false }).limit(100),
    supabase.from('gate_networks').select('id,name').order('created_at', { ascending: true }),
    supabase.from('gate_gateways').select('id,network_id,name,status,last_seen_at'),
    supabase.from('gate_devices').select('id,network_id,name,platform,status'),
    supabase.from('gate_permissions').select('*'),
    supabase.from('gate_subscriptions').select('home_internet_allowed').maybeSingle(),
  ]);

  const connections = connRes.data ?? [];
  const active = connections.filter((c) => ['active', 'degraded'].includes(c.state));
  const pending = connections.filter((c) => ['requested', 'authenticating'].includes(c.state));
  const totalBytes = connections.reduce((sum, c) => sum + Number(c.bytes_in) + Number(c.bytes_out), 0);

  return (
    <>
      <PageHeader
        eyebrow="Connections"
        title="Connections"
        description="Request a connection and follow its real state. A request stays “requested” until the gateway agent confirms the tunnel — nothing here can fake a successful connection."
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Active" value={active.length} hint="Confirmed by gateway" tone={active.length ? 'good' : 'default'} />
        <StatCard label="Awaiting gateway" value={pending.length} hint="Requested, not yet up" tone={pending.length ? 'warn' : 'default'} />
        <StatCard label="Total sessions" value={connections.length} hint="All time" />
        <StatCard label="Data transferred" value={formatBytes(totalBytes)} hint="Bidirectional total" />
      </div>

      <ConnectionsManager
        connections={connections}
        networks={netRes.data ?? []}
        gateways={gwRes.data ?? []}
        devices={(devRes.data ?? []).filter((d) => d.status === 'approved')}
        permissions={permRes.data ?? []}
        homeInternetAllowed={subRes.data?.home_internet_allowed ?? false}
      />
    </>
  );
}
