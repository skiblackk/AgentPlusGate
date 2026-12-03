import { redirect } from 'next/navigation';
import { createSupabaseServerClient, getSessionUser } from '@/lib/supabase/server';
import { DashboardShell } from '@/components/dashboard/shell';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({ children }: { children: React.ReactNode }) {
  const user = await getSessionUser();
  if (!user) redirect('/login?next=/dashboard');

  const supabase = await createSupabaseServerClient();
  const [{ data: profile }, { data: sub }] = await Promise.all([
    supabase.from('gate_profiles').select('full_name,email,onboarding_completed').eq('id', user.id).maybeSingle(),
    supabase.from('gate_subscriptions').select('plan').eq('owner_id', user.id).maybeSingle(),
  ]);

  if (profile && profile.onboarding_completed === false) redirect('/onboarding');

  return (
    <DashboardShell
      user={{
        email: user.email ?? '',
        name: profile?.full_name ?? user.email?.split('@')[0] ?? 'You',
        plan: sub?.plan ?? 'free',
      }}
    >
      {children}
    </DashboardShell>
  );
}
