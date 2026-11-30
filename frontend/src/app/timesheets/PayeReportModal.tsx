'use client';

import { useEffect, useState } from 'react';
import { Download, Loader2, X, AlertCircle } from 'lucide-react';
import { timesheetsApi, type PayeReport } from '@/lib/api';

interface PayeReportModalProps {
  productions: { id: string; name: string }[];
  onClose: () => void;
}

const fmtGBP = (n: number) =>
  n.toLocaleString('en-GB', { style: 'currency', currency: 'GBP', minimumFractionDigits: 2 });

const currentMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

/** Monthly PAYE report: gross pay, amount deducted and amount actually paid per PAYE crew member. */
export default function PayeReportModal({ productions, onClose }: PayeReportModalProps) {
  const [month, setMonth] = useState(currentMonth());
  const [productionId, setProductionId] = useState('');
  // The last response, tagged with the month/production it was for; loading = no answer yet for the current pick.
  const key = `${month}|${productionId}`;
  const valid = /^\d{4}-\d{2}$/.test(month);
  const [result, setResult] = useState<{ key: string; report: PayeReport | null; error: string } | null>(null);

  useEffect(() => {
    if (!valid) return;
    let cancelled = false;
    timesheetsApi.payeReport({ month, production_id: productionId || undefined })
      .then(r => { if (!cancelled) setResult({ key, report: r, error: '' }); })
      .catch((err: unknown) => {
        if (!cancelled) setResult({ key, report: null, error: err instanceof Error ? err.message : 'Failed to load PAYE report' });
      });
    return () => { cancelled = true; };
  }, [key, month, productionId, valid]);

  const current = result?.key === key ? result : null;
  const loading = valid && !current;
  const report = current?.report ?? null;
  const error = current?.error ?? '';

  const downloadCsv = () => {
    if (!report) return;
    const esc = (v: string | number | null) => {
      const s = v == null ? '' : String(v);
      return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const lines = [
      ['Crew Number', 'Name', 'Timesheets', 'Gross Pay', 'Amount Deducted', 'Actually Paid'].join(','),
      ...report.crew.map(c => [c.crew_number, c.name, c.timesheet_count, c.gross_pay.toFixed(2),
        c.amount_deducted.toFixed(2), c.actually_paid.toFixed(2)].map(esc).join(',')),
      ['', 'Total', '', report.totals.gross_pay.toFixed(2), report.totals.amount_deducted.toFixed(2),
        report.totals.actually_paid.toFixed(2)].map(esc).join(','),
    ];
    const url = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `paye-report-${month}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="px-6 py-4 border-b border-slate-100 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-slate-900 font-semibold text-lg">PAYE Report</h2>
            <p className="text-slate-400 text-xs">
              PAYE crew · finalised timesheets with a week ending in the month · paid pay runs use the amounts paid
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600" aria-label="Close"><X size={18} /></button>
        </div>

        <div className="px-6 py-3 flex flex-wrap items-end gap-3 border-b border-slate-100">
          <label className="text-xs text-slate-500">
            Month
            <input
              type="month"
              value={month}
              onChange={e => setMonth(e.target.value)}
              className="mt-1 block border border-slate-200 rounded-lg px-3 py-1.5 text-sm text-slate-900"
            />
          </label>
          <label className="text-xs text-slate-500">
            Production
            <select
              value={productionId}
              onChange={e => setProductionId(e.target.value)}
              className="mt-1 block border border-slate-200 rounded-lg px-3 py-1.5 text-sm text-slate-900 bg-white"
            >
              <option value="">All productions</option>
              {productions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <button
            onClick={downloadCsv}
            disabled={!report || report.crew.length === 0}
            className="ml-auto flex items-center gap-2 text-slate-700 text-sm border border-slate-200 bg-white rounded-lg px-3 py-2 hover:bg-slate-50 shadow-sm disabled:opacity-60 font-medium"
          >
            <Download size={14} /> Download CSV
          </button>
        </div>

        <div className="overflow-auto px-6 py-4">
          {error && (
            <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg p-3 flex items-start gap-2">
              <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {loading ? (
            <div className="flex items-center justify-center py-10 text-slate-400 text-sm gap-2">
              <Loader2 size={16} className="animate-spin" /> Loading…
            </div>
          ) : report && report.crew.length === 0 ? (
            <p className="text-center text-slate-400 text-sm py-10">No PAYE pay for this month.</p>
          ) : report && (
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-xs text-slate-500">
                  <th className="px-3 py-2 text-left font-semibold">Crew member</th>
                  <th className="px-3 py-2 text-right font-semibold">Gross pay</th>
                  <th className="px-3 py-2 text-right font-semibold">Actually paid</th>
                  <th className="px-3 py-2 text-right font-semibold">Amount deducted</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {report.crew.map(c => (
                  <tr key={c.crew_member_id}>
                    <td className="px-3 py-2 text-slate-700">
                      {c.crew_number && <span className="font-mono text-slate-400 mr-2">{c.crew_number}</span>}
                      {c.name}
                      <span className="text-slate-400 text-xs ml-2">({c.timesheet_count} wk{c.timesheet_count === 1 ? '' : 's'})</span>
                    </td>
                    <td className="px-3 py-2 text-right text-slate-900">{fmtGBP(c.gross_pay)}</td>
                    <td className="px-3 py-2 text-right text-slate-900">{fmtGBP(c.actually_paid)}</td>
                    <td className="px-3 py-2 text-right text-slate-900">{fmtGBP(c.amount_deducted)}</td>
                  </tr>
                ))}
                <tr className="bg-slate-50 border-t-2 border-slate-200 font-bold">
                  <td className="px-3 py-2 text-slate-700">Total</td>
                  <td className="px-3 py-2 text-right text-slate-900">{fmtGBP(report.totals.gross_pay)}</td>
                  <td className="px-3 py-2 text-right text-slate-900">{fmtGBP(report.totals.actually_paid)}</td>
                  <td className="px-3 py-2 text-right text-slate-900">{fmtGBP(report.totals.amount_deducted)}</td>
                </tr>
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}
