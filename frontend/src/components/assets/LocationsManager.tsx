'use client';

import { useEffect, useState } from 'react';
import { Loader2, Pencil, X } from 'lucide-react';
import { assetsPlantApi, type AssetLocationItem } from '@/lib/api';

/**
 * Managed location list (barcode spec, maintained by Ben & Sian). Moves and the asset form only accept
 * locations from this list. Renaming renames it on every asset and ladder there; hiding keeps it on
 * the assets already there but removes it from the pick list.
 */
export default function LocationsManager({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [items, setItems] = useState<AssetLocationItem[] | null>(null);
  const [managed, setManaged] = useState(true);
  const [error, setError] = useState('');
  const [newName, setNewName] = useState('');
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    assetsPlantApi.locationItems()
      .then(r => { if (active) { setItems(r.items); setManaged(r.managed); } })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : 'Unable to load locations'); });
    return () => { active = false; };
  }, [tick]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await fn(); setTick(t => t + 1); onChanged(); return true; }
    catch (e) { setError(e instanceof Error ? e.message : 'Not saved'); return false; }
    finally { setBusy(false); }
  };

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    if (await run(() => assetsPlantApi.createLocation(newName.trim()))) setNewName('');
  };
  const rename = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    if (await run(() => assetsPlantApi.updateLocation(editing.id, { name: editing.name.trim() }))) setEditing(null);
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div role="dialog" aria-label="Locations" className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-slate-900 font-semibold">Locations</h2>
            <p className="text-xs text-slate-500">Moves can only go to locations on this list.</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="text-slate-400 hover:text-slate-600"><X size={18} /></button>
        </div>
        {!managed && <p className="mx-5 mt-4 text-xs rounded-lg bg-amber-50 text-amber-800 px-3 py-2">The location list isn&apos;t set up on the server yet (database migration pending). Showing the locations in use.</p>}
        {error && <p role="alert" className="mx-5 mt-4 text-sm rounded-lg bg-red-50 text-red-700 px-3 py-2">{error}</p>}
        <form onSubmit={add} className="flex gap-2 px-5 pt-4">
          <input value={newName} onChange={e => setNewName(e.target.value)} maxLength={255} placeholder="New location, e.g. Bay 3" aria-label="New location"
            disabled={!managed || busy} className="flex-1 border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
          <button type="submit" disabled={!managed || busy || !newName.trim()} className="px-4 py-2 rounded-lg bg-blue-600 text-white text-sm disabled:opacity-50">Add</button>
        </form>
        <ul className="flex-1 overflow-y-auto divide-y divide-slate-100 mt-3 mb-2">
          {!items && !error && <li className="px-5 py-4 text-sm text-slate-500 flex items-center gap-2"><Loader2 size={14} className="animate-spin" /> Loading…</li>}
          {items?.length === 0 && <li className="px-5 py-4 text-sm text-slate-500">No locations yet — add the first one above.</li>}
          {items?.map(l => (
            <li key={l.id ?? l.name} className={`px-5 py-2.5 flex items-center gap-3 ${l.is_active ? '' : 'opacity-60'}`}>
              {editing && editing.id === l.id ? (
                <form onSubmit={rename} className="flex-1 flex gap-2">
                  <input autoFocus value={editing.name} onChange={e => setEditing({ ...editing, name: e.target.value })} maxLength={255} aria-label={`Rename ${l.name}`}
                    className="flex-1 border border-slate-200 rounded-lg px-2 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" />
                  <button type="submit" disabled={busy || !editing.name.trim()} className="text-sm text-blue-600 disabled:opacity-50">Save</button>
                  <button type="button" onClick={() => setEditing(null)} className="text-sm text-slate-500">Cancel</button>
                </form>
              ) : (
                <>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-slate-900 truncate">{l.name}{!l.is_active && <span className="ml-2 text-xs text-slate-500">(hidden)</span>}</span>
                    {l.asset_count !== null && <span className="block text-xs text-slate-500">{l.asset_count} asset{l.asset_count === 1 ? '' : 's'}</span>}
                  </span>
                  {managed && l.id && (
                    <>
                      <button type="button" disabled={busy} onClick={() => setEditing({ id: l.id as string, name: l.name })} aria-label={`Rename ${l.name}`} title="Rename"
                        className="p-1.5 text-slate-500 hover:text-slate-800 disabled:opacity-50"><Pencil size={14} /></button>
                      <button type="button" disabled={busy} onClick={() => run(() => assetsPlantApi.updateLocation(l.id as string, { is_active: !l.is_active }))}
                        className="text-xs text-blue-600 hover:underline disabled:opacity-50 w-10 text-right">{l.is_active ? 'Hide' : 'Show'}</button>
                    </>
                  )}
                </>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
