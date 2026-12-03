'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { Filter, Search } from 'lucide-react';
import { useState } from 'react';

export function ActivityFilters({
  severity,
  action,
  total,
}: {
  severity: string;
  action: string;
  total: number;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [term, setTerm] = useState(action);

  function apply(next: { severity?: string; action?: string }) {
    const q = new URLSearchParams(params.toString());
    const sev = next.severity ?? severity;
    const act = next.action ?? action;
    sev ? q.set('severity', sev) : q.delete('severity');
    act ? q.set('action', act) : q.delete('action');
    q.delete('page');
    router.push(`/dashboard/activity?${q.toString()}`);
  }

  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-slate-500">
          <Filter className="h-3.5 w-3.5" /> Severity
        </span>
        {['', 'info', 'warning', 'critical'].map((s) => (
          <button
            key={s || 'all'}
            onClick={() => apply({ severity: s })}
            className={
              severity === s
                ? 'chip-info !text-[10px]'
                : 'chip bg-white/[0.05] !text-[10px] text-slate-400 ring-1 ring-inset ring-white/10 hover:bg-white/[0.09]'
            }
          >
            {s || 'all'}
          </button>
        ))}
        <span className="ml-2 text-[11px] text-slate-600">{total} events</span>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          apply({ action: term.trim() });
        }}
        className="relative w-full sm:w-64"
      >
        <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Filter by action, e.g. device."
          className="input !py-2 pl-9 text-[12.5px]"
          aria-label="Filter activity by action"
        />
      </form>
    </div>
  );
}
