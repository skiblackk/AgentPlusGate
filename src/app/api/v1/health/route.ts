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

  // The agent API exists and is deployed. Report what is actually true:
  // the endpoints exist, the enrolment signing key is configured, and how many
  // gateways have ever enrolled. No invented green ticks.
  const signingKeyConfigured = Boolean(
    process.env.AGENT_ENROLLMENT_SIGNING_KEY &&
      process.env.AGENT_ENROLLMENT_SIGNING_KEY.length >= 32,
  );
  try {
    const admin = createSupabaseAdminClient();
    const { count, error } = await admin
      .from('gate_gateways')
      .select('id', { count: 'exact', head: true })
      .not('agent_secret_hash', 'is', null);
    if (error) {
      checks.gateway_agent_api = { ok: false, detail: `enrolment query failed: ${error.message}` };
    } else if (!signingKeyConfigured) {
      checks.gateway_agent_api = {
        ok: false,
        detail: 'AGENT_ENROLLMENT_SIGNING_KEY is not configured; enrolment is refused',
      };
    } else {
      checks.gateway_agent_api = {
        ok: true,
        detail: `endpoints live, signing key configured, ${count ?? 0} gateway(s) enrolled`,
      };
    }
  } catch (e) {
    checks.gateway_agent_api = {
      ok: false,
      detail: e instanceof Error ? e.message : 'unknown',
    };
  }
  checks.tunnel_provider = {
    ok: false,
    detail: 'phase 3 — WireGuard/Headscale coordination not provisioned',
  };

  const healthy = checks.database.ok && checks.gateway_agent_api.ok;
  return NextResponse.json(
    {
      ok: healthy,
      service: 'agentplus-gate-web',
      version: process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? '0.2.0-phase2',
      environment: process.env.VERCEL_ENV ?? 'local',
      checks,
      duration_ms: Date.now() - started,
      timestamp: new Date().toISOString(),
    },
    { status: healthy ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
