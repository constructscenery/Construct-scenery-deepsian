'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ScanBarcode, Camera, Loader2, AlertTriangle, Search, MapPin, Wrench, ClipboardCheck, ShieldCheck, RotateCcw } from 'lucide-react';
import TopBar from '@/components/TopBar';
import { useAuth } from '@/contexts/AuthContext';
import { scanApi, assetsPlantApi, ApiRequestError, type ScanResult, type Ladder } from '@/lib/api';
import AssetImage from '@/components/assets/AssetImage';
import MoveAssetForm from '@/components/assets/MoveAssetForm';
import CameraScanner, { cameraScanSupported } from '@/components/assets/CameraScanner';
import { InspectionForm, ReturnToServiceForm, LadderStatusBadge, fmtLadderDate } from '@/components/assets/LadderForms';

const noopSubscribe = () => () => {};

type Lookup =
  | { state: 'idle' }
  | { state: 'loading'; code: string }
  | { state: 'found'; code: string; result: ScanResult }
  | { state: 'unknown' | 'duplicate' | 'offline'; code: string; message: string };

/**
 * Barcode scanner for the Galaxy Tab Active5 + Zebra DS3678 (Bluetooth keyboard mode, sends Enter),
 * the rear camera, or typing. A scan only OPENS the record; every change needs an explicit action + confirm.
 */
export default function ScanPage() {
  const { user } = useAuth();
  const canAct = !!user && user.role !== 'guest';
  // Return to service: MD, Accountant and Coordinator (Warren, 8 Dec 2026) — not guests.
  const canClear = ['managing_director', 'construction_accountant', 'construction_coordinator'].includes(user?.role ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [lookup, setLookup] = useState<Lookup>({ state: 'idle' });
  const [action, setAction] = useState<'move' | 'inspect' | 'clear' | null>(null);
  const [camera, setCamera] = useState(false);
  const [locations, setLocations] = useState<string[]>([]);

  const cameraOk = useSyncExternalStore(noopSubscribe, cameraScanSupported, () => false);
  useEffect(() => { assetsPlantApi.locations().then(r => setLocations(r.locations)).catch(() => {}); }, []);

  const focusInput = () => setTimeout(() => inputRef.current?.focus(), 0);

  const run = useCallback(async (raw: string) => {
    const c = raw.trim();
    if (!c) return;
    setAction(null);
    setLookup({ state: 'loading', code: c });
    try {
      const result = await scanApi.lookup(c);
      setLookup({ state: 'found', code: c, result });
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404) setLookup({ state: 'unknown', code: c, message: 'Barcode not recognised' });
      else if (err instanceof ApiRequestError && err.status === 409) setLookup({ state: 'duplicate', code: c, message: err.message });
      else if (err instanceof ApiRequestError) setLookup({ state: 'unknown', code: c, message: err.message });
      else setLookup({ state: 'offline', code: c, message: 'Could not check — connection problem. Status not verified. Scan again when connected.' });
    }
    setCode('');
  }, []);

  const scanNext = () => { setLookup({ state: 'idle' }); setAction(null); setCode(''); inputRef.current?.focus(); };
  const onCameraCode = useCallback((c: string) => { setCamera(false); run(c); }, [run]);
  const refreshLadder = (l: Ladder) => setLookup(prev => (prev.state === 'found' && prev.result.type === 'ladder'
    ? { ...prev, result: { type: 'ladder', ladder: { ...prev.result.ladder, ...l } } } : prev));

  const big = 'min-h-[56px] px-5 text-lg rounded-xl font-semibold inline-flex items-center justify-center gap-2';

  return (
    <>
      <TopBar title="Barcode Scanner" subtitle="Scan an asset or ladder label" />
      <main className="p-4 md:p-6 max-w-3xl mx-auto w-full space-y-4">
        <form onSubmit={e => { e.preventDefault(); run(code); }} className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 space-y-3">
          <label htmlFor="scan-input" className="text-sm font-semibold text-slate-700 flex items-center gap-2"><ScanBarcode size={18} /> Scan with the scanner, use the camera, or type the code</label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input id="scan-input" ref={inputRef} autoFocus value={code} onChange={e => setCode(e.target.value)} autoComplete="off" autoCapitalize="characters" spellCheck={false}
              maxLength={100} placeholder="Barcode" className="flex-1 border-2 border-slate-300 rounded-xl px-4 py-3 text-2xl font-mono tracking-wider focus:outline-none focus:border-blue-500" />
            <button type="submit" disabled={!code.trim() || lookup.state === 'loading'} className={`${big} bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50`}>
              {lookup.state === 'loading' ? <Loader2 size={20} className="animate-spin" /> : <Search size={20} />} Look up
            </button>
            {cameraOk && <button type="button" onClick={() => setCamera(true)} className={`${big} bg-slate-800 text-white hover:bg-slate-900`}><Camera size={20} /> Camera</button>}
          </div>
        </form>

        {(lookup.state === 'unknown' || lookup.state === 'duplicate' || lookup.state === 'offline') && (
          <div role="alert" className={`rounded-2xl border p-5 ${lookup.state === 'offline' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
            <p className="text-xl font-bold flex items-center gap-2"><AlertTriangle size={22} /> {lookup.message}</p>
            <p className="text-sm mt-1 font-mono">Code: {lookup.code}</p>
            <button type="button" onClick={scanNext} className={`${big} mt-4 bg-white border border-slate-300 text-slate-800`}><RotateCcw size={18} /> Scan again</button>
          </div>
        )}

        {lookup.state === 'found' && lookup.result.type === 'asset' && (() => {
          const a = lookup.result.asset;
          return (
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div className="flex gap-4">
                <AssetImage assetId={a.id} hasImage={a.has_image} size={96} />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-slate-500 uppercase">Asset</p>
                  <h2 className="text-2xl font-bold text-slate-900">{a.name}</h2>
                  {a.description && <p className="text-sm text-slate-600">{a.description}</p>}
                  <p className="font-mono text-sm text-slate-500 mt-1">{a.barcode}</p>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div className="bg-slate-50 rounded-lg p-3"><dt className="text-slate-500 flex items-center gap-1"><MapPin size={13} /> Location</dt><dd className="text-lg font-semibold text-slate-900">{a.location || 'Not recorded'}</dd></div>
                <div className="bg-slate-50 rounded-lg p-3"><dt className="text-slate-500 flex items-center gap-1"><Wrench size={13} /> Condition</dt><dd className="text-lg font-semibold text-slate-900">{a.condition || '—'}</dd></div>
              </dl>
              {action === 'move'
                ? <MoveAssetForm asset={a} locations={locations} large onCancel={() => setAction(null)}
                    onMoved={m => setLookup(prev => (prev.state === 'found' && prev.result.type === 'asset' ? { ...prev, result: { type: 'asset', asset: { ...prev.result.asset, location: m.to_location } } } : prev))} />
                : canAct && <button type="button" onClick={() => setAction('move')} className={`${big} w-full bg-blue-600 text-white hover:bg-blue-700`}><MapPin size={20} /> Move asset</button>}
              <button type="button" onClick={scanNext} className={`${big} w-full bg-white border border-slate-300 text-slate-800`}><ScanBarcode size={20} /> Scan next</button>
            </section>
          );
        })()}

        {lookup.state === 'found' && lookup.result.type === 'ladder' && (() => {
          const l = lookup.result.ladder;
          return (
            <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-5 space-y-4">
              <div>
                <p className="text-xs font-semibold text-slate-500 uppercase">Ladder</p>
                <h2 className="text-2xl font-bold text-slate-900 font-mono">{l.barcode}</h2>
                <p className="text-sm text-slate-600">{l.ladder_type || 'Ladder'}{l.location ? ` · ${l.location}` : ''}</p>
              </div>
              {l.is_archived
                ? <p className="text-lg font-bold text-slate-700">Archived — not in use</p>
                : <LadderStatusBadge ladder={l} large />}
              {l.status === 'out_of_service' && l.reminder?.is_overdue && <p className="text-sm text-amber-700 font-semibold">Also overdue for inspection.</p>}
              <dl className="grid grid-cols-2 gap-3 text-sm">
                <div className="bg-slate-50 rounded-lg p-3"><dt className="text-slate-500">Last inspection</dt><dd className="font-semibold text-slate-900">
                  {l.last_inspection ? `${l.last_inspection.result === 'fail' ? 'FAIL' : 'Pass'} · ${fmtLadderDate(l.last_inspection.recorded_at)}` : fmtLadderDate(l.inspection_date)}</dd>
                  {l.last_inspection?.recorded_by_name && <dd className="text-xs text-slate-500">{l.last_inspection.recorded_by_name}</dd>}</div>
                <div className="bg-slate-50 rounded-lg p-3"><dt className="text-slate-500">Next due</dt><dd className={`font-semibold ${l.reminder?.is_overdue ? 'text-amber-700' : 'text-slate-900'}`}>{fmtLadderDate(l.next_inspection_due)}</dd></div>
              </dl>
              {!l.is_archived && canAct && action === null && (
                <div className="grid gap-2">
                  <button type="button" onClick={() => setAction('inspect')} className={`${big} bg-blue-600 text-white hover:bg-blue-700`}><ClipboardCheck size={20} /> Record inspection</button>
                  {l.status === 'out_of_service' && canClear && <button type="button" onClick={() => setAction('clear')} className={`${big} bg-green-700 text-white hover:bg-green-800`}><ShieldCheck size={20} /> Return to service</button>}
                </div>
              )}
              {action === 'inspect' && <InspectionForm ladder={l} large onSaved={refreshLadder} onCancel={() => setAction(null)} />}
              {action === 'clear' && <ReturnToServiceForm ladder={l} large onSaved={refreshLadder} onCancel={() => setAction(null)} />}
              <button type="button" onClick={scanNext} className={`${big} w-full bg-white border border-slate-300 text-slate-800`}><ScanBarcode size={20} /> Scan next</button>
            </section>
          );
        })()}
      </main>
      {camera && <CameraScanner onCode={onCameraCode} onClose={() => { setCamera(false); focusInput(); }} />}
    </>
  );
}
