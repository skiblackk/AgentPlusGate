/**
 * Builds a WireGuard client configuration.
 *
 * This is the format the official WireGuard apps import, so a phone can be
 * connected by scanning one QR code long before a native app exists. That is
 * deliberate: the same file is what the Tauri and Flutter clients will consume,
 * so nothing here is throwaway.
 *
 * Rules:
 *  - The private key belongs to the device. It is passed in, written to the
 *    config, and never stored or logged by the server.
 *  - If the endpoint is unknown we refuse to generate a config, because a config
 *    with a placeholder host is worse than a clear error.
 */

export interface ClientConfigInput {
  privateKey: string;
  /** The address this device owns inside the tunnel, e.g. 100.64.0.2/32. */
  address: string;
  /** The gateway's public key. */
  gatewayPublicKey: string;
  /** host:port the device dials. */
  endpoint: string;
  /** DNS servers to push, if any. */
  dns?: string[];
  /** Ranges the device may reach, e.g. the home LAN. */
  allowedIps: string[];
  /** Optional pre-shared key for an extra symmetric layer. */
  presharedKey?: string;
  /** Keepalive keeps NAT mappings open on mobile networks. */
  persistentKeepalive?: number;
}

const KEY_RE = /^[A-Za-z0-9+/]{42}[A-Za-z0-9+/=]{2}$/;

/** Validates hard: a malformed key produces a config that fails silently. */
export function validateEndpoint(endpoint: string | null | undefined): string | null {
  if (!endpoint) return null;
  const m = /^([A-Za-z0-9.-]+|\[[0-9a-fA-F:]+\]):(\d{1,5})$/.exec(endpoint.trim());
  if (!m) return null;
  const port = Number(m[2]);
  if (!Number.isFinite(port) || port < 1 || port > 65535) return null;
  return endpoint.trim();
}

export function buildClientConfig(input: ClientConfigInput): string {
  if (!KEY_RE.test(input.privateKey)) throw new Error('invalid private key');
  if (!KEY_RE.test(input.gatewayPublicKey)) throw new Error('invalid gateway public key');
  if (!input.endpoint) throw new Error('endpoint is required');
  if (!input.allowedIps.length) throw new Error('allowed-ips is required');

  const lines: string[] = [
    '[Interface]',
    `PrivateKey = ${input.privateKey}`,
    `Address = ${input.address}`,
  ];

  if (input.dns?.length) lines.push(`DNS = ${input.dns.join(', ')}`);

  lines.push('', '[Peer]', `PublicKey = ${input.gatewayPublicKey}`);
  if (input.presharedKey) lines.push(`PresharedKey = ${input.presharedKey}`);
  lines.push(`AllowedIPs = ${input.allowedIps.join(', ')}`);
  lines.push(`Endpoint = ${input.endpoint}`);
  // 25s is the value WireGuard's own docs recommend for roaming clients.
  lines.push(`PersistentKeepalive = ${input.persistentKeepalive ?? 25}`);

  return lines.join('\n') + '\n';
}

/** A filename the WireGuard app will accept: no spaces, no slashes. */
export function profileFilename(networkName: string): string {
  const safe = networkName.replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40);
  return `${safe || 'agentplus-gate'}.conf`;
}
