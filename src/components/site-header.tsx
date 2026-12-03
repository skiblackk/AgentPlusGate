import Link from 'next/link';
import { Logo } from '@/components/logo';
import { getSessionUser } from '@/lib/supabase/server';

export async function SiteHeader() {
  const user = await getSessionUser();

  return (
    <header className="sticky top-0 z-40 border-b border-white/[0.06] bg-navy-950/80 backdrop-blur-xl">
      <div className="container-page flex h-16 items-center justify-between">
        <Link href="/" aria-label="AgentPlus Gate home">
          <Logo />
        </Link>

        <nav className="hidden items-center gap-7 text-sm text-slate-400 md:flex">
          <Link href="/#how" className="transition hover:text-white">How it works</Link>
          <Link href="/#modes" className="transition hover:text-white">Connection modes</Link>
          <Link href="/#security" className="transition hover:text-white">Security</Link>
          <Link href="/help" className="transition hover:text-white">Help</Link>
        </nav>

        <div className="flex items-center gap-2.5">
          {user ? (
            <Link href="/dashboard" className="btn-primary">Open dashboard</Link>
          ) : (
            <>
              <Link href="/login" className="btn-ghost hidden sm:inline-flex">Sign in</Link>
              <Link href="/register" className="btn-primary">Get started</Link>
            </>
          )}
        </div>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="mt-24 border-t border-white/[0.06] py-10">
      <div className="container-page grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Logo />
          <p className="mt-4 max-w-xs text-sm leading-relaxed text-slate-500">
            AgentPlus Gate gives you a private, authorised path back to your home network
            from anywhere in the world.
          </p>
        </div>
        <FooterCol
          title="Product"
          links={[
            ['How it works', '/#how'],
            ['Connection modes', '/#modes'],
            ['Security', '/#security'],
            ['Dashboard', '/dashboard'],
          ]}
        />
        <FooterCol
          title="Resources"
          links={[
            ['Help centre', '/help'],
            ['Gateway setup', '/help#gateway'],
            ['Status', '/api/v1/health'],
            ['Release notes', '/help#releases'],
          ]}
        />
        <FooterCol
          title="Company"
          links={[
            ['AgentPlus', '/#company'],
            ['Privacy', '/help#privacy'],
            ['Terms', '/help#terms'],
            ['Contact', 'mailto:support@agentplus.app'],
          ]}
        />
      </div>
      <div className="container-page mt-10 flex flex-col gap-2 border-t border-white/[0.06] pt-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between">
        <p>© {new Date().getFullYear()} AgentPlus. All rights reserved.</p>
        <p>Built in Nairobi · Encrypted end to end</p>
      </div>
    </footer>
  );
}

function FooterCol({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <h4 className="mb-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
        {title}
      </h4>
      <ul className="space-y-2 text-sm text-slate-400">
        {links.map(([label, href]) => (
          <li key={href}>
            <Link href={href} className="transition hover:text-cyan-300">{label}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
