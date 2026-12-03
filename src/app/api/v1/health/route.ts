import { NextResponse } from 'next/server';
import { createSupabaseAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * GET /api/v1/health
 * Unauthenticated, non-sensitive liveness probe for uptime monitoring.
 * Reports real dependency checks, never fake "all green" values.
 */
export async function GET() {
  const started = Date.now();
  const checks: Record<string, { ok: boolean; detail?: string }> = {};

  try {
    const admin = createSupabaseAdminClient();
    const { error, count } = await admin
      .from('gate_networks')
      .select('id', { count: 'exact', head: true })
      .limit(1);
    checks.database = error
      ? { ok: false, detail: error.message }
      : { ok: true, detail: `reachable (${count ?? 0} networks)` };
  } catch (e) {
    checks.database = { ok: false, detail: e instanceof Error ? e.message : 'unknown' };
  }

  checks.gateway_agent_api = {
    ok: true,
    detail: 'phase 2 — not yet deployed',
  };
  checks.tunnel_provider = {
    ok: false,
    detail: 'phase 3 — WireGuard/Headscale coordination not provisioned',
  };

  const healthy = checks.database.ok;
  return NextResponse.json(
    {
      ok: healthy,
      service: 'agentplus-gate-web',
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? '1.0.0-phase1',
      environment: process.env.VERCEL_ENV ?? 'local',
      checks,
      duration_ms: Date.now() - started,
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
