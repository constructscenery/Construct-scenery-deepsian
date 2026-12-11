'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo, Fragment } from 'react';
import { createRequestFence, pendingTimesheet, rowsMatchWeek } from '@/lib/workflowIntegrity';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import TopBar from '@/components/TopBar';
import Link from 'next/link';
import {
  ChevronLeft, ChevronRight, CheckCircle2, AlertCircle, Loader2,
  Mail, Paperclip, ShieldCheck, X, Plus, ExternalLink, UserX, Send, FileText,
  ChevronDown, Download, Search, Trash2, FileUp, FileSpreadsheet, CheckSquare, Printer, Copy, Users, ClipboardCheck,
} from 'lucide-react';
import { buildCrewSplit, crewSplitText } from '@/lib/crewOrder';
import { printPdfBlob, printOutcomeMessage } from '@/lib/printPdf';
import TimesheetImportModal from './TimesheetImportModal';
import SendTimesheetsChecklistModal from './SendTimesheetsChecklistModal';
import PayeReportModal from './PayeReportModal';
import FillFromAttendanceModal from './FillFromAttendanceModal';
import {
  timesheetsApi, productionsApi, crewApi,
  Timesheet, TimesheetStatus, Production, GatewayError, CrewMember, WeeklyTimesheetDocument,
} from '@/lib/api';
import { useAuth } from '@/contexts/AuthContext';
import { EmptyStateRow } from '@/components/EmptyState';
import PaginationScrollIndicator from '@/components/PaginationScrollIndicator';
import { usePagedList } from '@/hooks/usePagination';

// ─── Inline API helpers ───────────────────────────────────────────────────────

// FB-06: an optional reason verifies a self-employed timesheet without an invoice.
// Errors carry `code` ('INVOICE_REQUIRED' when the invoice is missing) so the page can offer the override.
const verifyTimesheet = async (id: string, invoiceOverrideReason?: string) => {
  const r = await fetch(`/api/timesheets/${id}/verify`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${localStorage.getItem('cs_token')}`,
    },
    body: JSON.stringify(invoiceOverrideReason ? { invoice_override_reason: invoiceOverrideReason } : {}),
  });
  const data = await r.json();
  if (!r.ok) {
    const err = new Error(data.message || data.error || 'Verify failed') as Error & { code?: string };
    if (data.error === 'INVOICE_REQUIRED') err.code = 'INVOICE_REQUIRED';
    throw err;
  }
  return data;
};

// ─── FB-06 — Verify without invoice (reason required) ─────────────────────────
function VerifyWithoutInvoiceModal({ name, busy, error, onCancel, onConfirm }: {
  name: string; busy: boolean; error: string; onCancel: () => void; onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const ok = reason.trim().length >= 5;
  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onCancel}>
      <div role="dialog" aria-modal="true" aria-labelledby="vwi-title" className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <h2 id="vwi-title" className="text-slate-900 font-semibold">Verify without invoice?</h2>
          <button onClick={onCancel} className="text-slate-400 hover:text-slate-600" aria-label="Close"><X size={18} /></button>
        </div>
        <div className="px-5 py-4 space-y-3">
          <p className="text-sm text-slate-600">
            <strong className="text-slate-800">{name}</strong> is self-employed and has no invoice attached.
            You can still verify this timesheet — the reason is recorded in the audit log and shown in the verification pack.
          </p>
          <div>
            <label htmlFor="vwi-reason" className="block text-xs font-medium text-slate-600 mb-1">Reason *</label>
            <textarea
              id="vwi-reason" rows={3} autoFocus value={reason} onChange={e => setReason(e.target.value)} maxLength={500}
              placeholder="e.g. Invoice promised by email, needed for this week's pay run"
              className="w-full border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <p className="text-[11px] text-slate-400 mt-1">At least 5 characters.</p>
          </div>
          {error && <p className="text-red-600 text-sm bg-red-50 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <div className="flex justify-end gap-2 px-5 py-3 border-t border-slate-100">
          <button onClick={onCancel} className="px-3 py-2 text-sm text-slate-600 hover:text-slate-800">Cancel</button>
          <button
            onClick={() => onConfirm(reason.trim())} disabled={!ok || busy}
            className="flex items-center gap-2 bg-amber-600 text-white text-sm rounded-lg px-4 py-2 hover:bg-amber-700 disabled:opacity-60"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
            Verify without invoice
          </button>
        </div>
      </div>
    </div>
  );
}

const attachInvoice = (id: string, formData: FormData) =>
  fetch(`/api/timesheets/${id}/attach-invoice`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${localStorage.getItem('cs_token')}`,
    },
    body: formData,
  }).then(async r => {
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(data.error || `Upload failed (${r.status})`);
    return data;
  });

// Same types/size the Attach Invoice dialog accepts
const INVOICE_EXT = /\.(pdf|jpe?g|png|docx?)$/i;  // PDF, JPEG, PNG or Word
const INVOICE_MAX_BYTES = 25 * 1024 * 1024;
const canAttachInvoice = (status: string) => status === 'distributed' || status === 'amendment_requested';
const isFileDrag = (e: React.DragEvent) => Array.from(e.dataTransfer.types).includes('Files');

const chaseInvoices = (production_id: string, week_ending_date: string) =>
  fetch('/api/timesheets/chase-invoices', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${localStorage.getItem('cs_token')}`,
    },
    body: JSON.stringify({ production_id, week_ending_date }),
  }).then(r => r.json());

// ─── Helpers ──────────────────────────────────────────────────────────────────

const AVATAR_COLORS = ['bg-slate-700', 'bg-blue-600', 'bg-slate-800', 'bg-blue-700', 'bg-slate-600', 'bg-blue-800'];

type TSBadgeDef = { label: string; className: string };
const STATUS_BADGE: Record<TimesheetStatus, TSBadgeDef> = {
  draft:               { label: 'Draft',               className: 'bg-slate-100 text-slate-500' },
  submitted:           { label: 'Submitted',           className: 'bg-blue-50 text-blue-700 border border-blue-200' },
  distributed:         { label: 'Distributed',         className: 'bg-blue-100 text-blue-700' },
  amendment_requested: { label: 'Amendment Requested', className: 'bg-amber-100 text-amber-700' },
  finalised:           { label: 'Finalised',           className: 'bg-green-100 text-green-700' },
};

/** Returns the Sunday on or after the given date */
function nextSunday(d: Date): Date {
  const copy = new Date(d);
  const day = copy.getDay(); // 0 = Sunday
  const diff = day === 0 ? 0 : 7 - day;
  copy.setDate(copy.getDate() + diff);
  copy.setHours(0, 0, 0, 0);
  return copy;
}

function toISODate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function fmtWeek(d: Date): string {
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

function getInitials(first = '', last = '') {
  return `${first[0] ?? ''}${last[0] ?? ''}`.toUpperCase();
}

const hasInvoice = (ts: { invoice_attachment_url: string | null }) =>
  ts.invoice_attachment_url != null;

// Same rule as the timesheet PDF/emails: VAT applies to self-employed crew with a VAT number
// (or a timesheet already carrying VAT). EmploymentStatus.PAYE never has VAT.
type VatStatus = 'vat' | 'none' | 'paye';
const vatStatus = (ts: { employment_status?: string | null; vat_registration_number?: string | null; vat?: string | null }): VatStatus =>
  ts.employment_status === 'paye' ? 'paye'
    : (ts.vat_registration_number || parseFloat(ts.vat ?? '0') > 0) ? 'vat' : 'none';
const VAT_ORDER: Record<VatStatus, number> = { vat: 2, none: 1, paye: 0 };

// ─── Attach Invoice Modal ─────────────────────────────────────────────────────

interface AttachInvoiceModalProps {
  timesheetId: string;
  crewName: string;
  onClose: () => void;
  onAttached: () => void;
}

function AttachInvoiceModal({ timesheetId, crewName, onClose, onAttached }: AttachInvoiceModalProps) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault(); setDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) setFile(dropped);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) { setError('Please select a file.'); return; }
    if (!INVOICE_EXT.test(file.name)) { setError('Invoices must be PDF, JPEG, PNG or Word.'); return; }
    setUploading(true);
    setError('');
    try {
      const fd = new FormData();
      fd.append('invoice', file);
      await attachInvoice(timesheetId, fd);
      onAttached();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <h2 className="text-slate-900 font-semibold text-lg">Attach Invoice</h2>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors text-lg leading-none">&times;</button>
        </div>
        <form onSubmit={submit} className="px-6 py-5 space-y-4">
          <p className="text-slate-500 text-sm">Attaching invoice for <span className="font-medium text-slate-800">{crewName}</span></p>
          {error && <p className="text-red-600 text-sm bg-red-50 rounded-lg px-3 py-2">{error}</p>}
          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Invoice File</label>
            <div
              onClick={() => inputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-lg px-4 py-8 text-center cursor-pointer transition-colors ${dragging ? 'border-blue-500 bg-blue-50' : file ? 'border-green-400 bg-green-50' : 'border-slate-200 hover:border-blue-400'}`}
            >
              {file ? (
                <><CheckCircle2 size={20} className="text-green-500 mx-auto mb-2" /><p className="text-slate-700 text-sm font-medium">{file.name}</p><p className="text-slate-400 text-xs mt-0.5">Click to change file</p></>
              ) : (
                <><Paperclip size={20} className="text-slate-300 mx-auto mb-2" /><p className="text-slate-600 text-sm font-medium">Drag &amp; drop or click to select</p><p className="text-slate-400 text-xs mt-0.5">PDF, JPEG, PNG or Word — max 25 MB</p></>
              )}
            </div>
            <input
              ref={inputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
              className="hidden"
              onChange={e => setFile(e.target.files?.[0] ?? null)}
            />
          </div>
          <div className="flex justify-end gap-3 pt-1">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 transition-colors">Cancel</button>
            <button
              type="submit"
              disabled={uploading}
              className="flex items-center gap-2 px-5 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
            >
              {uploading && <Loader2 size={14} className="animate-spin" />}
              Upload Invoice
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Gateway Error Banner ─────────────────────────────────────────────────────

function GatewayErrorBanner({ gatewayErr, onClose }: { gatewayErr: GatewayError; onClose: () => void }) {
  const router = useRouter();
  const crewProfileUrl = gatewayErr.crew_member_id ? `/crew/${gatewayErr.crew_member_id}` : null;
  const MESSAGES: Record<string, string> = {
    NO_PRODUCTION_ENGAGEMENT: `${gatewayErr.crew_name ?? 'This crew member'} is not engaged on this production. Add them to the production first.`,
    CREW_INACTIVE: `${gatewayErr.crew_name ?? 'This crew member'} is deactivated. Reactivate them in the Crew Database first.`,
    CREW_RECORD_INCOMPLETE: `${gatewayErr.crew_name ?? 'Crew record'} is incomplete — missing: ${gatewayErr.missing_fields?.join(', ')}.`,
    RATE_NOT_CONFIGURED: gatewayErr.error,
    CREW_NOT_FOUND: 'Crew member not found. Register them in the Crew Database.',
    PRODUCTION_NOT_ACTIVE: gatewayErr.error,
  };
  return (
    <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3 flex items-start gap-3">
      <UserX size={16} className="text-amber-600 flex-shrink-0 mt-0.5" />
      <div className="flex-1 min-w-0">
        <p className="text-amber-800 text-sm font-medium">Cannot create timesheet</p>
        <p className="text-amber-700 text-xs mt-0.5">{MESSAGES[gatewayErr.error_code] ?? gatewayErr.error}</p>
        {crewProfileUrl && (
          <button onClick={() => router.push(crewProfileUrl)} className="flex items-center gap-1 mt-1.5 text-xs text-blue-600 hover:underline font-medium">
            <ExternalLink size={11} /> Go to crew profile
          </button>
        )}
      </div>
      <button onClick={onClose} className="text-amber-400 hover:text-amber-600 flex-shrink-0"><X size={14} /></button>
    </div>
  );
}

// ─── New Timesheet Modal ──────────────────────────────────────────────────────

function NewTimesheetModal({
  productions,
  weekEndingDate,
  initialProductionId,
  onClose,
  onCreated,
}: {
  productions: Production[];
  weekEndingDate: string;
  initialProductionId?: string;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [productionId, setProductionId] = useState(initialProductionId || productions[0]?.id || '');
  const [allCrew, setAllCrew]           = useState<CrewMember[]>([]);
  const [crewSearch, setCrewSearch]     = useState('');
  const [crewId, setCrewId]             = useState('');
  const [saving, setSaving]             = useState(false);
  const [gatewayErr, setGatewayErr]     = useState<GatewayError | null>(null);

  useEffect(() => {
    crewApi.list({ is_active: 'true' }).then(setAllCrew).catch(() => {});
  }, []);

  const selectedCrew = allCrew.find(c => c.id === crewId);

  const filteredCrew = useMemo(() => {
    if (!crewSearch.trim()) return allCrew;
    const q = crewSearch.toLowerCase();
    return allCrew.filter(c => {
      const name = `${c.first_name || ''} ${c.last_name || ''}`.toLowerCase();
      const num = (c.crew_number || '').toLowerCase();
      const trade = (c.crew_trade || '').toLowerCase();
      const rank = (c.crew_rank || '').toLowerCase();
      return name.includes(q) || num.includes(q) || trade.includes(q) || rank.includes(q);
    });
  }, [allCrew, crewSearch]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!crewId || !productionId) return;
    setSaving(true);
    setGatewayErr(null);
    try {
      await timesheetsApi.create({
        crew_member_id: crewId,
        production_id: productionId,
        week_ending_date: weekEndingDate,
      });
      onCreated();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      const codes = [
        'CREW_NOT_FOUND',
        'CREW_INACTIVE',
        'CREW_RECORD_INCOMPLETE',
        'NO_PRODUCTION_ENGAGEMENT',
        'RATE_NOT_CONFIGURED',
        'PRODUCTION_NOT_ACTIVE',
      ] as const;
      const matchCode = codes.find(k => msg.includes(k));
      const crew = allCrew.find(c => c.id === crewId);
      setGatewayErr({
        error_code: matchCode ?? 'CREW_NOT_FOUND',
        error: msg,
        crew_member_id: crewId,
        crew_name: crew ? `${crew.first_name} ${crew.last_name}` : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const inp = 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-teal-500';

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-slate-900 font-semibold text-sm">New Timesheet</h2>
            <p className="text-slate-400 text-xs mt-0.5">Week ending: {weekEndingDate}</p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600">
            <X size={16} />
          </button>
        </div>
        <form onSubmit={submit} className="px-5 py-4 space-y-4">
          {gatewayErr && <GatewayErrorBanner gatewayErr={gatewayErr} onClose={() => setGatewayErr(null)} />}

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Production</label>
            <select className={inp} value={productionId} onChange={e => setProductionId(e.target.value)}>
              {productions.map(p => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>

          {/* Searchable crew selection */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="block text-xs font-medium text-slate-700">Crew Member *</label>
              {allCrew.length > 0 && (
                <span className="text-xs text-slate-400">{allCrew.length} available</span>
              )}
            </div>

            {selectedCrew ? (
              <div className="flex items-center justify-between p-3 bg-blue-50/70 border border-blue-200 rounded-lg">
                <div className="flex items-center gap-2.5">
                  <div className="w-8 h-8 rounded-full bg-blue-600 text-white font-bold text-xs flex items-center justify-center flex-shrink-0">
                    {getInitials(selectedCrew.first_name, selectedCrew.last_name)}
                  </div>
                  <div>
                    <p className="text-slate-900 font-semibold text-sm">
                      {selectedCrew.first_name} {selectedCrew.last_name}
                    </p>
                    <p className="text-slate-500 text-xs">
                      {selectedCrew.crew_number} · {selectedCrew.crew_trade || 'Trade'} {selectedCrew.crew_rank ? `(${selectedCrew.crew_rank})` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => { setCrewId(''); setCrewSearch(''); }}
                  className="text-xs text-blue-700 hover:text-blue-900 font-semibold px-2.5 py-1 bg-white border border-blue-200 rounded-md hover:bg-blue-50 transition-colors"
                >
                  Change
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                  <input
                    type="text"
                    value={crewSearch}
                    onChange={e => setCrewSearch(e.target.value)}
                    placeholder="Search crew by name, number, trade, or rank..."
                    className="w-full pl-9 pr-8 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-teal-500 bg-white"
                    autoFocus
                  />
                  {crewSearch && (
                    <button
                      type="button"
                      onClick={() => setCrewSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      <X size={14} />
                    </button>
                  )}
                </div>

                {/* Filtered list with scrolling */}
                <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 border border-slate-200 rounded-lg bg-slate-50/40">
                  {filteredCrew.length === 0 ? (
                    <div className="py-6 px-3 text-center text-xs text-slate-400">
                      {crewSearch ? `No crew members found matching "${crewSearch}"` : 'No active crew members found'}
                    </div>
                  ) : (
                    filteredCrew.map(c => (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => { setCrewId(c.id); }}
                        className="w-full text-left px-3 py-2 hover:bg-blue-50 transition-colors flex items-center justify-between gap-2 group"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="w-7 h-7 rounded-full bg-slate-200 group-hover:bg-teal-200 group-hover:text-blue-800 text-slate-600 font-semibold text-xs flex items-center justify-center flex-shrink-0 transition-colors">
                            {getInitials(c.first_name, c.last_name)}
                          </div>
                          <div className="min-w-0">
                            <p className="text-slate-900 font-medium text-xs truncate">
                              {c.first_name} {c.last_name}
                            </p>
                            <p className="text-slate-400 text-xs truncate">
                              {c.crew_trade || 'Trade unassigned'} {c.crew_rank ? `· ${c.crew_rank}` : ''}
                            </p>
                          </div>
                        </div>
                        <span className="text-xs font-mono font-medium text-slate-500 bg-white px-1.5 py-0.5 rounded border border-slate-200 flex-shrink-0">
                          {c.crew_number}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-3 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !crewId}
              className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors shadow-sm"
            >
              {saving ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />}
              Create Timesheet
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Delete Timesheet Confirmation Modal ──────────────────────────────────────

interface DeleteTimesheetModalProps {
  timesheet: Timesheet;
  onClose: () => void;
  onDeleted: () => void;
}

function DeleteTimesheetModal({ timesheet, onClose, onDeleted }: DeleteTimesheetModalProps) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState('');
  const crewName = `${timesheet.first_name || ''} ${timesheet.last_name || ''}`.trim() || 'Crew Member';

  const handleDelete = async () => {
    setDeleting(true);
    setError('');
    try {
      await timesheetsApi.delete(timesheet.id);
      onDeleted();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete timesheet');
      setDeleting(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-6" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 text-red-600 mb-3">
          <div className="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
            <Trash2 size={20} className="text-red-600" />
          </div>
          <div>
            <h2 className="text-slate-900 font-semibold text-lg">Delete Timesheet</h2>
            <p className="text-slate-400 text-xs">Permanently remove this timesheet</p>
          </div>
        </div>

        {error && (
          <div className="mb-4 bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg p-3 flex items-start gap-2">
            <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <p className="text-slate-600 text-sm mb-3 leading-relaxed">
          Are you sure you want to permanently delete the timesheet for <strong className="text-slate-900">{crewName}</strong> ({timesheet.crew_trade || 'Crew'}) for week ending <strong className="text-slate-900">{timesheet.week_ending_date}</strong>?
        </p>
        <p className="text-slate-500 text-xs mb-6">
          This will permanently remove all daily hours and attendance entries for this week. This action cannot be undone.
        </p>

        <div className="flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={deleting}
            className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 transition-colors"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={deleting}
            className="flex items-center gap-2 px-4 py-2 bg-red-600 text-white text-sm font-medium rounded-lg hover:bg-red-700 transition-colors disabled:opacity-60 shadow-sm"
          >
            {deleting && <Loader2 size={14} className="animate-spin" />}
            Delete Timesheet
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Weekly Hard Copies (Paper Timesheets) Modal ──────────────────────────────

interface WeeklyHardCopiesModalProps {
  productionId: string;
  productionName: string;
  weekEndingDate: string;
  onClose: () => void;
  onUpdated: () => void;
}

function WeeklyHardCopiesModal({
  productionId,
  productionName,
  weekEndingDate,
  onClose,
  onUpdated,
}: WeeklyHardCopiesModalProps) {
  const [docs, setDocs]           = useState<WeeklyTimesheetDocument[]>([]);
  const [loading, setLoading]     = useState(true);
  const [uploading, setUploading] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [file, setFile]           = useState<File | null>(null);
  const [error, setError]         = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [dragging, setDragging]   = useState(false);
  const fileInputRef              = useRef<HTMLInputElement>(null);

  const fetchDocs = useCallback(async () => {
    if (!productionId || !weekEndingDate) return;
    setLoading(true);
    try {
      const data = await timesheetsApi.getWeeklyDocuments({
        production_id: productionId,
        week_ending_date: weekEndingDate,
      });
      setDocs(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load documents');
    } finally {
      setLoading(false);
    }
  }, [productionId, weekEndingDate]);

  useEffect(() => {
    fetchDocs();
  }, [fetchDocs]);

  useEffect(() => {
    if (!successMsg) return;
    const t = setTimeout(() => setSuccessMsg(''), 3000);
    return () => clearTimeout(t);
  }, [successMsg]);

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) setFile(dropped);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!file) {
      setError('Please select a PDF document to upload.');
      return;
    }
    setUploading(true);
    setError('');
    setSuccessMsg('');
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('production_id', productionId);
      fd.append('week_ending_date', weekEndingDate);
      await timesheetsApi.uploadWeeklyDocument(fd);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setSuccessMsg('Paper timesheet hard copy uploaded successfully');
      await fetchDocs();
      onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const handleDelete = async (docId: string, docName: string) => {
    if (!window.confirm(`Are you sure you want to delete paper timesheet "${docName}"?`)) return;
    setDeletingId(docId);
    setError('');
    try {
      await timesheetsApi.deleteWeeklyDocument(docId);
      await fetchDocs();
      onUpdated();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    } finally {
      setDeletingId(null);
    }
  };

  const fmtFileSize = (bytes?: number) => {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={onClose}>
      <div className="bg-white rounded-xl shadow-xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h2 className="text-slate-900 font-semibold text-lg flex items-center gap-2">
              <FileText size={18} className="text-blue-600" /> Paper Timesheets (Hard Copies)
            </h2>
            <p className="text-slate-500 text-xs mt-0.5">
              {productionName || 'Production'} · Week Ending {weekEndingDate}
            </p>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-slate-600 transition-colors text-lg leading-none">&times;</button>
        </div>

        <div className="p-6 overflow-y-auto space-y-5">
          {error && (
            <div className="bg-red-50 border border-red-200 text-red-700 text-xs rounded-lg p-3 flex items-start gap-2">
              <AlertCircle size={14} className="mt-0.5 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {successMsg && (
            <div className="bg-green-50 border border-green-200 text-green-700 text-xs rounded-lg p-3 flex items-center gap-2">
              <CheckCircle2 size={14} className="flex-shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}

          {/* Upload Form */}
          <form onSubmit={handleUpload} className="space-y-3">
            <label className="block text-xs font-semibold text-slate-700 uppercase tracking-wider">
              Upload Paper Document (PDF)
            </label>
            <div
              onClick={() => fileInputRef.current?.click()}
              onDragOver={e => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={handleDrop}
              className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
                dragging
                  ? 'border-blue-500 bg-blue-50'
                  : file
                  ? 'border-green-400 bg-green-50/50'
                  : 'border-slate-200 hover:border-blue-400 bg-slate-50/50'
              }`}
            >
              {file ? (
                <div>
                  <CheckCircle2 size={24} className="text-green-500 mx-auto mb-1.5" />
                  <p className="text-slate-800 text-sm font-medium">{file.name}</p>
                  <p className="text-slate-400 text-xs mt-0.5">{fmtFileSize(file.size)} · Click or drop to change</p>
                </div>
              ) : (
                <div>
                  <Paperclip size={24} className="text-slate-400 mx-auto mb-1.5" />
                  <p className="text-slate-700 text-sm font-medium">Click to select PDF or drag &amp; drop here</p>
                  <p className="text-slate-400 text-xs mt-0.5">Scanned paper timesheets (PDF, JPEG, PNG — max 25MB)</p>
                </div>
              )}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,application/pdf"
              className="hidden"
              onChange={e => setFile(e.target.files?.[0] ?? null)}
            />

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={uploading || !file}
                className="flex items-center gap-2 px-4 py-2 bg-blue-600 text-white text-xs font-semibold rounded-lg hover:bg-blue-700 disabled:opacity-50 transition-colors shadow-sm"
              >
                {uploading ? <Loader2 size={13} className="animate-spin" /> : <FileUp size={13} />}
                Upload Hard Copy
              </button>
            </div>
          </form>

          {/* List of uploaded documents */}
          <div className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">
                Uploaded Paper Timesheets ({docs.length})
              </h3>
            </div>

            {loading ? (
              <div className="space-y-2">
                {Array(2).fill(0).map((_, i) => (
                  <div key={i} className="h-14 bg-slate-100 animate-pulse rounded-lg" />
                ))}
              </div>
            ) : docs.length === 0 ? (
              <div className="bg-slate-50 rounded-xl border border-slate-200/60 p-6 text-center text-slate-400">
                <FileText size={28} className="mx-auto text-slate-300 mb-2" />
                <p className="text-xs font-medium text-slate-600">No paper timesheets uploaded for this week yet</p>
                <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                  Upload scanned paper timesheets using the box above so physical signatures and documents are archived together.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden bg-white shadow-sm">
                {docs.map(doc => (
                  <div key={doc.id} className="p-3.5 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-red-50 text-red-600 flex items-center justify-center flex-shrink-0 border border-red-100 font-bold text-xs">
                        PDF
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 truncate" title={doc.file_name}>
                          {doc.file_name}
                        </p>
                        <p className="text-xs text-slate-400 flex items-center gap-2">
                          <span>{new Date(doc.uploaded_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                          {doc.file_size && <span>· {fmtFileSize(doc.file_size)}</span>}
                          {(doc.uploader_first_name || doc.uploader_last_name) && (
                            <span>· by {doc.uploader_first_name} {doc.uploader_last_name}</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <a
                        href={doc.file_url}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 text-xs px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-medium transition-colors"
                      >
                        <Download size={12} /> View
                      </a>
                      <button
                        type="button"
                        onClick={() => handleDelete(doc.id, doc.file_name)}
                        disabled={deletingId === doc.id}
                        className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                        title="Delete hard copy"
                      >
                        {deletingId === doc.id ? <Loader2 size={13} className="animate-spin text-red-600" /> : <Trash2 size={13} />}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="px-6 py-3 bg-slate-50 border-t border-slate-100 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-semibold text-slate-600 hover:text-slate-800 transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function TimesheetsPage() {
  const { user } = useAuth();
  const isGuest = user?.role === 'guest';
  const canAct = !isGuest;
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const urlWeekEnding = searchParams.get('week_ending_date') ?? '';
  const urlProductionId = searchParams.get('production_id') ?? '';

  // Week state — start on current week-ending Sunday
  const [weekEnding, setWeekEnding] = useState<Date>(() => {
    if (urlWeekEnding) {
      const parsed = new Date(`${urlWeekEnding}T00:00:00Z`);
      if (!Number.isNaN(parsed.getTime())) return parsed;
    }
    return nextSunday(new Date());
  });

  // Productions
  const [productions, setProductions]   = useState<Production[]>([]);
  const [selectedProd, setSelectedProd] = useState<string>(urlProductionId);

  // Timesheets
  const [rawSheets, setSheets]   = useState<Timesheet[]>([]);
  const [requestLoading, setLoading] = useState(false);
  const [rawError, setError]     = useState('');
  const [requestedScope, setRequestedScope] = useState<string | null>(null);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const emptySheets = useRef<Timesheet[]>([]).current;
  const sheetsFence = useRef(createRequestFence()).current;
  const docsFence = useRef(createRequestFence()).current;

  // Action states
  const [verifying, setVerifying]   = useState<string | null>(null);
  // FB-05 / FB-06
  const [overrideTarget, setOverrideTarget] = useState<{ id: string; name: string } | null>(null);
  const [overrideBusy, setOverrideBusy]     = useState(false);
  const [overrideError, setOverrideError]   = useState('');
  const [bulkVerifying, setBulkVerifying]   = useState(false);
  const [bulkVerifyResult, setBulkVerifyResult] = useState<{ message: string; skipped: Array<{ name: string; reason: string }> } | null>(null);
  const [chasing, setChasing]       = useState(false);
  const [chaseMsg, setChaseMsg]     = useState('');
  const [attachModal, setAttachModal] = useState<{ id: string; name: string } | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);   // row under a dragged file
  const [droppingId, setDroppingId]     = useState<string | null>(null);   // row whose dropped invoice is uploading
  const [splitCopied, setSplitCopied]   = useState(false);
  const [bulkSending, setBulkSending] = useState(false);
  const [bulkMsg, setBulkMsg]         = useState('');
  const [packGenerating, setPackGenerating] = useState(false);
  const [pdfPackGenerating, setPdfPackGenerating] = useState(false);
  const [packDownloadingId, setPackDownloadingId] = useState<string | null>(null);
  const [packMsg, setPackMsg]               = useState('');
  const [expandedRows, setExpandedRows] = useState<Set<string>>(new Set());

  // Filter state (client-side, applied to the fetched week's data)
  const [statusFilter, setStatusFilter] = useState<TimesheetStatus | 'all' | 'pending'>(searchParams.get('status') === 'pending' ? 'pending' : 'all');
  const [invoiceFilter, setInvoiceFilter] = useState<'all' | 'yes' | 'no'>('all');
  const [tradeFilter, setTradeFilter] = useState('');
  const [crewSearch, setCrewSearch]   = useState('');
  const [showNewTs, setShowNewTs]     = useState(false);
  const [deleteTsModal, setDeleteTsModal] = useState<Timesheet | null>(null);
  const [showHardCopiesModal, setShowHardCopiesModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showFillModal, setShowFillModal] = useState(false);
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [showSendChecklistModal, setShowSendChecklistModal] = useState(false);
  const [showPayeReport, setShowPayeReport] = useState(false);
  const [rawWeeklyDocs, setWeeklyDocs] = useState<WeeklyTimesheetDocument[]>([]);
  const [docsRequestLoading, setWeeklyDocsLoading] = useState(false);
  const [docsLoadedScope, setDocsLoadedScope] = useState<string | null>(null);
  const [docsFailedScope, setDocsFailedScope] = useState<string | null>(null);
  const emptyDocs = useRef<WeeklyTimesheetDocument[]>([]).current;
  const [sendingId, setSendingId]   = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [openActionsMenu, setOpenActionsMenu] = useState<{
    id: string;
    top?: number;
    bottom?: number;
    right: number;
  } | null>(null);

  useEffect(() => {
    if (!openActionsMenu) return;
    const handleOutside = () => setOpenActionsMenu(null);
    document.addEventListener('click', handleOutside);
    window.addEventListener('scroll', handleOutside, true);
    window.addEventListener('resize', handleOutside);
    return () => {
      document.removeEventListener('click', handleOutside);
      window.removeEventListener('scroll', handleOutside, true);
      window.removeEventListener('resize', handleOutside);
    };
  }, [openActionsMenu]);

  // Sorting state
  type SortKey = 'name' | 'week_ending' | 'production' | 'trade_rank' | 'days_worked' | 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun' | 'ot_hours' | 'ot_amount' | 'net_amount' | 'vat' | 'invoice' | 'status';
  const [sortConfig, setSortConfig] = useState<{ key: SortKey, direction: 'asc' | 'desc' } | null>(null);

  // Load productions once
  useEffect(() => {
    productionsApi.list()
      .then(data => {
        // Sort active productions first, then completed/archived
        const sorted = [...data].sort((a, b) => {
          if (a.status === 'active_build' && b.status !== 'active_build') return -1;
          if (b.status === 'active_build' && a.status !== 'active_build') return 1;
          return a.name.localeCompare(b.name);
        });
        setProductions(sorted);
        if (!urlProductionId && sorted.length > 0) {
          const stored = localStorage.getItem('cs_last_production_id');
          if (stored && sorted.some(p => p.id === stored)) {
            setSelectedProd(stored);
          } else {
            const active = sorted.find(p => p.status === 'active_build');
            setSelectedProd(active ? active.id : sorted[0].id);
          }
        }
      })
      .catch(() => { /* silently ignore */ });
  }, [urlProductionId]);

  useEffect(() => {
    if (productions.length === 0) return;
    if (selectedProd) return;
    if (urlProductionId && productions.some(p => p.id === urlProductionId)) {
      setSelectedProd(urlProductionId);
      return;
    }
    const stored = localStorage.getItem('cs_last_production_id');
    if (stored && productions.some(p => p.id === stored)) {
      setSelectedProd(stored);
    } else {
      setSelectedProd(productions[0].id);
    }
  }, [productions, selectedProd, urlProductionId]);

  const weekEndingISO = toISODate(weekEnding);
  const requestScope = JSON.stringify([user?.id, selectedProd, weekEndingISO]);
  const error = requestedScope === requestScope ? rawError : '';
  const sheets = loadedScope === requestScope && !error ? rawSheets : emptySheets;
  const loading = !!selectedProd && (requestedScope !== requestScope || requestLoading);
  const weeklyDocs = docsLoadedScope === requestScope ? rawWeeklyDocs : emptyDocs;
  const weeklyDocsLoading = !!selectedProd && (docsRequestLoading || (docsLoadedScope !== requestScope && docsFailedScope !== requestScope));
  useLayoutEffect(() => {
    sheetsFence.enter(requestScope); docsFence.enter(requestScope);
    return () => { sheetsFence.leave(); docsFence.leave(); };
  }, [requestScope, sheetsFence, docsFence]);

  const setContextUrl = useCallback((nextWeekEndingISO: string, nextProductionId: string) => {
    const params = new URLSearchParams();
    if (nextWeekEndingISO) params.set('week_ending_date', nextWeekEndingISO);
    if (nextProductionId) params.set('production_id', nextProductionId);
    if (statusFilter === 'pending') params.set('status', 'pending');
    const qs = params.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [pathname, router, statusFilter]);

  // quiet = refresh after an action (upload, status change…): keep the table on screen so the page
  // doesn't collapse to the skeleton and jump back to the top.
  const loadSheets = useCallback(async (quiet = false) => {
    if (!selectedProd) return;
    const isCurrent = sheetsFence.begin(requestScope);
    if (!isCurrent) return;
    setRequestedScope(requestScope);
    if (!quiet) setLoading(true);
    setError('');
    try {
      const data = await timesheetsApi.list({
        production_id:    selectedProd,
        week_ending_date: weekEndingISO,
      });
      if (!isCurrent()) return;
      if (!rowsMatchWeek(data, selectedProd, weekEndingISO)) throw new Error('Timesheet response did not match the selected production and week. Please retry.');
      setSheets(data); setLoadedScope(requestScope);
    } catch (err: unknown) {
      if (!isCurrent()) return;
      setSheets([]); setLoadedScope(null); setSelectedIds(new Set());
      setError(err instanceof Error ? err.message : 'Failed to load timesheets');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [selectedProd, weekEndingISO, requestScope, sheetsFence]);

  useEffect(() => { loadSheets(); }, [loadSheets]);

  const loadWeeklyDocs = useCallback(async () => {
    if (!selectedProd) return;
    const isCurrent = docsFence.begin(requestScope);
    if (!isCurrent) return;
    setDocsFailedScope(null); setWeeklyDocsLoading(true);
    try {
      const data = await timesheetsApi.getWeeklyDocuments({
        production_id: selectedProd,
        week_ending_date: weekEndingISO,
      });
      if (!isCurrent()) return;
      if (!rowsMatchWeek(data, selectedProd, weekEndingISO)) throw new Error('Document response scope mismatch');
      setWeeklyDocs(data); setDocsLoadedScope(requestScope);
    } catch {
      if (isCurrent()) { setWeeklyDocs([]); setDocsLoadedScope(null); setDocsFailedScope(requestScope); }
    } finally {
      if (isCurrent()) setWeeklyDocsLoading(false);
    }
  }, [selectedProd, weekEndingISO, requestScope, docsFence]);

  useEffect(() => { loadWeeklyDocs(); }, [loadWeeklyDocs]);

  useEffect(() => {
    if (!selectedProd) return;
    localStorage.setItem('cs_last_production_id', selectedProd);
    setContextUrl(weekEndingISO, selectedProd);
  }, [selectedProd, weekEndingISO, setContextUrl]);

  // Auto-dismiss success messages after 3 seconds
  useEffect(() => { if (!bulkMsg)  return; const t = setTimeout(() => setBulkMsg(''),  3000); return () => clearTimeout(t); }, [bulkMsg]);
  useEffect(() => { if (!chaseMsg) return; const t = setTimeout(() => setChaseMsg(''), 3000); return () => clearTimeout(t); }, [chaseMsg]);
  useEffect(() => { if (!packMsg)  return; const t = setTimeout(() => setPackMsg(''),  3000); return () => clearTimeout(t); }, [packMsg]);

  // Week navigation
  const prevWeek = () => setWeekEnding(d => { const n = new Date(d); n.setDate(n.getDate() - 7); return n; });
  const nextWeek = () => setWeekEnding(d => { const n = new Date(d); n.setDate(n.getDate() + 7); return n; });

  // Available trades for this week's sheets
  const availableTrades = Array.from(new Set(sheets.map(s => s.crew_trade).filter(Boolean))) as string[];

  // Client-side filtered view
  const filteredSheets = sheets.filter(s => {
    if (statusFilter === 'pending' ? !pendingTimesheet(s.status) : statusFilter !== 'all' && s.status !== statusFilter) return false;
    if (invoiceFilter === 'yes' && !hasInvoice(s)) return false;
    if (invoiceFilter === 'no' && hasInvoice(s)) return false;
    if (tradeFilter && s.crew_trade !== tradeFilter) return false;
    if (crewSearch) {
      const q = crewSearch.toLowerCase();
      const name = `${s.first_name ?? ''} ${s.last_name ?? ''}`.toLowerCase();
      if (!name.includes(q) && !(s.crew_number ?? '').toLowerCase().includes(q)) return false;
    }
    return true;
  });

  const sortedSheets = [...filteredSheets].sort((a, b) => {
    if (!sortConfig) return 0;
    let aVal: string | number = '';
    let bVal: string | number = '';

    const getAttendance = (ts: Timesheet, day: string) => {
      if (!ts.attendance_days) return false;
      const d = ts.attendance_days.find(x => x.day === day);
      return d ? d.worked : false;
    };

    switch (sortConfig.key) {
      case 'name':
        aVal = `${a.first_name ?? ''} ${a.last_name ?? ''}`.toLowerCase();
        bVal = `${b.first_name ?? ''} ${b.last_name ?? ''}`.toLowerCase();
        break;
      case 'week_ending':
        aVal = a.week_ending_date;
        bVal = b.week_ending_date;
        break;
      case 'production':
        aVal = a.prod_name ?? '';
        bVal = b.prod_name ?? '';
        break;
      case 'trade_rank':
        aVal = `${a.crew_trade ?? ''} ${a.crew_rank ?? ''}`.toLowerCase();
        bVal = `${b.crew_trade ?? ''} ${b.crew_rank ?? ''}`.toLowerCase();
        break;
      case 'days_worked':
        aVal = a.days_worked ?? 0;
        bVal = b.days_worked ?? 0;
        break;
      case 'mon': aVal = getAttendance(a, 'Monday') ? 1 : 0; bVal = getAttendance(b, 'Monday') ? 1 : 0; break;
      case 'tue': aVal = getAttendance(a, 'Tuesday') ? 1 : 0; bVal = getAttendance(b, 'Tuesday') ? 1 : 0; break;
      case 'wed': aVal = getAttendance(a, 'Wednesday') ? 1 : 0; bVal = getAttendance(b, 'Wednesday') ? 1 : 0; break;
      case 'thu': aVal = getAttendance(a, 'Thursday') ? 1 : 0; bVal = getAttendance(b, 'Thursday') ? 1 : 0; break;
      case 'fri': aVal = getAttendance(a, 'Friday') ? 1 : 0; bVal = getAttendance(b, 'Friday') ? 1 : 0; break;
      case 'sat': aVal = getAttendance(a, 'Saturday') ? 1 : 0; bVal = getAttendance(b, 'Saturday') ? 1 : 0; break;
      case 'sun': aVal = getAttendance(a, 'Sunday') ? 1 : 0; bVal = getAttendance(b, 'Sunday') ? 1 : 0; break;
      case 'ot_hours':
        aVal = a.overtime_hours_total ?? 0;
        bVal = b.overtime_hours_total ?? 0;
        break;
      case 'ot_amount':
        aVal = parseFloat(a.overtime_amount ?? '0');
        bVal = parseFloat(b.overtime_amount ?? '0');
        break;
      case 'net_amount':
        aVal = parseFloat(a.net_total_amount ?? a.gross_total ?? '0');
        bVal = parseFloat(b.net_total_amount ?? b.gross_total ?? '0');
        break;
      case 'vat':
        aVal = VAT_ORDER[vatStatus(a)];
        bVal = VAT_ORDER[vatStatus(b)];
        break;
      case 'invoice':
        aVal = hasInvoice(a) ? 1 : 0;
        bVal = hasInvoice(b) ? 1 : 0;
        break;
      case 'status':
        aVal = a.status.toLowerCase();
        bVal = b.status.toLowerCase();
        break;
      default:
        break;
    }

    if (aVal < bVal) return sortConfig.direction === 'asc' ? -1 : 1;
    if (aVal > bVal) return sortConfig.direction === 'asc' ? 1 : -1;
    return 0;
  });
  const sheetsPager = usePagedList(sortedSheets, 'timesheets');

  // Never retain selected records when changing production, week or status view.
  useLayoutEffect(() => {
    setSelectedIds(new Set());
  }, [requestScope, statusFilter]);

  const draftCount = useMemo(() => {
    return sheets.filter(s => s.status === 'draft' || s.status === 'submitted').length;
  }, [sheets]);

  const toggleSelect = (id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectAllVisible = () => {
    const allVisibleSelected = sortedSheets.length > 0 && sortedSheets.every(s => selectedIds.has(s.id));
    if (allVisibleSelected) {
      setSelectedIds(prev => {
        const next = new Set(prev);
        sortedSheets.forEach(s => next.delete(s.id));
        return next;
      });
    } else {
      setSelectedIds(prev => {
        const next = new Set(prev);
        sortedSheets.forEach(s => next.add(s.id));
        return next;
      });
    }
  };

  const selectDrafts = () => {
    const draftIds = sheets.filter(s => s.status === 'draft' || s.status === 'submitted').map(s => s.id);
    setSelectedIds(new Set(draftIds));
  };

  const selectAllVisible = () => {
    setSelectedIds(new Set(sortedSheets.map(s => s.id)));
  };

  const clearSelection = () => {
    setSelectedIds(new Set());
  };

  // Stats from full unfiltered week data
  const crewOnSheet      = sheets.length;
  const invoicesReceived = sheets.filter(s => hasInvoice(s)).length;
  const nonDraftSheets   = sheets.filter(s => s.status !== 'draft');
  // Use gross_total (pre-VAT) for Net stat, grand_total (inc. VAT) for Gross stat
  const totalNet  = nonDraftSheets.reduce((acc, s) => acc + (s.gross_total ? parseFloat(s.gross_total) : (s.grand_total ? parseFloat(s.grand_total) : 0)), 0);
  const totalGross = nonDraftSheets.reduce((acc, s) => acc + (s.grand_total ? parseFloat(s.grand_total) : 0), 0);
  // Draft total — same net (pre-VAT) basis as Total Net, for timesheets not yet sent
  const draftSheets = sheets.filter(s => s.status === 'draft'); // TimesheetStatus.DRAFT
  const totalDraft  = draftSheets.reduce((acc, s) => acc + (s.gross_total ? parseFloat(s.gross_total) : (s.grand_total ? parseFloat(s.grand_total) : 0)), 0);
  // Weekly crew split ("20 CARP – P STEWART, …") — whole week, ignores table filters
  const crewSplit = buildCrewSplit(sheets);
  const weekEndingLabel = weekEnding.toLocaleDateString('en-GB');

  const copyCrewSplit = async () => {
    try {
      await navigator.clipboard.writeText(crewSplitText(crewSplit, weekEndingLabel));
      setSplitCopied(true);
      setTimeout(() => setSplitCopied(false), 2000);
    } catch {
      alert('Could not copy — your browser blocked clipboard access.');
    }
  };

  // Drag & drop an invoice straight onto a crew member's row (same rules as "Attach Invoice")
  const handleRowDrop = async (e: React.DragEvent, ts: Timesheet, name: string) => {
    e.preventDefault();
    setDropTargetId(null);
    const file = e.dataTransfer.files[0];
    if (!file || droppingId) return;
    if (!INVOICE_EXT.test(file.name)) { alert('Invoices must be PDF, JPEG, PNG or Word.'); return; }
    if (file.size > INVOICE_MAX_BYTES) { alert('Invoice is over 25 MB.'); return; }
    if (hasInvoice(ts) && !confirm(`Replace the invoice already attached for ${name}?`)) return;
    setDroppingId(ts.id);
    try {
      const fd = new FormData();
      fd.append('invoice', file);
      await attachInvoice(ts.id, fd);
      await loadSheets(true);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setDroppingId(null);
    }
  };

  const toggleRow = (id: string) => {
    setExpandedRows(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };

  // Verify handler
  const handleMarkReviewed = async (id: string) => {
    setReviewingId(id);
    try {
      await timesheetsApi.markReviewed([id]);
      await loadSheets(true);
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Could not mark as reviewed');
    } finally {
      setReviewingId(null);
    }
  };

  const handleVerify = async (id: string) => {
    setVerifying(id);
    try {
      await verifyTimesheet(id);
      await loadSheets(true);
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === 'INVOICE_REQUIRED') {
        // FB-06: offer "verify without invoice" with a reason instead of a dead-end alert
        const ts = sheets.find(s => s.id === id);
        setOverrideError('');
        setOverrideTarget({ id, name: ts ? `${ts.first_name ?? ''} ${ts.last_name ?? ''}`.trim() || 'This crew member' : 'This crew member' });
      } else {
        alert(err instanceof Error ? err.message : 'Verify failed');
      }
    } finally {
      setVerifying(null);
    }
  };

  const handleVerifyWithoutInvoice = async (reason: string) => {
    if (!overrideTarget) return;
    setOverrideBusy(true);
    setOverrideError('');
    try {
      await verifyTimesheet(overrideTarget.id, reason);
      setOverrideTarget(null);
      await loadSheets(true);
    } catch (err: unknown) {
      setOverrideError(err instanceof Error ? err.message : 'Verify failed');
    } finally {
      setOverrideBusy(false);
    }
  };

  // FB-05: bulk verify the selected timesheets (same rules as one-by-one; never skips the invoice check)
  const handleBulkVerify = async () => {
    const ids = Array.from(selectedIds);
    if (!ids.length) return;
    if (!confirm(`Verify ${ids.length} selected timesheet(s)?\n\nOnly distributed or amendment-requested timesheets are verified. Self-employed crew without an invoice are skipped — verify those one at a time.`)) return;
    setBulkVerifying(true);
    setBulkVerifyResult(null);
    try {
      const res = await timesheetsApi.bulkVerify(ids);
      const nameOf = (id: string) => {
        const ts = sheets.find(s => s.id === id);
        return ts ? `${ts.first_name ?? ''} ${ts.last_name ?? ''}`.trim() || id : id;
      };
      setBulkVerifyResult({ message: res.message, skipped: res.skipped.map(sk => ({ name: nameOf(sk.timesheet_id), reason: sk.reason })) });
      setSelectedIds(new Set());
      await loadSheets(true);
    } catch (err: unknown) {
      setBulkVerifyResult({ message: err instanceof Error ? err.message : 'Bulk verify failed', skipped: [] });
    } finally {
      setBulkVerifying(false);
    }
  };

  // Chase invoices handler
  const handleChase = async () => {
    if (!selectedProd) return;
    setChasing(true);
    setChaseMsg('');
    try {
      const res = await chaseInvoices(selectedProd, weekEndingISO);
      setChaseMsg(res?.message ?? 'Chase emails sent.');
    } catch (err: unknown) {
      setChaseMsg(err instanceof Error ? err.message : 'Failed to send chase emails');
    } finally {
      setChasing(false);
    }
  };

  const handleSendSpecificIds = async (targetIds: string[]) => {
    if (!selectedProd || targetIds.length === 0) return;
    setBulkSending(true); setBulkMsg('');
    try {
      const payload: { week_ending_date: string; production_id: string; timesheet_ids: string[] } = {
        week_ending_date: weekEndingISO,
        production_id: selectedProd,
        timesheet_ids: targetIds,
      };

      const res = await fetch('/api/timesheets/bulk-distribute', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cs_token')}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Bulk send failed');
      const sentCount   = data.results?.sent?.length   ?? 0;
      const failedNames = data.results?.failed          ?? [];
      const noEmail     = data.results?.no_email        ?? [];
      setSelectedIds(new Set());
      setStatusFilter('all');
      await loadSheets(true);
      let msg = `${sentCount} timesheet(s) distributed.`;
      if (noEmail.length)    msg += ` ${noEmail.length} had no email (status updated).`;
      if (failedNames.length) msg += ` Failed for: ${failedNames.join(', ')} — check status.`;
      setBulkMsg(msg);
    } catch (err: unknown) {
      setBulkMsg(err instanceof Error ? err.message : 'Bulk send failed');
      throw err;
    } finally {
      setBulkSending(false);
    }
  };

  const handleBulkSend = () => {
    if (!selectedProd) return;
    if (selectedIds.size === 0 && draftCount > 0) {
      selectDrafts();
    }
    setShowSendChecklistModal(true);
  };

  const handleGeneratePack = async () => {
    if (!selectedProd) return;
    setPackGenerating(true); setPackMsg('');
    try {
      const res = await fetch('/api/timesheets/verification-pack', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cs_token')}`,
        },
        body: JSON.stringify({ week_ending_date: weekEndingISO, production_id: selectedProd }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const notDone = (data as { not_verified?: string[] }).not_verified;
        if (notDone?.length) {
          setPackMsg(`Not yet verified: ${notDone.join(', ')}`);
        } else {
          setPackMsg((data as { error?: string }).error ?? 'Failed to generate pack');
        }
        return;
      }
      // Trigger browser download
      const blob = await res.blob();
      const summary = res.headers.get('X-Pack-Summary');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const prodName = productions.find(p => p.id === selectedProd)?.name ?? 'Production';
      a.download = `VerificationPack_${prodName.replace(/[^a-zA-Z0-9]+/g,'_')}_w-e-${weekEndingISO}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      if (summary) {
        const s = JSON.parse(summary) as { crew_count?: number };
        setPackMsg(`Pack downloaded — ${s.crew_count} crew`);
      } else {
        setPackMsg('Verification pack downloaded');
      }
    } catch (err: unknown) {
      setPackMsg(err instanceof Error ? err.message : 'Failed to generate pack');
    } finally {
      setPackGenerating(false);
    }
  };

  const handleGeneratePdfPack = async () => {
    if (!selectedProd) return;
    setPdfPackGenerating(true); setPackMsg('');
    try {
      const res = await fetch('/api/timesheets/verification-pack-pdf', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${localStorage.getItem('cs_token')}`,
        },
        body: JSON.stringify({ week_ending_date: weekEndingISO, production_id: selectedProd }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const notDone = (data as { not_verified?: string[] }).not_verified;
        if (notDone?.length) {
          setPackMsg(`Not yet verified: ${notDone.join(', ')}`);
        } else {
          setPackMsg((data as { error?: string }).error ?? 'Failed to generate PDF pack');
        }
        return;
      }
      // Trigger browser download
      const blob = await res.blob();
      const summary = res.headers.get('X-Pack-Summary');
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const prodName = productions.find(p => p.id === selectedProd)?.name ?? 'Production';
      a.download = `VerificationPack_${prodName.replace(/[^a-zA-Z0-9]+/g,'_')}_w-e-${weekEndingISO}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      if (summary) {
        const s = JSON.parse(summary) as { crew_count?: number };
        setPackMsg(`PDF Pack downloaded — ${s.crew_count} crew`);
      } else {
        setPackMsg('PDF Verification pack downloaded');
      }
    } catch (err: unknown) {
      setPackMsg(err instanceof Error ? err.message : 'Failed to generate PDF pack');
    } finally {
      setPdfPackGenerating(false);
    }
  };

  // One fetch for both Download and Print (Ben, Nov 2026: "add a print button to actions").
  // kind 'pack' = verification pack (timesheet + invoice) for sent timesheets; 'draft' = draft timesheet PDF.
  const fetchRowPdf = async (ts: Timesheet, kind: 'pack' | 'draft') => {
    const res = await fetch(`/api/timesheets/${ts.id}/${kind === 'pack' ? 'verification-pack' : 'draft-pdf'}`, {
      headers: { Authorization: `Bearer ${localStorage.getItem('cs_token')}` },
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error((data as { error?: string }).error ?? (kind === 'pack' ? 'Failed to generate verification pack' : 'Failed to download draft PDF'));
    }
    const crewName = `${ts.first_name ?? ''} ${ts.last_name ?? ''}`.trim() || 'Crew';
    const prodName = ts.prod_name ?? selectedProdName ?? 'Production';
    const filename = `${kind === 'pack' ? 'VerificationPack' : 'Timesheet_Draft'}_${crewName.replace(/[^a-zA-Z0-9]+/g, '_')}_${prodName.replace(/[^a-zA-Z0-9]+/g, '_')}_w-e-${ts.week_ending_date}.pdf`;
    return { blob: await res.blob(), filename, crewName };
  };

  const handleRowPdf = async (ts: Timesheet, kind: 'pack' | 'draft', mode: 'download' | 'print') => {
    setPackDownloadingId(ts.id);
    setPackMsg('');
    try {
      const { blob, filename, crewName } = await fetchRowPdf(ts, kind);
      const what = kind === 'pack' ? `the verification pack for ${crewName}` : `the draft timesheet for ${crewName}`;
      if (mode === 'print') {
        setPackMsg(printOutcomeMessage(await printPdfBlob(blob, filename), what));
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      setPackMsg(kind === 'pack' ? `Verification pack downloaded for ${crewName}` : `Draft PDF downloaded for ${crewName}`);
    } catch (err: unknown) {
      setPackMsg(err instanceof Error ? err.message : (kind === 'pack' ? 'Failed to generate verification pack' : 'Failed to download draft PDF'));
    } finally {
      setPackDownloadingId(null);
    }
  };
  const handleGenerateRowPack = (ts: Timesheet) => handleRowPdf(ts, 'pack', 'download');
  const handleDownloadDraft = (ts: Timesheet) => handleRowPdf(ts, 'draft', 'download');

  const handleSendSingle = async (ts: Timesheet) => {
    setSendingId(ts.id);
    setPackMsg('');
    try {
      const res = await fetch(`/api/timesheets/${ts.id}/send`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${localStorage.getItem('cs_token')}` },
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to send timesheet');
      setPackMsg(data.message ?? 'Timesheet sent successfully');
      loadSheets(true); // Reload to reflect status change
    } catch (err: unknown) {
      setPackMsg(err instanceof Error ? err.message : 'Failed to send timesheet');
    } finally {
      setSendingId(null);
    }
  };

  const selectedProdName = productions.find(p => p.id === selectedProd)?.name ?? '';

  const SortableHeader = ({ label, sortKey, align = 'left', title, screenReaderLabel, className = 'px-2.5 py-2.5' }: { label: React.ReactNode; sortKey: SortKey; align?: 'left' | 'center' | 'right'; title?: string; screenReaderLabel?: string; className?: string }) => {
    const alignClass = align === 'center' ? 'text-center' : align === 'right' ? 'text-right' : 'text-left';
    const flexAlignClass = align === 'center' ? 'justify-center' : align === 'right' ? 'justify-end' : 'justify-start';
    return (
      <th
        className={`${className} ${alignClass} text-xs font-normal text-slate-500 cursor-pointer select-none hover:text-slate-700 transition-colors whitespace-nowrap`}
        onClick={() => {
          setSortConfig(current => {
            if (!current || current.key !== sortKey) return { key: sortKey, direction: 'asc' };
            if (current.direction === 'asc') return { key: sortKey, direction: 'desc' };
            return null;
          });
        }}
        title={title}
        aria-label={screenReaderLabel}
      >
        <div className={`flex items-center gap-1 ${flexAlignClass}`}>
          <span>{label}</span>
          {sortConfig?.key === sortKey && (
            <span className="text-slate-400">
              {sortConfig.direction === 'asc' ? '↑' : '↓'}
            </span>
          )}
        </div>
      </th>
    );
  };

  return (
    <>
      {overrideTarget && (
        <VerifyWithoutInvoiceModal
          name={overrideTarget.name}
          busy={overrideBusy}
          error={overrideError}
          onCancel={() => setOverrideTarget(null)}
          onConfirm={handleVerifyWithoutInvoice}
        />
      )}
      {showNewTs && (
        <NewTimesheetModal
          productions={productions}
          weekEndingDate={weekEndingISO}
          initialProductionId={selectedProd}
          onClose={() => setShowNewTs(false)}
          onCreated={() => { setShowNewTs(false); loadSheets(true); }}
        />
      )}
      {attachModal && (
        <AttachInvoiceModal
          timesheetId={attachModal.id}
          crewName={attachModal.name}
          onClose={() => setAttachModal(null)}
          onAttached={() => { setAttachModal(null); loadSheets(true); }}
        />
      )}
      {deleteTsModal && (
        <DeleteTimesheetModal
          timesheet={deleteTsModal}
          onClose={() => setDeleteTsModal(null)}
          onDeleted={() => {
            const name = `${deleteTsModal.first_name || ''} ${deleteTsModal.last_name || ''}`.trim() || 'Crew member';
            setDeleteTsModal(null);
            loadSheets(true);
            setPackMsg(`Timesheet for ${name} deleted successfully`);
          }}
        />
      )}
      {showHardCopiesModal && (
        <WeeklyHardCopiesModal
          productionId={selectedProd}
          productionName={selectedProdName}
          weekEndingDate={weekEndingISO}
          onClose={() => setShowHardCopiesModal(false)}
          onUpdated={() => { loadWeeklyDocs(); }}
        />
      )}
      {showPayeReport && (
        <PayeReportModal productions={productions} onClose={() => setShowPayeReport(false)} />
      )}
      {showFillModal && selectedProd && (
        <FillFromAttendanceModal
          productionId={selectedProd}
          productionName={selectedProdName}
          weekEndingISO={weekEndingISO}
          weekLabel={fmtWeek(weekEnding)}
          onClose={() => setShowFillModal(false)}
          onDone={() => { loadSheets(true); }}
        />
      )}

      {showImportModal && (
        <TimesheetImportModal
          productions={productions}
          defaultProductionId={selectedProd}
          defaultWeekEndingDate={weekEndingISO}
          onClose={() => setShowImportModal(false)}
          onComplete={(info) => {
            if (info?.productionId) {
              setSelectedProd(info.productionId);
              localStorage.setItem('cs_last_production_id', info.productionId);
            }
            if (info?.weekEndingDate) {
              const [y, m, d] = info.weekEndingDate.split('-').map(Number);
              const newD = new Date(Date.UTC(y, m - 1, d));
              setWeekEnding(newD);
            }
            setBulkMsg('Timesheets imported successfully');
            loadSheets(true);
          }}
        />
      )}
      <SendTimesheetsChecklistModal
        isOpen={showSendChecklistModal}
        onClose={() => setShowSendChecklistModal(false)}
        sheets={sheets}
        weekEndingDate={fmtWeek(weekEnding)}
        productionName={selectedProdName || 'Selected Production'}
        selectedIds={selectedIds}
        onToggleSelect={toggleSelect}
        onSelectAll={() => setSelectedIds(new Set(sheets.map(s => s.id)))}
        onDeselectAll={clearSelection}
        onSelectDrafts={selectDrafts}
        onSend={async (targetIds) => {
          await handleSendSpecificIds(targetIds);
          setShowSendChecklistModal(false);
        }}
        sending={bulkSending}
      />

      <TopBar title="Timesheets & Pay Run" subtitle="Weekly timesheet review and pay run management" />
      <main className="flex-1 p-4 md:p-6 space-y-4 md:space-y-5">

        {/* Week + Production selectors */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 flex-wrap">
            {/* Week selector */}
            <div className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg px-3 py-2.5 shadow-sm">
              <button
                onClick={() => { prevWeek(); }}
                className="p-0.5 text-slate-400 hover:text-slate-700 transition-colors"
                aria-label="Previous week"
              >
                <ChevronLeft size={16} />
              </button>
              <span className="text-slate-900 font-semibold text-sm px-2 whitespace-nowrap">
                Week ending: {fmtWeek(weekEnding)}
              </span>
              <button
                onClick={() => { nextWeek(); }}
                className="p-0.5 text-slate-400 hover:text-slate-700 transition-colors"
                aria-label="Next week"
              >
                <ChevronRight size={16} />
              </button>
            </div>

            {/* Production selector */}
            <div className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 shadow-sm">
              <select
                value={selectedProd}
                onChange={e => setSelectedProd(e.target.value)}
                className="text-slate-900 text-sm font-medium bg-transparent outline-none cursor-pointer pr-2"
              >
                {productions.length === 0 && <option value="">Loading…</option>}
                {productions.map(p => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.status !== 'active_build' ? `(${p.status === 'complete' ? 'Completed' : p.status})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Actions */}
          {canAct && (
            <div className="flex items-center gap-2 flex-wrap">
              {(chaseMsg || bulkMsg) && (
                <span className={`text-xs rounded-lg px-3 py-1.5 border ${bulkMsg && !chaseMsg ? 'bg-green-50 border-green-200 text-green-700' : 'bg-blue-50 border-blue-200 text-blue-700'}`}>
                  {bulkMsg || chaseMsg}
                </span>
              )}
              {bulkVerifyResult && (
                <div role="status" className="text-xs rounded-lg px-3 py-1.5 border bg-green-50 border-green-200 text-green-800 max-w-md">
                  <div className="flex items-start gap-2">
                    <span className="font-medium">{bulkVerifyResult.message}</span>
                    <button onClick={() => setBulkVerifyResult(null)} className="ml-auto text-green-700 hover:text-green-900" aria-label="Dismiss"><X size={12} /></button>
                  </div>
                  {bulkVerifyResult.skipped.length > 0 && (
                    <ul className="mt-1 list-disc pl-4 text-amber-800">
                      {bulkVerifyResult.skipped.slice(0, 8).map((sk, i) => <li key={i}>{sk.name}: {sk.reason}</li>)}
                      {bulkVerifyResult.skipped.length > 8 && <li>…and {bulkVerifyResult.skipped.length - 8} more</li>}
                    </ul>
                  )}
                </div>
              )}
              <button
                onClick={() => setShowPayeReport(true)}
                className="flex items-center gap-2 text-slate-700 text-sm border border-slate-200 bg-white rounded-lg px-3 py-2 hover:bg-slate-50 shadow-sm transition-colors font-medium"
                title="Monthly PAYE report: gross pay, actually paid and amount deducted per crew member"
              >
                <FileSpreadsheet size={14} className="text-blue-600" />
                PAYE Report
              </button>
              {canAct && (
                <button
                  onClick={() => setShowFillModal(true)}
                  disabled={!selectedProd}
                  className="flex items-center gap-2 text-slate-700 text-sm border border-slate-200 bg-white rounded-lg px-3 py-2 hover:bg-slate-50 shadow-sm disabled:opacity-60 transition-colors font-medium"
                  title="Create draft timesheets from the HODs' attendance for this production and week"
                >
                  <ClipboardCheck size={14} className="text-blue-600" />
                  Fill from attendance
                </button>
              )}
              <button
                onClick={() => setShowImportModal(true)}
                className="flex items-center gap-2 text-slate-700 text-sm border border-slate-200 bg-white rounded-lg px-3 py-2 hover:bg-slate-50 shadow-sm transition-colors font-medium"
                title="Import timesheets in bulk from CSV / Excel"
              >
                <FileSpreadsheet size={14} className="text-emerald-600" />
                Import CSV
              </button>
              <button
                onClick={() => setShowHardCopiesModal(true)}
                disabled={!selectedProd}
                className="flex items-center gap-2 text-slate-700 text-sm border border-slate-200 bg-white rounded-lg px-3 py-2 hover:bg-slate-50 shadow-sm disabled:opacity-60 transition-colors font-medium"
                title="Upload & view scanned paper timesheets for this week"
              >
                <FileUp size={14} className="text-slate-500" />
                Paper Copies
                {weeklyDocs.length > 0 && (
                  <span className="bg-blue-100 text-blue-700 text-xs px-1.5 py-0.2 rounded-full font-semibold">
                    {weeklyDocs.length}
                  </span>
                )}
              </button>
              <button
                onClick={handleChase}
                disabled={chasing || !selectedProd}
                className="flex items-center gap-2 text-slate-600 text-sm border border-slate-200 bg-white rounded-lg px-3 py-2 hover:bg-slate-50 shadow-sm disabled:opacity-60 transition-colors"
              >
                {chasing ? <Loader2 size={14} className="animate-spin" /> : <Mail size={14} />}
                Chase Invoices
              </button>
              <button
                onClick={handleBulkVerify}
                disabled={loading || !!error || bulkVerifying || selectedIds.size === 0}
                className="flex items-center gap-2 text-green-700 text-sm border border-green-200 bg-white rounded-lg px-3 py-2 hover:bg-green-50 shadow-sm disabled:opacity-60 transition-colors font-medium"
                title={selectedIds.size > 0 ? `Verify ${selectedIds.size} selected timesheet(s)` : 'Tick timesheets to verify them in one go'}
              >
                {bulkVerifying ? <Loader2 size={14} className="animate-spin" /> : <ShieldCheck size={14} />}
                Verify Selected{selectedIds.size > 0 ? ` (${selectedIds.size})` : ''}
              </button>
              <button
                onClick={handleBulkSend}
                disabled={loading || !!error || bulkSending || !selectedProd || (selectedIds.size === 0 && draftCount === 0)}
                className="flex items-center gap-2 bg-blue-600 text-white text-sm rounded-lg px-3 py-2 hover:bg-blue-700 shadow-sm disabled:opacity-60 transition-colors font-normal"
                title={
                  selectedIds.size > 0
                    ? `Open checklist to review & send ${selectedIds.size} selected timesheet(s)`
                    : draftCount > 0
                      ? `Open checklist to select & send draft timesheets (${draftCount} draft${draftCount === 1 ? '' : 's'})`
                      : 'No draft timesheets to send'
                }
              >
                {bulkSending ? <Loader2 size={14} className="animate-spin" /> : <CheckSquare size={14} />}
                {selectedIds.size > 0
                  ? `Send Selected (${selectedIds.size})`
                  : `Send Timesheets${draftCount > 0 ? ` (${draftCount})` : ''}`}
              </button>
              <button
                onClick={() => setShowNewTs(true)}
                disabled={!selectedProd}
                className="flex items-center gap-2 bg-blue-600 text-white text-sm rounded-lg px-3 py-2 hover:bg-blue-700 shadow-sm disabled:opacity-60 transition-colors font-normal"
              >
                <Plus size={14} /> New Timesheet
              </button>
            </div>
          )}
        </div>

        {/* Stats row */}
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          {[
            { label: 'Crew on Sheet',      value: loading ? null : error || !selectedProd ? '—' : crewOnSheet,                   sub: selectedProdName || 'this production' },
            { label: 'Invoices Received',  value: loading ? null : error || !selectedProd ? '—' : `${invoicesReceived} / ${crewOnSheet}`, sub: `${crewOnSheet - invoicesReceived} outstanding` },
            { label: 'Total Net',          value: loading ? null : error || !selectedProd ? '—' : `£${totalNet.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, sub: 'non-draft timesheets' },
            { label: 'Draft Total',        value: loading ? null : error || !selectedProd ? '—' : `£${totalDraft.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`, sub: `${draftSheets.length} draft timesheet${draftSheets.length === 1 ? '' : 's'} · not yet sent` },
            {
              label: 'Paper Hard Copies',
              value: loading || weeklyDocsLoading ? null : docsFailedScope === requestScope || !selectedProd ? '—' : `${weeklyDocs.length} PDF${weeklyDocs.length === 1 ? '' : 's'}`,
              sub: weeklyDocs.length > 0 ? 'Click to view / manage' : 'Click to upload PDF',
              onClick: () => setShowHardCopiesModal(true),
            },
          ].map(s => (
            <div
              key={s.label}
              onClick={s.onClick}
              className={`bg-white rounded-xl border border-slate-200 px-5 py-4 shadow-sm ${s.onClick ? 'cursor-pointer hover:border-blue-300 transition-colors group' : ''}`}
            >
              <div className="flex items-center justify-between">
                <p className="text-slate-500 text-xs font-medium">{s.label}</p>
                {s.onClick && <FileUp size={13} className="text-slate-400 group-hover:text-blue-600 transition-colors" />}
              </div>
              {s.value === null
                ? <div className="h-7 w-16 bg-slate-100 rounded animate-pulse mt-1 mb-0.5" />
                : <p className="text-slate-900 text-lg font-bold mt-1">{s.value}</p>}
              <p className="text-slate-400 text-xs mt-0.5">{s.sub}</p>
            </div>
          ))}
        </div>

        {/* Weekly crew split */}
        {!loading && crewSplit.total > 0 && (
          <div className="bg-white rounded-xl border border-slate-200 px-5 py-4 shadow-sm">
            <div className="flex items-center justify-between gap-3 mb-2">
              <p className="text-slate-800 text-sm font-semibold flex items-center gap-2">
                <Users size={15} className="text-slate-400" />
                Crew to pay W/E {weekEndingLabel} — total {crewSplit.total}
              </p>
              <button
                type="button"
                onClick={copyCrewSplit}
                className="flex items-center gap-1.5 text-xs text-slate-600 border border-slate-200 rounded-lg px-2.5 py-1.5 hover:bg-slate-50 transition-colors"
              >
                {splitCopied ? <CheckCircle2 size={13} className="text-green-500" /> : <Copy size={13} />}
                {splitCopied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <ul className="space-y-1 text-xs text-slate-600">
              {crewSplit.groups.map(g => (
                <li key={g.label}>
                  <span className="font-semibold text-slate-800">{g.names.length} {g.label}</span> – {g.names.join(', ')}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Timesheet table — a file dropped anywhere but an eligible row is refused, so the browser never navigates away */}
        <div
          className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden"
          onDragOver={e => { if (isFileDrag(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'none'; } }}
          onDrop={e => { if (isFileDrag(e)) e.preventDefault(); }}
        >
          <div className="px-5 py-3 border-b border-slate-100 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-slate-900 font-semibold text-sm">
                Timesheets — Week Ending {fmtWeek(weekEnding)}
              </h2>
            </div>

            {/* Filter controls */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Status tabs */}
              <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                {(['all', 'pending', ...(canAct ? ['draft'] : []), 'distributed', 'amendment_requested', 'finalised'] as const).map(s => (
                  <button
                    key={s}
                    onClick={() => setStatusFilter(s as TimesheetStatus | 'all' | 'pending')}
                    className={`text-sm px-3 py-1.5 rounded-md font-normal transition-colors capitalize ${
                      statusFilter === s ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {s === 'all' ? 'All' : s === 'pending' ? 'Pending approval' : s === 'amendment_requested' ? 'Amendment' : s.charAt(0).toUpperCase() + s.slice(1)}
                  </button>
                ))}
              </div>
              {/* Invoice toggle */}
              <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-0.5">
                {(['all', 'yes', 'no'] as const).map(v => (
                  <button
                    key={v}
                    onClick={() => setInvoiceFilter(v)}
                    className={`text-sm px-3 py-1.5 rounded-md font-normal transition-colors ${
                      invoiceFilter === v ? 'bg-white text-slate-800 shadow-sm' : 'text-slate-500 hover:text-slate-700'
                    }`}
                  >
                    {v === 'all' ? 'Any Invoice' : v === 'yes' ? 'Invoice ✓' : 'No Invoice'}
                  </button>
                ))}
              </div>
              {/* Trade dropdown */}
              <select
                value={tradeFilter}
                onChange={e => setTradeFilter(e.target.value)}
                className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-700 outline-none focus:ring-1 focus:ring-blue-400"
              >
                <option value="">All trades</option>
                {availableTrades.map(t => <option key={t} value={t}>{t}</option>)}
              </select>
              {/* Crew search */}
              <div className="flex items-center gap-1.5 bg-slate-100 rounded-lg px-2.5 py-1.5 w-44">
                <svg className="w-3 h-3 text-slate-400 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" /></svg>
                <input
                  type="text"
                  value={crewSearch}
                  onChange={e => setCrewSearch(e.target.value)}
                  placeholder="Crew name..."
                  className="bg-transparent text-xs text-slate-700 placeholder-slate-400 outline-none w-full"
                />
                {crewSearch && <button onClick={() => setCrewSearch('')} className="text-slate-400 hover:text-slate-600"><X size={11} /></button>}
              </div>
              {/* Clear filters */}
              {(statusFilter !== 'all' || invoiceFilter !== 'all' || tradeFilter || crewSearch) && (
                <button
                  onClick={() => { setStatusFilter('all'); setInvoiceFilter('all'); setTradeFilter(''); setCrewSearch(''); }}
                  className="flex items-center gap-1 text-xs text-red-500 hover:text-red-700 font-medium"
                >
                  <X size={11} /> Clear
                </button>
              )}
            </div>

            {/* Quick select controls */}
            {canAct && sortedSheets.length > 0 && (
              <div className="flex items-center gap-2 flex-wrap text-xs text-slate-600 pt-2 border-t border-slate-100">
                <span className="text-slate-400 font-normal">Select:</span>
                {draftCount > 0 && (
                  <button
                    type="button"
                    onClick={selectDrafts}
                    className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors font-normal"
                  >
                    All Drafts ({draftCount})
                  </button>
                )}
                <button
                  type="button"
                  onClick={selectAllVisible}
                  className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors font-normal"
                >
                  All Matching ({sortedSheets.length})
                </button>
                {selectedIds.size > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={clearSelection}
                      className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-md transition-colors font-normal"
                    >
                      Deselect All
                    </button>
                    <span className="text-blue-700 font-normal ml-1 bg-blue-50 border border-blue-200 rounded-md px-2 py-0.5">
                      {selectedIds.size} selected
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowSendChecklistModal(true)}
                      className="flex items-center gap-1.5 px-3 py-1 bg-blue-600 hover:bg-blue-700 text-white rounded-md transition-colors font-normal ml-auto"
                    >
                      <CheckSquare size={12} />
                      Review & Send ({selectedIds.size})
                    </button>
                  </>
                )}
                {selectedIds.size === 0 && (
                  <button
                    type="button"
                    onClick={handleBulkSend}
                    className="flex items-center gap-1.5 px-2.5 py-1 text-blue-700 hover:bg-blue-50 border border-transparent hover:border-blue-200 rounded-md transition-colors font-normal ml-auto"
                  >
                    <CheckSquare size={12} />
                    Open Checklist Modal
                  </button>
                )}
              </div>
            )}
          </div>

          {error && (
            <div className="px-5 py-4 text-red-600 text-sm bg-red-50 border-b border-red-100">{error}</div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 text-left">
                  {canAct && (
                    <th className="w-8 px-2 py-2.5 text-center">
                      <input
                        type="checkbox"
                        checked={sortedSheets.length > 0 && sortedSheets.every(s => selectedIds.has(s.id))}
                        ref={el => {
                          if (el) {
                            const some = sortedSheets.some(s => selectedIds.has(s.id));
                            const all = sortedSheets.length > 0 && sortedSheets.every(s => selectedIds.has(s.id));
                            el.indeterminate = some && !all;
                          }
                        }}
                        onChange={toggleSelectAllVisible}
                        className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer align-middle"
                        title="Select all matching timesheets (all pages)"
                        aria-label="Select all matching timesheets (all pages)"
                      />
                    </th>
                  )}
                  <SortableHeader label="Crew Member" sortKey="name" align="left" className="px-2.5 py-2.5" />
                  <SortableHeader label="Week Ending" sortKey="week_ending" align="left" className="px-2 py-2.5" />
                  <SortableHeader label="Production" sortKey="production" align="left" className="px-2 py-2.5 max-w-[140px]" />
                  <SortableHeader label="Trade / Rank" sortKey="trade_rank" align="left" className="px-2 py-2.5 max-w-[135px]" />
                  <SortableHeader label="Days" title="Total Days" sortKey="days_worked" align="center" className="w-12 px-1.5 py-2.5" />
                  <SortableHeader label="Mon" screenReaderLabel="Monday" title="Monday" sortKey="mon" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="Tue" screenReaderLabel="Tuesday" title="Tuesday" sortKey="tue" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="Wed" screenReaderLabel="Wednesday" title="Wednesday" sortKey="wed" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="Thu" screenReaderLabel="Thursday" title="Thursday" sortKey="thu" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="Fri" screenReaderLabel="Friday" title="Friday" sortKey="fri" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="Sat" screenReaderLabel="Saturday" title="Saturday" sortKey="sat" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="Sun" screenReaderLabel="Sunday" title="Sunday" sortKey="sun" align="center" className="w-9 px-1 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="OT Hrs" sortKey="ot_hours" align="center" className="w-14 px-1.5 py-2.5 border-l border-slate-100" />
                  <SortableHeader label="OT Amt" sortKey="ot_amount" align="center" className="w-16 px-1.5 py-2.5" />
                  <SortableHeader label="Net Amt" sortKey="net_amount" align="right" className="w-24 px-2 py-2.5" />
                  <SortableHeader label="VAT" title="VAT registered (20% VAT added)" sortKey="vat" align="center" className="w-14 px-1.5 py-2.5" />
                  <SortableHeader label="Invoice" sortKey="invoice" align="center" className="w-14 px-1.5 py-2.5" />
                  <SortableHeader label="Status" sortKey="status" align="center" className="w-24 px-2 py-2.5" />
                  {canAct && <th className="w-24 px-2.5 py-2.5 text-xs font-normal text-slate-500 text-center whitespace-nowrap">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <tr key={i}>
                      {Array.from({ length: canAct ? 20 : 18 }).map((_, j) => (
                        <td key={j} className="px-3 py-4">
                          <div className="h-4 bg-slate-100 rounded animate-pulse w-full" />
                        </td>
                      ))}
                    </tr>
                  ))
                ) : error ? (
                  <tr><td colSpan={canAct ? 20 : 18} className="px-5 py-8 text-center text-sm text-red-700">Timesheet data unavailable. <button type="button" onClick={()=>loadSheets()} className="underline">Retry</button></td></tr>
                ) : sortedSheets.length === 0 ? (
                  sheets.length === 0 ? (
                    <EmptyStateRow
                      colSpan={canAct ? 20 : 18}
                      icon={FileText}
                      title="No timesheets yet"
                      description={
                        selectedProd
                          ? `No timesheets have been submitted or recorded for ${selectedProdName || 'this production'} in the selected week ending.`
                          : 'No production is currently selected, or no timesheets have been recorded for this period.'
                      }
                      recommendation="Select a production and assign crew members before creating the first timesheet."
                      action={canAct ? {
                        label: 'Create First Timesheet',
                        onClick: () => setShowNewTs(true),
                        icon: Plus,
                      } : undefined}
                      secondaryAction={{
                        label: 'View Crew Directory',
                        href: '/crew',
                      }}
                    />
                  ) : (
                    <EmptyStateRow
                      colSpan={canAct ? 20 : 18}
                      icon={AlertCircle}
                      title="No matching timesheets found"
                      description="No timesheets match your currently applied search criteria or filters."
                      recommendation="Try clearing active filters or resetting your search to see all timesheets for this week."
                      action={{
                        label: 'Clear Filters',
                        onClick: () => { setStatusFilter('all'); setInvoiceFilter('all'); setTradeFilter(''); setCrewSearch(''); },
                        icon: X,
                      }}
                    />
                  )
                ) : (
                  sheetsPager.pageItems.map((ts, idx) => {
                    const colorClass = AVATAR_COLORS[idx % AVATAR_COLORS.length];
                    const badge = STATUS_BADGE[ts.status] ?? STATUS_BADGE.draft;
                    const invoiced = hasInvoice(ts);
                    // Always show grand_total (full payable amount incl. VAT) in the main column
                    const grandTotalNum = ts.grand_total ? parseFloat(ts.grand_total) : null;
                    const grossTotalNum = ts.gross_total ? parseFloat(ts.gross_total) : null;
                    const firstName = ts.first_name ?? '';
                    const lastName  = ts.last_name  ?? '';
                    const fullName  = `${firstName} ${lastName}`.trim() || 'Unknown';
                    const isExpanded = expandedRows.has(ts.id);

                    const otHrs       = ts.overtime_hours_total ?? 0;
                    const otAmt       = parseFloat(ts.overtime_amount  ?? '0') || 0;
                    const netAmt      = parseFloat(ts.net_total_amount ?? ts.gross_total ?? '0') || 0;
                    const travelAmt   = parseFloat(ts.travel_amount ?? '0') || 0;
                    const mileageAmt  = parseFloat(ts.mileage_amount ?? '0') || 0;
                    const perDiemAmt  = parseFloat(ts.per_diem_amount ?? '0') || 0;
                    const adHocAmt    = parseFloat(ts.ad_hoc_amount ?? '0') || 0;
                    const foodAmt     = parseFloat(ts.food_amount ?? '0') || 0;
                    const extrasTotal = otAmt + travelAmt + mileageAmt + perDiemAmt + adHocAmt + foodAmt;
                    const colSpan     = canAct ? 20 : 18;

                    const fmtAmt = (n: number) =>
                      `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                    
                    const getDayWorked = (day: string) => {
                      if (!ts.attendance_days) return false;
                      const d = ts.attendance_days.find(x => x.day === day);
                      return d ? d.worked : false;
                    };
                    
                    const DayCell = ({ day }: { day: string }) => (
                      <td className="w-9 px-1 py-2.5 text-center border-l border-slate-100">
                        {getDayWorked(day) ? <span className="text-green-500 font-normal">✓</span> : <span className="text-slate-300">-</span>}
                      </td>
                    );

                    return (
                      <Fragment key={ts.id}>
                        <tr
                          className={`hover:bg-slate-50/50 transition-colors ${selectedIds.has(ts.id) ? 'bg-blue-50/30' : ''} ${dropTargetId === ts.id ? 'outline outline-2 -outline-offset-2 outline-blue-400 bg-blue-50/60' : ''}`}
                          {...(canAct && canAttachInvoice(ts.status) ? {
                            title: 'Drop an invoice file on this row to attach it',
                            onDragOver: (e: React.DragEvent) => { if (!isFileDrag(e)) return; e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect = 'copy'; if (dropTargetId !== ts.id) setDropTargetId(ts.id); },
                            onDragLeave: (e: React.DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropTargetId(null); },
                            onDrop: (e: React.DragEvent) => handleRowDrop(e, ts, fullName),
                          } : {})}
                        >
                          {canAct && (
                            <td className="w-8 px-2 py-2.5 text-center" onClick={e => e.stopPropagation()}>
                              <input
                                type="checkbox"
                                checked={selectedIds.has(ts.id)}
                                onChange={() => toggleSelect(ts.id)}
                                className="w-4 h-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500 cursor-pointer align-middle"
                                aria-label={`Select timesheet for ${fullName}`}
                              />
                            </td>
                          )}
                          <td className="px-2.5 py-2.5 text-left">
                            <div className="flex items-center gap-2">
                              {/* Expand toggle */}
                              <button
                                onClick={() => toggleRow(ts.id)}
                                className="p-0.5 text-slate-400 hover:text-slate-600 transition-colors flex-shrink-0"
                                title={isExpanded ? 'Collapse details' : 'Show sub-amounts'}
                              >
                                <ChevronDown size={13} className={`transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                              </button>
                              <div className={`w-7 h-7 rounded-full ${colorClass} flex items-center justify-center flex-shrink-0`}>
                                <span className="text-white text-xs font-normal">
                                  {getInitials(firstName, lastName)}
                                </span>
                              </div>
                              <div className="min-w-0">
                                <p className="text-slate-900 font-normal text-sm whitespace-nowrap">{fullName}</p>
                                {ts.crew_number && (
                                  <p className="text-slate-400 text-xs whitespace-nowrap">{ts.crew_number}</p>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-2 py-2.5 text-left text-slate-600 text-xs whitespace-nowrap">{ts.week_ending_date}</td>
                          <td className="px-2 py-2.5 text-left text-slate-600 text-xs max-w-[140px]">
                            <p className="truncate" title={ts.prod_name ?? selectedProdName ?? ''}>
                              {ts.prod_name ?? selectedProdName ?? '—'}
                            </p>
                          </td>
                          <td className="px-2 py-2.5 text-left max-w-[135px]">
                            <p className="text-slate-600 text-xs truncate" title={ts.crew_trade ?? ''}>{ts.crew_trade ?? '—'}</p>
                            {ts.crew_rank && <p className="text-slate-400 text-xs truncate" title={ts.crew_rank}>{ts.crew_rank}</p>}
                          </td>
                          <td className="w-12 px-1.5 py-2.5 text-center text-slate-900 font-normal text-xs">{ts.days_worked ?? 0}</td>
                          <DayCell day="Monday" />
                          <DayCell day="Tuesday" />
                          <DayCell day="Wednesday" />
                          <DayCell day="Thursday" />
                          <DayCell day="Friday" />
                          <DayCell day="Saturday" />
                          <DayCell day="Sunday" />
                          <td className="w-14 px-1.5 py-2.5 text-center border-l border-slate-100 text-slate-900 text-xs whitespace-nowrap">{otHrs > 0 ? otHrs : '—'}</td>
                          <td className="w-16 px-1.5 py-2.5 text-center text-slate-900 text-xs whitespace-nowrap">{otAmt > 0 ? fmtAmt(otAmt) : '—'}</td>
                          <td className="w-24 px-2 py-2.5 text-right whitespace-nowrap">
                            <p className="text-slate-900 font-normal text-sm">
                              {fmtAmt(netAmt)}
                            </p>
                          </td>
                          <td className="w-14 px-1.5 py-2.5 text-center whitespace-nowrap">
                            {vatStatus(ts) === 'vat'
                              ? <span className="text-xs px-1.5 py-0.5 rounded bg-slate-800 text-white dark:bg-blue-600" title="VAT registered — 20% VAT added">VAT</span>
                              : <span className="text-xs text-slate-400" title={vatStatus(ts) === 'paye' ? 'PAYE — no VAT' : 'Not VAT registered'}>{vatStatus(ts) === 'paye' ? 'PAYE' : 'No VAT'}</span>}
                          </td>
                          <td className="w-14 px-1.5 py-2.5 text-center">
                            {droppingId === ts.id
                              ? <Loader2 size={15} className="animate-spin text-blue-600 mx-auto" aria-label="Uploading invoice" />
                              : invoiced
                              ? <CheckCircle2 size={15} className="text-green-500 mx-auto" />
                              : ts.invoice_override_reason
                                ? <span title={`Verified without invoice: ${ts.invoice_override_reason}`} className="inline-flex"><ShieldCheck size={15} className="text-amber-500 mx-auto" aria-label="Verified without invoice" /></span>
                                : <AlertCircle size={15} className="text-orange-400 mx-auto" />}
                          </td>
                          <td className="w-24 px-2 py-2.5 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <span className={`text-xs px-2 py-0.5 rounded-full font-normal whitespace-nowrap ${badge.className}`}>
                                {badge.label}
                              </span>
                              {ts.attendance_filled_at && (!ts.attendance_reviewed_at
                                ? <span className="text-[11px] leading-tight text-center px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200" title="Created from HOD attendance — check sets, meals and travel, then edit it or mark it reviewed">Filled in by HOD · Needs review</span>
                                : <span className="text-xs text-slate-400 whitespace-nowrap" title={`Reviewed ${new Date(ts.attendance_reviewed_at).toLocaleDateString('en-GB')}`}>Filled in by HOD</span>)}
                              {ts.amended_at && (
                                <span className="text-xs text-slate-400 italic whitespace-nowrap">
                                  Amended {new Date(ts.amended_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
                                </span>
                              )}
                            </div>
                          </td>
                          {canAct && (
                            <td className="w-24 px-2.5 py-2 text-center whitespace-nowrap">
                              <div className="relative inline-block text-left">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (openActionsMenu?.id === ts.id) {
                                      setOpenActionsMenu(null);
                                      return;
                                    }
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    const spaceBelow = window.innerHeight - rect.bottom;
                                    const openUpward = spaceBelow < 240 && rect.top > 240;
                                    setOpenActionsMenu({
                                      id: ts.id,
                                      top: openUpward ? undefined : rect.bottom + 4,
                                      bottom: openUpward ? window.innerHeight - rect.top + 4 : undefined,
                                      right: Math.max(8, window.innerWidth - rect.right),
                                    });
                                  }}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-normal rounded-lg border transition-colors shadow-2xs ${
                                    openActionsMenu?.id === ts.id
                                      ? 'bg-blue-50 text-blue-700 border-blue-200 ring-2 ring-blue-100'
                                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 hover:text-slate-900'
                                  }`}
                                  aria-haspopup="true"
                                  aria-expanded={openActionsMenu?.id === ts.id}
                                  title="Actions menu"
                                >
                                  <span>Actions</span>
                                  <ChevronDown size={12} className={`text-slate-400 transition-transform ${openActionsMenu?.id === ts.id ? 'rotate-180 text-blue-600' : ''}`} />
                                </button>

                                {openActionsMenu?.id === ts.id && (
                                  <div
                                    onClick={(e) => e.stopPropagation()}
                                    style={{
                                      top: openActionsMenu.top,
                                      bottom: openActionsMenu.bottom,
                                      right: openActionsMenu.right,
                                    }}
                                    className="fixed w-48 bg-white rounded-lg shadow-xl border border-slate-200 py-1 z-50 text-xs divide-y divide-slate-100"
                                  >
                                    <div className="py-0.5">
                                      {/* Verify — distributed or amendment_requested */}
                                      {(ts.status === 'distributed' || ts.status === 'amendment_requested') && (
                                        <button
                                          type="button"
                                          onClick={() => { setOpenActionsMenu(null); handleVerify(ts.id); }}
                                          disabled={verifying === ts.id}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-green-700 hover:bg-green-50 font-normal transition-colors disabled:opacity-60"
                                        >
                                          {verifying === ts.id
                                            ? <Loader2 size={13} className="animate-spin text-green-600" />
                                            : <ShieldCheck size={13} className="text-green-600" />}
                                          <span>Verify Timesheet</span>
                                        </button>
                                      )}

                                      {/* Filled from HOD attendance and not reviewed yet */}
                                      {ts.attendance_filled_at && !ts.attendance_reviewed_at && (
                                        <button
                                          type="button"
                                          onClick={() => { setOpenActionsMenu(null); handleMarkReviewed(ts.id); }}
                                          disabled={reviewingId === ts.id}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-amber-800 hover:bg-amber-50 font-normal transition-colors disabled:opacity-60"
                                        >
                                          {reviewingId === ts.id ? <Loader2 size={13} className="animate-spin" /> : <ClipboardCheck size={13} className="text-amber-600" />}
                                          <span>Mark reviewed</span>
                                        </button>
                                      )}

                                      {/* Edit entries link — not for finalised */}
                                      {ts.status !== 'finalised' && (
                                        <Link
                                          href={{
                                            pathname: `/timesheets/${ts.id}`,
                                            query: { production_id: selectedProd, week_ending_date: weekEndingISO },
                                          }}
                                          onClick={() => setOpenActionsMenu(null)}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-normal transition-colors"
                                        >
                                          <ExternalLink size={13} className="text-slate-400" />
                                          <span>Edit Entries</span>
                                        </Link>
                                      )}

                                      {/* Send Individual Button */}
                                      <button
                                        type="button"
                                        onClick={() => { setOpenActionsMenu(null); handleSendSingle(ts); }}
                                        disabled={sendingId === ts.id}
                                        className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-blue-700 hover:bg-blue-50 font-normal transition-colors disabled:opacity-60"
                                      >
                                        {sendingId === ts.id
                                          ? <Loader2 size={13} className="animate-spin text-blue-600" />
                                          : <Send size={13} className="text-blue-600" />}
                                        <span>Send Timesheet</span>
                                      </button>

                                      {/* Attach Invoice — distributed or amendment_requested */}
                                      {(ts.status === 'distributed' || ts.status === 'amendment_requested') && (
                                        <button
                                          type="button"
                                          onClick={() => { setOpenActionsMenu(null); setAttachModal({ id: ts.id, name: fullName }); }}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-normal transition-colors"
                                        >
                                          <Paperclip size={13} className="text-slate-400" />
                                          <span>{ts.invoice_attachment_url ? 'Replace Invoice' : 'Attach Invoice'}</span>
                                        </button>
                                      )}

                                      {/* Per-row PDF verification pack download */}
                                      {ts.status !== 'draft' ? (
                                        <button
                                          type="button"
                                          onClick={() => { setOpenActionsMenu(null); handleGenerateRowPack(ts); }}
                                          disabled={packDownloadingId === ts.id}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-normal transition-colors disabled:opacity-60"
                                        >
                                          {packDownloadingId === ts.id
                                            ? <Loader2 size={13} className="animate-spin text-slate-400" />
                                            : <Download size={13} className="text-slate-400" />}
                                          <span>Download PDF Pack</span>
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          onClick={() => { setOpenActionsMenu(null); handleDownloadDraft(ts); }}
                                          disabled={packDownloadingId === ts.id}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-normal transition-colors disabled:opacity-60"
                                        >
                                          {packDownloadingId === ts.id
                                            ? <Loader2 size={13} className="animate-spin text-slate-400" />
                                            : <Download size={13} className="text-slate-400" />}
                                          <span>Download Draft PDF</span>
                                        </button>
                                      )}
                                      {/* Print — same PDF as the download, straight to the print dialog */}
                                      <button
                                        type="button"
                                        onClick={() => { setOpenActionsMenu(null); handleRowPdf(ts, ts.status !== 'draft' ? 'pack' : 'draft', 'print'); }}
                                        disabled={packDownloadingId === ts.id}
                                        className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-700 hover:bg-slate-50 font-normal transition-colors disabled:opacity-60"
                                      >
                                        <Printer size={13} className="text-slate-400" />
                                        <span>{ts.status !== 'draft' ? 'Print PDF Pack' : 'Print Draft PDF'}</span>
                                      </button>
                                    </div>

                                    <div className="py-0.5">
                                      {/* Delete Timesheet Completely */}
                                      <button
                                        type="button"
                                        onClick={() => { setOpenActionsMenu(null); setDeleteTsModal(ts); }}
                                        className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-red-600 hover:bg-red-50 font-normal transition-colors"
                                      >
                                        <Trash2 size={13} className="text-red-500" />
                                        <span>Delete Timesheet</span>
                                      </button>
                                    </div>
                                  </div>
                                )}
                              </div>
                            </td>
                          )}
                        </tr>

                        {/* ── Expandable sub-amounts row ────────────────── */}
                        {isExpanded && (
                          <tr key={`${ts.id}-expand`} className="bg-slate-50/70 border-t border-slate-100">
                            <td colSpan={colSpan} className="px-6 py-3">
                              <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Days</span>
                                  <span className="text-xs font-semibold text-slate-700">{ts.days_worked ?? 0}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">OT Hours</span>
                                  <span className="text-xs font-semibold text-slate-700">{ts.overtime_hours_total ?? 0}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">OT Amount</span>
                                  <span className="text-xs font-semibold text-slate-700">{fmtAmt(otAmt)}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Mileage</span>
                                  <span className="text-xs font-semibold text-slate-700">{fmtAmt(mileageAmt)}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Per Diem</span>
                                  <span className="text-xs font-semibold text-slate-700">{fmtAmt(perDiemAmt)}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Ad Hoc</span>
                                  <span className="text-xs font-semibold text-slate-700">{fmtAmt(adHocAmt)}</span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Food (B+L+S)</span>
                                  <span className="text-xs font-semibold text-slate-700">{fmtAmt(foodAmt)}</span>
                                </div>
                                <div className="h-3 w-px bg-slate-300" />
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Extras Total</span>
                                  <span className="text-xs font-bold text-slate-800">{fmtAmt(extrasTotal)}</span>
                                  <span className="text-xs text-slate-400">(OT + Mileage + PerDiem + AdHoc + Food)</span>
                                </div>
                                {(() => {
                                  const isPaye = ts.employment_status === 'paye';
                                  const timesheetTotal = grossTotalNum ?? netAmt;
                                  const vatNum = parseFloat(ts.vat ?? '0') || (grandTotalNum !== null && grossTotalNum !== null ? Math.max(0, grandTotalNum - grossTotalNum) : 0);
                                  const isVatReg = !isPaye && (Boolean(ts.vat_registration_number) || vatNum > 0.005);
                                  const grossToInvoice = grandTotalNum ?? (timesheetTotal + vatNum);
                                  const payeRate = isPaye ? (parseFloat(String(ts.paye_withholding_rate ?? '0')) || 0) : 0;
                                  const payeRateLabel = Number.isInteger(payeRate) ? String(payeRate) : payeRate.toFixed(2).replace(/\.?0+$/, '');
                                  const payeWithheld = isPaye && payeRate > 0 ? Math.round(grossToInvoice * (payeRate / 100) * 100) / 100 : 0;
                                  const payeNetPayable = isPaye && payeRate > 0 ? Math.round((grossToInvoice - payeWithheld) * 100) / 100 : grossToInvoice;

                                  return (
                                    <>
                                      <div className="h-3 w-px bg-slate-300" />
                                      <div className="flex items-center gap-1.5">
                                        <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">Timesheet Total</span>
                                        <span className="text-xs font-semibold text-slate-800">{fmtAmt(timesheetTotal)}</span>
                                      </div>
                                      {isPaye ? (
                                        payeRate > 0 && (
                                          <>
                                            <div className="flex items-center gap-1.5">
                                              <span className="text-xs font-semibold text-amber-700 uppercase tracking-wide">
                                                PAYE Holdback ({payeRateLabel}%)
                                              </span>
                                              <span className="text-xs font-semibold text-amber-700">-{fmtAmt(payeWithheld)}</span>
                                            </div>
                                            <div className="flex items-center gap-1.5">
                                              <span className="text-xs font-semibold text-blue-700 uppercase tracking-wide">Net Total Payable</span>
                                              <span className="text-xs font-bold text-blue-700">{fmtAmt(payeNetPayable)}</span>
                                            </div>
                                          </>
                                        )
                                      ) : (
                                        <>
                                          {isVatReg && (
                                            <div className="flex items-center gap-1.5">
                                              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wide">VAT Amount (20%)</span>
                                              <span className="text-xs font-semibold text-slate-700">{fmtAmt(vatNum)}</span>
                                            </div>
                                          )}
                                          <div className="flex items-center gap-1.5">
                                            <span className="text-xs font-semibold text-green-600 uppercase tracking-wide">Gross Total to Invoice</span>
                                            <span className="text-xs font-bold text-green-700">{fmtAmt(grossToInvoice)}</span>
                                          </div>
                                        </>
                                      )}
                                    </>
                                  );
                                })()}
                              </div>
                              {ts.employment_status === 'paye' && (
                                <p className="mt-2 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-1.5">
                                  As you are on PAYE, we have held back a % of your wages to cover taxes and national insurance. When we do the payslips at the end of the month, there will likely be an additional payment back to you once the taxes have been calculated.
                                </p>
                              )}
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
          {!loading && <PaginationScrollIndicator {...sheetsPager.barProps} itemName="timesheets" />}

          <div className="px-5 py-3 border-t border-slate-100 bg-slate-50 flex items-center justify-between gap-3">
            <span className="text-slate-400 text-xs">
              {loading
                ? 'Loading…'
                : filteredSheets.length === sheets.length
                  ? `${sheets.length} timesheet${sheets.length !== 1 ? 's' : ''} this week`
                  : `${filteredSheets.length} of ${sheets.length} timesheet${sheets.length !== 1 ? 's' : ''} (filtered)`}
              {!loading && sheets.length > 0 && (
                <span className="ml-2 text-slate-400">
                  · {sheets.filter(s => s.status === 'finalised').length}/{sheets.length} finalised
                </span>
              )}
            </span>
            {canAct && !loading && sheets.length > 0 && (
              <div className="flex items-center gap-2">
                {packMsg && (
                  <span className={`text-xs px-3 py-1 rounded-lg border ${packMsg.startsWith('Not yet') ? 'bg-amber-50 border-amber-200 text-amber-700' : 'bg-green-50 border-green-200 text-green-700'}`}>
                    {packMsg}
                  </span>
                )}
                <button
                  onClick={handleGeneratePack}
                  disabled={packGenerating || !selectedProd}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors font-medium"
                >
                  {packGenerating ? <Loader2 size={12} className="animate-spin" /> : <FileText size={12} />}
                  Generate Week Pack
                </button>
                <button
                  onClick={handleGeneratePdfPack}
                  disabled={pdfPackGenerating || !selectedProd}
                  className="flex items-center gap-1.5 text-xs px-3 py-1.5 border border-slate-200 bg-slate-100 text-slate-800 rounded-lg hover:bg-indigo-100 disabled:opacity-60 transition-colors font-medium"
                >
                  {pdfPackGenerating ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
                  Generate PDF Pack
                </button>
              </div>
            )}
          </div>
        </div>

      </main>
    </>
  );
}
