import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server';
import { PageHeader, StatCard } from '@/components/dashboard/ui';
import { NetworksManager } from '@/components/dashboard/networks-manager';
import type { Network } from '@/lib/types';

export const metadata = { title: 'My Networks' };
export const dynamic = 'force-dynamic';

export default async function NetworksPage() {
  const user = await getSessionUser();
  const supabase = await createSupabaseServerClient();
  if (!user) return null;

  const [netRes, gwRes, devRes, subRes] = await Promise.all([
    supabase.from('gate_networks').select('*').order('created_at', { ascending: true }),
    supabase.from('gate_gateways').select('id,network_id,status'),
    supabase.from('gate_devices').select('id,network_id,status'),
    supabase.from('gate_subscriptions').select('max_networks').eq('owner_id', user.id).maybeSingle(),
  ]);

  const networks = (netRes.data ?? []) as Network[];
  const gateways = gwRes.data ?? [];
  const devices = devRes.data ?? [];

  const enriched = networks.map((n) => ({
    ...n,
    gateway_count: gateways.filter((g) => g.network_id === n.id).length,
    online_gateways: gateways.filter((g) => g.network_id === n.id && g.status === 'online').length,
    device_count: devices.filter((d) => d.network_id === n.id && d.status !== 'revoked').length,
    approved_devices: devices.filter((d) => d.network_id === n.id && d.status === 'approved').length,
  }));

  return (
    <>
      <PageHeader
        eyebrow="Networks"
        title="My Networks"
        description="A network groups the gateway and devices at one physical location. Access is always scoped to a single network."
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatCard label="Networks" value={networks.length} hint={`Plan allows ${subRes.data?.max_networks ?? 0}`} />
        <StatCard label="Gateways" value={gateways.length} hint="Across all networks" />
        <StatCard label="Devices" value={devices.filter((d) => d.status !== 'revoked').length} hint="Active registrations" />
      </div>

      <NetworksManager
        initial={enriched}
        limit={subRes.data?.max_networks ?? 0}
      />
    </>
  );
}
