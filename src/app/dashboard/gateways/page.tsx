import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PageHeader, StatCard } from '@/components/dashboard/ui';
import { GatewaysManager } from '@/components/dashboard/gateways-manager';
import { gatewayLiveness } from '@/lib/cn';

export const metadata = { title: 'My Gateways' };
export const dynamic = 'force-dynamic';

export default async function GatewaysPage(props: {
  searchParams: Promise<{ network?: string }>;
}) {
  const { network } = await props.searchParams;
  const supabase = await createSupabaseServerClient();

  const [gwRes, netRes] = await Promise.all([
    supabase.from('gate_gateways').select('*').order('created_at', { ascending: true }),
    supabase.from('gate_networks').select('id,name').order('created_at', { ascending: true }),
  ]);

  const gateways = gwRes.data ?? [];
  const networks = netRes.data ?? [];
  const counts = {
    total: gateways.length,
    online: gateways.filter((g) => gatewayLiveness(g) === 'online').length,
    pending: gateways.filter((g) => g.status === 'pending_approval').length,
    stale: gateways.filter((g) => gatewayLiveness(g) === 'stale').length,
  };

  return (
    <>
      <PageHeader
        eyebrow="Gateways"
        title="My Gateways"
        description="The gateway is the Linux machine that represents your home network. Its status is reported by the agent, never by this dashboard."
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Enrolled" value={counts.total} hint="All time" />
        <StatCard label="Online" value={counts.online} hint="Fresh heartbeat (<2m)" tone={counts.online ? 'good' : 'default'} />
        <StatCard label="Awaiting approval" value={counts.pending} hint="Owner action required" tone={counts.pending ? 'warn' : 'default'} />
        <StatCard label="Stale" value={counts.stale} hint="Online but silent >2m" tone={counts.stale ? 'bad' : 'default'} />
      </div>

      <GatewaysManager
        gateways={gateways.map((g) => ({ ...g, liveness: gatewayLiveness(g) }))}
        networks={networks}
        focusNetwork={network ?? null}
      />
    </>
  );
}
