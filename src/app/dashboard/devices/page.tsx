import { createSupabaseServerClient } from '@/lib/supabase/server';
import { PageHeader, StatCard } from '@/components/dashboard/ui';
import { DevicesManager } from '@/components/dashboard/devices-manager';

export const metadata = { title: 'My Devices' };
export const dynamic = 'force-dynamic';

export default async function DevicesPage() {
  const supabase = await createSupabaseServerClient();

  const [devRes, netRes, permRes, subRes] = await Promise.all([
    supabase.from('gate_devices').select('*').order('created_at', { ascending: true }),
    supabase.from('gate_networks').select('id,name').order('created_at', { ascending: true }),
    supabase.from('gate_permissions').select('*'),
    supabase.from('gate_subscriptions').select('max_devices,home_internet_allowed').maybeSingle(),
  ]);

  const devices = devRes.data ?? [];
  const networks = netRes.data ?? [];
  const permissions = permRes.data ?? [];

  const counts = {
    total: devices.filter((d) => d.status !== 'revoked').length,
    approved: devices.filter((d) => d.status === 'approved').length,
    pending: devices.filter((d) => d.status === 'pending').length,
  };

  return (
    <>
      <PageHeader
        eyebrow="Devices"
        title="My Devices"
        description="A device cannot request a tunnel until you approve it. Approval is enforced by a database trigger, not just hidden in the interface."
      />

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <StatCard label="Registered" value={counts.total} hint="Excludes revoked" />
        <StatCard label="Approved" value={counts.approved} hint="Cleared for connections" tone={counts.approved ? 'good' : 'default'} />
        <StatCard label="Pending approval" value={counts.pending} hint="Waiting on you" tone={counts.pending ? 'warn' : 'default'} />
      </div>

      <DevicesManager
        devices={devices}
        networks={networks}
        permissions={permissions}
        limit={subRes.data?.max_devices ?? 0}
        homeInternetAllowed={subRes.data?.home_internet_allowed ?? false}
      />
    </>
  );
}
