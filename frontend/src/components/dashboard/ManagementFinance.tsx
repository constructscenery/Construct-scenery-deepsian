'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { dashboardNewApi, type ProductionPLResponse } from '@/lib/api';

/**
 * Warren's V2 dashboard — Management Financial Overview (MD only).
 * Live production P&L (ex VAT, issued POs and draft labour included) from /api/dashboard/production-pl.
 * Final forecast / projected profit are deliberately not shown until the forecast basis is reconciled.
 */
const money = (n: number | null) => (n === null ? '—' : n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP', maximumFractionDigits: 0 }));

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
          <div className="overflow-x-auto">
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
            <div className="p-5 border-t border-slate-100 space-y-2 text-sm text-slate-700">
              <h3 className="font-semibold text-slate-900">{detail.production_name}</h3>
              <p>Charged labour: {money(detail.labour_charged)} · Charged materials and hire: {money(detail.materials_charged)}</p>
              <p>Management costs (excluded from live P&amp;L): {money(detail.management_costs)}</p>
              <p>Hire: {money(detail.materials_hire)} · Draft timesheets: {detail.draft_timesheets}</p>
              <p className="text-xs text-slate-500">Outstanding commitments are already included in live charged costs. A separate commitment split and final forecast need reconciling first, so no projected profit is shown.</p>
              <Link href="/forecasting" className="text-blue-600 text-sm hover:underline">Open Forecasting</Link>
            </div>
          )}
        </>
      )}
    </section>
  );
}
