import { redirect } from 'next/navigation';
import { getSessionUser, createSupabaseServerClient } from '@/lib/supabase/server';
import { Logo } from '@/components/logo';
import { OnboardingWizard } from '@/components/onboarding/onboarding-wizard';
import { LogoutButton } from '@/components/logout-button';

export const metadata = { title: 'Set up your account' };
export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login?next=/onboarding');

  const supabase = await createSupabaseServerClient();
  const { data: profile } = await supabase
    .from('gate_profiles')
    .select('full_name,onboarding_completed,country')
    .eq('id', user.id)
    .maybeSingle();

  if (profile?.onboarding_completed) redirect('/dashboard');

  return (
    <div className="min-h-screen">
      <header className="border-b border-white/[0.06]">
        <div className="container-page flex h-16 items-center justify-between">
          <Logo />
          <LogoutButton />
        </div>
      </header>
      <main className="container-page max-w-3xl py-12">
        <OnboardingWizard
          defaultName={profile?.full_name ?? ''}
          defaultCountry={profile?.country ?? 'Kenya'}
          email={user.email ?? ''}
        />
      </main>
    </div>
  );
}
