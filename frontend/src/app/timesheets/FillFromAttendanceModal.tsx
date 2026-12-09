'use client';

import { useEffect, useState } from 'react';
import { X, Loader2, ClipboardCheck, AlertTriangle } from 'lucide-react';
import { timesheetsApi, type AttendanceFillItem, type AttendanceFillResult } from '@/lib/api';

const daysText = (i: AttendanceFillItem) => `${i.days} day${i.days === 1 ? '' : 's'}${i.ot_hours ? ` · ${i.ot_hours}h OT` : ''}`;

function Section({ title, items, tone, note }: { title: string; items: AttendanceFillItem[]; tone: string; note?: (i: AttendanceFillItem) => string }) {
  if (!items.length) return null;
  return (
    <div>
      <p className={`text-xs font-semibold mb-1 ${tone}`}>{title} ({items.length})</p>
      <ul className="text-xs text-slate-700 divide-y divide-slate-100 border border-slate-100 rounded-lg max-h-40 overflow-y-auto">
        {items.map(i => (
          <li key={i.crew_member_id} className="px-2.5 py-1.5 flex justify-between gap-3">
            <span>{i.name}{i.crew_number ? <span className="text-slate-400"> · {i.crew_number}</span> : null}</span>
            <span className="text-slate-500 text-right">{note ? note(i) : daysText(i)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Fill from attendance: shows what would happen for this production/week, then creates the drafts only when
 * the office confirms. New drafts are tagged "Filled in by HOD · Needs review".
 */
export default function FillFromAttendanceModal({ productionId, productionName, weekEndingISO, weekLabel, onClose, onDone }: {
  productionId: string; productionName: string; weekEndingISO: string; weekLabel: string;
  onClose: () => void; onDone: (r: AttendanceFillResult) => void;
}) {
  const [plan, setPlan] = useState<AttendanceFillResult | null>(null);
  const [done, setDone] = useState<AttendanceFillResult | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let live = true;
    timesheetsApi.fillFromAttendance({ production_id: productionId, week_ending_date: weekEndingISO, preview: true })
      .then(r => { if (live) setPlan(r); })
      .catch(e => { if (live) setError(e instanceof Error ? e.message : 'Unable to check attendance'); });
    return () => { live = false; };
  }, [productionId, weekEndingISO]);

  const confirm = async () => {
    setSaving(true); setError('');
    try {
      const r = await timesheetsApi.fillFromAttendance({ production_id: productionId, week_ending_date: weekEndingISO, preview: false });
      setDone(r); onDone(r);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Not saved — try again');
    } finally {
      setSaving(false);
    }
  };

  const shown = done ?? plan;
  const toWrite = plan ? plan.create.length + plan.refresh.length : 0;
  return (
    <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-label="Fill from attendance" className="bg-white rounded-2xl shadow-2xl border border-slate-200 w-full max-w-lg overflow-hidden" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100 bg-slate-50">
          <div>
            <h2 className="text-slate-900 font-semibold text-lg">Fill from attendance</h2>
            <p className="text-slate-500 text-xs mt-0.5">{productionName} · Week ending {weekLabel}</p>
          </div>
          <button onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600 p-1 rounded-lg hover:bg-slate-200"><X size={18} /></button>
        </div>
        <div className="px-6 py-5 space-y-4">
          {!done && (
            <p className="text-xs text-slate-600">
              Creates <strong>draft</strong> timesheets from the days and overtime the HODs marked, for crew who don&apos;t have a timesheet
              this week. Sets, meals and travel are left for you. Each one shows <strong>Filled in by HOD · Needs review</strong> until
              you edit it or mark it reviewed. Nothing is sent.
            </p>
          )}
          {error && <p className="text-red-600 text-sm bg-red-50 border border-red-200 rounded-lg px-3 py-2">{error}</p>}
          {!shown && !error && <p className="flex items-center gap-2 text-sm text-slate-500"><Loader2 size={14} className="animate-spin" /> Checking attendance…</p>}
          {done && (
            <p className="flex items-center gap-2 text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">
              <ClipboardCheck size={15} /> Created {done.create.length} and updated {done.refresh.length} draft timesheet{done.create.length + done.refresh.length === 1 ? '' : 's'}.
            </p>
          )}
          {shown && (
            <>
              <Section title={done ? 'Created' : 'Will create'} items={shown.create} tone="text-blue-700" />
              <Section title={done ? 'Updated from new attendance' : 'Will update (still needs review, attendance changed)'} items={shown.refresh} tone="text-blue-700" />
              <Section title="Already up to date" items={shown.unchanged} tone="text-slate-500" />
              <Section title="Left as they are" items={shown.skipped} tone="text-amber-700" note={i => i.reason || ''} />
              {!done && toWrite === 0 && (
                <p className="flex items-center gap-2 text-sm text-slate-600"><AlertTriangle size={14} className="text-amber-500" />
                  Nothing to fill — no attendance without a timesheet for this week.</p>
              )}
            </>
          )}
          <div className="flex justify-end gap-3 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 font-medium">{done ? 'Close' : 'Cancel'}</button>
            {!done && (
              <button type="button" onClick={confirm} disabled={saving || !plan || toWrite === 0}
                className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-semibold rounded-xl hover:bg-blue-700 shadow-sm disabled:opacity-60">
                {saving && <Loader2 size={14} className="animate-spin" />}
                {plan && plan.refresh.length && !plan.create.length ? `Update ${plan.refresh.length}` : `Create ${plan?.create.length ?? 0} draft${plan?.create.length === 1 ? '' : 's'}`}
                {plan && plan.refresh.length > 0 && plan.create.length > 0 ? ` + update ${plan.refresh.length}` : ''}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
