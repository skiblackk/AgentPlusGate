import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server';
import { Card, PageHeader, Notice } from '@/components/dashboard/ui';
import { SettingsForm } from '@/components/dashboard/settings-form';
import { DangerZone } from '@/components/dashboard/danger-zone';
import { relativeTime } from '@/lib/cn';

export const metadata = { title: 'Account Settings' };
export const dynamic = 'force-dynamic';

export default async function SettingsPage() {
  const user = await getSessionUser();
  const supabase = await createSupabaseServerClient();
  if (!user) return null;

  const [profileRes, subRes] = await Promise.all([
    supabase.from('gate_profiles').select('*').eq('id', user.id).maybeSingle(),
    supabase.from('gate_subscriptions').select('*').eq('owner_id', user.id).maybeSingle(),
  ]);

  const profile = profileRes.data;
  const sub = subRes.data;

  return (
    <>
      <PageHeader
        eyebrow="Account"
        title="Account Settings"
        description="Your identity, plan entitlements and account lifecycle."
      />

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card title="Profile" description="Shown to you only — never to other accounts.">
            <SettingsForm
              initial={{
                full_name: profile?.full_name ?? '',
                country: profile?.country ?? '',
                timezone: profile?.timezone ?? 'Africa/Nairobi',
                marketing_opt_in: profile?.marketing_opt_in ?? false,
              }}
              email={user.email ?? ''}
            />
          </Card>

          <DangerZone email={user.email ?? ''} />
        </div>

        <div className="space-y-4">
          <Card title="Plan & entitlements" description="Limits are enforced server-side">
            <dl className="space-y-3">
              <Row label="Plan" value={(sub?.plan ?? 'free').toUpperCase()} highlight />
              <Row label="Status" value={sub?.status ?? 'active'} />
              <Row label="Max networks" value={String(sub?.max_networks ?? 0)} />
              <Row label="Max devices" value={String(sub?.max_devices ?? 0)} />
              <Row label="Home Internet" value={sub?.home_internet_allowed ? 'Included' : 'Not included'} />
              <Row label="Member since" value={profile ? relativeTime(profile.created_at) : '—'} />
            </dl>
            <Notice tone="warn">
              Billing is not connected in Phase 1. Upgrades are applied by AgentPlus support; nothing here
              charges a card.
            </Notice>
          </Card>

          <Card title="Security" description="Session and credentials">
            <ul className="space-y-3 text-[12.5px] text-slate-400">
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                Password sign-in with strong-password policy at registration.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                Session cookies are http-only, rotated by Supabase Auth on every request.
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                Two-factor authentication is planned for Phase 7 and is not active yet.
              </li>
            </ul>
            <form action="/forgot-password" className="mt-4">
              <button className="btn-secondary w-full text-xs">Change password by email</button>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}

function Row({ label, value, highlight }: { label: string; value: string; highlight?: boolean }) {
  return (
    <div className="flex items-center justify-between border-b border-white/[0.05] pb-2.5 last:border-0 last:pb-0">
      <dt className="text-[12.5px] text-slate-400">{label}</dt>
      <dd className={highlight ? 'text-[13px] font-semibold text-cyan-300' : 'text-[13px] font-medium text-slate-100'}>
        {value}
      </dd>
    </div>
  );
}
