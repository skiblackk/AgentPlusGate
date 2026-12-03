import { Laptop, Router, ShieldCheck, Smartphone, Server } from 'lucide-react';

/**
 * Hero visual: a "live" topology card showing a travelling client, an encrypted
 * tunnel, the home gateway and the devices behind it.
 *
 * Deliberately labelled as a preview: nothing in this component claims a real
 * connection exists. Live state only ever comes from the dashboard.
 */
export function ConnectionVisual() {
  return (
    <div className="relative animate-fade-up lg:pl-4" style={{ animationDelay: '120ms' }}>
      <div className="pointer-events-none absolute -inset-6 -z-10 rounded-[2rem] bg-gradient-to-br from-electric-500/10 via-transparent to-cyan-500/10 blur-2xl" />

      <div className="card overflow-hidden">
        {/* window chrome */}
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-red-400/60" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-400/60" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-400/60" />
          </div>
          <span className="text-[11px] font-medium tracking-wide text-slate-500">Preview</span>
        </div>

        <div className="p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-slate-500">
                Nairobi Home
              </p>
              <p className="mt-1 text-sm text-slate-300">Private Network mode</p>
            </div>
            <span className="chip-offline">
              <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
              Not connected
            </span>
          </div>

          {/* topology */}
          <div className="mt-7 flex items-center justify-between gap-1.5">
            <Node icon={Smartphone} label="You" sub="Abroad" />
            <Link3 label="Tunnel" />
            <Node icon={Router} label="Gateway" sub="At home" accent />
            <Link3 label="LAN" dashed />
            <div className="flex flex-col gap-1.5">
              <MiniNode icon={Laptop} />
              <MiniNode icon={Server} />
            </div>
          </div>

          {/* metrics */}
          <div className="mt-7 grid grid-cols-3 gap-2.5">
            {[
              ['Protocol', 'WireGuard'],
              ['Cipher', 'ChaCha20'],
              ['Exit', 'Home WAN'],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-white/[0.06] bg-navy-950/60 px-3 py-2.5">
                <p className="text-[10px] uppercase tracking-wider text-slate-500">{k}</p>
                <p className="mt-0.5 truncate text-[13px] font-medium text-slate-200">{v}</p>
              </div>
            ))}
          </div>

          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-cyan-400/15 bg-cyan-400/[0.05] px-3.5 py-3">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" />
            <p className="text-[12px] leading-relaxed text-cyan-100/80">
              Zero inbound ports. Your home devices stay invisible to the internet; only
              approved devices on your account can reach them.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

function Node({
  icon: Icon,
  label,
  sub,
  accent,
}: {
  icon: typeof Router;
  label: string;
  sub: string;
  accent?: boolean;
}) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <span
        className={
          accent
            ? 'grid h-12 w-12 place-items-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 shadow-glow'
            : 'grid h-12 w-12 place-items-center rounded-2xl border border-white/10 bg-white/[0.04]'
        }
      >
        <Icon className={accent ? 'h-5 w-5 text-cyan-300' : 'h-5 w-5 text-slate-300'} />
      </span>
      <span className="text-[11px] font-medium text-slate-300">{label}</span>
      <span className="-mt-1 text-[10px] text-slate-500">{sub}</span>
    </div>
  );
}

function MiniNode({ icon: Icon }: { icon: typeof Laptop }) {
  return (
    <span className="grid h-8 w-8 place-items-center rounded-lg border border-white/10 bg-white/[0.03]">
      <Icon className="h-3.5 w-3.5 text-slate-400" />
    </span>
  );
}

function Link3({ label, dashed }: { label: string; dashed?: boolean }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col items-center gap-1">
      <span className="text-[9px] uppercase tracking-wider text-slate-600">{label}</span>
      <span className="relative flex h-px w-full items-center">
        <span
          className={
            dashed
              ? 'h-px w-full border-t border-dashed border-slate-600'
              : 'h-px w-full bg-gradient-to-r from-electric-500/60 via-cyan-400/70 to-cyan-400/40'
          }
        />
        {!dashed && (
          <span className="absolute h-1.5 w-1.5 animate-[pulse_2.5s_ease-in-out_infinite] rounded-full bg-cyan-300 shadow-[0_0_8px_2px_rgba(34,211,238,0.6)]" />
        )}
      </span>
    </div>
  );
}
