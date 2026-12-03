import Link from 'next/link';
import { Logo } from '@/components/logo';
import { ShieldCheck } from 'lucide-react';

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-screen lg:grid-cols-[1fr_1.05fr]">
      {/* left: form */}
      <div className="flex flex-col px-6 py-8 sm:px-10">
        <Link href="/" className="w-fit"><Logo /></Link>
        <div className="flex flex-1 items-center justify-center py-10">
          <div className="w-full max-w-[26rem] animate-fade-up">{children}</div>
        </div>
        <p className="text-center text-xs text-slate-600">
          © {new Date().getFullYear()} AgentPlus · Gate
        </p>
      </div>

      {/* right: product panel */}
      <aside className="relative hidden overflow-hidden border-l border-white/[0.06] lg:block">
        <div className="absolute inset-0 bg-gradient-to-br from-navy-900 via-navy-950 to-navy-900" />
        <div className="absolute -left-24 top-1/4 h-[28rem] w-[28rem] rounded-full bg-electric-500/10 blur-[110px]" />
        <div className="absolute -right-20 bottom-0 h-[22rem] w-[22rem] rounded-full bg-cyan-500/10 blur-[100px]" />

        <div className="relative flex h-full flex-col justify-center px-14">
          <blockquote className="max-w-md">
            <p className="text-2xl font-medium leading-snug tracking-tight text-white">
              “The whole point is simple: I shouldn’t have to trust a stranger’s server to reach
              the machines in my own house.”
            </p>
            <footer className="mt-6 text-sm text-slate-500">
              Design principle behind AgentPlus Gate
            </footer>
          </blockquote>

          <div className="mt-12 space-y-3.5">
            {[
              ['End-to-end encrypted', 'WireGuard ChaCha20-Poly1305 transport'],
              ['Approval enforced in Postgres', 'Unapproved devices cannot request a tunnel'],
              ['Append-only audit trail', 'Every grant and revocation is recorded'],
            ].map(([t, d]) => (
              <div key={t} className="flex items-start gap-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                <div>
                  <p className="text-sm font-medium text-slate-200">{t}</p>
                  <p className="text-xs text-slate-500">{d}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </aside>
    </div>
  );
}
