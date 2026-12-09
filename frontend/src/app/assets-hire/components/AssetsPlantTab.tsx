import React, { useState, useEffect, useRef } from 'react';
import { Package, Plus, Pencil, Trash2, Search, X, AlertCircle, ScanLine, MapPin, History, FolderOpen } from 'lucide-react';
import { assetsPlantApi, scanApi, Asset, Production, type AssetMovement } from '@/lib/api';
import AssetImage from '@/components/assets/AssetImage';
import { BarcodeCell } from '@/components/assets/BarcodeImage';
import MoveAssetForm from '@/components/assets/MoveAssetForm';
import LocationsManager from '@/components/assets/LocationsManager';
import { AssetMovementList } from '@/components/assets/LadderForms';
import AttachedDocuments from '@/components/AttachedDocuments';
import PaginationScrollIndicator from '@/components/PaginationScrollIndicator';
import { usePagedList } from '@/hooks/usePagination';

const fmtDate = (d: string | null | undefined) =>
  d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

const fmtCurrency = (v: number | null | undefined) =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(v || 0);

const ASSET_CATEGORIES = [
  'Tools',
  'Equipment',
  'Machinery',
  'Laptops & Computers',
  'IT & Peripherals',
  'Workshop Plant',
  'Vehicles',
  'Other'
];

// AssetCondition (Warren's barcode spec): controlled list. Older records may still hold a legacy grade —
// the form keeps showing it until someone picks a new one.
const ASSET_CONDITIONS = ['Good', 'Fair', 'Needs repair', 'Out of service'];
const conditionBadge = (c: string | null) =>
  c === 'Out of service' ? 'bg-red-700 text-white'
  : c === 'Needs repair' ? 'bg-amber-100 text-amber-800'
  : c === 'Good' ? 'bg-green-100 text-green-800'
  : 'bg-slate-100 text-slate-700';

export default function AssetsPlantTab({ isCoordinatorOrMD, productions, newBarcode }: { isCoordinatorOrMD: boolean; productions: Production[]; newBarcode?: string }) {
  const [assets, setAssets] = useState<Asset[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Modal states
  // newBarcode: an unknown code from the Scanner tab — open the new-asset form with it filled in (office roles only).
  const [showModal, setShowModal] = useState(() => !!newBarcode && isCoordinatorOrMD);
  const [editingAsset, setEditingAsset] = useState<Asset | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Asset | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Form states
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Tools');
  const [description, setDescription] = useState('');
  const [purchaseDate, setPurchaseDate] = useState('');
  const [cost, setCost] = useState('');
  const [condition, setCondition] = useState('Good');
  const [assignedTo, setAssignedTo] = useState('');
  const [nextMaintenanceDate, setNextMaintenanceDate] = useState('');
  const [notes, setNotes] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [assignmentType, setAssignmentType] = useState<'production' | 'location'>('location');
  const [depreciationYears, setDepreciationYears] = useState('');
  const [barcode, setBarcode] = useState(newBarcode ?? '');
  const [location, setLocation] = useState('');
  const [lastServiceDate, setLastServiceDate] = useState('');
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [formError, setFormError] = useState('');

  // Barcode tracking: scan box, row actions
  const searchRef = useRef<HTMLInputElement>(null);
  const [scanMode, setScanMode] = useState(false);
  const [locations, setLocations] = useState<string[]>([]);
  const [showLocations, setShowLocations] = useState(false);
  const [moveTarget, setMoveTarget] = useState<Asset | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{ asset: Asset; movements: AssetMovement[] | null } | null>(null);
  const [docsTarget, setDocsTarget] = useState<Asset | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await assetsPlantApi.getAll();
      setAssets(res.assets || []);
    } catch (err) {
      console.error('Failed to load assets', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
    assetsPlantApi.locations().then(r => setLocations(r.locations)).catch(() => {});
  }, []);

  const openHistory = (a: Asset) => {
    setHistoryTarget({ asset: a, movements: null });
    assetsPlantApi.movements(a.id)
      .then(r => setHistoryTarget(t => (t?.asset.id === a.id ? { asset: a, movements: r.movements } : t)))
      .catch(() => setHistoryTarget(t => (t?.asset.id === a.id ? { asset: a, movements: [] } : t)));
  };

  // Scan barcode: the Zebra types the code + Enter into the search box. An exact label match opens that asset.
  const startScan = () => { setScanMode(true); setSearch(''); setTimeout(() => searchRef.current?.focus(), 0); };
  const onSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== 'Enter') return;
    const code = search.trim().toUpperCase();
    const match = code ? assets.filter(a => (a.barcode || '').trim().toUpperCase() === code) : [];
    if (match.length === 1) {
      e.preventDefault();
      setScanMode(false);
      if (isCoordinatorOrMD) setMoveTarget(match[0]); else openHistory(match[0]);
    }
  };

  const openCreateModal = () => {
    setEditingAsset(null);
    setName('');
    setCategory('Tools');
    setDescription('');
    setPurchaseDate('');
    setCost('');
    setCondition('Good');
    setAssignedTo('');
    setNextMaintenanceDate('');
    setNotes('');
    setMake(''); setModel(''); setSerialNumber(''); setAssignmentType('location'); setDepreciationYears('');
    setBarcode(''); setLocation(''); setLastServiceDate(''); setImageFile(null); setFormError('');
    setShowModal(true);
  };

  // Barcode labels (9 Dec 2026): generate CS-nnnnnn for assets without one; never replaces an existing code.
  const [generatingId, setGeneratingId] = useState<string | null>(null);
  const generateFor = async (a: Asset) => {
    setGeneratingId(a.id);
    try {
      const { asset } = await assetsPlantApi.generateBarcode(a.id);
      setAssets(list => list.map(x => (x.id === a.id ? { ...x, barcode: asset.barcode } : x)));
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Could not generate a barcode');
    } finally {
      setGeneratingId(null);
    }
  };
  const fillNewCode = async () => {
    try { setBarcode((await scanApi.nextCode()).code); }
    catch (err) { setFormError(err instanceof Error ? err.message : 'Could not generate a barcode'); }
  };

  const openEditModal = (a: Asset) => {
    setEditingAsset(a);
    setName(a.name || '');
    setCategory(a.category || 'Tools');
    setDescription(a.description || '');
    setPurchaseDate(a.purchase_date ? a.purchase_date.split('T')[0] : '');
    setCost(a.cost ? String(a.cost) : '');
    setCondition(a.condition || 'Good');
    // "Assigned To" is now only a production; the old typed location lives in Location (migration 1796639719116).
    setAssignedTo(a.assignment_type === 'production' ? (a.assigned_to || '') : '');
    setNextMaintenanceDate(a.maintenance_schedule?.nextDueDate ? a.maintenance_schedule.nextDueDate.split('T')[0] : '');
    setNotes(a.notes || '');
    setMake(a.make || ''); setModel(a.model || ''); setSerialNumber(a.serial_number || '');
    setAssignmentType(a.assignment_type || 'location');
    setDepreciationYears(a.depreciation?.usefulLifeYears ? String(a.depreciation.usefulLifeYears) : '');
    setBarcode(a.barcode || ''); setLocation(a.location || (a.assignment_type !== 'production' ? a.assigned_to || '' : '')); setLastServiceDate(a.last_service_date ? String(a.last_service_date).slice(0, 10) : '');
    setImageFile(null); setFormError('');
    setShowModal(true);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;

    setSaving(true);
    try {
      const payload: Partial<Asset> = {
        name: name.trim(),
        category: category || null,
        description: description.trim() || null,
        make: make.trim() || null,
        model: model.trim() || null,
        serial_number: serialNumber.trim() || null,
        purchase_date: purchaseDate || null,
        cost: cost ? parseFloat(cost) : null,
        condition: condition || null,
        assigned_to: assignmentType === 'production' ? (assignedTo.trim() || null) : null,
        assignment_type: assignmentType,
        depreciation: depreciationYears && purchaseDate && cost ? { usefulLifeYears: parseInt(depreciationYears, 10), annualAmount: parseFloat(cost) / parseInt(depreciationYears, 10) } : null,
        maintenance_schedule: nextMaintenanceDate ? { nextDueDate: nextMaintenanceDate } : null,
        notes: notes.trim() || null,
        barcode: barcode.trim() || null,
        location: location.trim() || null,
        last_service_date: lastServiceDate || null,
      };

      const saved = editingAsset
        ? (await assetsPlantApi.update(editingAsset.id, payload)).asset
        : (await assetsPlantApi.create(payload)).asset;
      if (imageFile && saved?.id) {
        try { await assetsPlantApi.uploadImage(saved.id, imageFile); }
        catch (imgErr) { alert(`Asset saved, but the image upload failed: ${imgErr instanceof Error ? imgErr.message : 'unknown error'}`); }
      }

      setShowModal(false);
      await loadData();
      assetsPlantApi.locations().then(r => setLocations(r.locations)).catch(() => {});
    } catch (err) {
      console.error('Error saving asset:', err);
      setFormError(err instanceof Error ? err.message : 'Failed to save asset.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await assetsPlantApi.delete(deleteTarget.id);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      console.error('Error deleting asset:', err);
      alert('Failed to delete asset.');
    } finally {
      setDeleting(false);
    }
  };

  const q = search.trim().toLowerCase();
  const filteredAssets = assets.filter(a =>
    !q || a.name.toLowerCase().includes(q) ||
    a.category?.toLowerCase().includes(q) ||
    a.assigned_to?.toLowerCase().includes(q) ||
    a.barcode?.toLowerCase().includes(q) ||
    a.location?.toLowerCase().includes(q)
  ).sort((a, b) => {
    const aDate = new Date(a.purchase_date || a.created_at || 0).getTime();
    const bDate = new Date(b.purchase_date || b.created_at || 0).getTime();
    return bDate - aDate;
  });
  const pager = usePagedList(filteredAssets, 'assets-plant');

  return (
    <div className="space-y-4">
      {/* Filter Bar */}
      <div className="flex flex-col md:flex-row gap-3 bg-white border border-slate-200 rounded-xl p-3 shadow-sm">
        <div className="relative flex-1">
          <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
          <input
            ref={searchRef}
            type="text"
            placeholder={scanMode ? 'Scan the label now, or type its number and press Enter…' : 'Search description, barcode, location, category…'}
            value={search}
            onChange={e => setSearch(e.target.value)}
            onKeyDown={onSearchKeyDown}
            onBlur={() => setScanMode(false)}
            className={`w-full pl-9 pr-3.5 py-2 bg-slate-50 border rounded-lg text-xs text-slate-800 placeholder-slate-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 ${scanMode ? 'border-blue-500 ring-2 ring-blue-200' : 'border-slate-200'}`}
          />
        </div>
        <button
          type="button"
          onClick={startScan}
          className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-all shadow-sm"
          title="Scan a label with the scanner, or type its number"
        >
          <ScanLine size={15} />
          <span>Scan barcode</span>
        </button>
        {isCoordinatorOrMD && (
          <button
            type="button"
            onClick={() => setShowLocations(true)}
            className="flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 transition-all shadow-sm"
            title="The locations assets can be moved to"
          >
            <MapPin size={15} />
            <span>Locations</span>
          </button>
        )}
        {isCoordinatorOrMD && (
          <button
            onClick={openCreateModal}
            className="flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-all shadow-sm"
          >
            <Plus size={15} />
            <span>Add Asset</span>
          </button>
        )}
      </div>

      {/* Assets Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600">
            <thead className="bg-slate-50 text-slate-500 uppercase tracking-wider font-semibold text-xs border-b border-slate-200">
              <tr>
                <th className="px-4 py-3.5">Description</th>
                <th className="px-4 py-3.5">Image</th>
                <th className="px-4 py-3.5">Barcode</th>
                <th className="px-4 py-3.5">Location</th>
                <th className="px-4 py-3.5">Value</th>
                <th className="px-4 py-3.5">Condition</th>
                <th className="px-4 py-3.5">Last Service</th>
                <th className="px-4 py-3.5 text-right">Actions / Docs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                    Loading assets...
                  </td>
                </tr>
              ) : filteredAssets.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-slate-400">
                    <Package size={28} className="mx-auto mb-2 text-slate-300" />
                    <p className="font-semibold text-slate-700 text-sm">{q ? `No asset matches "${search.trim()}"` : 'No assets found'}</p>
                    {isCoordinatorOrMD && !q && (
                      <button
                        onClick={openCreateModal}
                        className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-50 text-blue-600 hover:bg-blue-100"
                      >
                        <Plus size={13} />
                        Add the first asset
                      </button>
                    )}
                  </td>
                </tr>
              ) : (
                pager.pageItems.map(a => (
                  <tr key={a.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900 text-sm">{a.name}</div>
                      <div className="text-xs text-slate-400 mt-1">{[a.category, [a.make, a.model].filter(Boolean).join(' ')].filter(Boolean).join(' · ') || '—'}</div>
                    </td>
                    <td className="px-4 py-3"><AssetImage assetId={a.id} hasImage={a.has_image} /></td>
                    <td className="px-4 py-3">
                      {a.barcode
                        ? <BarcodeCell value={a.barcode} title={a.name} />
                        : isCoordinatorOrMD
                          ? <button type="button" onClick={() => generateFor(a)} disabled={generatingId === a.id}
                              className="text-xs text-blue-600 hover:underline disabled:opacity-60" aria-label={`Generate barcode for ${a.name}`}>
                              {generatingId === a.id ? 'Generating…' : 'Generate barcode'}
                            </button>
                          : <span className="text-slate-400">—</span>}
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {a.location ? <span className="inline-flex items-center gap-1"><MapPin size={12} className="text-slate-400" />{a.location}</span> : <span className="text-slate-400">Not recorded</span>}
                    </td>
                    <td className="px-4 py-3 font-mono font-medium text-slate-800">
                      {a.cost !== null && a.cost !== undefined ? fmtCurrency(a.cost) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-xs font-semibold ${conditionBadge(a.condition)}`}>
                        {a.condition || '—'}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-slate-800">
                      {a.last_service_date ? fmtDate(a.last_service_date) : <span className="text-slate-400">Not recorded</span>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-1">
                        {isCoordinatorOrMD && (
                          <button onClick={() => setMoveTarget(a)} className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Move asset" aria-label={`Move ${a.name}`}>
                            <MapPin size={14} />
                          </button>
                        )}
                        <button onClick={() => openHistory(a)} className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Movement history" aria-label={`History for ${a.name}`}>
                          <History size={14} />
                        </button>
                        <button onClick={() => setDocsTarget(a)} className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors" title="Documents (receipts, service certificates)" aria-label={`Documents for ${a.name}`}>
                          <FolderOpen size={14} />
                        </button>
                        {isCoordinatorOrMD && (
                          <>
                            <button
                              onClick={() => openEditModal(a)}
                              className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                              title="Edit asset"
                            >
                              <Pencil size={14} />
                            </button>
                            <button
                              onClick={() => setDeleteTarget(a)}
                              className="p-1.5 text-slate-500 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                              title="Delete asset"
                            >
                              <Trash2 size={14} />
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        {!loading && <PaginationScrollIndicator {...pager.barProps} itemName="assets" />}
      </div>

      {/* Add / Edit Asset Modal */}
      {showModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm overflow-y-auto">
          <div className="bg-white rounded-2xl max-w-xl w-full p-6 shadow-2xl border border-slate-100 my-8">
            <div className="flex items-center justify-between pb-4 border-b border-slate-100 mb-5">
              <div>
                <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
                  <Package className="text-blue-600" size={20} />
                  <span>{editingAsset ? 'Edit Asset Record' : 'Add Physical Asset / Plant'}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Record tools, machinery, computers, and physical workshop items
                </p>
              </div>
              <button
                onClick={() => setShowModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100"
              >
                <X size={18} />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 font-semibold mb-1">Asset Name *</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. DeWalt 12-inch Mitre Saw / MacBook Pro 16"
                    value={name}
                    onChange={e => setName(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-medium"
                  />
                </div>

                <div>
                  <label htmlFor="asset-barcode" className="block text-slate-700 font-semibold mb-1">Barcode</label>
                  <div className="flex gap-2">
                    <input
                      id="asset-barcode"
                      type="text"
                      maxLength={100}
                      placeholder="Scan or type the label"
                      value={barcode}
                      onChange={e => setBarcode(e.target.value)}
                      className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 font-mono focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    {!barcode.trim() && (
                      <button type="button" onClick={fillNewCode} className="shrink-0 px-3 py-2 text-xs font-semibold text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-50">Generate</button>
                    )}
                  </div>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Location</label>
                  <input
                    type="text"
                    list="asset-locations"
                    maxLength={255}
                    placeholder="e.g. Bay 3"
                    value={location}
                    onChange={e => setLocation(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <datalist id="asset-locations">{locations.map(l => <option key={l} value={l} />)}</datalist>
                  {editingAsset && <p className="text-xs text-slate-400 mt-1">Changing it here is recorded in the movement history.</p>}
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Last Service Date</label>
                  <input
                    type="date"
                    value={lastServiceDate}
                    onChange={e => setLastServiceDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Image {editingAsset?.has_image && <span className="font-normal text-slate-400">(replaces the current one)</span>}</label>
                  <input
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={e => setImageFile(e.target.files?.[0] ?? null)}
                    className="w-full text-xs text-slate-600 file:mr-2 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-slate-100 file:text-slate-700"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Category</label>
                  <select
                    value={category}
                    onChange={e => setCategory(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {ASSET_CATEGORIES.map(cat => (
                      <option key={cat} value={cat}>{cat}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Current Condition</label>
                  <select
                    value={condition}
                    onChange={e => setCondition(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {(ASSET_CONDITIONS.includes(condition) ? ASSET_CONDITIONS : [condition, ...ASSET_CONDITIONS]).map(cond => (
                      <option key={cond} value={cond}>{cond}{ASSET_CONDITIONS.includes(cond) ? '' : ' (old grade)'}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Make</label>
                  <input value={make} onChange={e => setMake(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Model</label>
                  <input value={model} onChange={e => setModel(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
                </div>
                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Serial Number</label>
                  <input value={serialNumber} onChange={e => setSerialNumber(e.target.value)} className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg" />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Purchase Date</label>
                  <input
                    type="date"
                    value={purchaseDate}
                    onChange={e => setPurchaseDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Purchase Cost (£)</label>
                  <input
                    type="number"
                    step="0.01"
                    placeholder="0.00"
                    value={cost}
                    onChange={e => setCost(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono"
                  />
                </div>

                <div>
                  {/* Where it is goes in Location; this only says if it's out on a production. */}
                  <label className="block text-slate-700 font-semibold mb-1">Assigned To Production</label>
                  <select value={assignmentType === 'production' ? assignedTo : ''}
                    onChange={e => { setAssignedTo(e.target.value); setAssignmentType(e.target.value ? 'production' : 'location'); }}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg">
                    <option value="">Not on a production</option>
                    {assignmentType === 'production' && assignedTo && !productions.some(p => p.id === assignedTo) && <option value={assignedTo}>Current production</option>}
                    {productions.map(production => <option key={production.id} value={production.id}>{production.name}</option>)}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Next Maintenance / Inspection Due</label>
                  <input
                    type="date"
                    value={nextMaintenanceDate}
                    onChange={e => setNextMaintenanceDate(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-semibold mb-1">Depreciation (temporarily disabled)</label>
                  <input type="number" disabled value={depreciationYears} onChange={e => setDepreciationYears(e.target.value)} placeholder="Useful life in years" className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-lg text-slate-500" />
                  <p className="text-xs text-slate-400 mt-1">Calculated depreciation will be enabled after the accounting policy is confirmed.</p>
                </div>
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Description & Serial Number</label>
                <input
                  type="text"
                  placeholder="e.g. Serial # DW-98214-X, 240V power cord included"
                  value={description}
                  onChange={e => setDescription(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div>
                <label className="block text-slate-700 font-semibold mb-1">Notes</label>
                <textarea
                  rows={2}
                  placeholder="Warranty info, supplier notes, inspection history..."
                  value={notes}
                  onChange={e => setNotes(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {formError && <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg px-3 py-2">{formError}</p>}
              <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  disabled={saving}
                  className="px-4 py-2 rounded-lg font-semibold text-slate-600 hover:bg-slate-100 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-lg font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors shadow-sm disabled:opacity-50"
                >
                  {saving ? 'Saving...' : editingAsset ? 'Update Asset' : 'Create Asset'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm">
          <div className="bg-white rounded-2xl max-w-sm w-full p-5 shadow-2xl border border-slate-100 text-center">
            <div className="w-10 h-10 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center mx-auto mb-3">
              <AlertCircle size={22} />
            </div>
            <h4 className="text-sm font-bold text-slate-900 mb-1">Delete Asset?</h4>
            <p className="text-xs text-slate-500 mb-4">
              Are you sure you want to delete <span className="font-semibold text-slate-800">{deleteTarget.name}</span>? This action cannot be undone.
            </p>
            <div className="flex items-center justify-center gap-2">
              <button
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="px-4 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 rounded-lg"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="px-4 py-2 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white rounded-lg transition-colors shadow-sm disabled:opacity-50"
              >
                {deleting ? 'Deleting...' : 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Move (same form as the tablet scanner — history recorded, retry-safe) */}
      {moveTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm" onClick={() => setMoveTarget(null)}>
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-slate-100" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-4">
              <div className="flex gap-3">
                <AssetImage assetId={moveTarget.id} hasImage={moveTarget.has_image} size={48} />
                <div>
                  <h3 className="text-base font-bold text-slate-900">Move {moveTarget.name}</h3>
                  {moveTarget.barcode && <p className="text-xs font-mono text-slate-500">{moveTarget.barcode}</p>}
                </div>
              </div>
              <button onClick={() => setMoveTarget(null)} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100" aria-label="Close"><X size={18} /></button>
            </div>
            <MoveAssetForm asset={moveTarget} locations={locations} onCancel={() => setMoveTarget(null)}
              onMoved={m => setAssets(list => list.map(x => (x.id === moveTarget.id ? { ...x, location: m.to_location } : x)))} />
          </div>
        </div>
      )}

      {/* Movement history */}
      {historyTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-sm" onClick={() => setHistoryTarget(null)}>
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-slate-100 max-h-[80vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-start justify-between mb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">Movement history</h3>
                <p className="text-xs text-slate-500">{historyTarget.asset.name}{historyTarget.asset.barcode ? ` · ${historyTarget.asset.barcode}` : ''}</p>
              </div>
              <button onClick={() => setHistoryTarget(null)} className="p-1.5 text-slate-400 hover:text-slate-600 rounded-lg hover:bg-slate-100" aria-label="Close"><X size={18} /></button>
            </div>
            {historyTarget.movements === null
              ? <p className="text-sm text-slate-400">Loading…</p>
              : <AssetMovementList movements={historyTarget.movements} />}
          </div>
        </div>
      )}

      {docsTarget && <AttachedDocuments owner="assets" ownerId={docsTarget.id} name={docsTarget.name} onClose={() => setDocsTarget(null)} />}
      {showLocations && (
        <LocationsManager onClose={() => setShowLocations(false)}
          onChanged={() => { assetsPlantApi.locations().then(r => setLocations(r.locations)).catch(() => {}); loadData(); }} />
      )}
    </div>
  );
}
