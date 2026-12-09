'use client';

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  ScanBarcode, Camera, Loader2, AlertTriangle, Search, MapPin, Wrench, ClipboardCheck, ShieldCheck, RotateCcw,
  Plus, Package, Barcode, CalendarClock, CheckCircle2, Keyboard,
} from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { scanApi, assetsPlantApi, ApiRequestError, type ScanResult, type Ladder } from '@/lib/api';
import AssetImage from '@/components/assets/AssetImage';
import MoveAssetForm from '@/components/assets/MoveAssetForm';
import CameraScanner, { cameraScanSupported } from '@/components/assets/CameraScanner';
import { InspectionForm, ReturnToServiceForm, LadderStatusBadge, fmtLadderDate } from '@/components/assets/LadderForms';

const noopSubscribe = () => () => {};
const OFFICE_ROLES = ['managing_director', 'construction_accountant', 'construction_coordinator'];

type Lookup =
  | { state: 'idle' }
  | { state: 'loading'; code: string }
  | { state: 'found'; code: string; result: ScanResult }
  | { state: 'unknown' | 'duplicate' | 'offline'; code: string; message: string };

type Recent = { code: string; label: string; kind: 'asset' | 'ladder' | 'unknown' | 'duplicate'; at: number };

const isTypingTarget = (el: Element | null) =>
  !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || (el as HTMLElement).isContentEditable);

/**
 * Barcode scanner (Assets & Hire → Scanner, also /scan) for the Galaxy Tab Active5 + Zebra DS3678
 * (Bluetooth keyboard mode, sends Enter), the rear camera, or typing.
 * A scan only OPENS the record; every change needs an explicit action + confirm (master spec §04).
 * Unknown codes offer registration to the office roles; nothing is ever created silently.
 */
export default function ScannerPanel({ onRegister }: { onRegister?: (kind: 'asset' | 'ladder', code: string) => void }) {
  const { user } = useAuth();
  const canAct = !!user && user.role !== 'guest';
  // Return to service and registering new labels: MD, Accountant and Coordinator (Warren, 8 Dec 2026).
  const isOffice = OFFICE_ROLES.includes(user?.role ?? '');
  const inputRef = useRef<HTMLInputElement>(null);
  const [code, setCode] = useState('');
  const [ready, setReady] = useState(false);
  const [lookup, setLookup] = useState<Lookup>({ state: 'idle' });
  const [action, setAction] = useState<'move' | 'inspect' | 'clear' | null>(null);
  const [camera, setCamera] = useState(false);
  const [locations, setLocations] = useState<string[]>([]);
  const [recent, setRecent] = useState<Recent[]>([]);
  const [moved, setMoved] = useState<string | null>(null);

  const cameraOk = useSyncExternalStore(noopSubscribe, cameraScanSupported, () => false);
  useEffect(() => { assetsPlantApi.locations().then(r => setLocations(r.locations)).catch(() => {}); }, []);

  const focusInput = () => setTimeout(() => inputRef.current?.focus(), 0);

  // Keyboard-wedge safety net: if the cursor isn't in a box (someone tapped elsewhere), a scan would be lost.
  // Catch the first character, put it in the scan box and move the cursor there — the rest of the scan follows.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (camera || action || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1) return;
      if (isTypingTarget(document.activeElement) || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      setCode(c => c + e.key);
      inputRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [camera, action]);

  const remember = (r: Recent) => setRecent(list => [r, ...list.filter(x => x.code.toUpperCase() !== r.code.toUpperCase())].slice(0, 8));

  const run = useCallback(async (raw: string) => {
    const c = raw.trim();
    if (!c) return;
    setAction(null); setMoved(null);
    setLookup({ state: 'loading', code: c });
    try {
      const result = await scanApi.lookup(c);
      setLookup({ state: 'found', code: c, result });
      remember(result.type === 'asset'
        ? { code: c, label: result.asset.name, kind: 'asset', at: Date.now() }
        : { code: c, label: `Ladder ${result.ladder.barcode}`, kind: 'ladder', at: Date.now() });
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404) {
        setLookup({ state: 'unknown', code: c, message: 'Barcode not recognised' });
        remember({ code: c, label: 'Not recognised', kind: 'unknown', at: Date.now() });
      } else if (err instanceof ApiRequestError && err.status === 409) {
        setLookup({ state: 'duplicate', code: c, message: err.message });
        remember({ code: c, label: 'On more than one record', kind: 'duplicate', at: Date.now() });
      } else if (err instanceof ApiRequestError) setLookup({ state: 'unknown', code: c, message: err.message });
      else setLookup({ state: 'offline', code: c, message: 'Could not check — connection problem. Status not verified. Scan again when connected.' });
    }
    setCode('');
    focusInput();
  }, []);

  const scanNext = () => { setLookup({ state: 'idle' }); setAction(null); setMoved(null); setCode(''); inputRef.current?.focus(); };
  const onCameraCode = useCallback((c: string) => { setCamera(false); run(c); }, [run]);
  const endAction = () => { setAction(null); focusInput(); };
  const refreshLadder = (l: Ladder) => setLookup(prev => (prev.state === 'found' && prev.result.type === 'ladder'
    ? { ...prev, result: { type: 'ladder', ladder: { ...prev.result.ladder, ...l } } } : prev));
  const onLadderSaved = (l: Ladder) => { refreshLadder(l); focusInput(); };

  const big = 'min-h-[56px] px-5 text-lg rounded-xl font-semibold inline-flex items-center justify-center gap-2';
  const tile = 'bg-slate-50 rounded-xl p-3 border border-slate-100';

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px] items-start">
      <div className="space-y-4 min-w-0">
        {/* Scan box */}
        <form onSubmit={e => { e.preventDefault(); run(code); }} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-slate-100 bg-slate-50">
            <label htmlFor="scan-input" className="font-semibold text-slate-800 flex items-center gap-2"><ScanBarcode size={18} className="text-blue-600" /> Scan a label</label>
            <button type="button" onClick={focusInput} aria-live="polite"
              className={`text-xs font-semibold px-2.5 py-1 rounded-full inline-flex items-center gap-1.5 border ${ready ? 'bg-green-50 text-green-700 border-green-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
              <span className={`w-2 h-2 rounded-full ${ready ? 'bg-green-500 animate-pulse' : 'bg-amber-500'}`} />
              {ready ? 'Ready — scan now' : 'Tap here, then scan'}
            </button>
          </div>
          <div className="p-4 space-y-3">
            <div className="flex flex-col sm:flex-row gap-2">
              <input id="scan-input" ref={inputRef} autoFocus value={code} onChange={e => setCode(e.target.value)}
                onFocus={() => setReady(true)} onBlur={() => setReady(false)}
                autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={100} placeholder="Scan or type a barcode"
                className="flex-1 min-w-0 border-2 border-slate-300 rounded-xl px-4 py-3 text-2xl font-mono tracking-wider focus:outline-none focus:border-blue-500" />
              <button type="submit" disabled={!code.trim() || lookup.state === 'loading'} className={`${big} bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50`}>
                {lookup.state === 'loading' ? <Loader2 size={20} className="animate-spin" /> : <Search size={20} />} Look up
              </button>
              {cameraOk && <button type="button" onClick={() => setCamera(true)} className={`${big} bg-slate-800 text-white hover:bg-slate-900`}><Camera size={20} /> Camera</button>}
            </div>
            <p className="text-xs text-slate-500 flex items-center gap-1.5"><Keyboard size={13} />
              Zebra scanner, camera or type the code. A scan only opens the record — nothing changes until you confirm an action.</p>
          </div>
        </form>

        {/* Waiting */}
        {lookup.state === 'idle' && (
          <section className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center">
            <ScanBarcode size={44} className="mx-auto text-slate-300" />
            <p className="mt-2 text-lg font-semibold text-slate-800">Waiting for a scan</p>
            <ol className="mt-4 grid sm:grid-cols-3 gap-2 text-left text-sm">
              {[['1', 'Scan the label', 'Asset or ladder'], ['2', 'Check it', 'Photo, location, condition or inspection'], ['3', 'Act', 'Move it, or record an inspection']].map(([n, t, s]) => (
                <li key={n} className={tile}><span className="text-xs font-bold text-blue-600">STEP {n}</span><p className="font-semibold text-slate-800">{t}</p><p className="text-xs text-slate-500">{s}</p></li>
              ))}
            </ol>
          </section>
        )}

        {lookup.state === 'loading' && (
          <section className="bg-white rounded-2xl border border-slate-200 p-6 flex items-center gap-3 text-slate-600" aria-busy="true">
            <Loader2 size={22} className="animate-spin text-blue-600" /> Looking up <span className="font-mono">{lookup.code}</span>…
          </section>
        )}

        {/* Problems */}
        {(lookup.state === 'unknown' || lookup.state === 'duplicate' || lookup.state === 'offline') && (
          <div role="alert" className={`rounded-2xl border p-5 ${lookup.state === 'offline' ? 'bg-red-50 border-red-200 text-red-800' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
            <p className="text-xl font-bold flex items-center gap-2"><AlertTriangle size={22} /> {lookup.message}</p>
            <p className="text-sm mt-1">Code <span className="font-mono font-semibold">{lookup.code}</span></p>
            {lookup.state === 'unknown' && lookup.message === 'Barcode not recognised' && (
              <p className="text-sm mt-2">{isOffice && onRegister ? 'If this is a new label, add it to the register:' : 'Check the label, or ask the office to register it.'}</p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              {lookup.state === 'unknown' && lookup.message === 'Barcode not recognised' && isOffice && onRegister && (
                <>
                  <button type="button" onClick={() => onRegister('asset', lookup.code)} className={`${big} bg-blue-600 text-white hover:bg-blue-700`}><Plus size={18} /> New asset with this code</button>
                  <button type="button" onClick={() => onRegister('ladder', lookup.code)} className={`${big} bg-white border border-slate-300 text-slate-800`}><Plus size={18} /> New ladder</button>
                </>
              )}
              <button type="button" onClick={scanNext} className={`${big} bg-white border border-slate-300 text-slate-800`}><RotateCcw size={18} /> Scan again</button>
            </div>
          </div>
        )}

        {/* Asset */}
        {lookup.state === 'found' && lookup.result.type === 'asset' && (() => {
          const a = lookup.result.asset;
          return (
            <section aria-label={`Asset ${a.name}`} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="flex gap-4 p-5">
                <AssetImage assetId={a.id} hasImage={a.has_image} size={112} />
                <div className="min-w-0 flex-1">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-2 py-0.5"><Package size={12} /> Asset</span>
                  <h2 className="mt-1 text-2xl font-bold text-slate-900 break-words">{a.name}</h2>
                  {a.description && <p className="text-sm text-slate-600">{a.description}</p>}
                  <p className="font-mono text-sm text-slate-500 mt-1">{a.barcode}{a.category ? <span className="font-sans"> · {a.category}</span> : null}</p>
                </div>
              </div>
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-3 px-5 text-sm">
                <div className={`${tile} col-span-2 sm:col-span-1`}><dt className="text-slate-500 flex items-center gap-1"><MapPin size={13} /> Location</dt><dd className="text-lg font-semibold text-slate-900">{a.location || 'Not recorded'}</dd></div>
                <div className={tile}><dt className="text-slate-500 flex items-center gap-1"><Wrench size={13} /> Condition</dt><dd className="text-lg font-semibold text-slate-900">{a.condition || '—'}</dd></div>
                <div className={tile}><dt className="text-slate-500 flex items-center gap-1"><CalendarClock size={13} /> Last service</dt><dd className="text-lg font-semibold text-slate-900">{a.last_service_date ? fmtLadderDate(a.last_service_date) : '—'}</dd></div>
              </dl>
              {moved && <p role="status" className="mx-5 mt-3 rounded-xl bg-green-50 border border-green-200 text-green-800 px-3 py-2 text-sm font-semibold flex items-center gap-2"><CheckCircle2 size={16} /> Moved to {moved}</p>}
              <div className="p-5 space-y-2">
                {action === 'move'
                  ? <MoveAssetForm asset={a} locations={locations} large onCancel={endAction}
                      onMoved={m => {
                        setMoved(m.to_location); endAction();
                        setLookup(prev => (prev.state === 'found' && prev.result.type === 'asset' ? { ...prev, result: { type: 'asset', asset: { ...prev.result.asset, location: m.to_location } } } : prev));
                      }} />
                  : (
                    <div className={`grid gap-2 ${canAct ? 'sm:grid-cols-2' : ''}`}>
                      {canAct && <button type="button" onClick={() => { setMoved(null); setAction('move'); }} className={`${big} bg-blue-600 text-white hover:bg-blue-700`}><MapPin size={20} /> Move asset</button>}
                      <button type="button" onClick={scanNext} className={`${big} bg-white border border-slate-300 text-slate-800`}><ScanBarcode size={20} /> Scan next</button>
                    </div>
                  )}
              </div>
            </section>
          );
        })()}

        {/* Ladder */}
        {lookup.state === 'found' && lookup.result.type === 'ladder' && (() => {
          const l = lookup.result.ladder;
          return (
            <section aria-label={`Ladder ${l.barcode}`} className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
              <div className="p-5 flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-violet-700 bg-violet-50 border border-violet-100 rounded-full px-2 py-0.5"><Barcode size={12} /> Ladder</span>
                  <h2 className="mt-1 text-2xl font-bold text-slate-900 font-mono">{l.barcode}</h2>
                  <p className="text-sm text-slate-600">{l.ladder_type || 'Ladder'}{l.location ? ` · ${l.location}` : ''}</p>
                </div>
                {l.is_archived ? <p className="text-lg font-bold text-slate-700">Archived — not in use</p> : <LadderStatusBadge ladder={l} large />}
              </div>
              {l.status === 'out_of_service' && l.reminder?.is_overdue && <p className="px-5 -mt-2 mb-2 text-sm text-amber-700 font-semibold">Also overdue for inspection.</p>}
              <dl className="grid grid-cols-2 gap-3 px-5 text-sm">
                <div className={tile}><dt className="text-slate-500">Last inspection</dt><dd className="font-semibold text-slate-900">
                  {l.last_inspection ? `${l.last_inspection.result === 'fail' ? 'FAIL' : 'Pass'} · ${fmtLadderDate(l.last_inspection.recorded_at)}` : fmtLadderDate(l.inspection_date)}</dd>
                  {l.last_inspection?.recorded_by_name && <dd className="text-xs text-slate-500">{l.last_inspection.recorded_by_name}</dd>}</div>
                <div className={tile}><dt className="text-slate-500">Next due</dt><dd className={`font-semibold ${l.reminder?.is_overdue ? 'text-amber-700' : 'text-slate-900'}`}>{fmtLadderDate(l.next_inspection_due)}</dd></div>
              </dl>
              <div className="p-5 space-y-2">
                {!l.is_archived && canAct && action === null && (
                  <div className="grid gap-2 sm:grid-cols-2">
                    <button type="button" onClick={() => setAction('inspect')} className={`${big} bg-blue-600 text-white hover:bg-blue-700`}><ClipboardCheck size={20} /> Record inspection</button>
                    {l.status === 'out_of_service' && isOffice && <button type="button" onClick={() => setAction('clear')} className={`${big} bg-green-700 text-white hover:bg-green-800`}><ShieldCheck size={20} /> Return to service</button>}
                  </div>
                )}
                {action === 'inspect' && <InspectionForm ladder={l} large onSaved={onLadderSaved} onCancel={endAction} />}
                {action === 'clear' && <ReturnToServiceForm ladder={l} large onSaved={onLadderSaved} onCancel={endAction} />}
                <button type="button" onClick={scanNext} className={`${big} w-full bg-white border border-slate-300 text-slate-800`}><ScanBarcode size={20} /> Scan next</button>
              </div>
            </section>
          );
        })()}
      </div>

      {/* Recent scans (this session only) */}
      <aside aria-label="Recent scans" className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
        <h3 className="px-4 py-3 border-b border-slate-100 bg-slate-50 text-sm font-semibold text-slate-800">Recent scans</h3>
        {recent.length === 0
          ? <p className="px-4 py-6 text-sm text-slate-400 text-center">Scans from this session appear here.</p>
          : (
            <ul className="divide-y divide-slate-100">
              {recent.map(r => (
                <li key={r.code}>
                  <button type="button" onClick={() => run(r.code)} className="w-full text-left px-4 py-2.5 hover:bg-slate-50 flex items-center gap-3">
                    <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${r.kind === 'asset' ? 'bg-blue-50 text-blue-600' : r.kind === 'ladder' ? 'bg-violet-50 text-violet-600' : 'bg-amber-50 text-amber-600'}`}>
                      {r.kind === 'asset' ? <Package size={16} /> : r.kind === 'ladder' ? <Barcode size={16} /> : <AlertTriangle size={16} />}
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-medium text-slate-800 truncate">{r.label}</span>
                      <span className="block text-xs text-slate-500 font-mono truncate">{r.code} · {new Date(r.at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
      </aside>

      {camera && <CameraScanner onCode={onCameraCode} onClose={() => { setCamera(false); focusInput(); }} />}
    </div>
  );
}
