'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowRight, Check, Loader2, Network, Router, ShieldCheck } from 'lucide-react';
import { apiFetch } from '@/lib/api-client';
import type { Network as NetworkRow } from '@/lib/types';

type Step = 1 | 2 | 3;

export function OnboardingWizard({
  defaultName,
  defaultCountry,
  email,
}: {
  defaultName: string;
  defaultCountry: string;
  email: string;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>(1);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [fullName, setFullName] = useState(defaultName);
  const [country, setCountry] = useState(defaultCountry);
  const [netName, setNetName] = useState('My home network');
  const [netCity, setNetCity] = useState('Nairobi');
  const [netSubnet, setNetSubnet] = useState('192.168.1.0/24');
  const [network, setNetwork] = useState<NetworkRow | null>(null);

  async function saveProfile() {
    setError(null);
    setBusy(true);
    const res = await apiFetch('/api/v1/profile', {
      method: 'PATCH',
      json: { full_name: fullName.trim(), country },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setStep(2);
  }

  async function createNetwork() {
    setError(null);
    setBusy(true);
    const res = await apiFetch<NetworkRow>('/api/v1/networks', {
      method: 'POST',
      json: {
        name: netName.trim(),
        home_city: netCity.trim(),
        home_country: country,
        lan_subnet: netSubnet.trim(),
        description: 'Created during onboarding',
      },
    });
    setBusy(false);
    if (!res.ok) return setError(res.error.message);
    setNetwork(res.data);
    setStep(3);
  }

  async function finish() {
    setError(null);
    setBusy(true);
    const res = await apiFetch('/api/v1/profile', {
      method: 'PATCH',
      json: { onboarding_completed: true },
    });
    if (!res.ok) {
      setBusy(false);
      return setError(res.error.message);
    }
    router.replace('/dashboard/gateways');
    router.refresh();
  }

  return (
    <div>
      <Steps step={step} />

      <div className="card mt-8 p-7">
        {error && (
          <div role="alert" className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {step === 1 && (
          <>
            <h2 className="text-xl font-semibold text-white">Let’s start with you</h2>
            <p className="mt-1.5 text-sm text-slate-400">
              Signed in as <span className="text-slate-200">{email}</span>
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="name" className="label">Full name</label>
                <input id="name" className="input" value={fullName} onChange={(e) => setFullName(e.target.value)} />
              </div>
              <div>
                <label htmlFor="country" className="label">Country</label>
                <input id="country" className="input" value={country} onChange={(e) => setCountry(e.target.value)} />
              </div>
            </div>
            <button onClick={saveProfile} disabled={busy || fullName.trim().length < 2} className="btn-primary mt-7">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Continue <ArrowRight className="h-4 w-4" />
            </button>
          </>
        )}

        {step === 2 && (
          <>
            <div className="flex items-center gap-2.5">
              <Network className="h-5 w-5 text-cyan-300" />
              <h2 className="text-xl font-semibold text-white">Describe the network at home</h2>
            </div>
            <p className="mt-1.5 text-sm text-slate-400">
              A network is the group of devices behind your gateway. You can add more later.
            </p>
            <div className="mt-6 grid gap-4 sm:grid-cols-2">
              <div className="sm:col-span-2">
                <label htmlFor="net" className="label">Network name</label>
                <input id="net" className="input" value={netName} onChange={(e) => setNetName(e.target.value)} />
              </div>
              <div>
                <label htmlFor="city" className="label">Home city</label>
                <input id="city" className="input" value={netCity} onChange={(e) => setNetCity(e.target.value)} />
              </div>
              <div>
                <label htmlFor="subnet" className="label">LAN subnet (CIDR)</label>
                <input id="subnet" className="input font-mono text-[13px]" value={netSubnet} onChange={(e) => setNetSubnet(e.target.value)} />
              </div>
            </div>
            <p className="mt-3 text-[11px] leading-relaxed text-slate-500">
              The subnet is metadata used for planning your tunnel route. It is not published anywhere
              and no inbound access to it is created by this step.
            </p>
            <div className="mt-7 flex gap-2.5">
              <button onClick={() => setStep(1)} className="btn-secondary">Back</button>
              <button onClick={createNetwork} disabled={busy || netName.trim().length < 2} className="btn-primary">
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Create network <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </>
        )}

        {step === 3 && (
          <>
            <div className="flex items-center gap-2.5">
              <Router className="h-5 w-5 text-cyan-300" />
              <h2 className="text-xl font-semibold text-white">{network?.name} is ready</h2>
            </div>
            <p className="mt-1.5 text-sm text-slate-400">
              Next, you’ll enrol the gateway agent on the Linux machine that sits on your home network.
            </p>

            <div className="mt-6 rounded-xl border border-white/[0.07] bg-navy-950/60 p-5">
              <p className="text-[13px] font-medium text-slate-200">What the gateway does</p>
              <ul className="mt-3 space-y-2 text-[13px] text-slate-400">
                {[
                  'Enrols with a single-use token, then keeps an outbound-only link to the coordination service.',
                  'Reports CPU, memory, disk, WAN IP and tunnel health every 30 seconds.',
                  'Never exposes your home devices to the public internet.',
                ].map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-400" />
                    {t}
                  </li>
                ))}
              </ul>
            </div>

            <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-3.5 py-3 text-[12px] leading-relaxed text-amber-200/90">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
              The gateway agent is delivered in Phase 2. Until then the dashboard will show this
              gateway as “awaiting agent” rather than pretending it is online.
            </div>

            <button onClick={finish} disabled={busy} className="btn-primary mt-7">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Go to my gateways <ArrowRight className="h-4 w-4" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function Steps({ step }: { step: Step }) {
  const items = ['Profile', 'Network', 'Gateway'];
  return (
    <ol className="flex items-center gap-3">
      {items.map((label, i) => {
        const n = (i + 1) as Step;
        const active = n === step;
        const done = n < step;
        return (
          <li key={label} className="flex flex-1 items-center gap-3">
            <span
              className={
                done
                  ? 'grid h-8 w-8 shrink-0 place-items-center rounded-full bg-cyan-400/15 text-cyan-300 ring-1 ring-inset ring-cyan-400/30'
                  : active
                    ? 'grid h-8 w-8 shrink-0 place-items-center rounded-full bg-gradient-to-br from-electric-500 to-cyan-500 text-white'
                    : 'grid h-8 w-8 shrink-0 place-items-center rounded-full bg-white/[0.05] text-slate-500'
              }
            >
              {done ? <Check className="h-4 w-4" /> : n}
            </span>
            <span className={active ? 'text-sm font-medium text-white' : 'text-sm text-slate-500'}>
              {label}
            </span>
            {i < items.length - 1 && <span className="h-px flex-1 bg-white/10" />}
          </li>
        );
      })}
    </ol>
  );
}
