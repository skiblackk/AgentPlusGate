import Link from 'next/link';
import {
  ArrowRight,
  Check,
  Cloud,
  Fingerprint,
  Globe2,
  Home,
  Lock,
  MonitorSmartphone,
  Network,
  Router,
  ShieldCheck,
  Terminal,
  Wifi,
  Zap,
} from 'lucide-react';
import { SiteFooter, SiteHeader } from '@/components/site-header';
import { GateMark } from '@/components/logo';
import { ConnectionVisual } from '@/components/landing/connection-visual';

export default function LandingPage() {
  return (
    <>
      <SiteHeader />

      {/* ---------------------------------------------------------- hero */}
      <section className="relative overflow-hidden">
        <div className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute left-1/2 top-[-18rem] h-[36rem] w-[64rem] -translate-x-1/2 rounded-full bg-electric-500/10 blur-[120px]" />
          <div className="absolute right-[-10rem] top-24 h-[24rem] w-[24rem] rounded-full bg-cyan-500/10 blur-[100px]" />
        </div>

        <div className="container-page grid items-center gap-14 py-20 lg:grid-cols-[1.05fr_0.95fr] lg:py-28">
          <div className="animate-fade-up">
            <span className="chip-info">
              <span className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-pulse-ring rounded-full bg-cyan-400" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-cyan-300" />
              </span>
              Phase 1 live · secure web foundation
            </span>

            <h1 className="mt-6 text-balance text-4xl font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl lg:text-[3.4rem]">
              Your home network,
              <br />
              <span className="bg-gradient-to-r from-electric-400 via-cyan-300 to-cyan-400 bg-clip-text text-transparent">
                in your pocket.
              </span>
            </h1>

            <p className="mt-6 max-w-xl text-[17px] leading-relaxed text-slate-400">
              AgentPlus Gate creates an encrypted, authorised path from wherever you are back to
              your home. Reach your own computers, printers and storage — or route your internet
              through your home connection — without exposing anything to the public internet.
            </p>

            <div className="mt-9 flex flex-wrap items-center gap-3">
              <Link href="/register" className="btn-primary px-5 py-3 text-[15px]">
                Create your account <ArrowRight className="h-4 w-4" />
              </Link>
              <Link href="#how" className="btn-secondary px-5 py-3 text-[15px]">
                See how it works
              </Link>
            </div>

            <ul className="mt-9 grid gap-x-6 gap-y-2.5 text-sm text-slate-400 sm:grid-cols-2">
              {[
                'WireGuard-grade encryption',
                'Deny-by-default access',
                'No open ports on your router',
                'Every action audited',
              ].map((item) => (
                <li key={item} className="flex items-center gap-2">
                  <Check className="h-4 w-4 shrink-0 text-cyan-400" />
                  {item}
                </li>
              ))}
            </ul>
          </div>

          <ConnectionVisual />
        </div>
      </section>

      {/* ------------------------------------------------------- trust bar */}
      <section className="border-y border-white/[0.06] bg-navy-900/40">
        <div className="container-page grid gap-6 py-8 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: Lock, label: 'ChaCha20-Poly1305 tunnel', note: 'WireGuard protocol' },
            { icon: Fingerprint, label: 'Device approval', note: 'Nothing connects unapproved' },
            { icon: ShieldCheck, label: 'Row Level Security', note: 'Enforced in Postgres' },
            { icon: Globe2, label: 'Works worldwide', note: 'Nairobi → anywhere' },
          ].map(({ icon: Icon, label, note }) => (
            <div key={label} className="flex items-center gap-3">
              <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.03]">
                <Icon className="h-4.5 w-4.5 text-cyan-300" />
              </span>
              <div>
                <p className="text-sm font-medium text-slate-200">{label}</p>
                <p className="text-xs text-slate-500">{note}</p>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* --------------------------------------------------------- modes */}
      <section id="modes" className="container-page py-24">
        <SectionHeading
          eyebrow="Two ways to connect"
          title="Private access, or your home as your exit point"
          body="A connection is never a black box. AgentPlus Gate shows you exactly which mode is running, what it can reach, and how healthy it is."
        />

        <div className="mt-12 grid gap-6 lg:grid-cols-2">
          <ModeCard
            tone="blue"
            icon={Network}
            tag="Private Network"
            title="Reach your own devices"
            points={[
              'Approved devices only — enforced per device, per mode',
              'Restrict access to named resources and subnets',
              'Perfect for home servers, NAS, printers and desktops',
              'No inbound ports opened on your router',
            ]}
            note="Does not change your normal internet traffic."
          />
          <ModeCard
            tone="cyan"
            icon={Wifi}
            tag="Home Internet"
            title="Use your home connection as your exit"
            points={[
              'All traffic exits through your home gateway',
              'Useful abroad for services tied to your home region',
              'Requires explicit, recorded consent before every session',
              'One tap to disconnect — always visible while active',
            ]}
            note="Slower than local internet when travelling far from home."
          />
        </div>
      </section>

      {/* ----------------------------------------------------- how it works */}
      <section id="how" className="border-y border-white/[0.06] bg-navy-900/30 py-24">
        <div className="container-page">
          <SectionHeading
            eyebrow="How it works"
            title="Three pieces, no guesswork"
            body="The dashboard is the control plane. The gateway agent runs at home. The tunnel is the data plane. Each one reports its own real state."
          />

          <ol className="mt-12 grid gap-6 md:grid-cols-3">
            {[
              {
                icon: Router,
                step: '01',
                title: 'Install the gateway agent',
                body: 'A small Linux service enrols with a single-use token, keeps an outbound-only connection to the coordination service, and reports health every 30 seconds.',
              },
              {
                icon: MonitorSmartphone,
                step: '02',
                title: 'Approve your devices',
                body: 'Every phone, laptop and desktop joining the network is registered and must be explicitly approved by you before it can request a tunnel.',
              },
              {
                icon: Zap,
                step: '03',
                title: 'Connect from anywhere',
                body: 'Choose a network and a mode. The native client negotiates keys with your gateway; the dashboard shows the live state your device actually reports.',
              },
            ].map(({ icon: Icon, step, title, body }) => (
              <li key={step} className="card card-hover p-6">
                <div className="flex items-center justify-between">
                  <span className="grid h-11 w-11 place-items-center rounded-xl bg-gradient-to-br from-electric-500/20 to-cyan-500/10 ring-1 ring-inset ring-cyan-400/20">
                    <Icon className="h-5 w-5 text-cyan-300" />
                  </span>
                  <span className="font-mono text-xs text-slate-600">{step}</span>
                </div>
                <h3 className="mt-5 text-base font-semibold text-white">{title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-slate-400">{body}</p>
              </li>
            ))}
          </ol>

          <div className="mt-8 flex flex-col gap-3 rounded-2xl border border-amber-500/20 bg-amber-500/[0.06] p-5 text-sm text-amber-200/90 sm:flex-row sm:items-center">
            <Cloud className="h-5 w-5 shrink-0" />
            <p>
              <strong className="font-semibold">Honest status:</strong> Phase 1 ships the
              production web control plane, database and security model. The gateway agent and
              tunnel transport land in Phases 2–3 — this site will never show a connection as
              “active” until a real handshake has happened.
            </p>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------- security */}
      <section id="security" className="container-page py-24">
        <div className="grid gap-14 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <SectionHeading
              align="left"
              eyebrow="Security model"
              title="Designed to assume the network is hostile"
              body="AgentPlus Gate never exposes your home devices to the public internet. Access is granted explicitly, checked repeatedly, and recorded permanently."
            />
            <Link href="/register" className="btn-primary mt-8">
              Start securely <ArrowRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            {[
              {
                icon: ShieldCheck,
                title: 'Deny by default',
                body: 'A device reaches nothing until an allow rule exists for that exact mode and resource. Explicit denials always win.',
              },
              {
                icon: Fingerprint,
                title: 'Approval is enforced in the database',
                body: 'Connection requests are rejected by a Postgres trigger if the device is unapproved — not merely hidden in the UI.',
              },
              {
                icon: Lock,
                title: 'No private keys in the database',
                body: 'Only public keys are stored. Enrolment tokens and pairing codes are kept as one-way hashes.',
              },
              {
                icon: Terminal,
                title: 'Full audit trail',
                body: 'Network changes, approvals, grants, revocations and connection requests are written to an append-only log you can review.',
              },
            ].map(({ icon: Icon, title, body }) => (
              <div key={title} className="card p-5">
                <Icon className="h-5 w-5 text-cyan-300" />
                <h3 className="mt-3 text-sm font-semibold text-white">{title}</h3>
                <p className="mt-1.5 text-[13px] leading-relaxed text-slate-400">{body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------- cta */}
      <section className="container-page pb-8">
        <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-gradient-to-br from-navy-850 via-navy-900 to-navy-950 p-10 text-center sm:p-16">
          <div className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-cyan-400/50 to-transparent" />
          <div className="pointer-events-none absolute left-1/2 top-0 h-64 w-[42rem] -translate-x-1/2 rounded-full bg-cyan-500/10 blur-[90px]" />
          <div className="relative">
            <div className="mx-auto mb-6 w-fit"><GateMark size={52} /></div>
            <h2 className="text-balance text-3xl font-semibold tracking-tight text-white sm:text-4xl">
              Leave home. Still be home.
            </h2>
            <p className="mx-auto mt-4 max-w-xl text-slate-400">
              Create a network, enrol a gateway, approve your devices — then connect from
              anywhere with one tap.
            </p>
            <div className="mt-8 flex flex-wrap justify-center gap-3">
              <Link href="/register" className="btn-primary px-6 py-3 text-[15px]">
                Create free account
              </Link>
              <Link href="/login" className="btn-secondary px-6 py-3 text-[15px]">
                I already have one
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section id="company" className="container-page pt-16">
        <div className="flex flex-col items-start gap-4 border-t border-white/[0.06] pt-10 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Home className="h-5 w-5 text-slate-500" />
            <p className="max-w-md text-sm text-slate-500">
              AgentPlus builds secure, practical software for people who move between places.
              Gate is designed and operated from Nairobi, Kenya.
            </p>
          </div>
        </div>
      </section>

      <SiteFooter />
    </>
  );
}

function SectionHeading({
  eyebrow,
  title,
  body,
  align = 'center',
}: {
  eyebrow: string;
  title: string;
  body?: string;
  align?: 'center' | 'left';
}) {
  return (
    <div className={align === 'center' ? 'mx-auto max-w-2xl text-center' : 'max-w-xl'}>
      <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-400/80">
        {eyebrow}
      </p>
      <h2 className="mt-3 text-balance text-3xl font-semibold tracking-tight text-white sm:text-[2.15rem]">
        {title}
      </h2>
      {body && <p className="mt-4 text-[15px] leading-relaxed text-slate-400">{body}</p>}
    </div>
  );
}

function ModeCard({
  tone,
  icon: Icon,
  tag,
  title,
  points,
  note,
}: {
  tone: 'blue' | 'cyan';
  icon: typeof Network;
  tag: string;
  title: string;
  points: string[];
  note: string;
}) {
  const ring = tone === 'blue' ? 'from-electric-500/25 to-electric-500/5' : 'from-cyan-500/25 to-cyan-500/5';
  return (
    <article className="card card-hover relative overflow-hidden p-7">
      <div className={`pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-gradient-to-br ${ring} blur-2xl`} />
      <div className="relative">
        <div className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-xl border border-white/10 bg-white/[0.04]">
            <Icon className="h-4.5 w-4.5 text-cyan-300" />
          </span>
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-cyan-300/90">
            {tag}
          </span>
        </div>
        <h3 className="mt-5 text-xl font-semibold text-white">{title}</h3>
        <ul className="mt-5 space-y-2.5">
          {points.map((p) => (
            <li key={p} className="flex gap-2.5 text-sm text-slate-400">
              <Check className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
              <span>{p}</span>
            </li>
          ))}
        </ul>
        <p className="mt-6 border-t border-white/[0.06] pt-4 text-xs text-slate-500">{note}</p>
      </div>
    </article>
  );
}
