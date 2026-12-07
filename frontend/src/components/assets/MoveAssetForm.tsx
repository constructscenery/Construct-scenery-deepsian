'use client';

import { useState } from 'react';
import { Loader2, CheckCircle2, AlertTriangle, MoveRight } from 'lucide-react';
import { assetsPlantApi, ApiRequestError, type AssetMovement } from '@/lib/api';
import { newRequestId } from '@/lib/requestId';

type Props = {
  asset: { id: string; name: string; location?: string | null };
  locations: string[];
  /** Larger controls for the tablet scanner. */
  large?: boolean;
  onMoved: (movement: AssetMovement) => void;
  onCancel?: () => void;
};

/**
 * Move an asset. "Saved" is shown only after the CMS confirms. A retry after a timeout re-sends the SAME
 * request id, so it can never create a second move. If someone else moved it first, the operator sees the
 * new location and confirms again.
 */
export default function MoveAssetForm({ asset, locations, large, onMoved, onCancel }: Props) {
  const [expected, setExpected] = useState<string | null>(asset.location ?? null);
  const [to, setTo] = useState('');
  const [requestId, setRequestId] = useState(newRequestId);
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'unconfirmed' | 'conflict'>('idle');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState<AssetMovement | null>(null);

  const input = large ? 'text-lg px-4 py-3' : 'text-sm px-3 py-2';
  const btn = large ? 'text-base px-5 py-3 min-h-[52px]' : 'text-sm px-4 py-2';

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const dest = to.trim();
    if (!dest) { setError('Choose or scan the destination'); return; }
    setState('saving'); setError('');
    try {
      const res = await assetsPlantApi.move(asset.id, { to_location: dest, expected_location: expected, request_id: requestId });
      setSaved(res.movement);
      setState('saved');
      onMoved(res.movement);
    } catch (err) {
      if (err instanceof ApiRequestError) {
        if (err.status === 409 && err.body.code === 'MOVED') {
          setExpected((err.body.current_location as string | null) ?? null);
          setRequestId(newRequestId()); // confirming again is a new action
          setState('conflict');
          return;
        }
        setError(err.message);
        setState('idle');
        if (err.status >= 400 && err.status < 500) setRequestId(newRequestId());
        return;
      }
      setState('unconfirmed'); // network / timeout: outcome unknown — retry with the same id
    }
  };

  if (state === 'saved' && saved) {
    return (
      <div role="status" className="rounded-xl border border-green-200 bg-green-50 p-4 text-green-800">
        <p className={`font-semibold flex items-center gap-2 ${large ? 'text-lg' : 'text-sm'}`}><CheckCircle2 size={large ? 22 : 16} /> Saved</p>
        <p className="text-sm mt-1">{asset.name} moved {saved.from_location ? `from ${saved.from_location} ` : ''}to <strong>{saved.to_location}</strong>.</p>
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="text-sm text-slate-600">
        Current location: <strong className="text-slate-900">{expected || 'Not recorded'}</strong>
      </div>
      {state === 'conflict' && (
        <p role="alert" className="flex gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-sm text-amber-800">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          <span>Someone else moved this asset to <strong>{expected || 'no location'}</strong> while you were scanning. Check it, then confirm again.</span>
        </p>
      )}
      {state === 'unconfirmed' && (
        <p role="alert" className="flex gap-2 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-sm text-red-700">
          <AlertTriangle size={16} className="shrink-0 mt-0.5" />
          Not confirmed — the connection dropped. The move may not be saved. Tap Try again.
        </p>
      )}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <div>
        <label htmlFor={`dest-${asset.id}`} className="block text-xs font-semibold text-slate-600 mb-1">Move to (choose, type or scan the location)</label>
        <input id={`dest-${asset.id}`} list={`locs-${asset.id}`} value={to} onChange={e => setTo(e.target.value)} autoComplete="off"
          disabled={state === 'saving' || state === 'unconfirmed'} maxLength={255}
          className={`w-full border border-slate-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 ${input}`} placeholder="e.g. Bay 3" />
        <datalist id={`locs-${asset.id}`}>{locations.map(l => <option key={l} value={l} />)}</datalist>
      </div>
      <div className="flex gap-2 justify-end">
        {onCancel && <button type="button" onClick={onCancel} className={`rounded-lg text-slate-600 hover:bg-slate-100 ${btn}`}>Cancel</button>}
        <button type="submit" disabled={state === 'saving'}
          className={`inline-flex items-center gap-2 rounded-lg bg-blue-600 text-white font-semibold hover:bg-blue-700 disabled:opacity-60 ${btn}`}>
          {state === 'saving' ? <Loader2 size={16} className="animate-spin" /> : <MoveRight size={16} />}
          {state === 'unconfirmed' ? 'Try again' : state === 'conflict' ? 'Confirm move' : 'Move asset'}
        </button>
      </div>
    </form>
  );
}
