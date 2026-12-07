'use client';

import { useState } from 'react';
import { Loader2, CheckCircle2, AlertTriangle, ShieldX, ShieldCheck, Clock } from 'lucide-react';
import { laddersApi, ApiRequestError, type Ladder, type LadderEvent, type AssetMovement } from '@/lib/api';
import { newRequestId } from '@/lib/requestId';

const fmtDate = (d?: string | null) => (d ? new Date(`${String(d).slice(0, 10)}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const fmtDateTime = (d?: string | null) => (d ? new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—');
const plusMonths = (n: number) => { const d = new Date(); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10); };

/** Out of service always wins over Overdue (Warren's spec); text + icon, not colour alone. */
export function LadderStatusBadge({ ladder, large }: { ladder: Pick<Ladder, 'status' | 'reminder'>; large?: boolean }) {
  const cls = large ? 'text-base px-3 py-1.5 gap-2' : 'text-xs px-2 py-0.5 gap-1';
  if (ladder.status === 'out_of_service') {
    return <span className={`inline-flex items-center rounded-md font-bold bg-red-700 text-white ${cls}`}><ShieldX size={large ? 18 : 12} /> OUT OF SERVICE — DO NOT USE</span>;
  }
  if (ladder.reminder?.is_overdue) {
    return <span className={`inline-flex items-center rounded-md font-semibold bg-amber-100 text-amber-800 ${cls}`}><Clock size={large ? 18 : 12} /> Inspection overdue</span>;
  }
  return <span className={`inline-flex items-center rounded-md font-semibold bg-green-100 text-green-800 ${cls}`}><ShieldCheck size={large ? 18 : 12} /> In service</span>;
}

type SaveState = 'idle' | 'saving' | 'saved' | 'unconfirmed';

/** Pass / fail inspection. A fail needs a defect note and marks the ladder Out of service in the same save. */
export function InspectionForm({ ladder, large, onSaved, onCancel }: { ladder: Ladder; large?: boolean; onSaved: (l: Ladder) => void; onCancel?: () => void }) {
  const [result, setResult] = useState<'pass' | 'fail' | ''>('');
  const [notes, setNotes] = useState('');
  const [nextDue, setNextDue] = useState(plusMonths(6));
  const [requestId, setRequestId] = useState(newRequestId);
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState('');
  const btn = large ? 'text-base px-5 py-3 min-h-[52px]' : 'text-sm px-4 py-2';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!result) { setError('Choose Pass or Fail'); return; }
    if (result === 'fail' && !notes.trim()) { setError('Describe the defect'); return; }
    setState('saving'); setError('');
    try {
      const res = await laddersApi.inspect(ladder.id, { result, notes: notes.trim() || undefined, next_inspection_due: nextDue || undefined, request_id: requestId });
      setState('saved');
      onSaved(res.ladder);
    } catch (err) {
      if (err instanceof ApiRequestError) { setError(err.message); setState('idle'); setRequestId(newRequestId()); return; }
      setState('unconfirmed');
    }
  };

  if (state === 'saved') {
    return (
      <div role="status" className={`rounded-xl border p-4 ${result === 'fail' ? 'border-red-200 bg-red-50 text-red-800' : 'border-green-200 bg-green-50 text-green-800'}`}>
        <p className="font-semibold flex items-center gap-2"><CheckCircle2 size={18} /> Saved — {result === 'fail' ? 'ladder marked OUT OF SERVICE' : 'inspection passed'}</p>
        {result === 'fail' && <p className="text-sm mt-1">Tag it DO NOT USE and move it to quarantine.</p>}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      {state === 'unconfirmed' && (
        <p role="alert" className="flex gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>Not confirmed — the connection dropped. Tap Try again.{result === 'fail' && <strong> Tag and isolate this ladder on site now and report it to the office.</strong>}</span>
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Inspection result">
        {(['pass', 'fail'] as const).map(r => (
          <button key={r} type="button" role="radio" aria-checked={result === r} disabled={state !== 'idle'} onClick={() => setResult(r)}
            className={`rounded-xl border-2 font-bold uppercase ${large ? 'py-4 text-lg' : 'py-2 text-sm'} ${result === r
              ? (r === 'pass' ? 'border-green-600 bg-green-600 text-white' : 'border-red-700 bg-red-700 text-white')
              : 'border-slate-200 bg-white text-slate-700'}`}>
            {r === 'pass' ? 'Pass' : 'Fail'}
          </button>
        ))}
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-1">{result === 'fail' ? 'Defect (required)' : 'Notes (optional)'}</label>
        <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={large ? 3 : 2} maxLength={2000} disabled={state !== 'idle'}
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
          placeholder={result === 'fail' ? 'e.g. Cracked stile, missing foot' : ''} />
      </div>
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-1">Next inspection due</label>
        <input type="date" value={nextDue} onChange={e => setNextDue(e.target.value)} disabled={state !== 'idle'}
          className="border border-slate-300 rounded-lg px-3 py-2 text-sm" />
      </div>
      <p className="text-xs text-slate-500">Recorded as you, with today&apos;s date and time. Past inspections can&apos;t be edited — a correction is a new entry.</p>
      <div className="flex gap-2 justify-end">
        {onCancel && <button type="button" onClick={onCancel} className={`rounded-lg text-slate-600 hover:bg-slate-100 ${btn}`}>Cancel</button>}
        <button type="submit" disabled={state === 'saving'} className={`inline-flex items-center gap-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-60 ${btn}`}>
          {state === 'saving' && <Loader2 size={16} className="animate-spin" />}
          {state === 'unconfirmed' ? 'Try again' : 'Save inspection'}
        </button>
      </div>
    </form>
  );
}

/** Separate clearance event (MD / Construction Coordinator). Needs a pass recorded after the repair. */
export function ReturnToServiceForm({ ladder, large, onSaved, onCancel }: { ladder: Ladder; large?: boolean; onSaved: (l: Ladder) => void; onCancel?: () => void }) {
  const [reason, setReason] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);
  const [state, setState] = useState<SaveState>('idle');
  const [error, setError] = useState('');
  const btn = large ? 'text-base px-5 py-3 min-h-[52px]' : 'text-sm px-4 py-2';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim()) { setError('Give the reason (what was repaired)'); return; }
    setState('saving'); setError('');
    try {
      const res = await laddersApi.returnToService(ladder.id, { reason: reason.trim(), request_id: requestId });
      setState('saved');
      onSaved(res.ladder);
    } catch (err) {
      if (err instanceof ApiRequestError) { setError(err.message); setState('idle'); setRequestId(newRequestId()); return; }
      setState('unconfirmed');
    }
  };

  if (state === 'saved') return <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-800 font-semibold flex items-center gap-2"><CheckCircle2 size={18} /> Saved — ladder returned to service</p>;
  return (
    <form onSubmit={submit} className="space-y-3">
      {state === 'unconfirmed' && <p role="alert" className="rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">Not confirmed — the connection dropped. Keep the ladder out of use and tap Try again.</p>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div>
        <label className="block text-xs font-semibold text-slate-600 mb-1">Reason (required)</label>
        <textarea value={reason} onChange={e => setReason(e.target.value)} rows={2} maxLength={2000} disabled={state !== 'idle'}
          className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" placeholder="e.g. Stile replaced and re-inspected" />
      </div>
      <div className="flex gap-2 justify-end">
        {onCancel && <button type="button" onClick={onCancel} className={`rounded-lg text-slate-600 hover:bg-slate-100 ${btn}`}>Cancel</button>}
        <button type="submit" disabled={state === 'saving'} className={`inline-flex items-center gap-2 rounded-lg bg-green-700 text-white font-semibold hover:bg-green-800 disabled:opacity-60 ${btn}`}>
          {state === 'saving' && <Loader2 size={16} className="animate-spin" />}
          {state === 'unconfirmed' ? 'Try again' : 'Return to service'}
        </button>
      </div>
    </form>
  );
}

export function LadderEventList({ events }: { events: LadderEvent[] }) {
  if (!events.length) return <p className="text-sm text-slate-500">No inspections recorded yet.</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {events.map(e => (
        <li key={e.id} className="py-2">
          <div className="flex items-center justify-between gap-3">
            <span className={`font-semibold ${e.kind === 'clearance' ? 'text-green-700' : e.result === 'fail' ? 'text-red-700' : 'text-slate-900'}`}>
              {e.kind === 'clearance' ? 'Returned to service' : e.result === 'fail' ? 'Inspection — FAIL' : 'Inspection — pass'}
            </span>
            <span className="text-xs text-slate-500">{fmtDateTime(e.recorded_at)}</span>
          </div>
          <p className="text-xs text-slate-500">{e.recorded_by_name || 'Unknown'}{e.next_inspection_due ? ` · next due ${fmtDate(e.next_inspection_due)}` : ''}</p>
          {e.notes && <p className="text-xs text-slate-700 mt-0.5 whitespace-pre-wrap">{e.notes}</p>}
        </li>
      ))}
    </ul>
  );
}

export function AssetMovementList({ movements }: { movements: AssetMovement[] }) {
  if (!movements.length) return <p className="text-sm text-slate-500">No movements recorded yet.</p>;
  return (
    <ul className="divide-y divide-slate-100 text-sm">
      {movements.map(m => (
        <li key={m.id} className="py-2">
          <div className="flex items-center justify-between gap-3">
            <span className="text-slate-900">{m.from_location || '—'} → <strong>{m.to_location}</strong></span>
            <span className="text-xs text-slate-500">{fmtDateTime(m.moved_at)}</span>
          </div>
          <p className="text-xs text-slate-500">{m.moved_by_name || 'Unknown'} · {m.source === 'scanner' ? 'scanner' : 'office edit'}</p>
        </li>
      ))}
    </ul>
  );
}

export { fmtDate as fmtLadderDate };
