'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ChevronRight } from 'lucide-react';
import { dashboardNewApi, type ProductionPLResponse, type ProductionPLItem } from '@/lib/api';

/**
 * Warren's V2 dashboard — Management Financial Overview (MD only).
 * Live production P&L (ex VAT, issued POs and draft labour included) from /api/dashboard/production-pl.
 * Final forecast / projected profit are deliberately not shown until the forecast basis is reconciled.
 */
const money = (n: number | null) => (n === null ? '—' : n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }));

// Phone view status tag: text + colour, never colour alone.
const statusOf = (r: ProductionPLItem) =>
  r.budget_revenue === null ? { label: 'No budget', cls: 'bg-slate-100 text-slate-600' }
    : (r.profit_loss ?? 0) < 0 ? { label: 'Loss', cls: 'bg-red-50 text-red-700' }
      : { label: 'Profit', cls: 'bg-green-50 text-green-700' };

export default function ManagementFinance() {
  const [data, setData] = useState<ProductionPLResponse | null>(null);
  const [error, setError] = useState(false);
  const [selected, setSelected] = useState('');

  useEffect(() => {
    let active = true;
    dashboardNewApi.productionPL()
      .then(v => { if (active) setData(v); })
      .catch(() => { if (active) setError(true); });
    return () => { active = false; };
  }, []);

  const rows = data?.productions ?? [];
  const detail = rows.find(r => r.production_id === selected);

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-100">
        <h2 className="text-slate-900 font-semibold text-sm">Management Financial Overview</h2>
        <p className="text-slate-500 text-xs mt-1">Live production P&amp;L · ex VAT · includes issued POs and draft labour · not a historical week snapshot</p>
      </div>
      {error ? (
        <p role="alert" className="p-5 text-red-600 text-sm">Financial data unavailable.</p>
      ) : !data ? (
        <p className="p-5 text-sm text-slate-500">Loading financial data…</p>
      ) : (
        <>
          {/* Phone (DASH-03): one expandable card per production — same figures as the table. */}
          <ul className="md:hidden divide-y divide-slate-100">
            {rows.map(r => {
              const st = statusOf(r);
              return (
                <li key={r.production_id}>
                  <details className="group">
                    <summary className="flex items-center justify-between gap-3 px-5 py-4 cursor-pointer list-none [&::-webkit-details-marker]:hidden">
                      <span className="flex items-center gap-2 min-w-0">
                        <ChevronRight size={16} className="shrink-0 text-slate-400 transition-transform group-open:rotate-90" />
                        <span className="min-w-0">
                          <span className="block font-semibold text-slate-900 truncate">{r.production_name}</span>
                          <span className="block text-xs text-slate-500">{r.contract_type === 'cost_plus' ? 'Cost Plus' : 'On a Price'} · Live P&amp;L {money(r.profit_loss)}</span>
                        </span>
                      </span>
                      <span className={`shrink-0 text-xs px-2 py-0.5 rounded ${st.cls}`}>{st.label}</span>
                    </summary>
                    <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 px-5 pb-3 text-sm">
                      <dt className="text-slate-600">Budget revenue</dt><dd className="text-right text-slate-900">{money(r.budget_revenue)}</dd>
                      <dt className="text-slate-600">Live charged cost</dt><dd className="text-right text-slate-900">{money(r.labour_charged + r.materials_charged)}</dd>
                      <dt className="text-slate-600">Invoiced</dt><dd className="text-right text-slate-900">{money(r.invoiced_to_date)}</dd>
                      <dt className="text-slate-600">Live P&amp;L</dt><dd className={`text-right font-semibold ${r.profit_loss === null ? 'text-slate-400' : r.profit_loss < 0 ? 'text-red-600' : 'text-green-700'}`}>{money(r.profit_loss)}</dd>
                      <dt className="text-slate-600">Management costs (excluded)</dt><dd className="text-right text-slate-900">{money(r.management_costs)}</dd>
                      <dt className="text-slate-600">Draft timesheets</dt><dd className="text-right text-slate-900">{r.draft_timesheets}</dd>
                      {!!r.labour_attendance && <><dt className="text-slate-600">Draft from attendance</dt><dd className="text-right text-slate-900">{money(r.labour_attendance)}</dd></>}
                      <dt className="text-slate-600">Final forecast</dt><dd className="text-right text-slate-500">Not reconciled</dd>
                    </dl>
                    <div className="flex gap-5 px-5 pb-4 text-sm">
                      <Link href={`/productions/${r.production_id}`} className="text-blue-600 hover:underline">Open production</Link>
                      <Link href={`/cost-report?production_id=${r.production_id}`} className="text-blue-600 hover:underline">Cost report</Link>
                    </div>
                  </details>
                </li>
              );
            })}
          </ul>
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-sm whitespace-nowrap">
              <thead className="bg-slate-50 text-slate-500 text-xs">
                <tr>{['Production', 'Budget revenue', 'Live charged cost', 'Invoiced', 'Live P&L', 'Final forecast'].map(h => <th key={h} className="p-3 text-left">{h}</th>)}</tr>
              </thead>
              <tbody>
                {rows.map(r => (
                  <tr key={r.production_id} className="border-t border-slate-100">
                    <td className="p-3">
                      <button type="button" aria-expanded={r.production_id === selected}
                        onClick={() => setSelected(r.production_id === selected ? '' : r.production_id)}
                        className="text-[#69466F] dark:text-blue-400 font-semibold hover:underline">{r.production_name}</button>
                      <div className="text-xs text-slate-500">{r.contract_type === 'cost_plus' ? 'Cost Plus' : 'On a Price'}</div>
                    </td>
                    <td className="p-3 text-slate-800">{money(r.budget_revenue)}</td>
                    <td className="p-3 text-slate-800">{money(r.labour_charged + r.materials_charged)}</td>
                    <td className="p-3 text-slate-800">{money(r.invoiced_to_date)}</td>
                    <td className={`p-3 font-semibold ${r.profit_loss === null ? 'text-slate-400' : r.profit_loss < 0 ? 'text-red-600' : 'text-green-700'}`}>{money(r.profit_loss)}</td>
                    <td className="p-3 text-slate-500">Not reconciled</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!rows.length && <p className="p-5 text-sm text-slate-500">No active productions.</p>}
          {detail && (
            <div className="hidden md:block p-5 border-t border-slate-100 space-y-2 text-sm text-slate-700">
              <h3 className="font-semibold text-slate-900">{detail.production_name}</h3>
              <p>Charged labour: {money(detail.labour_charged)} · Charged materials and hire: {money(detail.materials_charged)}</p>
              <p>Management costs (excluded from live P&amp;L): {money(detail.management_costs)}</p>
              <p>Hire: {money(detail.materials_hire)} · Draft timesheets: {detail.draft_timesheets}{detail.labour_attendance ? ` · Draft from attendance (no timesheet yet): ${money(detail.labour_attendance)}` : ''}</p>
              <p className="text-xs text-slate-500">Outstanding commitments are already included in live charged costs. A separate commitment split and final forecast need reconciling first, so no projected profit is shown.</p>
              <Link href="/forecasting" className="text-blue-600 text-sm hover:underline">Open Forecasting</Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
