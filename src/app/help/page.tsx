import Link from 'next/link';
import {
  BookOpen,
  Cable,
  ChevronRight,
  CircleHelp,
  KeyRound,
  LifeBuoy,
  Network,
  Router,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { Notice } from '@/components/dashboard/ui';

export const metadata = { title: 'Help Centre' };

const SECTIONS = [
  {
    id: 'start',
    icon: BookOpen,
    title: 'Getting started',
    items: [
      {
        q: 'What do I need to use AgentPlus Gate?',
        a: 'An account, at least one network, and a Linux machine on that network to run the gateway agent. Then register the device you want to connect from and approve it.',
      },
      {
        q: 'Does this change my normal internet?',
        a: 'Not unless you choose Home Internet mode. Private Network mode only adds a route to your home LAN; your normal browsing keeps using whatever connection you already have.',
      },
      {
        q: 'Can I use it on my phone?',
        a: 'Android and iOS apps wrap the platform VPN APIs (VpnService / NetworkExtension) and ship in Phase 6. A browser cannot create a full-device tunnel on its own, so the web app deliberately does not pretend to.',
      },
    ],
  },
  {
    id: 'gateway',
    icon: Router,
    title: 'Gateway setup',
    items: [
      {
        q: 'How does the gateway enrol?',
        a: 'From My Gateways, reserve a gateway and generate an enrolment token. The token is shown once and stored only as a SHA-256 hash. The agent exchanges it for its own credentials, then reports a heartbeat every 30 seconds.',
      },
      {
        q: 'What does “awaiting agent” mean?',
        a: 'You created the gateway record but no agent has connected yet. It is not online, no tunnel exists, and the dashboard will not claim otherwise.',
      },
      {
        q: 'What happens if the agent is revoked?',
        a: 'Revocation is terminal. Its credentials are rejected, heartbeats stop, and any connection requests against it are refused. Register a fresh gateway to come back.',
      },
      {
        q: 'Which Linux distributions are supported?',
        a: 'Ubuntu 22.04/24.04 LTS, Debian 12 and Raspberry Pi OS (64-bit) are the targets for Phase 2. The agent is a static Go binary and packages as a systemd service.',
      },
    ],
  },
  {
    id: 'security',
    icon: ShieldCheck,
    title: 'Security model',
    items: [
      {
        q: 'Are my private keys stored on your servers?',
        a: 'No. Only public keys are persisted. Enrolment tokens and device pairing codes are stored as hashes. Private keys never leave your devices.',
      },
      {
        q: 'What stops another account from reaching my network?',
        a: 'Row Level Security on every table plus ownership checks in every API route. We test this continuously: an automated suite signs in as two separate accounts and asserts that every read, update and delete across tenants is rejected.',
      },
      {
        q: 'Why is everything denied by default?',
        a: 'A device has no access until an explicit allow rule exists for that device, mode and resource. Explicit denials always win, and connection requests are rejected by a database trigger if approval is missing.',
      },
      {
        q: 'How are Home Internet sessions controlled?',
        a: 'They require a recorded consent timestamp (enforced by a database constraint), a paid entitlement, and an explicit disconnect control that is always visible while the mode is active.',
      },
    ],
  },
  {
    id: 'troubleshooting',
    icon: LifeBuoy,
    title: 'Troubleshooting',
    items: [
      {
        q: 'My connection stays at “requested”.',
        a: 'That is correct until a gateway agent confirms the WireGuard handshake. In Phase 1 there is no agent, so requests stay pending by design rather than showing a fake success.',
      },
      {
        q: 'My gateway shows “heartbeat stale”.',
        a: 'The agent was online but has not reported for over two minutes. Check the machine is powered, the service is running (systemctl status agentplus-gate-agent) and outbound HTTPS is allowed.',
      },
      {
        q: 'I get “no allowed permission for this device and mode”.',
        a: 'Grant the mode explicitly in My Devices. Private Network and Home Internet are separate permissions — granting one does not grant the other.',
      },
    ],
  },
];

export default function HelpPage() {
  return (
    <>
      <SiteHeader />

      <main className="container-page max-w-5xl py-14">
        <div className="flex items-center gap-2.5">
          <CircleHelp className="h-5 w-5 text-cyan-300" />
          <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-cyan-400/80">Help Centre</p>
        </div>
        <h1 className="mt-3 text-[32px] font-semibold tracking-tight text-white">
          Answers, and what is still being built
        </h1>
        <p className="mt-3 max-w-2xl text-[15px] leading-relaxed text-slate-400">
          This page documents real behaviour. Where a capability does not exist yet, it says so
          instead of describing it as finished.
        </p>

        <div className="mt-7 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {SECTIONS.map((s) => {
            const Icon = s.icon;
            return (
              <a key={s.id} href={`#${s.id}`} className="card card-hover flex items-center gap-2.5 p-3.5">
                <Icon className="h-4 w-4 shrink-0 text-cyan-300" />
                <span className="text-[12.5px] font-medium text-slate-200">{s.title}</span>
                <ChevronRight className="ml-auto h-3.5 w-3.5 text-slate-600" />
              </a>
            );
          })}
        </div>

        <div className="mt-10 space-y-10">
          {SECTIONS.map((section) => {
            const Icon = section.icon;
            return (
              <section key={section.id} id={section.id} className="scroll-mt-24">
                <h2 className="flex items-center gap-2.5 text-lg font-semibold text-white">
                  <Icon className="h-4.5 w-4.5 text-cyan-300" />
                  {section.title}
                </h2>
                <div className="mt-4 space-y-2.5">
                  {section.items.map((item) => (
                    <details key={item.q} className="card group px-5 py-4 [&_summary::-webkit-details-marker]:hidden">
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-[14px] font-medium text-slate-100">
                        {item.q}
                        <ChevronRight className="h-4 w-4 shrink-0 text-slate-500 transition group-open:rotate-90" />
                      </summary>
                      <p className="mt-2.5 text-[13px] leading-relaxed text-slate-400">{item.a}</p>
                    </details>
                  ))}
                </div>
              </section>
            );
          })}

          <section id="releases" className="scroll-mt-24">
            <h2 className="flex items-center gap-2.5 text-lg font-semibold text-white">
              <Terminal className="h-4.5 w-4.5 text-cyan-300" /> Release notes
            </h2>
            <div className="card mt-4 p-5">
              <div className="flex items-center gap-2">
                <span className="chip-info">v1.0.0-phase1</span>
                <span className="text-[11.5px] text-slate-500">December 2026</span>
              </div>
              <ul className="mt-3 space-y-1.5 text-[13px] text-slate-400">
                <li>• Web application, landing page and full dashboard.</li>
                <li>• Authentication: registration, login, recovery, onboarding.</li>
                <li>• Networks, gateways, devices and permission management.</li>
                <li>• Versioned <code className="font-mono text-cyan-300">/api/v1</code> with typed contracts.</li>
                <li>• PostgreSQL schema with RLS and database-level guard rails.</li>
                <li>• Connection request engine with consent enforcement.</li>
              </ul>
              <div className="mt-4">
                <Notice tone="warn">
                  Gateway agent (Phase 2), real WireGuard transport (Phase 3), Home Internet routing
                  verification (Phase 4), desktop (Phase 5) and mobile (Phase 6) apps are not released yet.
                </Notice>
              </div>
            </div>
          </section>

          <section id="security-contact" className="scroll-mt-24">
            <h2 className="flex items-center gap-2.5 text-lg font-semibold text-white">
              <KeyRound className="h-4.5 w-4.5 text-cyan-300" /> Contact
            </h2>
            <div className="card mt-4 grid gap-4 p-5 sm:grid-cols-2">
              <div>
                <p className="text-[13px] font-medium text-slate-200">Support</p>
                <a href="mailto:support@agentplus.app" className="link text-[13px]">support@agentplus.app</a>
                <p className="mt-1 text-[11.5px] text-slate-500">Accounts, billing, gateway setup.</p>
              </div>
              <div>
                <p className="text-[13px] font-medium text-slate-200">Security disclosure</p>
                <a href="mailto:security@agentplus.app" className="link text-[13px]">security@agentplus.app</a>
                <p className="mt-1 text-[11.5px] text-slate-500">Report a vulnerability responsibly.</p>
              </div>
            </div>
          </section>

          <section id="privacy" className="scroll-mt-24">
            <h2 className="text-lg font-semibold text-white">Privacy &amp; terms (summary)</h2>
            <div className="card prose-gate mt-4 p-5">
              <p>
                AgentPlus Gate stores the minimum needed to operate your account: identity and profile,
                network and device metadata, public keys, permission rules, connection metadata (times,
                byte counts, assigned addresses) and an audit trail. Tunnel contents are never logged.
              </p>
              <p>
                You may only enrol networks and devices you own or are explicitly authorised to manage.
                Gateways transmitting traffic on behalf of users who are not the owner must comply with the
                laws of the network&apos;s jurisdiction. Abuse results in revocation.
              </p>
              <p>
                Account deletion removes your networks, gateways, devices, permissions and history. Audit
                entries may be retained where required for security investigations.
              </p>
            </div>
          </section>
        </div>

        <div className="mt-12 flex flex-col gap-3 rounded-2xl border border-white/[0.08] bg-navy-900/50 p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <Cable className="mt-0.5 h-5 w-5 shrink-0 text-cyan-300" />
            <div>
              <p className="text-sm font-semibold text-white">Still stuck?</p>
              <p className="text-[12.5px] text-slate-400">Email support with your account address and the action id from Activity History.</p>
            </div>
          </div>
          <Link href="/dashboard/activity" className="btn-secondary shrink-0 text-xs">
            <Network className="h-3.5 w-3.5" /> Open activity history
          </Link>
        </div>
      </main>

      <SiteFooter />
    </>
  );
}
