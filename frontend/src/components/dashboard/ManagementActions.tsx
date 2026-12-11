'use client';

import Link from 'next/link';
import type { DashboardData, ForecastVarianceItem } from '@/lib/api';

/**
 * Warren's V2 dashboard — Management Action Centre (MD only).
 * Read-only exceptions built from data the dashboard already loads; each links to the module that resolves it.
 */
type Item = { key: string; label: string; detail: string; href: string };

export default function ManagementActions({ data, variance }: { data: DashboardData | null; variance: ForecastVarianceItem[] | null }) {
  const items: Item[] = [];
  if (data) {
    if (data.pending_approvals.purchase_orders) items.push({ key: 'po', label: 'Purchase orders awaiting approval', detail: String(data.pending_approvals.purchase_orders), href: '/purchase-orders?status=pending' });
    if (data.pending_approvals.timesheets) items.push({ key: 'ts', label: 'Timesheets awaiting approval', detail: String(data.pending_approvals.timesheets), href: '/timesheets?status=pending' });
    for (const p of data.production_pipeline) {
      if (p.days_remaining !== null && p.days_remaining <= 14) {
        items.push({ key: `end-${p.id}`, label: p.name, detail: p.days_remaining < 0 ? 'End date passed' : `${p.days_remaining} days to end date`, href: '/productions/'+p.id });
      }
    }
  }
  for (const v of variance ?? []) {
    if (v.variance_amount > 0) items.push({ key: `forecast-${v.production_id}`, label: v.production_name, detail: 'Reported actual exceeds linked forecast — verify cost basis', href: '/forecasting' });
  }

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100">
        <h2 className="text-slate-900 font-semibold text-sm">Management Action Centre</h2>
        <p className="text-xs text-slate-500 mt-1">Company-wide exceptions · source screens retain production/week or current/completed scope</p>
      </div>
      {(!data || !variance) && <p className="px-5 py-3 text-xs text-amber-700">Some feeds are unavailable or still loading; this list may be incomplete.</p>}
      {items.map(i => (
        <Link key={i.key} href={i.href} className="flex items-center justify-between gap-3 min-h-12 px-4 md:px-5 py-3 border-b border-slate-100 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#69466F]">
          <span className="font-semibold text-sm text-[#69466F]">{i.label}</span>
          <span className="text-xs text-slate-700 text-right shrink-0">{/^\d+$/.test(i.detail)?<span className="rounded-md bg-amber-50 px-2 py-1 font-bold text-amber-900 tabular-nums">{i.detail}</span>:<span className="max-w-28 block whitespace-normal">{i.detail}</span>} <span aria-hidden="true">↗</span></span>
        </Link>
      ))}
      {data && variance && !items.length && <p className="p-5 text-sm text-slate-500">No exceptions reported.</p>}
    </section>
  );
}
