'use client';

import type { ApiResult } from '@/lib/types';

/** Small typed fetch wrapper used by all client components. */
export async function apiFetch<T>(
  path: string,
  init?: RequestInit & { json?: unknown },
): Promise<ApiResult<T>> {
  const { json, ...rest } = init ?? {};
  try {
    const res = await fetch(path, {
      ...rest,
      headers: {
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(rest.headers ?? {}),
      },
      body: json !== undefined ? JSON.stringify(json) : rest.body,
      cache: 'no-store',
    });
    const payload = (await res.json().catch(() => null)) as ApiResult<T> | null;
    if (!payload) {
      return { ok: false, error: { code: 'bad_response', message: `Unexpected response (${res.status}).` } };
    }
    return payload;
  } catch {
    return {
      ok: false,
      error: { code: 'network_error', message: 'Could not reach the server. Check your connection.' },
    };
  }
}
