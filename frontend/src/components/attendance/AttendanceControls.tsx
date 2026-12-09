'use client';

import { Check, Minus, Plus, Lock } from 'lucide-react';
import type { AttendanceCrew, AttendanceWeek } from '@/lib/api';

export const MAX_OT = 24;

/** Big IN toggle — 56px minimum tap target (Addendum 7 §5). */
export function InToggle({ on, disabled, onChange, label }: { on: boolean; disabled?: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <button type="button" aria-pressed={on} aria-label={`${label}: ${on ? 'IN' : 'not in'}`} disabled={disabled} onClick={() => onChange(!on)}
      className={`w-16 h-14 rounded-xl border-2 flex items-center justify-center gap-1 font-bold text-base transition-colors disabled:opacity-40 ${on
        ? 'bg-green-600 border-green-600 text-white' : 'bg-white border-slate-300 text-slate-500'}`}>
      {on ? <><Check size={22} /> IN</> : 'IN'}
    </button>
  );
}

/** OT stepper: whole hours, 0..24. Only usable when the person is IN. */
export function OtStepper({ value, disabled, onChange, label }: { value: number; disabled?: boolean; onChange: (v: number) => void; label: string }) {
  const btn = 'w-14 h-14 rounded-xl border-2 border-slate-300 bg-white flex items-center justify-center text-slate-700 disabled:opacity-30 active:bg-slate-100';
  return (
    <div className="flex items-center gap-2" role="group" aria-label={`${label} overtime hours`}>
      <button type="button" className={btn} disabled={disabled || value <= 0} onClick={() => onChange(value - 1)} aria-label="One hour less"><Minus size={22} /></button>
      <span className={`w-10 text-center text-2xl font-bold tabular-nums ${value > 0 ? 'text-amber-600' : 'text-slate-400'}`} aria-live="polite">{value}</span>
      <button type="button" className={btn} disabled={disabled || value >= MAX_OT} onClick={() => onChange(value + 1)} aria-label="One hour more"><Plus size={22} /></button>
    </div>
  );
}

export const fullName = (c: AttendanceCrew) => `${c.first_name} ${c.last_name}`.trim();

export function Badge({ badge }: { badge: string | null }) {
  if (!badge) return null;
  return <span className="text-[11px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-white">{badge}</span>;
}

/**
 * Week grid: one row per person, sticky name column, IN / OUT per day and +2h OT for overtime (Addendum 7 §6).
 * Locked people (verified for payroll) show their verified timesheet's days instead of attendance.
 * Tapping a cell opens the editor (onPick). Read-only when onPick is not given.
 */
export function WeekGrid({ week, onPick, showDepartment }: { week: AttendanceWeek; onPick?: (crew: AttendanceCrew, date: string) => void; showDepartment?: boolean }) {
  const deptOf = (c: AttendanceCrew) => c.department || 'Other';
  const rows = week.crew.map((c, i) => ({ c, header: !!showDepartment && (i === 0 || deptOf(week.crew[i - 1]) !== deptOf(c)) }));
  return (
    <div className="overflow-x-auto bg-white rounded-2xl border border-slate-200 shadow-sm">
      <table className="w-full text-sm border-collapse">
        <thead>
          <tr className="bg-slate-50 text-slate-600">
            <th className="sticky left-0 z-10 bg-slate-50 text-left px-3 py-2 min-w-[180px]">Name</th>
            {week.days.map(d => (
              <th key={d.date} className={`px-2 py-2 text-center min-w-[64px] ${d.date === week.today ? 'bg-blue-50 text-blue-800' : ''}`}>
                <div className="font-semibold">{d.short}</div>
                <div className="text-xs font-normal">{d.date.slice(8, 10)}/{d.date.slice(5, 7)}</div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ c, header }) => {
            const dept = deptOf(c);
            return [
              header && <tr key={`h-${dept}`}><td colSpan={8} className="sticky left-0 bg-slate-100 px-3 py-1 text-xs font-bold uppercase tracking-wide text-slate-600">{dept}</td></tr>,
              <tr key={c.id} className="border-t border-slate-100">
                <th scope="row" className="sticky left-0 z-10 bg-white text-left px-3 py-2 font-normal">
                  <div className="flex items-center gap-1.5"><span className="font-semibold text-slate-900">{fullName(c)}</span><Badge badge={c.badge} />{c.locked && <Lock size={12} className="text-slate-400" aria-label="Week verified for payroll" />}</div>
                  <div className="text-xs text-slate-400">{c.crew_number}{c.days_from === 'timesheet' ? ' · from verified timesheet' : ''}</div>
                </th>
                {c.days.map(d => {
                  const future = d.date > week.today;
                  const editable = !!onPick && !future && !c.locked;
                  return (
                    <td key={d.date} className={`p-0 text-center ${d.date === week.today ? 'bg-blue-50/50' : ''}`}>
                      <button type="button" disabled={!editable} onClick={() => onPick?.(c, d.date)}
                        aria-label={`${fullName(c)} ${d.date}: ${d.is_in ? `IN${d.ot_hours ? `, ${d.ot_hours} hours overtime` : ''}` : future ? 'not yet' : 'out'}`}
                        className={`w-full min-h-[52px] flex flex-col items-center justify-center ${editable ? 'active:bg-slate-100 hover:bg-slate-50' : 'cursor-default'} ${d.is_in ? 'bg-green-50' : ''}`}>
                        {d.is_in
                          ? <span className="inline-flex items-center gap-0.5 text-sm font-bold text-green-700"><Check size={16} />IN</span>
                          : future ? <span className="text-slate-300">–</span> : <span className="text-xs font-semibold text-slate-400">OUT</span>}
                        {d.ot_hours > 0 && <span className="text-xs font-bold text-amber-600">+{d.ot_hours}h OT</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>,
            ];
          })}
        </tbody>
      </table>
      {!week.crew.length && <p className="p-6 text-center text-slate-500">No crew on this production for this week. The office adds crew to the production in TheOffice → Crew.</p>}
    </div>
  );
}

/** Bottom sheet editor for one cell (Addendum 7 §6). */
export function CellSheet({ crew, date, dayLabel, onChange, onClose }: {
  crew: AttendanceCrew; date: string; dayLabel: string;
  onChange: (cell: { is_in: boolean; ot_hours: number }) => void; onClose: () => void;
}) {
  const cell = crew.days.find(d => d.date === date) || { is_in: false, ot_hours: 0 };
  return (
    <div className="fixed inset-0 z-50 bg-black/40 flex items-end justify-center" onClick={onClose}>
      <div role="dialog" aria-label={`${fullName(crew)} ${dayLabel}`} className="bg-white w-full max-w-xl rounded-t-3xl p-6 space-y-6 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div>
          <p className="text-2xl font-bold text-slate-900">{fullName(crew)}</p>
          <p className="text-slate-500">{dayLabel}</p>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <button type="button" aria-pressed={cell.is_in} onClick={() => onChange({ is_in: true, ot_hours: cell.ot_hours })}
            className={`h-20 rounded-2xl text-2xl font-bold border-2 ${cell.is_in ? 'bg-green-600 border-green-600 text-white' : 'border-slate-300 text-slate-600'}`}>IN</button>
          <button type="button" aria-pressed={!cell.is_in} onClick={() => onChange({ is_in: false, ot_hours: 0 })}
            className={`h-20 rounded-2xl text-2xl font-bold border-2 ${!cell.is_in ? 'bg-slate-700 border-slate-700 text-white' : 'border-slate-300 text-slate-600'}`}>OUT</button>
        </div>
        <div className="flex items-center justify-between">
          <span className="text-lg font-semibold text-slate-700">Overtime (hours)</span>
          <OtStepper value={cell.ot_hours} disabled={!cell.is_in} label={fullName(crew)} onChange={v => onChange({ is_in: true, ot_hours: v })} />
        </div>
        <button type="button" onClick={onClose} className="w-full h-14 rounded-2xl bg-blue-600 text-white text-lg font-bold">Done</button>
      </div>
    </div>
  );
}
