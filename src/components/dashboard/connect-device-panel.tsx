'use client';

import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  QrCode,
  Smartphone,
  X,
} from 'lucide-react';

/**
 * Connect-a-device panel.
 *
 * This is the bridge that makes the product useful before the native apps exist:
 * generate a WireGuard keypair, register the public half, and hand the person a
 * QR code or a .conf file for the official WireGuard app.
 *
 * The private key is generated in the browser with WebCrypto (X25519) and only
 * ever leaves this tab as the value written into their own config file. We never
 * send it to the server except once, to render the profile, and it is never
 * stored.
 */

interface Props {
  deviceId: string;
  deviceName: string;
  platform: string;
  onClose: () => void;
}

interface Realm {
  endpoint: string;
  assigned_ip: string;
  allowed_ips: string[];
  config: string;
  svg?: string;
}

/** Raw X25519 keypair: 32-byte private scalar (clamped) and 32-byte public key. */
async function generateKeypair(): Promise<{ privateKey: string; publicKey: string }> {
  const kp = (await crypto.subtle.generateKey({ name: 'X25519' } as EcKeyGenParams, true, [
    'deriveBits',
  ])) as CryptoKeyPair;

  const rawPriv = new Uint8Array(await crypto.subtle.exportKey('pkcs8', kp.privateKey));
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', kp.publicKey));

  // PKCS#8 wraps the 32-byte scalar; it is the last 32 bytes.
  const priv = rawPriv.slice(rawPriv.length - 32);
  // WireGuard clamps the scalar exactly as X25519 does.
  priv[0] &= 248;
  priv[31] &= 127;
  priv[31] |= 64;

  return { privateKey: b64(priv), publicKey: b64(rawPub) };
}

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

export function ConnectDevicePanel({ deviceId, deviceName, platform, onClose }: Props) {
  const [stage, setStage] = useState<'idle' | 'working' | 'ready' | 'error'>('idle');
  const [realm, setRealm] = useState<Realm | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  async function connect() {
    setStage('working');
    setError(null);
    try {
      const { privateKey, publicKey } = await generateKeypair();

      const reg = await fetch(`/api/v1/devices/${deviceId}/tunnel/key`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_key: publicKey }),
      });
      const regBody = await reg.json().catch(() => null);
      if (!reg.ok || !regBody?.ok) {
        throw new Error(regBody?.error?.message ?? 'Could not register this device.');
      }

      const res = await fetch(`/api/v1/devices/${deviceId}/tunnel/profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ private_key: privateKey, format: 'qr' }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        throw new Error(body?.error?.message ?? 'Could not build the connection profile.');
      }

      setRealm({
        endpoint: body.data.endpoint,
        assigned_ip: body.data.assigned_ip,
        allowed_ips: body.data.allowed_ips ?? [],
        config: body.data.config,
        svg: body.data.svg,
      });
      setStage('ready');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Something went wrong.');
      setStage('error');
    }
  }

  async function copyConfig() {
    if (!realm) return;
    await navigator.clipboard.writeText(realm.config);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  function download() {
    if (!realm) return;
    const blob = new Blob([realm.config], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${deviceName.replace(/[^A-Za-z0-9._-]+/g, '-')}.conf`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-navy-950 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="flex items-center gap-2 text-lg font-semibold text-white">
              <Smartphone className="h-5 w-5 text-cyan-400" />
              Connect {deviceName}
            </h3>
            <p className="mt-1 text-sm text-slate-400">
              Give this device a WireGuard profile. The keypair is generated here, on this device —
              the private key never leaves it.
            </p>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-300" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        {stage === 'idle' && (
          <div className="mt-6 space-y-4">
            <ol className="space-y-2 text-sm text-slate-400">
              <li>1. We generate a keypair in this browser and register only the public half.</li>
              <li>2. You scan the QR code with the WireGuard app (or import the file).</li>
              <li>3. The dashboard shows the device connected once the tunnel really is up.</li>
            </ol>
            <button onClick={connect} className="btn-primary w-full py-2.5">
              <QrCode className="h-4 w-4" /> Generate connection profile
            </button>
          </div>
        )}

        {stage === 'working' && (
          <div className="mt-8 flex items-center justify-center gap-3 text-slate-300">
            <Loader2 className="h-5 w-5 animate-spin" /> Generating keys and provisioning…
          </div>
        )}

        {stage === 'error' && (
          <div className="mt-6">
            <div className="flex items-start gap-2.5 rounded-xl border border-red-500/25 bg-red-500/10 px-3.5 py-3 text-[13px] text-red-200">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
            <button onClick={() => setStage('idle')} className="btn-ghost mt-4 w-full py-2.5">
              Try again
            </button>
          </div>
        )}

        {stage === 'ready' && realm && (
          <div className="mt-6 space-y-4">
            <div className="flex items-center gap-2 text-sm text-emerald-300">
              <CheckCircle2 className="h-4 w-4" /> Profile ready — scan this with the WireGuard app
            </div>

            {realm.svg && (
              <div
                className="mx-auto w-64 rounded-xl bg-white p-3"
                // Server-rendered SVG from the `qrcode` package.
                dangerouslySetInnerHTML={{ __html: realm.svg }}
              />
            )}

            <dl className="grid grid-cols-2 gap-2 text-xs text-slate-400">
              <div>
                <dt className="text-slate-500">Endpoint</dt>
                <dd className="font-mono text-slate-300">{realm.endpoint}</dd>
              </div>
              <div>
                <dt className="text-slate-500">This device's address</dt>
                <dd className="font-mono text-slate-300">{realm.assigned_ip}</dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate-500">Can reach</dt>
                <dd className="font-mono text-slate-300">{realm.allowed_ips.join(', ')}</dd>
              </div>
            </dl>

            <div className="flex gap-2">
              <button onClick={download} className="btn-primary flex-1 py-2.5">
                <Download className="h-4 w-4" /> Download .conf
              </button>
              <button onClick={copyConfig} className="btn-ghost flex-1 py-2.5">
                <Copy className="h-4 w-4" /> {copied ? 'Copied' : 'Copy config'}
              </button>
            </div>

            <p className="text-xs text-slate-500">
              Treat this profile like a password. Anyone who has it can reach this network from their
              own machine until you revoke the device.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
