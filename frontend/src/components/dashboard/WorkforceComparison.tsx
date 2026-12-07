'use client';

import { useEffect, useState } from 'react';
import { Users } from 'lucide-react';
import { workforceComparisonApi, type WorkforceWeek } from '@/lib/api';

/**
 * Warren's V2 dashboard — Weekly Workforce Comparison (MD only).
 * Distinct crew on sent-out timesheets for the selected week vs the week before, by current crew trade,
 * plus a rolling 12-week trend. Zero means no sent-out timesheets, not confirmed absence.
 */
type ProductionOption = { production_id: string; production_name: string };

const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const shortDate = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

export default function WorkforceComparison({ week, productions = [], refreshKey = 0 }: { week: string; productions?: ProductionOption[]; refreshKey?: number }) {
  // The picked production is kept even when the chosen week has no timesheets for it.
  const [picked, setPicked] = useState<ProductionOption | null>(null);
  const [result, setResult] = useState<{ key: string; weeks?: WorkforceWeek[]; error?: boolean } | null>(null);
  const production = picked?.production_id ?? '';
  const key = `${week}|${production}|${refreshKey}`;

  useEffect(() => {
    if (!week) return;
    let active = true;
    workforceComparisonApi.get(week, production)
      .then(v => { if (active) setResult({ key, weeks: v.weeks }); })
      .catch(() => { if (active) setResult({ key, error: true }); });
    return () => { active = false; };
  }, [week, production, key]);

  const shown = result?.key === key ? result : null;  // never show another week's numbers
  const weeks = shown?.weeks;
  const current = weeks?.[0];
  const previous = weeks?.[1];
  const options = picked && !productions.some(p => p.production_id === picked.production_id) ? [picked, ...productions] : productions;
  const names = Array.from(new Set([...(current?.departments ?? []), ...(previous?.departments ?? [])].map(d => d.department)))
    .sort((a, b) => (a === 'Unclassified' ? 1 : b === 'Unclassified' ? -1 : a.localeCompare(b)));
  const max = Math.max(1, ...(weeks ?? []).map(w => w.total));

  return (
    <section className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-slate-100">
        <div>
          <h2 className="text-slate-900 font-semibold text-sm flex items-center gap-2"><Users size={16} /> Weekly Workforce Comparison</h2>
          <p className="text-slate-400 text-xs mt-1">Sent-out timesheets · distinct crew members · current crew trade</p>
        </div>
        <select aria-label="Filter workforce by production" value={production}
          onChange={e => setPicked(options.find(p => p.production_id === e.target.value) ?? null)}
          className="bg-white border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-700">
          <option value="">All productions</option>
          {options.map(p => <option key={p.production_id} value={p.production_id}>{p.production_name}</option>)}
        </select>
      </div>

      {shown?.error ? (
        <p role="alert" className="p-5 text-sm text-red-600">Workforce data unavailable.</p>
      ) : !current || !previous ? (
        <p className="p-5 text-sm text-slate-500">{week ? 'Loading workforce…' : 'Waiting for the selected timesheet week…'}</p>
      ) : (
        <>
          <div className="grid grid-cols-3 gap-3 p-5">
            {([['This week', current.total], ['Previous week', previous.total], ['Movement', signed(current.total - previous.total)]] as const).map(([label, value]) => (
              <div key={label} className="bg-slate-50 rounded-lg p-3">
                <p className="text-xs text-slate-500">{label}</p>
                <p className="text-lg font-bold text-slate-900">{value}</p>
              </div>
            ))}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 text-slate-500 text-xs">
                <tr><th className="text-left p-3">Department</th><th className="p-3">Previous</th><th className="p-3">Current</th><th className="p-3">Change</th><th className="p-3">%</th></tr>
              </thead>
              <tbody>
                {names.map(name => {
                  const a = current.departments.find(d => d.department === name)?.count ?? 0;
                  const b = previous.departments.find(d => d.department === name)?.count ?? 0;
                  return (
                    <tr key={name} className="border-t border-slate-100">
                      <td className="p-3 text-slate-800">{name}</td>
                      <td className="p-3 text-center text-slate-600">{b}</td>
                      <td className="p-3 text-center font-semibold text-slate-900">{a}</td>
                      <td className={`p-3 text-center ${a > b ? 'text-green-600' : a < b ? 'text-red-600' : 'text-slate-500'}`}>{signed(a - b)}</td>
                      <td className="p-3 text-center text-slate-600">{b ? `${signed(Math.round(((a - b) / b) * 100))}%` : '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {!names.length && <p className="p-5 text-sm text-slate-500">No sent-out timesheets for either week.</p>}
          </div>
          <div className="p-5 border-t border-slate-100">
            <h3 className="text-sm font-semibold text-slate-900">Rolling 12 weeks</h3>
            <div className="flex items-end gap-1 h-28 mt-3" role="img" aria-label={`Weekly workforce trend: ${[...weeks].reverse().map(w => `${shortDate(w.week_ending)} ${w.total}`).join(', ')}`}>
              {[...weeks].reverse().map(w => (
                <div key={w.week_ending} className="flex-1 flex flex-col items-center justify-end h-full min-w-0" title={`w/e ${shortDate(w.week_ending)}: ${w.total}`}>
                  <span className="text-xs text-slate-500">{w.total}</span>
                  <div className="w-full rounded-t bg-[#69466F] dark:bg-blue-600" style={{ height: `${(w.total / max) * 75}%` }} />
                </div>
              ))}
            </div>
            <p className="text-xs text-slate-500 mt-2">w/e {shortDate(weeks[weeks.length - 1].week_ending)} — w/e {shortDate(current.week_ending)}. Zero means no sent-out timesheets, not confirmed absence.</p>
          </div>
        </>
      )}
    </section>
  );
}
