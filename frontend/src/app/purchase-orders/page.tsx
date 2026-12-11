'use client';

import { useState, useEffect, useLayoutEffect, useCallback, useRef, useMemo } from 'react';
import { createRequestFence, pendingPurchaseOrder, rowsMatchProduction } from '@/lib/workflowIntegrity';
import TopBar from '@/components/TopBar';
import { ColumnHeader, SortState } from '@/components/ColumnHeader';
import { useAuth } from '@/contexts/AuthContext';
import {
  purchaseOrdersApi,
  productionsApi,
  materialsCatalogueApi,
  supplierApi,
  expenditureTypesApi,
  type PurchaseOrder,
  type POHistoryEntry,
  type POStatus,
  type Production,
  type SetCodeOption,
  setCodesApi,
  type ContractType,
  type ProductionStatus,
  type Supplier,
  type ExpenditureType,
} from '@/lib/api';
import {
  Plus,
  Search,
  X,
  Loader2,
  CheckCircle2,
  AlertCircle,
  Upload,
  ChevronLeft,
  ChevronRight,
  FileText,
  Pencil,
  SlidersHorizontal,
  Download,
  Trash2,
  Archive,
  RotateCcw,
  Ban,
  History as HistoryIcon,
  Send as SendIcon,
  ChevronDown,
  Building2,
  Paperclip,
  Printer,
} from 'lucide-react';
import { EmptyStateRow } from '@/components/EmptyState';
import SetCodeSelect from '@/components/SetCodeSelect';
import PORecodeModal from '@/components/PORecodeModal';
import AutoGrowTextarea from '@/components/AutoGrowTextarea';
import { printPdfBlob } from '@/lib/printPdf';
import AttachedDocuments from '@/components/AttachedDocuments';
import PaginationScrollIndicator from '@/components/PaginationScrollIndicator';
import { usePageSize } from '@/hooks/usePagination';

const CSV_HEADERS = [
  'PO Number',
  'Date',
  'Supplier Name',
  'Supplier Email',
  'Street Name',
  'Zip Code',
  'City',
  'County',
  'Production Name',
  'Set Code',
  'Account Code',
  'Description',
  'Department',
  'Net Amount',
  'VAT',
  'Gross Amount',
  'Payment Method',
  'Status'
];

type TabFilter = POStatus | 'all' | 'pending' | 'archived';
const STATUS_TABS: { label: string; value: TabFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Pending Approvals', value: 'pending' },
  { label: 'Draft', value: 'draft' },
  { label: 'Submitted', value: 'submitted' },
  { label: 'Invoice Received', value: 'invoice_received' },
  { label: 'Approved', value: 'approved' },
  { label: 'Voided', value: 'voided' },
  { label: 'Archived', value: 'archived' },
];

const MAX_FILE_MB = 25;
const MAX_FILE_BYTES = MAX_FILE_MB * 1024 * 1024;

const STATUS_BADGE: Record<POStatus, string> = {
  draft: 'bg-slate-100 text-slate-600',
  submitted: 'bg-amber-100 text-amber-700',
  issued: 'bg-blue-100 text-blue-700',
  invoice_received: 'bg-amber-100 text-amber-700',
  approved: 'bg-green-100 text-green-700',
  voided: 'bg-slate-200 text-slate-600',
};

const STATUS_LABEL: Record<POStatus, string> = {
  draft: 'Draft',
  submitted: 'Submitted',
  issued: 'Issued',
  invoice_received: 'Invoice Received',
  approved: 'Approved',
  voided: 'Voided',
};

function getTrafficLight(status: string) {
  if (status === 'voided') {
    return {
      dot: 'bg-slate-400',
      badge: 'bg-slate-100 text-slate-600 border-slate-300 line-through',
      label: 'Voided',
    };
  }
  if (status === 'approved') {
    return {
      dot: 'bg-emerald-500',
      badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
      label: 'Approved',
    };
  }
  if (status === 'submitted' || status === 'invoice_received' || status === 'issued') {
    return {
      dot: 'bg-amber-500',
      badge: 'bg-amber-50 text-amber-700 border-amber-200',
      label: 'Pending',
    };
  }
  return {
    dot: 'bg-rose-500',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
    label: 'Not Approved',
  };
}

const PO_HISTORY_LABEL: Record<string, string> = {
  po_created: 'Raised',
  po_submitted: 'Submitted',
  po_issued: 'Sent to supplier',
  po_invoice_received: 'Submitted (invoice attached)',
  po_approved: 'Approved',
  po_reverted_to_draft: 'Reverted to draft',
  po_recoded: 'Production recoded',
  po_voided: 'Voided',
  po_unvoided: 'Un-voided (restored to draft)',
  po_archived: 'Archived',
  po_restored: 'Restored from archive',
};

const PAID_FROM_BADGE: Record<string, string> = {
  supplier_account: 'bg-blue-50 text-blue-600',
  arbuthnot_current_account: 'bg-blue-50 text-blue-700',
  charge_card: 'bg-slate-100 text-slate-700',
  pleo_charge_card: 'bg-slate-100 text-slate-700',
};

const PAID_FROM_LABEL: Record<string, string> = {
  supplier_account: 'Supplier Account',
  arbuthnot_current_account: 'Arbuthnot Current',
  charge_card: 'Charge Card',
  pleo_charge_card: 'Pleo Charge Card',
};

function fmt(val: string | number): string {
  const n = typeof val === 'string' ? parseFloat(val) : val;
  return isNaN(n) ? '£0.00' : `£${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
  } catch {
    return iso;
  }
}

const DEPARTMENTS = [
  'Construction',
  'Scenic Art',
  'Metalwork',
  'Plastering / Sculpting',
  'Rigging',
  'Logistics / Transport',
  'Accounts / Admin',
  'Props'
];

const EXPENDITURE_TYPES_DEFAULT: ExpenditureType[] = [
  { code: 'ACC', expenditure_type: 'ACCOMMODATION' },
  { code: 'CNC', expenditure_type: 'CNC' },
  { code: 'COM', expenditure_type: 'COMMERCIAL - LENOR UNSTOPPABLES' },
  { code: 'CON', expenditure_type: 'CONSUMABLES' },
  { code: 'COV', expenditure_type: 'COVID' },
  { code: 'CRA', expenditure_type: 'CRAFT' },
  { code: 'DRG', expenditure_type: 'DRAWINGS/GRAPHICS' },
  { code: 'FAB', expenditure_type: 'FABRIC/DRAPES' },
  { code: 'FIX', expenditure_type: 'FIXINGS' },
  { code: 'GAL', expenditure_type: 'GALLOWGLASS CREW' },
  { code: 'GRW', expenditure_type: 'GROUNDWORKS' },
  { code: 'HSF', expenditure_type: 'HEALTH & SAFETY' },
  { code: 'ITS', expenditure_type: 'IT' },
  { code: 'MET', expenditure_type: 'METALWORK' },
  { code: 'OTH', expenditure_type: 'OTHER DEPTS' },
  { code: 'PNT', expenditure_type: 'PAINT' },
  { code: 'PER', expenditure_type: 'PERSPEX/GLASS' },
  { code: 'PLH', expenditure_type: 'PLANT HIRE' },
  { code: 'PLA', expenditure_type: 'PLASTER WORK' },
  { code: 'PST', expenditure_type: 'POSTAGE' },
  { code: 'REP', expenditure_type: 'REPAIRS' },
  { code: 'RIG', expenditure_type: 'RIGGING' },
  { code: 'RUB', expenditure_type: 'RUBBISH DISPOSAL' },
  { code: 'SCU', expenditure_type: 'SCULPT' },
  { code: 'STA', expenditure_type: 'STATIONERY' },
  { code: 'TIM', expenditure_type: 'TIMBER' },
  { code: 'TRN', expenditure_type: 'TRANSPORT' },
  { code: 'VIN', expenditure_type: 'VINYL WRAPPING' },
];

type NewPOForm = {
  title: string;
  supplier_id: string;
  supplier_name: string;
  supplier_email: string;
  street_name: string;
  zip_code: string;
  city: string;
  county: string;
  date_of_po: string;
  production_id: string;
  set_code: string;
  account_code: string;
  description: string;
  department: string;
  custom_department: string;
  net_amount: string;
  vat: string;
  gross_amount: string;
  paid_from: string;
};

const EMPTY_FORM: NewPOForm = {
  title: '',
  supplier_id: '',
  supplier_name: '',
  supplier_email: '',
  street_name: '',
  zip_code: '',
  city: '',
  county: '',
  date_of_po: new Date().toISOString().slice(0, 10),
  production_id: '',
  set_code: '',
  account_code: '',
  description: '',
  department: '',
  custom_department: '',
  net_amount: '',
  vat: '',
  gross_amount: '',
  paid_from: 'supplier_account',
};

function SkeletonRow() {
  return (
    <tr className="animate-pulse border-b border-slate-100">
      {Array.from({ length: 14 }).map((_, i) => (
        <td key={i} className="px-4 py-3.5">
          <div className="h-3 bg-slate-200 rounded w-full" />
        </td>
      ))}
    </tr>
  );
}

// ─── Expenditure Type Combobox ────────────────────────────────────────────────

function ExpenditureCombobox({
  value,
  onChange,
  options,
  inputClassName,
}: {
  value: string;
  onChange: (code: string) => void;
  options: ExpenditureType[];
  inputClassName?: string;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(value);
  const containerRef = useRef<HTMLDivElement>(null);

  // Keep query in sync when value changes externally (e.g. edit modal opens)
  useEffect(() => { setQuery(value); }, [value]);

  const filtered = query.trim() === ''
    ? options
    : options.filter(et =>
      et.code.toLowerCase().includes(query.toLowerCase()) ||
      et.expenditure_type.toLowerCase().includes(query.toLowerCase())
    );

  const matched = options.find(et => et.code.toLowerCase() === value.toLowerCase());

  const pick = (et: ExpenditureType) => {
    onChange(et.code);
    setQuery(et.code);
    setOpen(false);
  };

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <input
        type="text"
        value={query}
        placeholder="Type or select (e.g. TIM, TIMBER…)"
        className={inputClassName ?? 'w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100'}
        onFocus={() => setOpen(true)}
        onChange={e => {
          setQuery(e.target.value);
          onChange(e.target.value.toUpperCase().trim());
          setOpen(true);
        }}
        autoComplete="off"
      />
      {matched && (
        <p className="mt-1 text-xs text-emerald-600 font-medium">✓ {matched.expenditure_type}</p>
      )}
      {open && filtered.length > 0 && (
        <ul className="absolute z-50 left-0 right-0 mt-1 bg-white border border-slate-200 rounded-lg shadow-lg max-h-52 overflow-y-auto text-sm">
          {filtered.map(et => (
            <li
              key={et.code}
              onMouseDown={() => pick(et)}
              className={`px-3 py-2 cursor-pointer flex items-center gap-2 hover:bg-blue-50 ${et.code === value ? 'bg-blue-50 text-blue-700 font-semibold' : 'text-slate-700'
                }`}
            >
              <span className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-600">{et.code}</span>
              <span>{et.expenditure_type}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PurchaseOrdersPage() {
  const { user } = useAuth();
  const role = user?.role ?? '';

  const isGuest = role === 'guest';
  const isMD = false; // Lift view-only restrictions
  const isCoordinator = !isGuest; // All non-guests can act as coordinator
  const isAccountant = !isGuest; // All non-guests can act as accountant

  const [rawPos, setPos] = useState<PurchaseOrder[]>([]);
  const emptyPos = useRef<PurchaseOrder[]>([]).current;
  const fence = useRef(createRequestFence()).current;
  const [linkReady, setLinkReady] = useState(false);
  const [requestedScope, setRequestedScope] = useState<string | null>(null);
  const [loadedScope, setLoadedScope] = useState<string | null>(null);
  const [productions, setProductions] = useState<Production[]>([]);
  const [suppliers, setSuppliers] = useState<string[]>([]);
  const [suppliersList, setSuppliersList] = useState<Supplier[]>([]);
  // CS-04: per-production set codes (production sets + universal codes) for the Set Code dropdown
  const [setsCache, setSetsCache] = useState<Record<string, SetCodeOption[]>>({});
  const [accountCodes, setAccountCodes] = useState<string[]>([]);
  const [expenditureTypes, setExpenditureTypes] = useState<ExpenditureType[]>(EXPENDITURE_TYPES_DEFAULT);
  const [requestLoading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState<string | null>(null);

  const [showImportModal, setShowImportModal] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importLoading, setImportLoading] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importResult, setImportResult] = useState<{
    total_rows: number;
    imported_count: number;
    skipped_count: number;
    errors: Array<{ row: number; data: Record<string, string>; error: string }>;
  } | null>(null);

  const [statusFilter, setStatusFilter] = useState<TabFilter>(isMD ? 'approved' : 'all');
  const [actionError, setActionError] = useState<{ id: string; msg: string } | null>(null);
  const [rawLoadError, setLoadError] = useState('');
  const [permanentDeletePO, setPermanentDeletePO] = useState<PurchaseOrder | null>(null);
  const [permanentDeletingPO, setPermanentDeletingPO] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<SortState>({ key: '', dir: null });
  const [pageSize, setPageSize] = usePageSize('purchase-orders');
  const [openActionDropdownId, setOpenActionDropdownId] = useState<string | null>(null);
  const [actionMenuPos, setActionMenuPos] = useState<{ top?: number; bottom?: number; right: number; maxHeight: number } | null>(null);
  const [selectedPoIds, setSelectedPoIds] = useState<Set<string>>(new Set());
  const [bulkLoading, setBulkLoading] = useState<'invoices-zip' | 'final-backup' | null>(null);
  const [documentsPO, setDocumentsPO] = useState<PurchaseOrder | null>(null);
  const [voidTarget, setVoidTarget] = useState<PurchaseOrder | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voidLoading, setVoidLoading] = useState(false);
  const [voidError, setVoidError] = useState('');
  const [historyPO, setHistoryPO] = useState<PurchaseOrder | null>(null);
  const [historyRows, setHistoryRows] = useState<POHistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState('');

  useEffect(() => {
    const handleOutsideClick = () => setOpenActionDropdownId(null);
    // Scrolling inside the (height-clamped) menu itself must not close it
    const handleScroll = (e: Event) => {
      const target = e.target as Element | null;
      if (target && typeof target.closest === 'function' && target.closest('[data-po-action-menu]')) return;
      setOpenActionDropdownId(null);
    };
    if (openActionDropdownId) {
      document.addEventListener('click', handleOutsideClick);
      // Menu is fixed-positioned, so close it rather than let it drift on scroll/resize
      window.addEventListener('scroll', handleScroll, true);
      window.addEventListener('resize', handleOutsideClick);
      return () => {
        document.removeEventListener('click', handleOutsideClick);
        window.removeEventListener('scroll', handleScroll, true);
        window.removeEventListener('resize', handleOutsideClick);
      };
    }
  }, [openActionDropdownId]);

  const [showFilters, setShowFilters] = useState(false);
  const [poFilters, setPoFilters] = useState({
    production_id: '',
    date_from: '',
    date_to: '',
    net_amount_min: '',
    net_amount_max: '',
    gross_amount_min: '',
    gross_amount_max: '',
    set_code: '',
    account_code: '',
    paid_from: '',
    department: '',
    title: '',
    supplier_name: '',
    attachment_status: '',
  });

  // Explicit dashboard links select a filter without changing saved business records.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('status') === 'pending') { setStatusFilter('pending'); setPage(1); }
    const id = params.get('production_id');
    if (id && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
      setPoFilters(prev => ({...prev, production_id:id})); setShowFilters(true); setPage(1);
    }
    setLinkReady(true);
  }, []);

  const activeFilterCount = Object.values(poFilters).filter((v) => v !== '').length;

  const [showNewModal, setShowNewModal] = useState(false);
  const [showAllProductionsInRaiseModal, setShowAllProductionsInRaiseModal] = useState(false);
  const [newStep, setNewStep] = useState<1 | 2 | 3>(1);
  const [newForm, setNewForm] = useState<NewPOForm>(EMPTY_FORM);
  const [formError, setFormError] = useState('');
  const [formLoading, setFormLoading] = useState(false);

  const activeProductions = useMemo(() => {
    return productions.filter(p => p.status === 'active_build' || p.status === 'pre_production' || p.status === 'strike');
  }, [productions]);

  const raiseModalProductions = useMemo(() => {
    if (showAllProductionsInRaiseModal) return productions;
    return activeProductions.length > 0 ? activeProductions : productions;
  }, [showAllProductionsInRaiseModal, activeProductions, productions]);

  const [viewMode, setViewMode] = useState<'purchasing' | 'accounting'>('purchasing');
  const [poScope, setPoScope] = useState<'current' | 'completed'>('current');
  const requestScope = JSON.stringify([user?.id, poFilters, statusFilter, poScope]);
  const loading = !linkReady || requestedScope !== requestScope || requestLoading;
  const loadError = requestedScope === requestScope ? rawLoadError : '';
  const pos = loadedScope === requestScope && !loadError ? rawPos : emptyPos;
  useLayoutEffect(() => {
    fence.enter(requestScope);
    setSelectedPoIds(new Set());
    return () => fence.leave();
  }, [requestScope, fence]);
  const [viewFullPO, setViewFullPO] = useState<PurchaseOrder | null>(null);
  const [supplierOverviewModal, setSupplierOverviewModal] = useState<string | null>(null);

  // Accounting tab supplier spend card states
  const [accountingSelectedSupplier, setAccountingSelectedSupplier] = useState<string>('');
  const [accountingSupplierSearch, setAccountingSupplierSearch] = useState<string>('');
  const [accountingSupplierDropdownOpen, setAccountingSupplierDropdownOpen] = useState(false);
  const accountingSupplierDropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutsideClick = (e: MouseEvent) => {
      if (
        accountingSupplierDropdownRef.current &&
        !accountingSupplierDropdownRef.current.contains(e.target as Node)
      ) {
        setAccountingSupplierDropdownOpen(false);
      }
    };
    if (accountingSupplierDropdownOpen) {
      document.addEventListener('mousedown', handleOutsideClick);
      return () => document.removeEventListener('mousedown', handleOutsideClick);
    }
  }, [accountingSupplierDropdownOpen]);

  const [invoiceModal, setInvoiceModal] = useState<PurchaseOrder | null>(null);
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null);
  const [invoiceLoading, setInvoiceLoading] = useState(false);
  const [invoiceError, setInvoiceError] = useState('');
  const [uploadDocType, setUploadDocType] = useState<'pro_forma' | 'invoice'>('pro_forma');

  const [confirmationFile, setConfirmationFile] = useState<File | null>(null);
  const [newConfirmationFile, setNewConfirmationFile] = useState<File | null>(null);
  const [newInvoiceFile, setNewInvoiceFile] = useState<File | null>(null);
  const [newUploadDocType, setNewUploadDocType] = useState<'pro_forma' | 'invoice'>('pro_forma');

  const [submitConfirmPO, setSubmitConfirmPO] = useState<PurchaseOrder | null>(null);
  const [submitConfirmInvoiceFile, setSubmitConfirmInvoiceFile] = useState<File | null>(null);
  const [submitConfirmProFormaFile, setSubmitConfirmProFormaFile] = useState<File | null>(null);
  const [submitConfirmDocType, setSubmitConfirmDocType] = useState<'pro_forma' | 'invoice'>('pro_forma');

  const [recodePO, setRecodePO] = useState<PurchaseOrder | null>(null);
  const [editPO, setEditPO] = useState<PurchaseOrder | null>(null);
  const [editForm, setEditForm] = useState<NewPOForm>(EMPTY_FORM);
  const [editError, setEditError] = useState('');
  const [editLoading, setEditLoading] = useState(false);
  const [editUploadDocType, setEditUploadDocType] = useState<'pro_forma' | 'invoice'>('pro_forma');
  const [editProFormaFile, setEditProFormaFile] = useState<File | null>(null);
  const [editInvoiceFile, setEditInvoiceFile] = useState<File | null>(null);

  function openAttachmentModal(po: PurchaseOrder, preferredType?: 'pro_forma' | 'invoice') {
    setInvoiceModal(po);
    setInvoiceFile(null);
    setConfirmationFile(null);
    setInvoiceError('');
    if (preferredType) {
      setUploadDocType(preferredType);
    } else if (!po.confirmation_attachment_url) {
      setUploadDocType('pro_forma');
    } else {
      setUploadDocType('invoice');
    }
  }

  // Quick Add Production & Supplier modals
  const [showQuickProdModal, setShowQuickProdModal] = useState(false);
  const [quickProdForm, setQuickProdForm] = useState({
    name: '',
    production_company: '',
    production_designer: '',
    production_type: '',
    start_date: '',
    end_date: '',
    contract_type: '' as ContractType | '',
    status: 'pre_production' as ProductionStatus,
  });
  const [quickProdLoading, setQuickProdLoading] = useState(false);
  const [quickProdError, setQuickProdError] = useState('');

  const [showQuickSupplierModal, setShowQuickSupplierModal] = useState(false);
  const [quickSupplierForm, setQuickSupplierForm] = useState({
    supplier_name: '',
    supplier_email: '',
    phone: '',
    street_name: '',
    city: '',
    county: '',
    zip_code: '',
    notes: '',
    product_description: '',
    unit_of_measure: '',
    unit_price: '',
  });
  const [quickSupplierLoading, setQuickSupplierLoading] = useState(false);
  const [quickSupplierError, setQuickSupplierError] = useState('');

  const handleQuickAddProduction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickProdForm.name.trim()) {
      setQuickProdError('Production name is required.');
      return;
    }
    if (!quickProdForm.contract_type) {
      setQuickProdError('Please select a contract type.');
      return;
    }
    if (quickProdForm.start_date && quickProdForm.end_date && new Date(quickProdForm.end_date) < new Date(quickProdForm.start_date)) {
      setQuickProdError('End date cannot be before start date.');
      return;
    }

    setQuickProdLoading(true);
    setQuickProdError('');
    try {
      const newProd = await productionsApi.create({
        name: quickProdForm.name.trim(),
        contract_type: quickProdForm.contract_type as ContractType,
        status: quickProdForm.status,
        start_date: quickProdForm.start_date || null,
        end_date: quickProdForm.end_date || null,
        production_company: quickProdForm.production_company.trim() || null,
        production_designer: quickProdForm.production_designer.trim() || null,
        production_type: quickProdForm.production_type.trim() || null,
      });
      setProductions(prev => [newProd, ...prev]);
      if (editPO) {
        setEditForm(f => ({ ...f, production_id: newProd.id, set_code: '' }));
      } else {
        updateField('production_id', newProd.id);
        updateField('set_code', '');
      }
      loadSetsForProduction(newProd.id);
      setShowQuickProdModal(false);
      setQuickProdForm({
        name: '',
        production_company: '',
        production_designer: '',
        production_type: '',
        start_date: '',
        end_date: '',
        contract_type: '',
        status: 'pre_production',
      });
    } catch (err: unknown) {
      setQuickProdError(err instanceof Error ? err.message : 'Failed to create production');
    } finally {
      setQuickProdLoading(false);
    }
  };

  const handleQuickAddSupplier = async (e: React.FormEvent) => {
    e.preventDefault();
    const sName = quickSupplierForm.supplier_name.trim();
    if (!sName) { setQuickSupplierError('Supplier name is required.'); return; }

    setQuickSupplierLoading(true);
    setQuickSupplierError('');
    try {
      const sEmail = quickSupplierForm.supplier_email.trim();
      const sPhone = quickSupplierForm.phone.trim();
      const sStreet = quickSupplierForm.street_name.trim();
      const sCity = quickSupplierForm.city.trim();
      const sCounty = quickSupplierForm.county.trim();
      const sZip = quickSupplierForm.zip_code.trim();
      const sNotes = quickSupplierForm.notes.trim();
      const productDesc = quickSupplierForm.product_description.trim();
      const uom = quickSupplierForm.unit_of_measure.trim();
      const priceStr = quickSupplierForm.unit_price.trim();

      const newSupplier = await supplierApi.create({
        name: sName,
        email: sEmail || null,
        phone: sPhone || null,
        street_name: sStreet || null,
        city: sCity || null,
        county: sCounty || null,
        zip_code: sZip || null,
        notes: sNotes || null,
      });

      if (productDesc) {
        try {
          await materialsCatalogueApi.create({
            supplier_name: sName,
            product_description: productDesc,
            unit_of_measure: uom || 'Each',
            unit_price: priceStr ? parseFloat(priceStr) : 0,
            notes: null,
          });
        } catch (catErr) {
          console.error('Failed to create catalogue entry:', catErr);
        }
      }

      setSuppliersList(prev => {
        const filtered = prev.filter(s => s.name?.toLowerCase() !== sName.toLowerCase());
        return [...filtered, newSupplier].sort((a, b) => a.name.localeCompare(b.name));
      });
      setSuppliers(prev => {
        if (!prev.includes(sName)) {
          return [...prev, sName].sort((a, b) => a.localeCompare(b));
        }
        return prev;
      });

      if (editPO) {
        setEditForm(f => ({
          ...f,
          supplier_name: sName,
          supplier_email: sEmail || f.supplier_email,
          street_name: sStreet || f.street_name,
          city: sCity || f.city,
          county: sCounty || f.county,
          zip_code: sZip || f.zip_code,
        }));
      } else {
        setNewForm(prev => ({
          ...prev,
          supplier_name: sName,
          supplier_email: sEmail,
          street_name: sStreet,
          city: sCity,
          county: sCounty,
          zip_code: sZip,
        }));
      }

      setShowQuickSupplierModal(false);
      setQuickSupplierForm({
        supplier_name: '',
        supplier_email: '',
        phone: '',
        street_name: '',
        city: '',
        county: '',
        zip_code: '',
        notes: '',
        product_description: '',
        unit_of_measure: '',
        unit_price: '',
      });
    } catch (err: unknown) {
      setQuickSupplierError(err instanceof Error ? err.message : 'Failed to add supplier');
    } finally {
      setQuickSupplierLoading(false);
    }
  };

  const loadSetsForProduction = async (productionId: string) => {
    if (!productionId || setsCache[productionId]) return;
    try {
      const codes = await setCodesApi.list(productionId);
      setSetsCache(c => ({ ...c, [productionId]: codes }));
    } catch { /* non-critical */ }
  };

  const loadSuppliersData = useCallback(async () => {
    try {
      const [names, list] = await Promise.all([
        supplierApi.getNames().catch(() => [] as string[]),
        supplierApi.list().catch(() => [] as Supplier[]),
      ]);
      setSuppliersList(list);
      const allNames = Array.from(new Set([...list.map(s => s.name), ...names])).filter(Boolean).sort((a, b) => a.localeCompare(b));
      setSuppliers(allNames);
    } catch {
      // non-critical
    }
  }, []);

  const getSupplierData = useCallback((name: string) => {
    const trimmed = name?.trim();
    if (!trimmed) return null;
    const norm = trimmed.toLowerCase();

    // 1. Check in suppliersList (from Supplier Database)
    const fromDb = suppliersList.find(s => s.name?.trim().toLowerCase() === norm);

    // 2. Check in existing POs (purchase_orders history)
    const fromPOs = pos.find(p => p.supplier_name?.trim().toLowerCase() === norm && (p.supplier_email || p.street_name || p.city || p.county || p.zip_code));

    const email = fromDb?.email || fromPOs?.supplier_email || '';
    const street_name = fromDb?.street_name || fromPOs?.street_name || '';
    const city = fromDb?.city || fromPOs?.city || '';
    const county = fromDb?.county || fromPOs?.county || '';
    const zip_code = fromDb?.zip_code || fromPOs?.zip_code || '';

    return { email, street_name, city, county, zip_code };
  }, [suppliersList, pos]);

  useEffect(() => {
    loadSuppliersData();
    purchaseOrdersApi.getAccountCodes().then(setAccountCodes).catch(() => { });
    expenditureTypesApi.list().then(setExpenditureTypes).catch(() => { });

    try {
      const savedDraft = localStorage.getItem('poDraftForm');
      const savedStep = localStorage.getItem('poDraftStep');
      if (savedDraft) {
        setNewForm(JSON.parse(savedDraft));
        if (savedStep) setNewStep(Number(savedStep) as 1 | 2 | 3);
      }
    } catch (e) {
      console.error('Failed to parse draft form', e);
    }
  }, [loadSuppliersData]);

  // Refresh suppliers list whenever New PO or Edit PO modal is opened
  useEffect(() => {
    if (showNewModal || !!editPO) {
      loadSuppliersData();
    }
  }, [showNewModal, editPO, loadSuppliersData]);

  // Auto-save draft when newForm or newStep changes
  useEffect(() => {
    if (newForm === EMPTY_FORM && newStep === 1) return;
    localStorage.setItem('poDraftForm', JSON.stringify(newForm));
    localStorage.setItem('poDraftStep', newStep.toString());
  }, [newForm, newStep]);

  const loadData = useCallback(async () => {
    if (!linkReady) return;
    const isCurrent = fence.begin(requestScope);
    if (!isCurrent) return;
    setRequestedScope(requestScope);
    setLoadError('');
    setLoading(true);
    try {
      const params: Record<string, string> = {};
      if (poFilters.production_id) params.production_id = poFilters.production_id;
      if (poFilters.date_from) params.date_from = poFilters.date_from;
      if (poFilters.date_to) params.date_to = poFilters.date_to;
      if (poFilters.net_amount_min) params.net_amount_min = poFilters.net_amount_min;
      if (poFilters.net_amount_max) params.net_amount_max = poFilters.net_amount_max;
      if (poFilters.gross_amount_min) params.amount_min = poFilters.gross_amount_min;
      if (poFilters.gross_amount_max) params.amount_max = poFilters.gross_amount_max;
      if (poFilters.set_code) params.set_code = poFilters.set_code;
      if (poFilters.account_code) params.account_code = poFilters.account_code;
      if (poFilters.paid_from) params.paid_from = poFilters.paid_from;
      if (poFilters.department) params.department = poFilters.department;
      if (poFilters.title) params.title = poFilters.title;
      if (poFilters.supplier_name) params.supplier_name = poFilters.supplier_name;
      if (statusFilter === 'archived') {
        params.archived_only = 'true';
      } else if (!poFilters.production_id) {
        // Completed productions hold thousands of historical POs — only fetched on that sub-tab.
        params.production_scope = poScope;
      }

      const [poList, prodList] = await Promise.all([
        purchaseOrdersApi.list(Object.keys(params).length ? params : undefined),
        productionsApi.list(),
      ]);
      if (!isCurrent()) return;
      if (!rowsMatchProduction(poList, poFilters.production_id)) throw new Error('Purchase order response did not match the selected production. Please retry.');
      setPos(poList);
      setLoadedScope(requestScope);
      setProductions(prodList);
      setLoadError('');
    } catch (err: unknown) {
      if (!isCurrent()) return;
      setLoadedScope(null);
      setPos([]);
      setLoadError(err instanceof Error ? err.message : 'Unable to load purchase orders');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [poFilters, statusFilter, poScope, requestScope, linkReady, fence]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredPos = pos.filter((po) => {
    if (isMD && po.status !== 'approved') return false;
    const matchStatus =
      statusFilter === 'all' ? true :
        statusFilter === 'archived' ? Boolean(po.is_archived) :
          statusFilter === 'pending' ? pendingPurchaseOrder(po.status) :
            po.status === statusFilter;
    const q = search.toLowerCase();
    const prodName = (po.prod_name || productions.find(p => p.id === po.production_id)?.name || '').toLowerCase();
    const matchSearch =
      !q ||
      [
        po.po_number,
        po.supplier_name,
        po.title,
        po.description,
        po.notes,
        prodName,
        po.set_code,
        po.account_code,
        po.department,
        po.supplier_email,
        (po as unknown as Record<string, unknown>).supplier_code as string | undefined,
        po.street_name,
        po.city,
        po.zip_code,
        po.county,
        po.paid_from,
        po.status,
        po.gross_amount,
        po.net_amount,
        po.vat,
        po.date_of_po,
      ].some(v => v != null && String(v).toLowerCase().includes(q));
    const hasAttachment = Boolean(po.confirmation_attachment_url || po.invoice_attachment_url || po.document_count);
    const matchAttachment =
      !poFilters.attachment_status ? true :
      poFilters.attachment_status === 'has_attachment' ? hasAttachment :
      !hasAttachment;
    return matchStatus && matchSearch && matchAttachment;
  });

  const sortedPos = useMemo(() => {
    if (!sort.key || !sort.dir) {
      return [...filteredPos].sort((a, b) => {
        const aDate = new Date(a.created_at || a.date_of_po || 0).getTime();
        const bDate = new Date(b.created_at || b.date_of_po || 0).getTime();
        if (bDate !== aDate) return bDate - aDate;
        const aNum = parseInt(a.po_number?.replace(/\D/g, '') || '0', 10);
        const bNum = parseInt(b.po_number?.replace(/\D/g, '') || '0', 10);
        if (bNum !== aNum) return bNum - aNum;
        return (b.po_number || '').localeCompare(a.po_number || '');
      });
    }
    return [...filteredPos].sort((a, b) => {
      let aVal = a[sort.key as keyof PurchaseOrder] ?? '';
      let bVal = b[sort.key as keyof PurchaseOrder] ?? '';
      if (typeof aVal === 'string') aVal = aVal.toLowerCase();
      if (typeof bVal === 'string') bVal = bVal.toLowerCase();
      
      if (aVal < bVal) return sort.dir === 'asc' ? -1 : 1;
      if (aVal > bVal) return sort.dir === 'asc' ? 1 : -1;
      return 0;
    });
  }, [filteredPos, sort]);

  const selectedPos = useMemo(() => sortedPos.filter(p => selectedPoIds.has(p.id)), [sortedPos, selectedPoIds]);
  const selectedInvoiceCount = selectedPos.filter(p => p.invoice_attachment_url).length;
  const allPosSelected = sortedPos.length > 0 && selectedPos.length === sortedPos.length;

  function togglePoSelection(id: string) {
    setSelectedPoIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  async function handleBulkDownload(kind: 'invoices-zip' | 'final-backup') {
    if (!selectedPos.length) return;
    setBulkLoading(kind);
    setActionError(null);
    try {
      const date = new Date().toISOString().slice(0, 10);
      const filename = kind === 'invoices-zip' ? `PO_Invoices_${date}.zip` : `PO_Final_Backup_${date}.pdf`;
      await purchaseOrdersApi.bulkDownload(kind, selectedPos.map(p => p.id), filename);
    } catch (err: unknown) {
      setActionError({ id: '', msg: err instanceof Error ? err.message : 'Download failed' });
    } finally {
      setBulkLoading(null);
    }
  }

  const totalPages = Math.max(1, Math.ceil(sortedPos.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagePos = sortedPos.slice((safePage - 1) * pageSize, safePage * pageSize);

  const totalPOs = pos.length;
  const approvedSpend = pos
    .filter((p) => p.status === 'approved')
    .reduce((s, p) => s + parseFloat(p.gross_amount || '0'), 0);
  const awaitingAction = pos.filter(
    (p) => p.status === 'submitted' || p.status === 'invoice_received',
  ).length;
  const totalCommitted = pos.filter((p) => p.status !== 'voided').reduce((s, p) => s + parseFloat(p.gross_amount || '0'), 0);

  const accountingSuppliersSummary = useMemo(() => {
    const map = new Map<string, { name: string; poCount: number; gross: number }>();
    pos.forEach((p) => {
      if (p.status === 'voided') return;
      const name = p.supplier_name?.trim();
      if (!name) return;
      const existing = map.get(name) || { name, poCount: 0, gross: 0 };
      existing.poCount += 1;
      existing.gross += parseFloat(p.gross_amount || '0');
      map.set(name, existing);
    });

    suppliersList.forEach((s) => {
      const name = s.name?.trim();
      if (name && !map.has(name)) {
        map.set(name, { name, poCount: 0, gross: 0 });
      }
    });

    return Array.from(map.values()).sort((a, b) => b.gross - a.gross || a.name.localeCompare(b.name));
  }, [pos, suppliersList]);

  const filteredAccountingSuppliers = useMemo(() => {
    const q = accountingSupplierSearch.trim().toLowerCase();
    if (!q) return accountingSuppliersSummary;
    return accountingSuppliersSummary.filter((s) => s.name.toLowerCase().includes(q));
  }, [accountingSuppliersSummary, accountingSupplierSearch]);

  const accountingSupplierSpendData = useMemo(() => {
    const target = accountingSelectedSupplier.trim().toLowerCase();
    const relevant = (target
      ? pos.filter((p) => p.supplier_name && p.supplier_name.trim().toLowerCase() === target)
      : pos).filter((p) => p.status !== 'voided');

    const totalGross = relevant.reduce((sum, p) => sum + parseFloat(p.gross_amount || '0'), 0);
    const totalNet = relevant.reduce((sum, p) => sum + parseFloat(p.net_amount || '0'), 0);
    const totalVAT = relevant.reduce((sum, p) => sum + parseFloat(p.vat || '0'), 0);
    const count = relevant.length;

    return {
      totalGross,
      totalNet,
      totalVAT,
      count,
      isFiltered: Boolean(target),
      supplierName: accountingSelectedSupplier,
    };
  }, [pos, accountingSelectedSupplier]);

  async function handleAction(id: string, key: string, fn: () => Promise<void>, setError: (e: string) => void) {
    setActionLoading(`${id}:${key}`);
    setError('');
    try {
      await fn();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setActionLoading(null);
    }
  }

  async function handleSubmit(id: string) {
    setActionLoading(id + ':submit');
    setActionError(null);
    try {
      await purchaseOrdersApi.submit(id);
      await loadData();
    } catch (err: unknown) {
      setActionError({ id, msg: err instanceof Error ? err.message : 'Submit failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleApprove(id: string) {
    setActionLoading(id + ':approve');
    setActionError(null);
    try {
      await purchaseOrdersApi.approve(id);
      await loadData();
    } catch (err: unknown) {
      setActionError({ id, msg: err instanceof Error ? err.message : 'Approval failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleSendToSupplier(po: PurchaseOrder) {
    if (!confirm(`Send ${po.po_number} to ${po.supplier_email || 'the supplier email on file'}?\n\nThe PO PDF will be emailed to the supplier now.`)) return;
    setActionLoading(po.id + ':send');
    setActionError(null);
    try {
      const { message } = await purchaseOrdersApi.sendToSupplier(po.id);
      alert(message);
    } catch (err: unknown) {
      setActionError({ id: po.id, msg: err instanceof Error ? err.message : 'Send to supplier failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRevertToDraft(po: PurchaseOrder) {
    if (!confirm(`Revert ${po.po_number} to Draft?\n\nIts cost will be removed from the Cost Report until it is approved again.`)) return;
    setActionLoading(po.id + ':revert');
    setActionError(null);
    try {
      await purchaseOrdersApi.revertToDraft(po.id);
      await loadData();
    } catch (err: unknown) {
      setActionError({ id: po.id, msg: err instanceof Error ? err.message : 'Revert failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleUnvoid(po: PurchaseOrder) {
    if (!confirm(`Un-void ${po.po_number}? It will be restored to Draft.`)) return;
    setActionLoading(po.id + ':unvoid');
    setActionError(null);
    try {
      await purchaseOrdersApi.unvoid(po.id);
      await loadData();
    } catch (err: unknown) {
      setActionError({ id: po.id, msg: err instanceof Error ? err.message : 'Un-void failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleVoidConfirm() {
    if (!voidTarget) return;
    setVoidLoading(true);
    setVoidError('');
    try {
      await purchaseOrdersApi.void(voidTarget.id, voidReason.trim());
      setVoidTarget(null);
      await loadData();
    } catch (err: unknown) {
      setVoidError(err instanceof Error ? err.message : 'Void failed');
    } finally {
      setVoidLoading(false);
    }
  }

  async function openHistory(po: PurchaseOrder) {
    setHistoryPO(po);
    setHistoryRows([]);
    setHistoryError('');
    setHistoryLoading(true);
    try {
      setHistoryRows(await purchaseOrdersApi.history(po.id));
    } catch (err: unknown) {
      setHistoryError(err instanceof Error ? err.message : 'Unable to load history');
    } finally {
      setHistoryLoading(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm('Archive this purchase order? It will be archived and hidden from active lists, while preserving all financial and audit records.')) return;
    setActionLoading(id + ':delete');
    setActionError(null);
    try {
      await purchaseOrdersApi.delete(id);
      await loadData();
    } catch (err: unknown) {
      setActionError({ id, msg: err instanceof Error ? err.message : 'Archive failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handleRestore(id: string) {
    setActionLoading(id + ':restore');
    setActionError(null);
    try {
      await purchaseOrdersApi.restore(id);
      await loadData();
    } catch (err: unknown) {
      setActionError({ id, msg: err instanceof Error ? err.message : 'Restore failed' });
    } finally {
      setActionLoading(null);
    }
  }

  async function handlePermanentDelete() {
    if (!permanentDeletePO) return;
    setPermanentDeletingPO(true);
    try {
      await purchaseOrdersApi.delete(permanentDeletePO.id, true);
      setPermanentDeletePO(null);
      await loadData();
    } catch (err: unknown) {
      alert(err instanceof Error ? err.message : 'Permanent delete failed');
    } finally {
      setPermanentDeletingPO(false);
    }
  }

  function openEdit(po: PurchaseOrder) {
    setEditPO(po);
    loadSetsForProduction(po.production_id);
    const isStandardDept = po.department && DEPARTMENTS.includes(po.department);
    setEditForm({
      title: po.title ?? '',
      supplier_name: po.supplier_name,
      supplier_id: po.supplier_id ?? '',
      supplier_email: po.supplier_email ?? '',
      street_name: (po as unknown as Record<string, string>).street_name ?? '',
      zip_code: (po as unknown as Record<string, string>).zip_code ?? '',
      city: (po as unknown as Record<string, string>).city ?? '',
      county: (po as unknown as Record<string, string>).county ?? '',
      date_of_po: po.date_of_po?.split('T')[0] ?? '',
      production_id: po.production_id,
      set_code: po.set_code ?? '',
      account_code: po.account_code ?? '',
      description: po.description ?? '',
      department: isStandardDept ? po.department! : (po.department ? 'Other' : ''),
      custom_department: isStandardDept ? '' : (po.department ?? ''),
      net_amount: po.net_amount,
      vat: po.vat,
      gross_amount: po.gross_amount,
      paid_from: po.paid_from,
    });
    setEditError('');
    setEditProFormaFile(null);
    setEditInvoiceFile(null);
    setEditUploadDocType(!po.confirmation_attachment_url ? 'pro_forma' : 'invoice');
  }

  async function handleSaveEdit() {
    if (!editPO) return;
    setEditError('');
    if (!editForm.title.trim()) { setEditError('Title is required.'); return; }
    if (!editForm.supplier_name.trim()) { setEditError('Supplier name is required.'); return; }
    if (!editForm.production_id) { setEditError('Production is required.'); return; }
    if (editForm.department === 'Other' && !editForm.custom_department.trim()) { setEditError('Please enter a custom department.'); return; }
    if (!editForm.net_amount) { setEditError('Net amount is required.'); return; }
    if (!editForm.gross_amount) { setEditError('Gross amount is required.'); return; }
    setEditLoading(true);
    try {
      await purchaseOrdersApi.update(editPO.id, {
        title: editForm.title,
        supplier_id: editForm.supplier_id || null,
        supplier_name: editForm.supplier_name,
        supplier_email: editForm.supplier_email || null,
        street_name: editForm.street_name || null,
        zip_code: editForm.zip_code || null,
        city: editForm.city || null,
        county: editForm.county || null,
        date_of_po: editForm.date_of_po,
        production_id: editForm.production_id,
        set_code: editForm.set_code || null,
        account_code: editForm.account_code || null,
        description: editForm.description || null,
        department: editForm.department === 'Other' ? editForm.custom_department : (editForm.department || null),
        net_amount: editForm.net_amount,
        vat: editForm.vat || '0',
        gross_amount: editForm.gross_amount,
        paid_from: editForm.paid_from,
      });
      if (editProFormaFile) {
        const fd = new FormData();
        fd.append('confirmation', editProFormaFile);
        await purchaseOrdersApi.attachConfirmation(editPO.id, fd);
        setEditProFormaFile(null);
      }
      if (editInvoiceFile) {
        const fd = new FormData();
        fd.append('invoice', editInvoiceFile);
        await purchaseOrdersApi.attachInvoice(editPO.id, fd);
        setEditInvoiceFile(null);
      }
      setEditPO(null);
      await loadData();
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : 'Failed to update PO.');
      // Details may already be saved even if an attachment failed — keep the table in sync
      loadData();
    } finally {
      setEditLoading(false);
    }
  }

  function handleCopyPO(po: PurchaseOrder) {
    setNewForm({
      ...EMPTY_FORM,
      title: po.title ?? '',
      supplier_name: po.supplier_name,
      supplier_email: po.supplier_email ?? '',
      street_name: (po as unknown as Record<string, string>).street_name ?? '',
      zip_code: (po as unknown as Record<string, string>).zip_code ?? '',
      city: (po as unknown as Record<string, string>).city ?? '',
      county: (po as unknown as Record<string, string>).county ?? '',
      production_id: po.production_id,
      set_code: po.set_code ?? '',
      account_code: po.account_code ?? '',
      description: po.description ?? '',
      net_amount: po.net_amount,
      vat: po.vat,
      gross_amount: po.gross_amount,
      paid_from: po.paid_from,
    });
    setNewStep(1);
    setShowNewModal(true);
  }

  async function handleCreatePO() {
    setFormError('');
    if (!newForm.title.trim()) { setFormError('Title is required.'); return; }
    if (!newForm.supplier_name.trim()) { setFormError('Supplier name is required.'); return; }
    if (!newForm.production_id) { setFormError('Production is required.'); return; }
    if (newForm.department === 'Other' && !newForm.custom_department.trim()) { setFormError('Please enter a custom department.'); return; }
    if (!newForm.net_amount) { setFormError('Net amount is required.'); return; }
    if (!newForm.gross_amount) { setFormError('Gross amount is required.'); return; }
    setFormLoading(true);
    try {
      const created = await purchaseOrdersApi.create({
        title: newForm.title,
        supplier_id: newForm.supplier_id || null,
        supplier_name: newForm.supplier_name,
        supplier_email: newForm.supplier_email || null,
        street_name: newForm.street_name || null,
        zip_code: newForm.zip_code || null,
        city: newForm.city || null,
        county: newForm.county || null,
        date_of_po: newForm.date_of_po,
        production_id: newForm.production_id,
        set_code: newForm.set_code || null,
        account_code: newForm.account_code || null,
        description: newForm.description || null,
        department: newForm.department === 'Other' ? newForm.custom_department : (newForm.department || null),
        net_amount: newForm.net_amount,
        vat: newForm.vat || '0',
        gross_amount: newForm.gross_amount,
        paid_from: newForm.paid_from,
      });

      const failedAttachments: string[] = [];
      if (newConfirmationFile) {
        try {
          const formData = new FormData();
          formData.append('confirmation', newConfirmationFile);
          await purchaseOrdersApi.attachConfirmation(created.purchase_order.id, formData);
        } catch (e) {
          console.error('Failed to attach pro forma during creation', e);
          failedAttachments.push('Pro Forma');
        }
      }

      if (newInvoiceFile) {
        try {
          const formData = new FormData();
          formData.append('invoice', newInvoiceFile);
          await purchaseOrdersApi.attachInvoice(created.purchase_order.id, formData);
        } catch (e) {
          console.error('Failed to attach invoice during creation', e);
          failedAttachments.push('Actual Invoice / Receipt');
        }
      }

      localStorage.removeItem('poDraftForm');
      localStorage.removeItem('poDraftStep');
      setShowNewModal(false);
      setNewForm(EMPTY_FORM);
      setNewConfirmationFile(null);
      setNewInvoiceFile(null);
      await loadData();
      if (failedAttachments.length) {
        setActionError({
          id: created.purchase_order.id,
          msg: `${created.purchase_order.po_number} was created, but the ${failedAttachments.join(' and ')} failed to upload. Use Actions → Attach to try again.`,
        });
      }
    } catch (err: unknown) {
      setFormError(err instanceof Error ? err.message : 'Failed to create PO.');
    } finally {
      setFormLoading(false);
    }
  }

  const [copiedText, setCopiedText] = useState(false);

  const downloadTemplate = async () => {
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
      const res = await fetch('/api/purchase-orders/import/template', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) throw new Error('Failed to download template');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'purchase_orders_import_template.csv';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(err.message || 'Download failed');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importFile) return;
    setImportLoading(true);
    setImportError(null);
    setImportResult(null);

    const formData = new FormData();
    formData.append('csv', importFile);

    try {
      const res = await purchaseOrdersApi.import(formData);
      setImportResult(res);
      if (res.imported_count > 0) {
        await loadData();
      }
    } catch (err: any) {
      setImportError(err.message || 'Import failed. Please make sure the file format is correct.');
    } finally {
      setImportLoading(false);
    }
  };

  const handleCopySkipped = () => {
    if (!importResult || importResult.errors.length === 0) return;
    const headerLine = CSV_HEADERS.join(',');
    const skippedLines = importResult.errors.map(err => {
      return CSV_HEADERS.map(col => {
        const val = err.data[col] ?? '';
        return val.includes(',') || val.includes('"') ? `"${val.replace(/"/g, '""')}"` : val;
      }).join(',');
    }).join('\r\n');

    const clipboardContent = `${headerLine}\r\n${skippedLines}`;
    navigator.clipboard.writeText(clipboardContent);
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  async function handleAttachInvoice() {
    if (!invoiceModal || (!invoiceFile && !confirmationFile)) return;
    setInvoiceError('');
    for (const f of [confirmationFile, invoiceFile]) {
      if (f && f.size > MAX_FILE_BYTES) {
        setInvoiceError(`File "${f.name}" is too large. Maximum size is ${MAX_FILE_MB}MB. Your file is ${(f.size / 1024 / 1024).toFixed(1)}MB.`);
        return;
      }
    }
    setInvoiceLoading(true);
    // Upload sequentially and clear each queued file as soon as it lands, so a failure on the
    // second upload never causes the first one to be re-uploaded on retry.
    let current: PurchaseOrder = invoiceModal;
    try {
      if (confirmationFile) {
        const fd = new FormData();
        fd.append('confirmation', confirmationFile);
        const res = await purchaseOrdersApi.attachConfirmation(current.id, fd);
        current = { ...current, ...res.purchase_order };
        setConfirmationFile(null);
        setInvoiceModal(current);
      }
      if (invoiceFile) {
        const fd = new FormData();
        fd.append('invoice', invoiceFile);
        const res = await purchaseOrdersApi.attachInvoice(current.id, fd);
        current = { ...current, ...res.purchase_order };
        setInvoiceFile(null);
        setInvoiceModal(current);
      }
      if (!current.confirmation_attachment_url) {
        setUploadDocType('pro_forma');
      } else if (!current.invoice_attachment_url) {
        setUploadDocType('invoice');
      }
    } catch (err: unknown) {
      setInvoiceError(err instanceof Error ? err.message : 'Upload failed.');
    } finally {
      setInvoiceLoading(false);
      await loadData();
    }
  }

  function updateField(field: keyof NewPOForm, value: string) {
    setNewForm((f) => {
      const updated = { ...f, [field]: value };
      if (field === 'supplier_name') {
        const selectedSupplier = suppliersList.find(s => s.name.toLowerCase() === value.trim().toLowerCase());
        updated.supplier_id = selectedSupplier?.id || '';
        if (!value) {
          updated.supplier_email = '';
          updated.street_name = '';
          updated.city = '';
          updated.county = '';
          updated.zip_code = '';
        } else {
          const data = getSupplierData(value);
          if (data) {
            if (data.email) updated.supplier_email = data.email;
            else if (f.supplier_name) updated.supplier_email = '';

            if (data.street_name) updated.street_name = data.street_name;
            else if (f.supplier_name) updated.street_name = '';

            if (data.city) updated.city = data.city;
            else if (f.supplier_name) updated.city = '';

            if (data.county) updated.county = data.county;
            else if (f.supplier_name) updated.county = '';

            if (data.zip_code) updated.zip_code = data.zip_code;
            else if (f.supplier_name) updated.zip_code = '';
          }
        }
      } else if (field === 'net_amount') {
        const net = parseFloat(value) || 0;
        updated.vat = (net * 0.20).toFixed(2);
        updated.gross_amount = (net * 1.20).toFixed(2);
      } else if (field === 'vat') {
        const net = parseFloat(f.net_amount) || 0;
        const vat = parseFloat(value) || 0;
        updated.gross_amount = (net + vat).toFixed(2);
      }
      return updated;
    });
  }

  return (
    <>
      <TopBar title="Purchase Orders" subtitle="Raise, track and approve supplier purchase orders" />
      <main className="flex-1 px-4 py-3 md:px-5 md:py-3.5 space-y-2.5">

        {/* Stats Row */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {loading
            ? Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="bg-white rounded-xl border border-slate-200 px-5 py-4 shadow-sm animate-pulse">
                <div className="h-3 bg-slate-200 rounded w-24 mb-2" />
                <div className="h-7 bg-slate-200 rounded w-20 mb-1" />
                <div className="h-2.5 bg-slate-200 rounded w-16" />
              </div>
            ))
            : [
              { label: 'Total POs', value: loadError ? '—' : String(totalPOs), sub: 'all statuses in selected scope' },
              { label: 'Approved Spend', value: loadError ? '—' : fmt(approvedSpend), sub: 'inc. VAT' },
              { label: 'Awaiting Action', value: loadError ? '—' : String(awaitingAction), sub: 'submitted or invoice received' },
              { label: 'Total Committed', value: loadError ? '—' : fmt(totalCommitted), sub: 'all statuses in selected scope' },
            ].map((s) => (
              <div key={s.label} className="bg-white rounded-lg border border-slate-200 px-4 py-2.5 shadow-2xs">
                <p className="text-slate-500 text-xs font-normal">{s.label}</p>
                <p className="text-slate-800 text-lg font-normal mt-0.5">{s.value}</p>
                <p className="text-slate-400 text-xs mt-0.5 font-normal">{s.sub}</p>
              </div>
            ))}
        </div>

        {/* Table Card */}
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">

          {/* Toolbar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between px-5 py-4 border-b border-slate-100 gap-3">
            <div className="flex items-center gap-2 flex-wrap">
              {/* Status tabs */}
              <div className="flex items-center gap-1 bg-slate-100 rounded-lg p-1 flex-wrap">
                {STATUS_TABS.filter(tab =>
                  !isMD &&
                  (tab.value !== 'pending' || isAccountant)
                ).map((tab) => (
                  <button
                    key={tab.value}
                    onClick={() => { setStatusFilter(tab.value); setPage(1); }}
                    className={`text-xs px-3 py-1.5 rounded-md font-medium transition-colors ${statusFilter === tab.value
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-500 hover:text-slate-700'
                      }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
              {/* Search */}
              <div className="flex items-center gap-2 bg-slate-100 rounded-lg px-3 py-2 w-full sm:w-56">
                <Search size={14} className="text-slate-400 flex-shrink-0" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                  placeholder="Search everything (PO, supplier, production, notes)..."
                  className="bg-transparent text-sm text-slate-700 placeholder-slate-400 outline-none w-full"
                />
                {search && (
                  <button onClick={() => setSearch('')} className="text-slate-400 hover:text-slate-600">
                    <X size={13} />
                  </button>
                )}
              </div>
              {/* Set Filter Dropdown */}
              <div className="relative w-full sm:w-40 flex-shrink-0">
                <select
                  value={poFilters.set_code}
                  onChange={(e) => { setPoFilters(f => ({ ...f, set_code: e.target.value })); setPage(1); }}
                  className="w-full bg-slate-100 text-slate-700 text-sm rounded-lg pl-3 pr-8 py-2 outline-none appearance-none border border-transparent focus:border-slate-300 transition-colors"
                >
                  <option value="">All Sets</option>
                  {Array.from(new Set(pos.map(po => po.set_code).filter((c): c is string => Boolean(c)))).sort().map(set_code => (
                    <option key={set_code} value={set_code}>{set_code}</option>
                  ))}
                </select>
                <ChevronDown size={14} className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
              </div>
              {/* Filter toggle — hidden for MD (view-only approved) */}
              {!isMD && (
                <button
                  onClick={() => setShowFilters(v => !v)}
                  className={`flex items-center gap-1.5 text-xs px-3 py-2 rounded-lg border transition-colors font-medium ${showFilters || activeFilterCount > 0
                      ? 'bg-blue-50 border-blue-300 text-blue-700'
                      : 'bg-slate-100 border-slate-200 text-slate-500 hover:text-slate-700'
                    }`}
                >
                  <SlidersHorizontal size={13} />
                  Filters
                  {activeFilterCount > 0 && (
                    <span className="ml-0.5 bg-blue-600 text-white rounded-full px-1.5 py-0.5 text-xs font-bold leading-none">
                      {activeFilterCount}
                    </span>
                  )}
                </button>
              )}
              {/* Production scope: current vs completed (historical) */}
              {statusFilter !== 'archived' && !poFilters.production_id && (
                <div className="flex items-center bg-slate-200/50 rounded-lg p-1">
                  {([['current', 'Current Productions'], ['completed', 'Completed Productions']] as const).map(([value, label]) => (
                    <button
                      key={value}
                      onClick={() => { setPoScope(value); setPage(1); }}
                      className={`text-xs px-3 py-1.5 rounded-md font-medium transition-colors ${poScope === value ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'}`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {/* View Toggle */}
              <div className="flex items-center bg-slate-200/50 rounded-lg p-1 ml-auto">
                <button
                  onClick={() => setViewMode('purchasing')}
                  className={`text-xs px-3 py-1.5 rounded-md font-medium transition-colors ${viewMode === 'purchasing' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'
                    }`}
                >
                  Purchasing
                </button>
                <button
                  onClick={() => setViewMode('accounting')}
                  className={`text-xs px-3 py-1.5 rounded-md font-medium transition-colors ${viewMode === 'accounting' ? 'bg-white shadow-sm text-slate-900' : 'text-slate-500 hover:text-slate-700'
                    }`}
                >
                  Accounting
                </button>
              </div>
            </div>
            {isCoordinator && (
              <div className="flex gap-2">
                <button
                  onClick={() => { setShowImportModal(true); setImportFile(null); setImportError(null); setImportResult(null); }}
                  className="flex items-center justify-center gap-2 bg-slate-100 text-slate-600 border border-slate-200 text-sm rounded-lg px-4 py-2 hover:bg-white transition-colors font-medium whitespace-nowrap"
                >
                  <Upload size={14} />
                  Import CSV
                </button>
                {localStorage.getItem('poDraftForm') && (
                  <button
                    onClick={() => {
                      localStorage.removeItem('poDraftForm');
                      localStorage.removeItem('poDraftStep');
                      setNewForm(EMPTY_FORM);
                      setNewStep(1);
                      setFormError('');
                      setShowNewModal(true);
                    }}
                    className="flex items-center justify-center gap-2 bg-white text-slate-600 border border-slate-200 text-sm rounded-lg px-4 py-2 hover:bg-slate-50 transition-colors font-medium whitespace-nowrap"
                  >
                    <Plus size={14} />
                    New Clean Draft
                  </button>
                )}
                <button
                  onClick={() => {
                    const savedDraft = localStorage.getItem('poDraftForm');
                    if (savedDraft) {
                      try {
                        setNewForm(JSON.parse(savedDraft));
                        const savedStep = localStorage.getItem('poDraftStep');
                        if (savedStep) setNewStep(Number(savedStep) as 1 | 2 | 3);
                      } catch { }
                    } else {
                      setNewForm(EMPTY_FORM);
                      setNewStep(1);
                    }
                    setFormError('');
                    setShowNewModal(true);
                  }}
                  className="flex items-center justify-center gap-2 bg-blue-600 text-white text-sm rounded-lg px-4 py-2 hover:bg-blue-700 transition-colors font-medium whitespace-nowrap"
                >
                  <Plus size={14} />
                  {localStorage.getItem('poDraftForm') ? 'Continue Draft PO' : 'New PO'}
                </button>
              </div>
            )}
          </div>

          {/* Advanced Filter Panel */}
          {showFilters && (
            <div className="px-5 py-4 border-b border-slate-100 bg-slate-50/60 space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                {/* Production */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Production</label>
                  <select
                    value={poFilters.production_id}
                    onChange={e => { setPoFilters(f => ({ ...f, production_id: e.target.value })); setPage(1); }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  >
                    <option value="">All productions</option>
                    {productions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select>
                </div>
                {/* Date From */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Date From</label>
                  <input
                    type="date"
                    value={poFilters.date_from}
                    onChange={e => { setPoFilters(f => ({ ...f, date_from: e.target.value })); setPage(1); }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Date To */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Date To</label>
                  <input
                    type="date"
                    value={poFilters.date_to}
                    onChange={e => { setPoFilters(f => ({ ...f, date_to: e.target.value })); setPage(1); }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Set Code */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Set Code</label>
                  <input
                    type="text"
                    value={poFilters.set_code}
                    onChange={e => { setPoFilters(f => ({ ...f, set_code: e.target.value })); setPage(1); }}
                    placeholder="e.g. S003"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Title */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Title</label>
                  <input
                    type="text"
                    value={poFilters.title}
                    onChange={e => { setPoFilters(f => ({ ...f, title: e.target.value })); setPage(1); }}
                    placeholder="e.g. Wood supplies"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Supplier Name */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Supplier</label>
                  <input
                    type="text"
                    value={poFilters.supplier_name}
                    onChange={e => { setPoFilters(f => ({ ...f, supplier_name: e.target.value })); setPage(1); }}
                    placeholder="e.g. Acme Corp"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Account Code */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Expenditure Type</label>
                  <input
                    type="text"
                    list="account-codes-list"
                    value={poFilters.account_code}
                    onChange={e => { setPoFilters(f => ({ ...f, account_code: e.target.value })); setPage(1); }}
                    placeholder="e.g. MAT-001"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                  <datalist id="account-codes-list">
                    {accountCodes.map(code => <option key={code} value={code} />)}
                  </datalist>
                </div>
                {/* Payment Method */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Payment Method</label>
                  <select
                    value={poFilters.paid_from}
                    onChange={e => { setPoFilters(f => ({ ...f, paid_from: e.target.value })); setPage(1); }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  >
                    <option value="">All methods</option>
                    <option value="supplier_account">Supplier Account</option>
                    <option value="arbuthnot_current_account">Arbuthnot Current</option>
                    <option value="charge_card">Charge Card</option>
                    <option value="pleo_charge_card">Pleo Charge Card</option>
                  </select>
                </div>
                {/* Department */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Department</label>
                  <select
                    value={poFilters.department}
                    onChange={e => { setPoFilters(f => ({ ...f, department: e.target.value })); setPage(1); }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  >
                    <option value="">All departments</option>
                    {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
                    <option value="Other">Other / Custom</option>
                  </select>
                </div>
                {/* Net Amount Min */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Net £ Min</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={poFilters.net_amount_min}
                    onChange={e => { setPoFilters(f => ({ ...f, net_amount_min: e.target.value })); setPage(1); }}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Net Amount Max */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Net £ Max</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={poFilters.net_amount_max}
                    onChange={e => { setPoFilters(f => ({ ...f, net_amount_max: e.target.value })); setPage(1); }}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Gross Amount Min */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Gross £ Min</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={poFilters.gross_amount_min}
                    onChange={e => { setPoFilters(f => ({ ...f, gross_amount_min: e.target.value })); setPage(1); }}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
                {/* Attachment Status */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Attachment</label>
                  <select
                    value={poFilters.attachment_status}
                    onChange={e => { setPoFilters(f => ({ ...f, attachment_status: e.target.value })); setPage(1); }}
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  >
                    <option value="">All POs</option>
                    <option value="has_attachment">With Attachment</option>
                    <option value="no_attachment">Missing Attachment</option>
                  </select>
                </div>
                {/* Gross Amount Max */}
                <div>
                  <label className="block text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Gross £ Max</label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={poFilters.gross_amount_max}
                    onChange={e => { setPoFilters(f => ({ ...f, gross_amount_max: e.target.value })); setPage(1); }}
                    placeholder="0.00"
                    className="w-full text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white text-slate-800 outline-none focus:ring-1 focus:ring-blue-400"
                  />
                </div>
              </div>
              {activeFilterCount > 0 && (
                <button
                  onClick={() => {
                    setPoFilters({ production_id: '', date_from: '', date_to: '', net_amount_min: '', net_amount_max: '', gross_amount_min: '', gross_amount_max: '', set_code: '', account_code: '', paid_from: '', department: '', title: '', supplier_name: '', attachment_status: '' });
                    setPage(1);
                  }}
                  className="flex items-center gap-1.5 text-xs text-red-500 hover:text-red-700 font-medium transition-colors"
                >
                  <X size={12} /> Clear all filters
                </button>
              )}
            </div>
          )}

          {/* Action error banner */}
          {actionError && (
            <div className="mx-5 mt-3 flex items-center justify-between gap-2 text-red-700 text-xs bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              <span><AlertCircle size={13} className="inline mr-1" />{actionError.msg}</span>
              <button onClick={() => setActionError(null)} className="text-red-400 hover:text-red-600"><X size={13} /></button>
            </div>
          )}

          {/* Bulk actions for ticked POs */}
          {!isGuest && selectedPos.length > 0 && (
            <div className="mx-5 mt-3 flex flex-wrap items-center gap-2 text-xs bg-blue-50 border border-blue-200 rounded-lg px-3 py-2">
              <span className="text-blue-800 font-medium mr-1">{selectedPos.length} selected</span>
              <button
                type="button"
                disabled={!!bulkLoading || selectedInvoiceCount === 0}
                onClick={() => handleBulkDownload('invoices-zip')}
                title={selectedInvoiceCount === 0 ? 'None of the selected POs have an actual invoice / receipt attached' : undefined}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 font-medium transition-colors disabled:opacity-50"
              >
                {bulkLoading === 'invoices-zip' ? <Loader2 size={13} className="animate-spin" /> : <Download size={13} />}
                Download Actual Invoices / Receipts ({selectedInvoiceCount})
              </button>
              <button
                type="button"
                disabled={!!bulkLoading}
                onClick={() => handleBulkDownload('final-backup')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-blue-600 text-white hover:bg-blue-700 font-medium transition-colors disabled:opacity-50"
              >
                {bulkLoading === 'final-backup' ? <Loader2 size={13} className="animate-spin" /> : <FileText size={13} />}
                Final Back Up (PDF)
              </button>
              <button
                type="button"
                onClick={() => setSelectedPoIds(new Set())}
                className="ml-auto text-slate-500 hover:text-slate-700 font-medium"
              >
                Clear selection
              </button>
            </div>
          )}

          {/* Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-sm min-w-[900px]">
              <thead>
                <tr className="bg-slate-50 text-left">
                  {!isGuest && (
                    <th className="w-10 px-3 py-2.5 sticky left-0 bg-slate-50 z-10">
                      <input
                        type="checkbox"
                        checked={allPosSelected}
                        onChange={() => setSelectedPoIds(allPosSelected ? new Set() : new Set(sortedPos.map(p => p.id)))}
                        aria-label="Select all purchase orders"
                        title="Select all (matching current tab, search and filters)"
                        className="rounded border-slate-300 cursor-pointer"
                      />
                    </th>
                  )}
                  <ColumnHeader label="PO Number" sortKey="po_number" sort={sort} onSort={setSort} className={`sticky ${isGuest ? 'left-0' : 'left-10'} bg-slate-50 z-10`} />
                  <ColumnHeader label="Date" sortKey="date_of_po" sort={sort} onSort={setSort} filterType="date" filterValue={poFilters.date_from} onFilterChange={(val) => { setPoFilters(f => ({ ...f, date_from: val, date_to: val })); setPage(1); }} />
                  {/* FB-04 (Ben item 2): Supplier gets its own sortable column in both views */}
                  <ColumnHeader label="Supplier" sortKey="supplier_name" sort={sort} onSort={setSort} />
                  {viewMode === 'purchasing' ? (
                    <>
                      <ColumnHeader label="Production" sortKey="prod_name" sort={sort} onSort={setSort} filterType="select" filterOptions={productions.map(p => ({ label: p.name, value: p.id }))} filterValue={poFilters.production_id} onFilterChange={(val) => { setPoFilters(f => ({ ...f, production_id: val, set_code: '' })); setPage(1); }} />
                      <ColumnHeader label="Details" sortKey="title" sort={sort} onSort={setSort} />
                      <ColumnHeader label="Amount" sortKey="gross_amount" sort={sort} onSort={setSort} className="text-right" />
                      <th className="px-4 py-2.5 text-xs font-semibold text-slate-500">Actions</th>
                      <ColumnHeader label="Code" sortKey="account_code" sort={sort} onSort={setSort} />
                    </>
                  ) : (
                    <>
                      <ColumnHeader label="Exp Type" sortKey="expenditure_type" sort={sort} onSort={setSort} />
                      <ColumnHeader label="Set Code" sortKey="set_code" sort={sort} onSort={setSort} filterType="select" filterOptions={Array.from(new Set(pos.map(po => po.set_code).filter((c): c is string => Boolean(c)))).sort().map(c => ({ label: c, value: c }))} filterValue={poFilters.set_code} onFilterChange={(val) => { setPoFilters(f => ({ ...f, set_code: val })); setPage(1); }} />
                      <ColumnHeader label="VAT" sortKey="vat" sort={sort} onSort={setSort} className="text-right" />
                      <ColumnHeader label="Paid From" sortKey="paid_from" sort={sort} onSort={setSort} />
                      <th className="px-4 py-2.5 text-xs font-semibold text-slate-500">Actions</th>
                    </>
                  )}
                  <th className="px-4 py-2.5 text-xs font-semibold text-slate-500 text-center">
                    <span className="inline-flex items-center gap-1 justify-center">
                      <Paperclip size={12} className="text-slate-400 -rotate-45" />
                      Attachment
                    </span>
                  </th>
                  <ColumnHeader label={viewMode === 'purchasing' ? 'Status' : 'Approval Status'} sortKey="status" sort={sort} onSort={setSort} />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading
                  ? Array.from({ length: 6 }).map((_, i) => <SkeletonRow key={i} />)
                  : loadError
                    ? (
                      <tr>
                        <td colSpan={11} className="px-5 py-12 text-center text-sm text-red-600">
                          <AlertCircle size={14} className="inline mr-1" />Couldn&apos;t load purchase orders: {loadError}
                          <button type="button" onClick={loadData} className="ml-2 text-blue-600 hover:underline">Retry</button>
                        </td>
                      </tr>
                    )
                  : pagePos.length === 0
                    ? (
                      pos.length === 0 ? (
                        <EmptyStateRow
                          colSpan={11}
                          icon={FileText}
                          title="No purchase orders in this scope"
                          description="No purchase orders were returned for the selected production or filters."
                          recommendation="Select an active production and supplier to generate your first purchase order."
                          action={!isGuest ? {
                            label: 'Raise Purchase Order',
                            onClick: () => setShowNewModal(true),
                            icon: Plus,
                          } : undefined}
                        />
                      ) : (
                        <EmptyStateRow
                          colSpan={11}
                          icon={AlertCircle}
                          title="No matching purchase orders"
                          description="No purchase orders match your currently applied search criteria or filters."
                          recommendation="Try clearing your search term or resetting the production and status filters."
                          action={{
                            label: 'Clear Filters',
                            onClick: () => {
                              setPoFilters({ production_id: '', date_from: '', date_to: '', net_amount_min: '', net_amount_max: '', gross_amount_min: '', gross_amount_max: '', set_code: '', account_code: '', paid_from: '', department: '', title: '', supplier_name: '', attachment_status: '' });
                              setSearch('');
                              setPage(1);
                            },
                            icon: X,
                          }}
                        />
                      )
                    )
                    : pagePos.map((po) => {
                      const busy = actionLoading?.startsWith(po.id + ':');
                      return (
                        <tr key={po.id} className="hover:bg-slate-50/50 transition-colors even:bg-slate-50/50 border-b border-slate-100 last:border-0">
                          {!isGuest && (
                            <td className="w-10 px-3 py-2 sticky left-0 bg-white z-10">
                              <input
                                type="checkbox"
                                checked={selectedPoIds.has(po.id)}
                                onChange={() => togglePoSelection(po.id)}
                                aria-label={`Select ${po.po_number}`}
                                className="rounded border-slate-300 cursor-pointer"
                              />
                            </td>
                          )}
                          <td className={`px-5 py-2 sticky ${isGuest ? 'left-0' : 'left-10'} bg-white group-hover:bg-slate-50/50 z-10`}>
                            <div className="flex items-center gap-1.5">
                              <span className="text-slate-600 text-xs font-normal whitespace-nowrap">{po.po_number}</span>
                              {Boolean(po.confirmation_attachment_url || po.invoice_attachment_url) && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (po.confirmation_attachment_url) {
                                      purchaseOrdersApi.downloadConfirmation(po.id, po.confirmation_attachment_name || 'order-confirmation');
                                    } else if (po.invoice_attachment_url) {
                                      const url = po.invoice_attachment_url.startsWith('http') ? po.invoice_attachment_url : encodeURI(decodeURI(po.invoice_attachment_url));
                                      window.open(url, '_blank', 'noopener,noreferrer');
                                    }
                                  }}
                                  title={
                                    po.confirmation_attachment_url && po.invoice_attachment_url
                                      ? `Attachments uploaded:\n• Pro Forma: ${po.confirmation_attachment_name || 'Attached'}\n• Invoice: ${po.invoice_attachment_name || 'Attached'}`
                                      : po.confirmation_attachment_url
                                        ? `Pro Forma / Order Confirmation attached: ${po.confirmation_attachment_name || 'Attached'}`
                                        : `Invoice attached: ${po.invoice_attachment_name || 'Attached'}`
                                  }
                                  className="inline-flex items-center justify-center p-0.5 rounded text-blue-600 hover:text-blue-800 hover:bg-blue-50 transition-colors"
                                >
                                  <Paperclip size={13} className="-rotate-45 shrink-0" />
                                </button>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2 text-slate-600 text-xs font-normal whitespace-nowrap">
                            {fmtDate(po.date_of_po)}
                          </td>
                          <td className="px-4 py-2 text-slate-700 text-xs font-normal max-w-[200px]">
                            <span className="line-clamp-2" title={po.supplier_name || ''}>{po.supplier_name || '—'}</span>
                          </td>

                          {viewMode === 'purchasing' ? (
                            <>
                              <td className="px-4 py-2 text-xs font-normal whitespace-nowrap">
                                {po.production_id ? (
                                  <a href={`/productions/${po.production_id}`} className="text-blue-600 hover:underline">
                                    {po.prod_name ?? po.production_id}
                                  </a>
                                ) : (
                                  <span className="text-slate-600">{po.prod_name ?? '—'}</span>
                                )}
                              </td>
                              <td className="px-4 py-2 max-w-[320px]">
                                <p className="text-slate-700 text-xs font-normal line-clamp-2" title={po.description || po.title || ''}>
                                  {po.description || po.title || '—'}
                                </p>
                              </td>
                              <td className="px-4 py-2 text-slate-700 text-xs text-right font-normal whitespace-nowrap">
                                {fmt(po.gross_amount)}
                              </td>
                            </>
                          ) : (
                            <>
                              <td className="px-4 py-2 text-slate-600 text-xs font-normal whitespace-nowrap">
                                {po.account_code || '—'}
                              </td>
                              <td className="px-4 py-2 text-slate-600 text-xs font-normal whitespace-nowrap">
                                {po.set_code || '—'}
                              </td>
                              <td className="px-4 py-2 text-slate-600 text-xs text-right font-normal whitespace-nowrap">
                                {fmt(po.vat)}
                              </td>
                              <td className="px-4 py-2 whitespace-nowrap">
                                <span className="text-xs px-2 py-0.5 rounded-full font-normal bg-slate-100 text-slate-600">
                                  {PAID_FROM_LABEL[po.paid_from] ?? po.paid_from}
                                </span>
                              </td>
                            </>
                          )}

                          <td className="px-4 py-2 whitespace-nowrap">
                            <div className="relative inline-block text-left">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (openActionDropdownId === po.id) { setOpenActionDropdownId(null); return; }
                                  // Fixed positioning so the table's overflow container can't clip the menu (few-row tabs like Pending Approvals)
                                  const rect = e.currentTarget.getBoundingClientRect();
                                  const right = window.innerWidth - rect.right;
                                  const spaceBelow = window.innerHeight - rect.bottom;
                                  const spaceAbove = rect.top;
                                  // Open on the side with more room; clamp height so it is never cut off
                                  const openUp = spaceBelow < 260 && spaceAbove > spaceBelow;
                                  setActionMenuPos(openUp
                                    ? { bottom: window.innerHeight - rect.top + 4, right, maxHeight: Math.max(160, spaceAbove - 12) }
                                    : { top: rect.bottom + 4, right, maxHeight: Math.max(160, spaceBelow - 12) });
                                  setOpenActionDropdownId(po.id);
                                }}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-normal text-slate-600 bg-white border border-slate-200 rounded-md hover:bg-slate-50 hover:text-slate-900 transition-colors shadow-2xs"
                              >
                                <span>Actions</span>
                                <ChevronDown size={12} className="text-slate-400" />
                              </button>

                              {openActionDropdownId === po.id && actionMenuPos && (
                                <div
                                  data-po-action-menu
                                  onClick={(e) => e.stopPropagation()}
                                  style={actionMenuPos}
                                  className="fixed w-64 overflow-y-auto bg-white rounded-lg shadow-lg border border-slate-200 py-1 z-50 text-xs divide-y divide-slate-100"
                                >
                                  <div className="py-0.5">
                                    {/* View Full PO */}
                                    <button
                                      type="button"
                                      onClick={() => { setOpenActionDropdownId(null); setViewFullPO(po); }}
                                      className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors"
                                    >
                                      <Search size={13} className="text-slate-400" />
                                      <span>View Details</span>
                                    </button>
                                    {/* All attachments: Pro Forma, Actual Invoice and any extra documents */}
                                    {!isGuest && (
                                      <button
                                        type="button"
                                        onClick={() => { setOpenActionDropdownId(null); setDocumentsPO(po); }}
                                        className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors"
                                      >
                                        <Paperclip size={13} className="text-slate-400 -rotate-45" />
                                        <span>Attachments & Documents{po.document_count ? ` (+${po.document_count})` : ''}</span>
                                      </button>
                                    )}
                                    {/* Who raised / approved / voided it, and when */}
                                    {!isGuest && (
                                      <button
                                        type="button"
                                        onClick={() => { setOpenActionDropdownId(null); openHistory(po); }}
                                        className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors"
                                      >
                                        <HistoryIcon size={13} className="text-slate-400" />
                                        <span>History</span>
                                      </button>
                                    )}
                                    {/* Copy PO */}
                                    {!isGuest && (
                                      <button
                                        type="button"
                                        onClick={() => { setOpenActionDropdownId(null); handleCopyPO(po); }}
                                        className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors"
                                      >
                                        <FileText size={13} className="text-slate-400" />
                                        <span>Copy PO</span>
                                      </button>
                                    )}
                                    {/* Download PDF */}
                                    <button
                                      type="button"
                                      disabled={!!busy}
                                      onClick={() => {
                                        setOpenActionDropdownId(null);
                                        handleAction(po.id, 'download-pdf', async () => {
                                          await purchaseOrdersApi.downloadPdf(po.id, po.po_number);
                                        }, (msg) => setActionError(msg ? { id: po.id, msg } : null));
                                      }}
                                      className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors disabled:opacity-50"
                                    >
                                      {busy && actionLoading === po.id + ':download-pdf'
                                        ? <Loader2 size={13} className="animate-spin text-slate-400" />
                                        : <Download size={13} className="text-slate-400" />}
                                      <span>Download PDF</span>
                                    </button>
                                    {/* Print — straight to the print dialog (Ben, Nov 2026) */}
                                    <button
                                      type="button"
                                      disabled={!!busy}
                                      onClick={() => {
                                        setOpenActionDropdownId(null);
                                        handleAction(po.id, 'print-pdf', async () => {
                                          const outcome = await printPdfBlob(await purchaseOrdersApi.getPdfBlob(po.id), `${po.po_number}.pdf`);
                                          if (outcome === 'downloaded') throw new Error('Pop-ups are blocked, so the PDF was downloaded instead of opening for printing.');
                                        }, (msg) => setActionError(msg ? { id: po.id, msg } : null));
                                      }}
                                      className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors disabled:opacity-50"
                                    >
                                      {busy && actionLoading === po.id + ':print-pdf'
                                        ? <Loader2 size={13} className="animate-spin text-slate-400" />
                                        : <Printer size={13} className="text-slate-400" />}
                                      <span>Print</span>
                                    </button>
                                  </div>

                                  {/* Status Workflow Actions */}
                                  {((isCoordinator && po.status === 'draft') ||
                                    (isAccountant && (po.status === 'submitted' || po.status === 'invoice_received')) ||
                                    ((isCoordinator || isAccountant) && po.status !== 'voided')) && (
                                      <div className="py-0.5">
                                        {(role==='managing_director'||role==='construction_accountant') && po.status==='approved' && !po.is_archived && !po.deleted_at && (
                                          <button type="button" disabled={!!busy} onClick={()=>{setOpenActionDropdownId(null);setRecodePO(po);}} className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"><RotateCcw size={13}/><span>Recode production</span></button>
                                        )}
                                        {/* Edit: Coordinator only, draft only */}
                                        {isCoordinator && po.status === 'draft' && (
                                          <button
                                            type="button"
                                            disabled={!!busy}
                                            onClick={() => { setOpenActionDropdownId(null); openEdit(po); }}
                                            className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors disabled:opacity-50"
                                          >
                                            <Pencil size={13} className="text-slate-400" />
                                            <span>Edit PO</span>
                                          </button>
                                        )}
                                        {/* Submit: Coordinator only, draft only */}
                                        {isCoordinator && po.status === 'draft' && (
                                          <button
                                            type="button"
                                            disabled={!!busy}
                                            onClick={() => {
                                              setOpenActionDropdownId(null);
                                              if (!po.invoice_attachment_url) {
                                                setSubmitConfirmInvoiceFile(null);
                                                setSubmitConfirmProFormaFile(null);
                                                setSubmitConfirmDocType(!po.confirmation_attachment_url ? 'pro_forma' : 'invoice');
                                                setSubmitConfirmPO(po);
                                              } else {
                                                handleSubmit(po.id);
                                              }
                                            }}
                                            className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors disabled:opacity-50"
                                          >
                                            {busy && actionLoading === po.id + ':submit'
                                              ? <Loader2 size={13} className="animate-spin text-slate-400" />
                                              : <FileText size={13} className="text-slate-400" />}
                                            <span>Submit PO</span>
                                          </button>
                                        )}
                                        {/* Approve: Accountant only, submitted or invoice_received */}
                                        {isAccountant && (po.status === 'submitted' || po.status === 'invoice_received') && (
                                          <button
                                            type="button"
                                            disabled={!!busy}
                                            onClick={() => { setOpenActionDropdownId(null); handleApprove(po.id); }}
                                            className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-emerald-700 hover:bg-emerald-50 font-normal transition-colors disabled:opacity-50"
                                          >
                                            {busy && actionLoading === po.id + ':approve'
                                              ? <Loader2 size={13} className="animate-spin text-emerald-600" />
                                              : <CheckCircle2 size={13} className="text-emerald-600" />}
                                            <span>Approve PO</span>
                                          </button>
                                        )}
                                        {/* Attach / View Pro Forma */}
                                        {(isCoordinator || isAccountant) && (
                                          <button
                                            type="button"
                                            disabled={!!busy}
                                            onClick={() => {
                                              setOpenActionDropdownId(null);
                                              openAttachmentModal(po, 'pro_forma');
                                            }}
                                            className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors disabled:opacity-50"
                                          >
                                            <Paperclip size={13} className="text-slate-400 -rotate-45" />
                                            <span>{po.confirmation_attachment_url ? 'View / Replace Pro Forma' : 'Attach Pro Forma'}</span>
                                          </button>
                                        )}
                                        {/* Attach / View Actual Invoice / Receipt */}
                                        {(isCoordinator || isAccountant) && (
                                          <button
                                            type="button"
                                            disabled={!!busy}
                                            onClick={() => {
                                              setOpenActionDropdownId(null);
                                              openAttachmentModal(po, 'invoice');
                                            }}
                                            className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 font-normal transition-colors disabled:opacity-50"
                                          >
                                            <Upload size={13} className="text-slate-400" />
                                            <span>{po.invoice_attachment_url ? 'View / Replace Actual Invoice / Receipt' : 'Attach Actual Invoice / Receipt'}</span>
                                          </button>
                                        )}
                                      </div>
                                    )}

                                  {/* Revert approved → draft, Void / Un-void */}
                                  {!isGuest && (
                                    <div className="py-0.5">
                                      {po.status === 'approved' && (
                                        <button
                                          type="button"
                                          disabled={!!busy}
                                          onClick={() => { setOpenActionDropdownId(null); handleSendToSupplier(po); }}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-blue-700 hover:bg-blue-50 font-normal transition-colors disabled:opacity-50"
                                        >
                                          {busy && actionLoading === po.id + ':send'
                                            ? <Loader2 size={13} className="animate-spin text-blue-600" />
                                            : <SendIcon size={13} className="text-blue-600" />}
                                          <span>Send to Supplier</span>
                                        </button>
                                      )}
                                      {po.status === 'approved' && (
                                        <button
                                          type="button"
                                          disabled={!!busy}
                                          onClick={() => { setOpenActionDropdownId(null); handleRevertToDraft(po); }}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-amber-700 hover:bg-amber-50 font-normal transition-colors disabled:opacity-50"
                                        >
                                          {busy && actionLoading === po.id + ':revert'
                                            ? <Loader2 size={13} className="animate-spin text-amber-600" />
                                            : <RotateCcw size={13} className="text-amber-600" />}
                                          <span>Revert to Draft</span>
                                        </button>
                                      )}
                                      {po.status === 'voided' ? (
                                        <button
                                          type="button"
                                          disabled={!!busy}
                                          onClick={() => { setOpenActionDropdownId(null); handleUnvoid(po); }}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-emerald-700 hover:bg-emerald-50 font-normal transition-colors disabled:opacity-50"
                                        >
                                          {busy && actionLoading === po.id + ':unvoid'
                                            ? <Loader2 size={13} className="animate-spin text-emerald-600" />
                                            : <RotateCcw size={13} className="text-emerald-600" />}
                                          <span>Un-void (Restore to Draft)</span>
                                        </button>
                                      ) : (
                                        <button
                                          type="button"
                                          disabled={!!busy}
                                          onClick={() => { setOpenActionDropdownId(null); setVoidTarget(po); setVoidReason(''); setVoidError(''); }}
                                          className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-rose-700 hover:bg-rose-50 font-normal transition-colors disabled:opacity-50"
                                        >
                                          <Ban size={13} className="text-rose-600" />
                                          <span>Void PO</span>
                                        </button>
                                      )}
                                    </div>
                                  )}

                                  {/* Archive & Restore */}
                                  {(((isCoordinator || isMD) && po.status === 'draft' && !po.is_archived) ||
                                    ((isCoordinator || isMD) && po.is_archived)) && (
                                      <div className="py-0.5">
                                        {(isCoordinator || isMD) && po.status === 'draft' && !po.is_archived && (
                                          <button
                                            type="button"
                                            disabled={!!busy}
                                            onClick={() => { setOpenActionDropdownId(null); handleDelete(po.id); }}
                                            className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-amber-700 hover:bg-amber-50 font-normal transition-colors disabled:opacity-50"
                                          >
                                            {busy && actionLoading === po.id + ':delete'
                                              ? <Loader2 size={13} className="animate-spin text-amber-600" />
                                              : <Archive size={13} className="text-amber-600" />}
                                            <span>Archive PO</span>
                                          </button>
                                        )}
                                        {(isCoordinator || isMD) && po.is_archived && (
                                          <>
                                            <button
                                              type="button"
                                              disabled={!!busy}
                                              onClick={() => { setOpenActionDropdownId(null); handleRestore(po.id); }}
                                              className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-emerald-700 hover:bg-emerald-50 font-normal transition-colors disabled:opacity-50"
                                            >
                                              {busy && actionLoading === po.id + ':restore'
                                                ? <Loader2 size={13} className="animate-spin text-emerald-600" />
                                                : <RotateCcw size={13} className="text-emerald-600" />}
                                              <span>Restore PO</span>
                                            </button>
                                            <button
                                              type="button"
                                              disabled={!!busy}
                                              onClick={() => { setOpenActionDropdownId(null); setPermanentDeletePO(po); }}
                                              className="w-full text-left px-3 py-1.5 flex items-center gap-2 text-rose-700 hover:bg-rose-50 font-normal transition-colors disabled:opacity-50"
                                            >
                                              <Trash2 size={13} className="text-rose-600" />
                                              <span>Delete Permanently</span>
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    )}
                                </div>
                              )}
                            </div>
                          </td>
                          {viewMode === 'purchasing' && (
                            <td className="px-4 py-2 text-slate-600 text-xs font-normal whitespace-nowrap">
                              {po.account_code || po.set_code || '—'}
                            </td>
                          )}
                          <td className="px-4 py-2 text-center whitespace-nowrap">
                            {(() => {
                              const hasConf = Boolean(po.confirmation_attachment_url);
                              const hasInv = Boolean(po.invoice_attachment_url);
                              const canAttach = !isGuest && po.status !== 'voided';

                              if (hasConf && hasInv) {
                                const invUrl = po.invoice_attachment_url!.startsWith('http') ? po.invoice_attachment_url! : encodeURI(decodeURI(po.invoice_attachment_url!));
                                return (
                                  <div className="inline-flex items-center gap-1.5 justify-center">
                                    <button
                                      type="button"
                                      onClick={() => purchaseOrdersApi.downloadConfirmation(po.id, po.confirmation_attachment_name || 'order-confirmation')}
                                      className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 font-normal border border-blue-200 transition-colors"
                                      title={`Pro Forma: ${po.confirmation_attachment_name || 'Attached'}`}
                                    >
                                      <Paperclip size={11} className="-rotate-45 text-blue-600" />
                                      <span>Pro Forma</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => window.open(invUrl, '_blank', 'noopener,noreferrer')}
                                      className="inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-normal border border-emerald-200 transition-colors"
                                      title={`Actual Invoice / Receipt: ${po.invoice_attachment_name || 'Attached'}`}
                                    >
                                      <CheckCircle2 size={11} className="text-emerald-600" />
                                      <span>Invoice</span>
                                    </button>
                                  </div>
                                );
                              }

                              if (hasConf) {
                                return (
                                  <div className="inline-flex items-center gap-1.5 justify-center">
                                    <button
                                      type="button"
                                      onClick={() => purchaseOrdersApi.downloadConfirmation(po.id, po.confirmation_attachment_name || 'order-confirmation')}
                                      className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-blue-50 text-blue-700 hover:bg-blue-100 font-normal border border-blue-200 transition-colors"
                                      title={`Pro Forma attached: ${po.confirmation_attachment_name || 'Attached'}`}
                                    >
                                      <Paperclip size={12} className="-rotate-45 text-blue-600" />
                                      <span>Pro Forma</span>
                                    </button>
                                    {canAttach && (
                                      <button
                                        type="button"
                                        onClick={() => openAttachmentModal(po, 'invoice')}
                                        className="inline-flex items-center gap-0.5 text-xs px-2 py-0.5 rounded-full bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 font-normal border border-dashed border-slate-300 transition-colors"
                                        title="Attach Actual Invoice / Receipt"
                                      >
                                        <Plus size={11} />
                                        <span>Invoice</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              }

                              if (hasInv) {
                                const invUrl = po.invoice_attachment_url!.startsWith('http') ? po.invoice_attachment_url! : encodeURI(decodeURI(po.invoice_attachment_url!));
                                return (
                                  <div className="inline-flex items-center gap-1.5 justify-center">
                                    <button
                                      type="button"
                                      onClick={() => window.open(invUrl, '_blank', 'noopener,noreferrer')}
                                      className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 hover:bg-emerald-100 font-normal border border-emerald-200 transition-colors"
                                      title={`Actual Invoice / Receipt attached: ${po.invoice_attachment_name || 'Attached'}`}
                                    >
                                      <CheckCircle2 size={12} className="text-emerald-600" />
                                      <span>Invoice</span>
                                    </button>
                                    {canAttach && (
                                      <button
                                        type="button"
                                        onClick={() => openAttachmentModal(po, 'pro_forma')}
                                        className="inline-flex items-center gap-0.5 text-xs px-2 py-0.5 rounded-full bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 font-normal border border-dashed border-slate-300 transition-colors"
                                        title="Attach Pro Forma"
                                      >
                                        <Plus size={11} />
                                        <span>Pro Forma</span>
                                      </button>
                                    )}
                                  </div>
                                );
                              }

                              if (canAttach) {
                                return (
                                  <button
                                    type="button"
                                    onClick={() => openAttachmentModal(po, 'pro_forma')}
                                    className="inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full bg-slate-50 text-slate-500 hover:bg-blue-50 hover:text-blue-700 hover:border-blue-200 font-normal border border-dashed border-slate-300 transition-colors"
                                    title="Upload Pro Forma or Actual Invoice / Receipt"
                                  >
                                    <Upload size={11} />
                                    <span>Attach</span>
                                  </button>
                                );
                              }

                              return po.document_count ? null : (
                                <span className="text-slate-300 text-xs font-normal" title="No attachments uploaded yet">—</span>
                              );
                            })()}
                            {!!po.document_count && !isGuest && (
                              <button
                                type="button"
                                onClick={() => setDocumentsPO(po)}
                                title={`${po.document_count} more document${po.document_count === 1 ? '' : 's'} attached`}
                                className="ml-1.5 inline-flex items-center gap-1 text-[11px] px-2 py-0.5 rounded bg-slate-100 text-slate-700 hover:bg-slate-200 font-medium border border-slate-200 transition-colors"
                              >
                                <Paperclip size={11} className="-rotate-45" />
                                +{po.document_count}
                              </button>
                            )}
                          </td>
                          <td className="px-4 py-2 whitespace-nowrap">
                            {(() => {
                              const tl = getTrafficLight(po.status);
                              return (
                                <span
                                  className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-0.5 rounded-full font-normal border ${tl.badge}`}
                                  title={po.status === 'voided' && po.void_reason ? `Void reason: ${po.void_reason}` : undefined}
                                >
                                  <span className={`w-1.5 h-1.5 rounded-full ${tl.dot}`} />
                                  {tl.label}
                                </span>
                              );
                            })()}
                            {po.status === 'voided' && po.void_reason && (
                              <p className="text-[11px] text-slate-500 mt-0.5 max-w-[220px] truncate" title={po.void_reason}>{po.void_reason}</p>
                            )}
                          </td>
                        </tr>
                      );
                    })}
              </tbody>
            </table>
          </div>

          {/* Pagination */}
          <PaginationScrollIndicator
            page={safePage}
            totalPages={totalPages}
            onPageChange={setPage}
            totalItems={filteredPos.length}
            pageSize={pageSize}
            onPageSizeChange={(size) => { setPageSize(size); setPage(1); }}
            itemName="purchase orders"
          />
        </div>

        {/* Accounting Supplier Spend Summary Card (Bottom Right) */}
        {viewMode === 'accounting' && (
          <div className="flex justify-end pt-2 pb-4">
            <div className="w-full sm:w-[360px] md:w-[380px] bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3 transition-all">
              {/* Card Header */}
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-blue-50 text-blue-600 rounded-lg">
                    <Building2 size={15} />
                  </div>
                  <div>
                    <h3 className="text-xs font-normal text-slate-800">Total Spent on Suppliers</h3>
                    <p className="text-xs font-normal text-slate-400">
                      {accountingSelectedSupplier
                        ? `Accumulated spend for ${accountingSelectedSupplier}`
                        : 'All suppliers combined'}
                    </p>
                  </div>
                </div>
                {accountingSelectedSupplier && (
                  <button
                    type="button"
                    onClick={() => {
                      setAccountingSelectedSupplier('');
                      setAccountingSupplierSearch('');
                    }}
                    className="text-xs font-normal text-blue-600 hover:text-blue-800 transition-colors"
                  >
                    Reset
                  </button>
                )}
              </div>

              {/* Supplier Search Box with label */}
              <div className="relative" ref={accountingSupplierDropdownRef}>
                <label className="block text-xs font-normal text-slate-500 mb-1">
                  Supplier
                </label>
                <div className="flex items-center gap-2 px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg focus-within:border-blue-500 focus-within:ring-1 focus-within:ring-blue-500 transition-all">
                  <Search size={13} className="text-slate-400 flex-shrink-0" />
                  <input
                    type="text"
                    value={accountingSupplierSearch}
                    onChange={(e) => {
                      setAccountingSupplierSearch(e.target.value);
                      setAccountingSupplierDropdownOpen(true);
                    }}
                    onFocus={() => setAccountingSupplierDropdownOpen(true)}
                    placeholder={accountingSelectedSupplier || "Search supplier..."}
                    className="bg-transparent text-xs font-normal text-slate-700 placeholder-slate-400 outline-none w-full"
                  />
                  {(accountingSupplierSearch || accountingSelectedSupplier) && (
                    <button
                      type="button"
                      onClick={() => {
                        setAccountingSelectedSupplier('');
                        setAccountingSupplierSearch('');
                        setAccountingSupplierDropdownOpen(false);
                      }}
                      className="text-slate-400 hover:text-slate-600 p-0.5"
                      title="Clear supplier"
                    >
                      <X size={12} />
                    </button>
                  )}
                </div>

                {/* Dropdown list (pops upward above input) */}
                {accountingSupplierDropdownOpen && (
                  <div className="absolute left-0 right-0 bottom-full mb-1 max-h-52 overflow-y-auto bg-white rounded-lg border border-slate-200 shadow-lg z-50 py-1 text-xs divide-y divide-slate-50">
                    <button
                      type="button"
                      onClick={() => {
                        setAccountingSelectedSupplier('');
                        setAccountingSupplierSearch('');
                        setAccountingSupplierDropdownOpen(false);
                      }}
                      className={`w-full text-left px-3 py-1.5 flex items-center justify-between hover:bg-slate-50 font-normal transition-colors ${
                        !accountingSelectedSupplier ? 'text-blue-600 bg-blue-50/50' : 'text-slate-600'
                      }`}
                    >
                      <span>All Suppliers</span>
                      <span className="text-xs text-slate-400">Total Spend</span>
                    </button>

                    {filteredAccountingSuppliers.length === 0 ? (
                      <div className="px-3 py-2 text-slate-400 text-center text-xs">
                        No matching suppliers
                      </div>
                    ) : (
                      filteredAccountingSuppliers.map((sup) => (
                        <button
                          key={sup.name}
                          type="button"
                          onClick={() => {
                            setAccountingSelectedSupplier(sup.name);
                            setAccountingSupplierSearch(sup.name);
                            setAccountingSupplierDropdownOpen(false);
                          }}
                          className={`w-full text-left px-3 py-1.5 flex items-center justify-between hover:bg-slate-50 font-normal transition-colors ${
                            accountingSelectedSupplier === sup.name ? 'text-blue-600 bg-blue-50/50' : 'text-slate-700'
                          }`}
                        >
                          <span className="truncate pr-2">{sup.name}</span>
                          <span className="text-xs text-slate-400 flex-shrink-0">
                            {sup.poCount} {sup.poCount === 1 ? 'PO' : 'POs'}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {/* Accumulated Spend Showcase */}
              <div className="bg-slate-50 rounded-lg p-3 border border-slate-100 space-y-2">
                <div className="flex items-baseline justify-between">
                  <span className="text-xs font-normal text-slate-500">Gross Spent (inc. VAT)</span>
                  <span className="text-lg font-normal text-slate-900">
                    {loading || loadError ? '—' : fmt(accountingSupplierSpendData.totalGross)}
                  </span>
                </div>

                <div className="pt-2 border-t border-slate-200/60 grid grid-cols-3 gap-2">
                  <div className="text-left">
                    <p className="text-xs font-normal text-slate-400">Net Spent</p>
                    <p className="text-xs font-normal text-slate-700 mt-0.5">
                      {loading || loadError ? '—' : fmt(accountingSupplierSpendData.totalNet)}
                    </p>
                  </div>
                  <div className="text-center">
                    <p className="text-xs font-normal text-slate-400">Total VAT</p>
                    <p className="text-xs font-normal text-slate-700 mt-0.5">
                      {loading || loadError ? '—' : fmt(accountingSupplierSpendData.totalVAT)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-xs font-normal text-slate-400">Total POs</p>
                    <p className="text-xs font-normal text-slate-700 mt-0.5">
                      {loading || loadError ? '—' : accountingSupplierSpendData.count}
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Import CSV Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => { if (!importLoading) setShowImportModal(false); }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-900 font-semibold text-lg font-sans">Bulk Import Purchase Orders</h2>
                <p className="text-slate-400 text-xs mt-0.5">Import historical PO data via CSV template</p>
              </div>
              <button
                disabled={importLoading}
                onClick={() => setShowImportModal(false)}
                className="text-slate-400 hover:text-slate-600 disabled:opacity-40 transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="p-6 space-y-6">
              {/* Step 1: Download Template */}
              <div className="space-y-2 bg-slate-50 border border-slate-100 rounded-xl p-4">
                <h3 className="text-slate-800 text-xs font-semibold uppercase tracking-wider">Step 1: Download CSV Template</h3>
                <p className="text-slate-500 text-xs leading-relaxed">
                  Prepare your purchase order data using our official CSV template. We&apos;ve included a demo row with expected formats (e.g. YYYY-MM-DD dates, numeric amounts).
                </p>
                <button
                  type="button"
                  onClick={downloadTemplate}
                  className="mt-2 text-xs text-blue-600 font-semibold hover:text-blue-800 transition-colors flex items-center gap-1.5 cursor-pointer underline"
                >
                  Download CSV Template with Demo Row
                </button>
              </div>

              {/* Step 2: Upload CSV */}
              <form onSubmit={handleImportSubmit} className="space-y-4">
                <div className="space-y-2">
                  <h3 className="text-slate-800 text-xs font-semibold uppercase tracking-wider">Step 2: Upload CSV File</h3>
                  <div className="border-2 border-dashed border-slate-200 rounded-xl p-6 flex flex-col items-center justify-center bg-slate-50/50 hover:bg-slate-50 transition-colors relative">
                    <input
                      type="file"
                      accept=".csv"
                      onChange={(e) => {
                        const file = e.target.files?.[0] || null;
                        setImportFile(file);
                        setImportResult(null);
                        setImportError(null);
                      }}
                      disabled={importLoading}
                      className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                    />
                    <Upload className="text-slate-400 mb-2" size={24} />
                    <p className="text-slate-600 text-sm font-medium">
                      {importFile ? importFile.name : 'Select or drag CSV file'}
                    </p>
                    <p className="text-slate-400 text-xs mt-1">
                      {importFile ? `${(importFile.size / 1024).toFixed(1)} KB` : 'Only .csv files supported'}
                    </p>
                  </div>
                </div>

                {importError && (
                  <div className="flex items-start gap-2 bg-red-50 border border-red-200 text-red-700 text-xs rounded-xl p-3">
                    <AlertCircle size={14} className="flex-shrink-0 mt-0.5" />
                    <span>{importError}</span>
                  </div>
                )}

                {importLoading && (
                  <div className="flex items-center justify-center gap-2 text-blue-600 text-xs bg-blue-50 border border-blue-100 rounded-xl p-3 font-medium">
                    <Loader2 className="animate-spin" size={14} />
                    Processing CSV rows...
                  </div>
                )}

                {importResult && (
                  <div className="space-y-4 bg-slate-50 border border-slate-100 rounded-xl p-4">
                    <div className="flex items-center justify-between border-b border-slate-100 pb-2">
                      <h4 className="text-slate-800 text-xs font-semibold uppercase tracking-wider">Import Result</h4>
                      <span className="text-xs text-slate-400 font-mono">Total rows: {importResult.total_rows}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-3 text-center">
                      <div className="bg-green-50 border border-green-200 rounded-lg p-2.5">
                        <p className="text-green-700 font-bold text-lg leading-none">{importResult.imported_count}</p>
                        <p className="text-green-600 text-xs uppercase font-semibold mt-1">Imported</p>
                      </div>
                      <div className="bg-red-50 border border-red-200 rounded-lg p-2.5">
                        <p className="text-red-700 font-bold text-lg leading-none">{importResult.skipped_count}</p>
                        <p className="text-red-600 text-xs uppercase font-semibold mt-1">Skipped</p>
                      </div>
                    </div>

                    {importResult.errors.length > 0 && (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between">
                          <p className="text-slate-600 text-xs font-semibold">Skipped Rows Details ({importResult.errors.length})</p>
                          <button
                            type="button"
                            onClick={handleCopySkipped}
                            className="text-xs text-blue-600 hover:text-blue-800 font-medium cursor-pointer underline"
                          >
                            {copiedText ? 'Copied CSV!' : 'Copy all to clipboard'}
                          </button>
                        </div>
                        <div className="max-h-48 overflow-y-auto space-y-2 border border-slate-100 bg-white rounded-lg p-2">
                          {importResult.errors.map((err, i) => (
                            <div key={i} className="text-xs border-b border-slate-50 pb-2 last:border-0 last:pb-0">
                              <p className="font-semibold text-slate-800">Row {err.row}</p>
                              <p className="text-red-600 text-xs mt-0.5">{err.error}</p>
                              <pre className="text-xs text-slate-500 bg-slate-50 rounded p-1.5 mt-1 overflow-x-auto font-mono">
                                {JSON.stringify(err.data, null, 2)}
                              </pre>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="flex gap-3 justify-end pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    disabled={importLoading}
                    onClick={() => setShowImportModal(false)}
                    className="px-4 py-2 border border-slate-200 text-slate-600 text-sm rounded-lg hover:bg-slate-50 disabled:opacity-40 transition-colors font-medium cursor-pointer font-sans"
                  >
                    Close
                  </button>
                  <button
                    type="submit"
                    disabled={importLoading || !importFile}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm rounded-lg disabled:opacity-40 transition-colors font-medium flex items-center gap-1.5 cursor-pointer font-sans"
                  >
                    {importLoading && <Loader2 className="animate-spin" size={13} />}
                    Upload and Import
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* New PO Modal */}
      {showNewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowNewModal(false)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-900 font-semibold text-lg">New Purchase Order</h2>
                <p className="text-slate-400 text-xs mt-0.5">
                  {newStep === 1 && 'Step 1 of 2: Production & Supplier'}
                  {newStep === 2 && 'Step 2 of 2: Order Details'}
                  {newStep === 3 && 'Review: Confirm Purchase Order'}
                </p>
              </div>
              <button
                onClick={() => setShowNewModal(false)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X size={18} />
              </button>
            </div>
            <div className="px-6 py-5 space-y-5">
              {newStep === 1 && (
                <>
                  {/* Production */}
                  <div className="space-y-3">
                    <h3 className="text-slate-700 text-xs font-semibold uppercase tracking-wide">Production Details</h3>
                    <div>
                      <div className="flex items-center justify-between mb-1">
                        <div className="flex items-center gap-2">
                          <label className="block text-xs font-medium text-slate-600 dark:text-slate-300">Production <span className="text-red-500">*</span></label>
                          <span className="text-[10px] font-semibold bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70 px-1.5 py-0.2 rounded">
                            {showAllProductionsInRaiseModal ? 'All Productions' : 'Active Only'}
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <label className="inline-flex items-center gap-1.5 text-xs text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer select-none">
                            <input
                              type="checkbox"
                              checked={showAllProductionsInRaiseModal}
                              onChange={(e) => setShowAllProductionsInRaiseModal(e.target.checked)}
                              className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 h-3.5 w-3.5 bg-white dark:bg-slate-800"
                            />
                            Show all ({productions.length})
                          </label>
                          {(isMD || isAccountant || isCoordinator) && (
                            <button
                              type="button"
                              onClick={() => { setQuickProdError(''); setShowQuickProdModal(true); }}
                              className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 cursor-pointer"
                            >
                              <Plus size={12} /> Add New Production
                            </button>
                          )}
                        </div>
                      </div>
                      <select
                        value={newForm.production_id}
                        onChange={(e) => { updateField('production_id', e.target.value); updateField('set_code', ''); loadSetsForProduction(e.target.value); }}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 bg-white"
                      >
                        <option value="">Select active production…</option>
                        {raiseModalProductions.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} {p.status ? `(${p.status === 'active_build' ? 'Active Build' : p.status.replace('_', ' ')})` : ''}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Supplier */}
                  <div className="space-y-3">
                    <h3 className="text-slate-700 text-xs font-semibold uppercase tracking-wide">Supplier Details</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-medium text-slate-600">Supplier Name <span className="text-red-500">*</span></label>
                          {(isMD || isAccountant || isCoordinator) && (
                            <button
                              type="button"
                              onClick={() => { setQuickSupplierError(''); setShowQuickSupplierModal(true); }}
                              className="text-xs text-blue-600 hover:text-blue-800 font-medium flex items-center gap-1 cursor-pointer"
                            >
                              <Plus size={12} /> Add New Supplier
                            </button>
                          )}
                        </div>
                        <select
                          value={newForm.supplier_name}
                          onChange={(e) => updateField('supplier_name', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 bg-white"
                        >
                          <option value="">Select a supplier...</option>
                          {suppliers.map(s => (
                            <option key={s} value={s}>{s}</option>
                          ))}
                        </select>
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Email</label>
                        <input
                          type="email"
                          value={newForm.supplier_email}
                          onChange={(e) => updateField('supplier_email', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="orders@supplier.com"
                        />
                      </div>
                    </div>
                  </div>

                  {/* Address */}
                  <div className="space-y-3">
                    <h3 className="text-slate-700 text-xs font-semibold uppercase tracking-wide">Address</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Street Name</label>
                        <input
                          type="text"
                          value={newForm.street_name}
                          onChange={(e) => updateField('street_name', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="e.g. 12 Industrial Way"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">City</label>
                        <input
                          type="text"
                          value={newForm.city}
                          onChange={(e) => updateField('city', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="e.g. Manchester"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">County</label>
                        <input
                          type="text"
                          value={newForm.county}
                          onChange={(e) => updateField('county', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="e.g. Greater Manchester"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Zip / Post Code</label>
                        <input
                          type="text"
                          value={newForm.zip_code}
                          onChange={(e) => updateField('zip_code', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="e.g. M1 2AB"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}

              {newStep === 2 && (
                <>
                  {/* PO Details */}
                  <div className="space-y-3">
                    <h3 className="text-slate-700 text-xs font-semibold uppercase tracking-wide">PO Details</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Date of PO</label>
                        <input
                          type="date"
                          value={newForm.date_of_po}
                          onChange={(e) => updateField('date_of_po', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Type of Expenditure</label>
                        <ExpenditureCombobox
                          value={newForm.account_code}
                          onChange={(code) => updateField("account_code", code)}
                          options={expenditureTypes}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Set Code</label>
                        <SetCodeSelect
                          value={newForm.set_code}
                          options={setsCache[newForm.production_id] ?? null}
                          ariaLabel="Set code"
                          onChange={(code) => updateField('set_code', code)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Title <span className="text-red-500">*</span></label>
                        <input
                          type="text"
                          value={newForm.title}
                          onChange={(e) => updateField('title', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="e.g. Paint supplies for Stage 1"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
                        <textarea
                          value={newForm.description}
                          onChange={(e) => updateField('description', e.target.value)}
                          rows={4}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 resize-y"
                          placeholder="Generous space for description..."
                        />
                      </div>
                    </div>
                  </div>

                  {/* Financials */}
                  <div className="space-y-3">
                    <h3 className="text-slate-700 text-xs font-semibold uppercase tracking-wide">Financials</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Net Amount (£) <span className="text-red-500">*</span></label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newForm.net_amount}
                          onChange={(e) => updateField('net_amount', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="0.00"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">VAT (£)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newForm.vat}
                          onChange={(e) => updateField('vat', e.target.value)}
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100"
                          placeholder="0.00"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-600 mb-1">Gross Amount (£) <span className="text-slate-400 font-normal">(auto)</span></label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={newForm.gross_amount}
                          readOnly
                          className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-600 bg-slate-50 outline-none cursor-default"
                          placeholder="0.00"
                        />
                      </div>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Paid From</label>
                      <select
                        value={newForm.paid_from}
                        onChange={(e) => updateField('paid_from', e.target.value)}
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 bg-white"
                      >
                        <option value="supplier_account">Supplier Account</option>
                        <option value="arbuthnot_current_account">Arbuthnot Current Account</option>
                        <option value="charge_card">Charge Card</option>
                        <option value="pleo_charge_card">Pleo Charge Card</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              {newStep === 3 && (
                <div className="space-y-6 text-sm text-slate-700 bg-slate-50 p-5 rounded-xl border border-slate-100">
                  <div className="grid grid-cols-2 gap-y-4 gap-x-6">
                    <div>
                      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Production</p>
                      <p className="font-medium text-slate-900 mt-1">{productions.find(p => p.id === newForm.production_id)?.name || newForm.production_id}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Supplier</p>
                      <p className="font-medium text-slate-900 mt-1">{newForm.supplier_name}</p>
                      <p className="text-xs text-slate-500">{[newForm.street_name, newForm.city, newForm.zip_code].filter(Boolean).join(', ') || 'No address provided'}</p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Title</p>
                      <p className="font-medium text-slate-900 mt-1">{newForm.title}</p>
                    </div>
                    <div className="col-span-2">
                      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Description</p>
                      <p className="mt-1 whitespace-pre-wrap">{newForm.description || '—'}</p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Coding</p>
                      <p className="mt-1">Exp Type: <span className="font-mono">{newForm.account_code || '—'}</span></p>
                      <p>Set: <span className="font-mono">{newForm.set_code || '—'}</span></p>
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Financials</p>
                      <p className="mt-1">Net: {fmt(newForm.net_amount)}</p>
                      <p>VAT: {fmt(newForm.vat)}</p>
                      <p className="font-bold text-slate-900">Gross: {fmt(newForm.gross_amount)}</p>
                      <p className="text-xs mt-1">Paid From: {PAID_FROM_LABEL[newForm.paid_from] || newForm.paid_from}</p>
                    </div>
                    <div className="col-span-2 pt-4 border-t border-slate-200 mt-2 space-y-3">
                      <div className="flex items-center justify-between">
                        <p className="text-xs font-normal text-slate-500 uppercase tracking-wide">Attachments — Pro Forma &amp; Actual Invoice / Receipt (Optional)</p>
                      </div>

                      {/* Segmented selector for Pro Forma vs Actual Invoice / Receipt */}
                      <div>
                        <p className="text-xs text-slate-500 font-normal mb-1.5">Select Attachment Type to Upload</p>
                        <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
                          <button
                            type="button"
                            onClick={() => setNewUploadDocType('pro_forma')}
                            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-normal transition-colors ${
                              newUploadDocType === 'pro_forma'
                                ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <Paperclip size={12} className="-rotate-45" />
                            <span>Pro Forma</span>
                            {newConfirmationFile && <span className="text-emerald-600">✓</span>}
                          </button>
                          <button
                            type="button"
                            onClick={() => setNewUploadDocType('invoice')}
                            className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-normal transition-colors ${
                              newUploadDocType === 'invoice'
                                ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                                : 'text-slate-600 hover:text-slate-900'
                            }`}
                          >
                            <FileText size={12} />
                            <span>Actual Invoice / Receipt</span>
                            {newInvoiceFile && <span className="text-emerald-600">✓</span>}
                          </button>
                        </div>
                      </div>

                      <label className="block w-full border border-dashed border-slate-300 bg-white rounded-lg p-3 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-50/20 transition-colors">
                        <span className="text-slate-600 text-sm font-normal">
                          {newUploadDocType === 'pro_forma'
                            ? (newConfirmationFile ? `Replace Pro Forma (${newConfirmationFile.name})` : 'Click to upload Pro Forma document')
                            : (newInvoiceFile ? `Replace Actual Invoice / Receipt (${newInvoiceFile.name})` : 'Click to upload Actual Invoice / Receipt')}
                        </span>
                        <p className="text-xs text-slate-400 mt-0.5 font-normal">PDF, PNG, JPG up to {MAX_FILE_MB}MB — you can upload one or both</p>
                        <input
                          key={newUploadDocType}
                          type="file"
                          className="hidden"
                          accept=".pdf,.png,.jpg,.jpeg"
                          onChange={e => {
                            const f = e.target.files?.[0] || null;
                            if (!f) return;
                            if (newUploadDocType === 'pro_forma') {
                              setNewConfirmationFile(f);
                            } else {
                              setNewInvoiceFile(f);
                            }
                          }}
                        />
                      </label>

                      {(newConfirmationFile || newInvoiceFile) && (
                        <div className="space-y-1.5">
                          {newConfirmationFile && (
                            <div className="flex items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-3 py-2 text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 shrink-0">Pro Forma</span>
                                <span className="text-slate-700 truncate">{newConfirmationFile.name}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setNewConfirmationFile(null)}
                                className="text-slate-400 hover:text-red-600 shrink-0"
                                title="Remove Pro Forma"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          )}
                          {newInvoiceFile && (
                            <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-lg px-3 py-2 text-xs">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">Actual Invoice / Receipt</span>
                                <span className="text-slate-700 truncate">{newInvoiceFile.name}</span>
                              </div>
                              <button
                                type="button"
                                onClick={() => setNewInvoiceFile(null)}
                                className="text-slate-400 hover:text-red-600 shrink-0"
                                title="Remove Actual Invoice / Receipt"
                              >
                                <X size={14} />
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {formError && (
                <div className="flex items-center gap-2 text-red-600 text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                  <AlertCircle size={13} />
                  {formError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-between px-6 py-4 border-t border-slate-100 bg-slate-50">
              <div>
                {newStep > 1 && (
                  <button
                    onClick={() => setNewStep(s => (s - 1) as 1 | 2 | 3)}
                    className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors"
                  >
                    Back
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setShowNewModal(false)}
                  className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors"
                >
                  Cancel
                </button>
                {newStep < 3 ? (
                  <button
                    onClick={() => {
                      setFormError('');
                      if (newStep === 1 && (!newForm.production_id || !newForm.supplier_name.trim())) {
                        setFormError('Production and Supplier Name are required.');
                        return;
                      }
                      if (newStep === 2 && (!newForm.title.trim() || !newForm.net_amount || !newForm.gross_amount)) {
                        setFormError('Title, Net amount and Gross amount are required.');
                        return;
                      }
                      setNewStep(s => (s + 1) as 1 | 2 | 3);
                    }}
                    className="px-5 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium"
                  >
                    Next
                  </button>
                ) : (
                  <button
                    disabled={formLoading}
                    onClick={handleCreatePO}
                    className="flex items-center gap-2 px-5 py-2 text-sm bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors font-medium disabled:opacity-60"
                  >
                    {formLoading ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />}
                    Create PO
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => { if (!voidLoading) setVoidTarget(null); }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="px-6 py-5 border-b border-slate-100">
              <h2 className="text-slate-900 font-semibold text-lg">Void {voidTarget.po_number}?</h2>
              <p className="text-slate-500 text-xs mt-1">
                The PO stays on record marked VOID and its number is never reused.
                {voidTarget.status === 'approved' && ' Its cost will be removed from the Cost Report.'}
                {' '}You can un-void it later (it returns to Draft).
              </p>
            </div>
            <div className="px-6 py-5 space-y-3">
              <label className="block text-xs font-semibold text-slate-700">Reason (optional)</label>
              <textarea
                rows={3}
                maxLength={1000}
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="e.g. Raised in error, supplier cancelled…"
                className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 outline-none focus:border-blue-400 focus:ring-1 focus:ring-blue-100 resize-none"
              />
              {voidError && (
                <p className="flex items-center gap-1.5 text-red-600 text-xs"><AlertCircle size={13} />{voidError}</p>
              )}
            </div>
            <div className="flex justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl">
              <button
                type="button"
                disabled={voidLoading}
                onClick={() => setVoidTarget(null)}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={voidLoading}
                onClick={handleVoidConfirm}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm bg-rose-600 text-white rounded-lg hover:bg-rose-700 disabled:opacity-50"
              >
                {voidLoading ? <Loader2 size={14} className="animate-spin" /> : <Ban size={14} />}
                Void PO
              </button>
            </div>
          </div>
        </div>
      )}

      {historyPO && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setHistoryPO(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg max-h-[85vh] flex flex-col">
            <div className="flex items-start justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-900 font-semibold text-lg">History — {historyPO.po_number}</h2>
                <p className="text-slate-400 text-xs mt-0.5">{historyPO.supplier_name}</p>
              </div>
              <button onClick={() => setHistoryPO(null)} aria-label="Close history" className="p-1.5 text-slate-400 hover:text-slate-600"><X size={18} /></button>
            </div>
            <div className="px-6 py-4 overflow-y-auto">
              {historyLoading ? (
                <p className="flex items-center gap-2 text-sm text-slate-500 py-6"><Loader2 size={14} className="animate-spin" /> Loading history…</p>
              ) : historyError ? (
                <p className="flex items-center gap-1.5 text-red-600 text-sm py-6"><AlertCircle size={14} />{historyError}</p>
              ) : historyRows.length === 0 ? (
                <p className="text-sm text-slate-500 py-6">No history recorded.</p>
              ) : (
                <ol className="relative border-l border-slate-200 ml-2 space-y-4">
                  {historyRows.map((h) => (
                    <li key={h.id} className="relative ml-4">
                      <span className="absolute -left-[22px] top-1.5 w-3 h-3 rounded-full bg-blue-500 border-2 border-white" />
                      <p className="text-sm font-medium text-slate-800">{PO_HISTORY_LABEL[h.action] ?? h.action.replace(/^po_/, '').replace(/_/g, ' ')}</p>
                      <p className="text-xs text-slate-500">
                        {h.user_name || 'Unknown user'} · {new Date(h.created_at).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                      </p>
                      {(h.action === 'po_voided' || h.action === 'po_reverted_to_draft' || h.action === 'po_recoded') && h.details && (
                        <p className="text-xs text-slate-600 mt-0.5">{h.details}</p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </div>
        </div>
      )}

      {documentsPO && (
        <AttachedDocuments
          owner="purchase_orders"
          ownerId={documentsPO.id}
          name={`${documentsPO.po_number} · ${documentsPO.supplier_name}`}
          defaultUploadOption={
            !documentsPO.confirmation_attachment_url
              ? 'pro_forma'
              : (!documentsPO.invoice_attachment_url && documentsPO.status !== 'voided')
                ? 'invoice'
                : 'supporting'
          }
          uploadOptions={[
            ...(documentsPO.status !== 'voided' ? [{
              value: 'pro_forma',
              label: 'Pro Forma',
              onUpload: async (file: File) => {
                const fd = new FormData();
                fd.append('confirmation', file);
                const res = await purchaseOrdersApi.attachConfirmation(documentsPO.id, fd);
                setDocumentsPO(prev => prev ? { ...prev, ...res.purchase_order } : prev);
                await loadData();
              },
            }] : []),
            ...(documentsPO.status !== 'voided' && !(documentsPO.status === 'approved' && documentsPO.invoice_attachment_url) ? [{
              value: 'invoice',
              label: 'Actual Invoice / Receipt',
              onUpload: async (file: File) => {
                const fd = new FormData();
                fd.append('invoice', file);
                const res = await purchaseOrdersApi.attachInvoice(documentsPO.id, fd);
                setDocumentsPO(prev => prev ? { ...prev, ...res.purchase_order } : prev);
                await loadData();
              },
            }] : []),
            {
              value: 'supporting',
              label: 'Additional Document',
            },
          ]}
          extras={[
            ...(documentsPO.confirmation_attachment_url ? [{
              key: 'pro-forma',
              label: 'Pro Forma',
              fileName: documentsPO.confirmation_attachment_name || 'Pro Forma',
              load: () => purchaseOrdersApi.viewConfirmation(documentsPO.id),
              onRemove: documentsPO.status !== 'approved' && documentsPO.status !== 'voided' ? async () => {
                await purchaseOrdersApi.deleteConfirmation(documentsPO.id);
                setDocumentsPO(prev => prev ? {
                  ...prev,
                  confirmation_attachment_url: null,
                  confirmation_attachment_name: null,
                } as PurchaseOrder : prev);
                await loadData();
              } : undefined,
            }] : []),
            ...(documentsPO.invoice_attachment_url ? [{
              key: 'invoice',
              label: 'Actual Invoice / Receipt',
              fileName: documentsPO.invoice_attachment_name || 'Invoice',
              load: () => purchaseOrdersApi.viewInvoice(documentsPO.id),
              onRemove: documentsPO.status !== 'approved' && documentsPO.status !== 'voided' ? async () => {
                await purchaseOrdersApi.deleteInvoice(documentsPO.id);
                setDocumentsPO(prev => prev ? {
                  ...prev,
                  invoice_attachment_url: null,
                  invoice_attachment_name: null,
                  status: prev.status === 'invoice_received' ? 'submitted' : prev.status,
                } as PurchaseOrder : prev);
                await loadData();
              } : undefined,
            }] : []),
          ]}
          onClose={() => { setDocumentsPO(null); loadData(); }}
        />
      )}

      {/* Unified PO Attachments Modal (Pro Forma & Actual Invoice / Receipt) */}
      {invoiceModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setInvoiceModal(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg">
            <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
              <div>
                <h2 className="text-slate-900 font-normal text-lg">PO Attachments — Pro Forma &amp; Invoice/Receipt</h2>
                <p className="text-slate-400 text-xs mt-0.5 font-normal">{invoiceModal.po_number} · {invoiceModal.supplier_name}</p>
              </div>
              <button
                onClick={() => setInvoiceModal(null)}
                className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors"
              >
                <X size={18} />
              </button>
            </div>

            <div className="px-6 py-5 space-y-5">
              {/* Two Attachment Slots Status */}
              <div className="space-y-2.5">
                <p className="text-xs text-slate-500 font-normal uppercase tracking-wide">Attached Documents (2 Slots)</p>

                {/* Slot 1: Pro Forma */}
                <div className={`flex items-center justify-between gap-3 p-3 rounded-xl border ${
                  invoiceModal.confirmation_attachment_url
                    ? 'bg-blue-50/50 border-blue-200'
                    : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`p-2 rounded-lg border ${
                      invoiceModal.confirmation_attachment_url
                        ? 'bg-white border-blue-200 text-blue-600'
                        : 'bg-white border-slate-200 text-slate-400'
                    }`}>
                      <Paperclip size={16} className="-rotate-45" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs px-2 py-0.5 rounded bg-blue-100 text-blue-700 font-normal">1. Pro Forma</span>
                        {invoiceModal.confirmation_attachment_url && (
                          <span className="text-xs text-emerald-600 font-normal">Attached ✓</span>
                        )}
                      </div>
                      <p className="text-sm text-slate-700 truncate mt-0.5 font-normal" title={invoiceModal.confirmation_attachment_name || undefined}>
                        {invoiceModal.confirmation_attachment_url
                          ? (invoiceModal.confirmation_attachment_name || 'Pro Forma attached')
                          : 'No Pro Forma uploaded yet'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {invoiceModal.confirmation_attachment_url ? (
                      <>
                        <button
                          type="button"
                          onClick={() => purchaseOrdersApi.downloadConfirmation(invoiceModal.id, invoiceModal.confirmation_attachment_name || 'pro-forma')}
                          className="p-1.5 text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                          title="Download Pro Forma"
                        >
                          <Download size={15} />
                        </button>
                        {invoiceModal.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={invoiceLoading}
                          onClick={async () => {
                            if (!confirm('Remove the Pro Forma from this PO?')) return;
                            setInvoiceLoading(true);
                            setInvoiceError('');
                            try {
                              await purchaseOrdersApi.deleteConfirmation(invoiceModal.id);
                              setInvoiceModal({
                                ...invoiceModal,
                                confirmation_attachment_url: null,
                                confirmation_attachment_name: null,
                              } as PurchaseOrder);
                              await loadData();
                            } catch (err: unknown) {
                              setInvoiceError(err instanceof Error ? err.message : 'Failed to remove Pro Forma');
                            } finally {
                              setInvoiceLoading(false);
                            }
                          }}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                          title="Remove Pro Forma"
                        >
                          <Trash2 size={15} />
                        </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setUploadDocType('pro_forma')}
                        className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700 font-normal transition-colors"
                      >
                        Select
                      </button>
                    )}
                  </div>
                </div>

                {/* Slot 2: Actual Invoice / Receipt */}
                <div className={`flex items-center justify-between gap-3 p-3 rounded-xl border ${
                  invoiceModal.invoice_attachment_url
                    ? 'bg-emerald-50/50 border-emerald-200'
                    : 'bg-slate-50 border-slate-200'
                }`}>
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`p-2 rounded-lg border ${
                      invoiceModal.invoice_attachment_url
                        ? 'bg-white border-emerald-200 text-emerald-600'
                        : 'bg-white border-slate-200 text-slate-400'
                    }`}>
                      <FileText size={16} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs px-2 py-0.5 rounded bg-emerald-100 text-emerald-700 font-normal">2. Actual Invoice / Receipt</span>
                        {invoiceModal.invoice_attachment_url && (
                          <span className="text-xs text-emerald-600 font-normal">Attached ✓</span>
                        )}
                      </div>
                      <p className="text-sm text-slate-700 truncate mt-0.5 font-normal" title={invoiceModal.invoice_attachment_name || undefined}>
                        {invoiceModal.invoice_attachment_url
                          ? (invoiceModal.invoice_attachment_name || 'Actual Invoice / Receipt attached')
                          : 'No Actual Invoice / Receipt uploaded yet'}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {invoiceModal.invoice_attachment_url ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              const res = await purchaseOrdersApi.downloadInvoice(invoiceModal.id);
                              if (res.url) window.open(res.url, '_blank');
                            } catch (err: unknown) {
                              setInvoiceError(err instanceof Error ? err.message : 'Download failed');
                            }
                          }}
                          className="p-1.5 text-blue-600 hover:bg-blue-100 rounded-lg transition-colors"
                          title="Download Actual Invoice / Receipt"
                        >
                          <Download size={15} />
                        </button>
                        {invoiceModal.status !== 'approved' && (
                        <button
                          type="button"
                          disabled={invoiceLoading}
                          onClick={async () => {
                            if (!confirm('Remove the Actual Invoice / Receipt from this PO?')) return;
                            setInvoiceLoading(true);
                            setInvoiceError('');
                            try {
                              await purchaseOrdersApi.deleteInvoice(invoiceModal.id);
                              setInvoiceModal({
                                ...invoiceModal,
                                invoice_attachment_url: null,
                                invoice_attachment_name: null,
                                status: invoiceModal.status === 'invoice_received' ? 'submitted' : invoiceModal.status,
                              } as PurchaseOrder);
                              await loadData();
                            } catch (err: unknown) {
                              setInvoiceError(err instanceof Error ? err.message : 'Delete failed');
                            } finally {
                              setInvoiceLoading(false);
                            }
                          }}
                          className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                          title="Remove Actual Invoice / Receipt"
                        >
                          <Trash2 size={15} />
                        </button>
                        )}
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setUploadDocType('invoice')}
                        className="text-xs px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-600 hover:border-blue-300 hover:text-blue-700 font-normal transition-colors"
                      >
                        Select
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Document Upload Section with Option for Pro Forma or Actual Receipt/Invoice */}
              <div className="pt-3 border-t border-slate-100 space-y-3">
                <div>
                  <label className="block text-xs text-slate-500 font-normal uppercase tracking-wide mb-2">
                    Upload Document — Choose Attachment Type
                  </label>
                  <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setUploadDocType('pro_forma')}
                      className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-normal transition-colors ${
                        uploadDocType === 'pro_forma'
                          ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Paperclip size={13} className="-rotate-45" />
                      <span>Pro Forma</span>
                      {confirmationFile && <span className="text-emerald-600">✓</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => setUploadDocType('invoice')}
                      className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-md text-xs font-normal transition-colors ${
                        uploadDocType === 'invoice'
                          ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText size={13} />
                      <span>Actual Invoice / Receipt</span>
                      {invoiceFile && <span className="text-emerald-600">✓</span>}
                    </button>
                  </div>
                </div>

                {uploadDocType === 'invoice' && invoiceModal.status === 'approved' && Boolean(invoiceModal.invoice_attachment_url) ? (
                  <div className="flex flex-col items-center justify-center w-full h-24 border border-slate-200 bg-slate-50 rounded-xl px-4 text-center">
                    <span className="text-slate-600 text-xs font-normal">
                      Actual Invoice / Receipt on an approved PO is locked for audit compliance.
                    </span>
                    <span className="text-slate-400 text-xs mt-0.5 font-normal">
                      Revert the PO to Draft if you need to replace the invoice.
                    </span>
                  </div>
                ) : (
                  <label className="flex flex-col items-center justify-center w-full h-28 border-2 border-dashed border-slate-200 rounded-xl cursor-pointer hover:border-blue-400 hover:bg-blue-50/30 transition-colors px-4 text-center">
                    <Upload size={20} className="text-slate-400 mb-1.5" />
                    <span className="text-slate-700 text-sm font-normal">
                      {uploadDocType === 'pro_forma'
                        ? (confirmationFile
                          ? `Selected Pro Forma: ${confirmationFile.name}`
                          : invoiceModal.confirmation_attachment_url
                            ? 'Click to replace Pro Forma'
                            : 'Click to select Pro Forma file')
                        : (invoiceFile
                          ? `Selected Actual Invoice / Receipt: ${invoiceFile.name}`
                          : invoiceModal.invoice_attachment_url
                            ? 'Click to replace Actual Invoice / Receipt'
                            : 'Click to select Actual Invoice / Receipt file')}
                    </span>
                    <span className="text-slate-400 text-xs mt-0.5 font-normal">PDF, PNG, JPG up to {MAX_FILE_MB}MB</span>
                    <input
                      key={uploadDocType}
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0] ?? null;
                        if (!f) return;
                        if (uploadDocType === 'pro_forma') {
                          setConfirmationFile(f);
                        } else {
                          setInvoiceFile(f);
                        }
                        setInvoiceError('');
                      }}
                    />
                  </label>
                )}

                {/* Queued files ready to upload */}
                {(confirmationFile || invoiceFile) && (
                  <div className="space-y-1.5">
                    {confirmationFile && (
                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-xs">
                        <span className="text-blue-800 truncate font-normal">
                          Ready to upload <strong>Pro Forma</strong>: {confirmationFile.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setConfirmationFile(null)}
                          className="text-blue-600 hover:text-red-600 shrink-0"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}
                    {invoiceFile && (
                      <div className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs">
                        <span className="text-emerald-800 truncate font-normal">
                          Ready to upload <strong>Actual Invoice / Receipt</strong>: {invoiceFile.name}
                        </span>
                        <button
                          type="button"
                          onClick={() => setInvoiceFile(null)}
                          className="text-emerald-600 hover:text-red-600 shrink-0"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {invoiceError && (
                <div className="flex items-center gap-2 text-red-600 text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                  <AlertCircle size={13} />
                  {invoiceError}
                </div>
              )}
            </div>

            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl">
              <button
                onClick={() => setInvoiceModal(null)}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors font-normal"
              >
                Close
              </button>
              <button
                disabled={(!invoiceFile && !confirmationFile) || invoiceLoading}
                onClick={handleAttachInvoice}
                className="flex items-center gap-2 px-5 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-normal disabled:opacity-50"
              >
                {invoiceLoading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}
                {confirmationFile && invoiceFile
                  ? 'Upload Both Attachments'
                  : confirmationFile
                    ? 'Upload Pro Forma'
                    : invoiceFile
                      ? 'Upload Actual Invoice / Receipt'
                      : uploadDocType === 'pro_forma'
                        ? 'Upload Pro Forma'
                        : 'Upload Actual Invoice / Receipt'}
              </button>
            </div>
          </div>
        </div>
      )}

      {recodePO && <PORecodeModal po={recodePO} productions={productions} onClose={()=>setRecodePO(null)} onDone={loadData}/>}
      {/* Edit PO Modal — draft only */}
      {editPO && (
        <div className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto">
          <div className="absolute inset-0 bg-black/40" onClick={() => setEditPO(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] flex flex-col my-8">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100 bg-white rounded-t-2xl shrink-0">
              <div>
                <h2 className="text-slate-900 font-semibold text-lg">Edit Purchase Order</h2>
                <p className="text-slate-400 text-xs mt-0.5">{editPO.po_number} — Draft</p>
              </div>
              <button onClick={() => setEditPO(null)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="px-6 py-5 space-y-5 overflow-y-auto">
              {editError && (
                <div className="flex items-center gap-2 text-red-600 text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                  <AlertCircle size={13} />{editError}
                </div>
              )}
              {/* Supplier */}
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">Supplier Details</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Name *</label>
                    <select
                      value={editForm.supplier_name}
                      onChange={e => {
                        const val = e.target.value;
                        const data = getSupplierData(val);
                        const supplierRecord = suppliersList.find(s => s.name.toLowerCase() === val.trim().toLowerCase());
                        setEditForm(f => ({
                          ...f,
                          supplier_id: supplierRecord?.id || '',
                          supplier_name: val,
                          supplier_email: data?.email ? data.email : f.supplier_email,
                          street_name: data?.street_name ? data.street_name : f.street_name,
                          city: data?.city ? data.city : f.city,
                          county: data?.county ? data.county : f.county,
                          zip_code: data?.zip_code ? data.zip_code : f.zip_code,
                        }));
                      }}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    >
                      <option value="">Select a supplier...</option>
                      {suppliers.map(s => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Email</label>
                    <input type="email" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.supplier_email} onChange={e => setEditForm(f => ({ ...f, supplier_email: e.target.value }))} />
                  </div>
                </div>
              </div>
              {/* Address */}
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">Address</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Street Name</label>
                    <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.street_name} onChange={e => setEditForm(f => ({ ...f, street_name: e.target.value }))} placeholder="e.g. 12 Industrial Way" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">City</label>
                    <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.city} onChange={e => setEditForm(f => ({ ...f, city: e.target.value }))} placeholder="e.g. Manchester" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">County</label>
                    <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.county} onChange={e => setEditForm(f => ({ ...f, county: e.target.value }))} placeholder="e.g. Greater Manchester" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Zip / Post Code</label>
                    <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.zip_code} onChange={e => setEditForm(f => ({ ...f, zip_code: e.target.value }))} placeholder="e.g. M1 2AB" />
                  </div>
                </div>
              </div>
              {/* PO Details */}
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">PO Details</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Date</label>
                    <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.date_of_po} onChange={e => setEditForm(f => ({ ...f, date_of_po: e.target.value }))} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Production *</label>
                    <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.production_id} onChange={e => { setEditForm(f => ({ ...f, production_id: e.target.value, set_code: '' })); loadSetsForProduction(e.target.value); }}>
                      <option value="">— Select —</option>
                      {productions.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Set Code</label>
                    <SetCodeSelect
                      value={editForm.set_code}
                      options={setsCache[editForm.production_id] ?? null}
                      ariaLabel="Set code"
                      onChange={code => setEditForm(f => ({ ...f, set_code: code }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div className="col-span-2">
                    <label className="block text-xs font-medium text-slate-500 mb-1 uppercase tracking-wider">Type of Expenditure</label>
                    <ExpenditureCombobox
                      value={editForm.account_code}
                      onChange={(code) => setEditForm(f => ({ ...f, account_code: code }))}
                      options={expenditureTypes}
                      inputClassName="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Department</label>
                    <select
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                      value={editForm.department}
                      onChange={e => setEditForm(f => ({ ...f, department: e.target.value, custom_department: e.target.value === 'Other' ? f.custom_department : '' }))}
                    >
                      <option value="">— Select department —</option>
                      {DEPARTMENTS.map(d => <option key={d} value={d}>{d}</option>)}
                      <option value="Other">Other / Custom</option>
                    </select>
                  </div>
                  {editForm.department === 'Other' && (
                    <div>
                      <label className="block text-xs font-medium text-slate-600 mb-1">Custom Department *</label>
                      <input
                        className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                        value={editForm.custom_department}
                        onChange={e => setEditForm(f => ({ ...f, custom_department: e.target.value }))}
                        placeholder="Enter department name"
                      />
                    </div>
                  )}
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Title *</label>
                    <input className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.title} onChange={e => setEditForm(f => ({ ...f, title: e.target.value }))} />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
                    {/* FB-04 (Ben items 7 & 27-Nov): multi-line box that opens to the full text (a one-line
                        input dropped the line breaks and hid the body); grows as you type, scrolls past 60% of the screen */}
                    <AutoGrowTextarea
                      aria-label="Description"
                      value={editForm.description}
                      onChange={v => setEditForm(f => ({ ...f, description: v }))}
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm resize-y focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>
              {/* Financials */}
              <div>
                <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide mb-3">Financials</p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Net (£) *</label>
                    <input type="number" step="0.01" min="0" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.net_amount} onChange={e => setEditForm(f => {
                      const net = parseFloat(e.target.value) || 0;
                      return { ...f, net_amount: e.target.value, vat: (net * 0.20).toFixed(2), gross_amount: (net * 1.20).toFixed(2) };
                    })} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">VAT (£)</label>
                    <input type="number" step="0.01" min="0" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.vat} onChange={e => setEditForm(f => {
                      const net = parseFloat(f.net_amount) || 0;
                      const vat = parseFloat(e.target.value) || 0;
                      return { ...f, vat: e.target.value, gross_amount: (net + vat).toFixed(2) };
                    })} />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Gross (£) <span className="text-slate-400 font-normal">(auto)</span></label>
                    <input type="number" step="0.01" min="0" readOnly className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-600 bg-slate-50 cursor-default" value={editForm.gross_amount} />
                  </div>
                </div>
                <div className="mt-4">
                  <label className="block text-xs font-medium text-slate-600 mb-1">Paid From</label>
                  <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500" value={editForm.paid_from} onChange={e => setEditForm(f => ({ ...f, paid_from: e.target.value }))}>
                    <option value="supplier_account">Supplier Account</option>
                    <option value="arbuthnot_current_account">Arbuthnot Current Account</option>
                    <option value="charge_card">Charge Card</option>
                    <option value="pleo_charge_card">Pleo Charge Card</option>
                  </select>
                </div>
              </div>

              {/* Attachments — Pro Forma & Actual Invoice / Receipt */}
              <div>
                <p className="text-xs font-normal text-slate-500 uppercase tracking-wide mb-2">Attachments — Pro Forma &amp; Actual Invoice / Receipt</p>
                <div className="space-y-3 bg-slate-50 p-4 rounded-xl border border-slate-200">
                  <div>
                    <p className="text-xs text-slate-500 font-normal mb-1.5">Select Attachment Type to Upload</p>
                    <div className="grid grid-cols-2 gap-1.5 bg-slate-200/70 p-1 rounded-lg">
                      <button
                        type="button"
                        onClick={() => setEditUploadDocType('pro_forma')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-normal transition-colors ${
                          editUploadDocType === 'pro_forma'
                            ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <Paperclip size={12} className="-rotate-45" />
                        <span>Pro Forma</span>
                        {(editProFormaFile || editPO.confirmation_attachment_url) && <span className="text-emerald-600">✓</span>}
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditUploadDocType('invoice')}
                        className={`flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-normal transition-colors ${
                          editUploadDocType === 'invoice'
                            ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <FileText size={12} />
                        <span>Actual Invoice / Receipt</span>
                        {(editInvoiceFile || editPO.invoice_attachment_url) && <span className="text-emerald-600">✓</span>}
                      </button>
                    </div>
                  </div>

                  <label className="block w-full border border-dashed border-slate-300 bg-white rounded-lg p-3 text-center cursor-pointer hover:border-blue-400 hover:bg-blue-50/20 transition-colors">
                    <span className="text-slate-600 text-sm font-normal">
                      {editUploadDocType === 'pro_forma'
                        ? (editProFormaFile
                          ? `Selected Pro Forma: ${editProFormaFile.name}`
                          : editPO.confirmation_attachment_url
                            ? `Click to replace Pro Forma (${editPO.confirmation_attachment_name || 'Attached'})`
                            : 'Click to upload Pro Forma')
                        : (editInvoiceFile
                          ? `Selected Actual Invoice / Receipt: ${editInvoiceFile.name}`
                          : editPO.invoice_attachment_url
                            ? `Click to replace Actual Invoice / Receipt (${editPO.invoice_attachment_name || 'Attached'})`
                            : 'Click to upload Actual Invoice / Receipt')}
                    </span>
                    <p className="text-xs text-slate-400 mt-0.5 font-normal">PDF, PNG, JPG up to {MAX_FILE_MB}MB — both can be attached</p>
                    <input
                      key={editUploadDocType}
                      type="file"
                      className="hidden"
                      accept=".pdf,.png,.jpg,.jpeg"
                      onChange={e => {
                        const f = e.target.files?.[0] || null;
                        if (!f) return;
                        if (editUploadDocType === 'pro_forma') {
                          setEditProFormaFile(f);
                        } else {
                          setEditInvoiceFile(f);
                        }
                      }}
                    />
                  </label>

                  {(editProFormaFile || editInvoiceFile || editPO.confirmation_attachment_url || editPO.invoice_attachment_url) && (
                    <div className="space-y-1.5 text-xs">
                      {(editProFormaFile || editPO.confirmation_attachment_url) && (
                        <div className="flex items-center justify-between gap-2 bg-white border border-blue-200 rounded-lg px-3 py-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 shrink-0">Pro Forma</span>
                            <span className="text-slate-700 truncate">
                              {editProFormaFile ? `${editProFormaFile.name} (new)` : (editPO.confirmation_attachment_name || 'Attached')}
                            </span>
                          </div>
                          {editProFormaFile && (
                            <button type="button" onClick={() => setEditProFormaFile(null)} className="text-slate-400 hover:text-red-600 shrink-0">
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      )}
                      {(editInvoiceFile || editPO.invoice_attachment_url) && (
                        <div className="flex items-center justify-between gap-2 bg-white border border-emerald-200 rounded-lg px-3 py-1.5">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">Actual Invoice / Receipt</span>
                            <span className="text-slate-700 truncate">
                              {editInvoiceFile ? `${editInvoiceFile.name} (new)` : (editPO.invoice_attachment_name || 'Attached')}
                            </span>
                          </div>
                          {editInvoiceFile && (
                            <button type="button" onClick={() => setEditInvoiceFile(null)} className="text-slate-400 hover:text-red-600 shrink-0">
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl shrink-0">
              <button onClick={() => setEditPO(null)} className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors">
                Cancel
              </button>
              <button
                disabled={editLoading}
                onClick={handleSaveEdit}
                className="flex items-center gap-2 px-5 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium disabled:opacity-60"
              >
                {editLoading ? <Loader2 size={14} className="animate-spin" /> : <Pencil size={14} />}
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submit without invoice confirmation modal */}
      {submitConfirmPO && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => { setSubmitConfirmPO(null); setSubmitConfirmInvoiceFile(null); setSubmitConfirmProFormaFile(null); }} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-md">
            <div className="px-6 pt-6 pb-3">
              <div className="flex items-center justify-center w-12 h-12 rounded-full bg-amber-50 mb-4 mx-auto">
                <AlertCircle size={24} className="text-amber-500" />
              </div>
              <h2 className="text-slate-900 font-normal text-lg text-center">Submit Purchase Order</h2>
              <p className="text-slate-500 text-sm text-center mt-2 font-normal">
                No Actual Invoice / Receipt is attached to <span className="text-slate-800">{submitConfirmPO.po_number}</span>. You can attach a <strong>Pro Forma</strong> or <strong>Actual Invoice / Receipt</strong> now, or submit directly.
              </p>

              <div className="mt-4 border border-slate-200 rounded-xl p-4 bg-slate-50 space-y-3">
                <div>
                  <label className="block text-xs font-normal text-slate-600 mb-1.5">Select Attachment Type (Optional)</label>
                  <div className="grid grid-cols-2 gap-1.5 bg-slate-200/70 p-1 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setSubmitConfirmDocType('pro_forma')}
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-normal transition-colors ${
                        submitConfirmDocType === 'pro_forma'
                          ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Paperclip size={12} className="-rotate-45" />
                      <span>Pro Forma</span>
                      {(submitConfirmProFormaFile || submitConfirmPO.confirmation_attachment_url) && <span className="text-emerald-600">✓</span>}
                    </button>
                    <button
                      type="button"
                      onClick={() => setSubmitConfirmDocType('invoice')}
                      className={`flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-normal transition-colors ${
                        submitConfirmDocType === 'invoice'
                          ? 'bg-white text-blue-700 shadow-2xs border border-blue-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <FileText size={12} />
                      <span>Actual Invoice / Receipt</span>
                      {submitConfirmInvoiceFile && <span className="text-emerald-600">✓</span>}
                    </button>
                  </div>
                </div>

                <input
                  key={submitConfirmDocType}
                  type="file"
                  accept=".pdf,.jpg,.jpeg,.png"
                  onChange={(e) => {
                    const f = e.target.files?.[0] || null;
                    if (!f) return;
                    if (submitConfirmDocType === 'pro_forma') {
                      setSubmitConfirmProFormaFile(f);
                    } else {
                      setSubmitConfirmInvoiceFile(f);
                    }
                  }}
                  className="w-full text-xs file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-normal file:bg-blue-50 file:text-blue-700 hover:file:bg-blue-100"
                />

                {(submitConfirmProFormaFile || submitConfirmInvoiceFile) && (
                  <div className="space-y-1 text-xs">
                    {submitConfirmProFormaFile && (
                      <div className="flex items-center justify-between bg-white border border-blue-200 rounded px-2.5 py-1">
                        <span className="text-blue-700 truncate">Pro Forma: {submitConfirmProFormaFile.name}</span>
                        <button type="button" onClick={() => setSubmitConfirmProFormaFile(null)} className="text-slate-400 hover:text-red-600"><X size={12} /></button>
                      </div>
                    )}
                    {submitConfirmInvoiceFile && (
                      <div className="flex items-center justify-between bg-white border border-emerald-200 rounded px-2.5 py-1">
                        <span className="text-emerald-700 truncate">Invoice: {submitConfirmInvoiceFile.name}</span>
                        <button type="button" onClick={() => setSubmitConfirmInvoiceFile(null)} className="text-slate-400 hover:text-red-600"><X size={12} /></button>
                      </div>
                    )}
                  </div>
                )}
              </div>

            </div>
            <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-slate-100 bg-slate-50 rounded-b-2xl">
              <button
                onClick={() => { setSubmitConfirmPO(null); setSubmitConfirmInvoiceFile(null); setSubmitConfirmProFormaFile(null); }}
                className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors"
              >
                Cancel
              </button>
              <button
                disabled={actionLoading === submitConfirmPO.id + ':submit'}
                onClick={() => {
                  const id = submitConfirmPO.id;
                  handleAction(id, 'submit', async () => {
                    if (submitConfirmProFormaFile) {
                      const fd = new FormData();
                      fd.append('confirmation', submitConfirmProFormaFile);
                      await purchaseOrdersApi.attachConfirmation(id, fd);
                    }
                    if (submitConfirmInvoiceFile) {
                      const formData = new FormData();
                      formData.append('invoice', submitConfirmInvoiceFile);
                      await purchaseOrdersApi.attachInvoice(id, formData);
                    }
                    await purchaseOrdersApi.submit(id);
                    setSubmitConfirmPO(null);
                    setSubmitConfirmInvoiceFile(null);
                    setSubmitConfirmProFormaFile(null);
                    await loadData();
                  }, (msg) => setActionError(msg ? { id, msg } : null));
                }}
                className="px-5 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-normal disabled:opacity-60"
              >
                {actionLoading === submitConfirmPO.id + ':submit' ? <Loader2 size={14} className="animate-spin" /> : 'Yes, Submit'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Supplier Overview Modal */}
      {supplierOverviewModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setSupplierOverviewModal(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-lg">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <h2 className="text-slate-900 font-semibold text-lg">Supplier Overview</h2>
              <button onClick={() => setSupplierOverviewModal(null)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="p-6">
              <p className="text-sm text-slate-600">Quick snapshot for <strong>{supplierOverviewModal}</strong></p>
              <div className="mt-4 p-4 bg-slate-50 rounded-lg border border-slate-100">
                <p className="text-xs text-slate-500 mb-2">Total POs:</p>
                <p className="font-semibold text-slate-900">{pos.filter(p => p.supplier_name === supplierOverviewModal).length}</p>

                <p className="text-xs text-slate-500 mt-4 mb-2">Total Spent (Gross):</p>
                <p className="font-semibold text-slate-900">
                  {fmt(pos.filter(p => p.supplier_name === supplierOverviewModal).reduce((acc, p) => acc + parseFloat(p.gross_amount), 0).toFixed(2))}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* View Full PO Modal */}
      {viewFullPO && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="absolute inset-0 bg-black/40" onClick={() => setViewFullPO(null)} />
          <div className="relative bg-white rounded-2xl shadow-2xl w-full max-w-2xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-900 font-semibold text-lg">Purchase Order {viewFullPO.po_number}</h2>
                <p className="text-slate-400 text-xs mt-0.5">{viewFullPO.status.toUpperCase()}</p>
              </div>
              <button onClick={() => setViewFullPO(null)} className="p-2 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded-lg transition-colors">
                <X size={18} />
              </button>
            </div>
            <div className="px-6 py-5 bg-white space-y-8">
              <div>
                <h3 className="text-lg font-bold text-slate-800 mb-1">
                  {viewFullPO.title || viewFullPO.supplier_name}
                </h3>
                {viewFullPO.title && (
                  <p className="text-sm text-slate-500">{viewFullPO.supplier_name}</p>
                )}
                <p className="text-sm text-slate-700 whitespace-pre-wrap mt-2">{viewFullPO.description || 'No description provided'}</p>
              </div>
              <div className="grid grid-cols-2 gap-y-4 gap-x-6 bg-slate-50 p-5 rounded-xl border border-slate-100">
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Production</p>
                  <p className="font-medium text-slate-900 mt-1">{viewFullPO.prod_name || viewFullPO.production_id}</p>
                  <p className="text-xs text-slate-500 mt-1">Date: {fmtDate(viewFullPO.date_of_po)}</p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Supplier</p>
                  <p className="font-medium text-slate-900 mt-1">{viewFullPO.supplier_name}</p>
                  {([
                    viewFullPO.supplier_address || viewFullPO.street_name,
                    [viewFullPO.city, viewFullPO.county].filter(Boolean).join(', '),
                    viewFullPO.zip_code
                  ].filter(Boolean).length > 0) && (
                    <p className="text-xs text-slate-500 mt-0.5">
                      {[
                        viewFullPO.supplier_address || viewFullPO.street_name,
                        [viewFullPO.city, viewFullPO.county].filter(Boolean).join(', '),
                        viewFullPO.zip_code
                      ].filter(Boolean).join(', ')}
                    </p>
                  )}
                  {viewFullPO.supplier_email && <p className="text-xs text-slate-500 mt-0.5">✉ {viewFullPO.supplier_email}</p>}
                  {viewFullPO.supplier_phone && <p className="text-xs text-slate-500 mt-0.5">☎ {viewFullPO.supplier_phone}</p>}
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Coding</p>
                  <p className="mt-1">Exp Type: <span className="font-mono">{viewFullPO.account_code || '—'}</span></p>
                  <p className="mt-1">Set: <span className="font-mono">{viewFullPO.set_code || '—'}</span></p>
                </div>
                <div>
                  <p className="text-xs font-semibold text-slate-400 uppercase tracking-wide">Financials</p>
                  <p className="mt-1">Net: {fmt(viewFullPO.net_amount)}</p>
                  <p>VAT: {fmt(viewFullPO.vat)}</p>
                  <p className="font-bold text-slate-900">Gross: {fmt(viewFullPO.gross_amount)}</p>
                  <p className="text-xs mt-1">Paid From: {PAID_FROM_LABEL[viewFullPO.paid_from] || viewFullPO.paid_from}</p>
                </div>
              </div>

              <div className="mt-4 p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
                <div className="flex items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-1.5 font-normal text-slate-800">
                    <Paperclip size={13} className="text-slate-500 -rotate-45" />
                    <span>Attached Documents (Pro Forma &amp; Actual Invoice / Receipt)</span>
                  </div>
                  {!isGuest && viewFullPO.status !== 'voided' && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = viewFullPO;
                        setViewFullPO(null);
                        openAttachmentModal(target);
                      }}
                      className="inline-flex items-center gap-1 text-xs px-2.5 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-700 font-normal transition-colors"
                    >
                      <Upload size={12} />
                      <span>Upload / Manage</span>
                    </button>
                  )}
                </div>
                <div className="space-y-2">
                  {/* Slot 1: Pro Forma */}
                  <div className="flex items-center justify-between gap-3 bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="flex items-center gap-2 min-w-0">
                      <Paperclip size={13} className={viewFullPO.confirmation_attachment_url ? 'text-blue-600 shrink-0 -rotate-45' : 'text-slate-300 shrink-0 -rotate-45'} />
                      <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200 shrink-0">Pro Forma</span>
                      <span className={`truncate ${viewFullPO.confirmation_attachment_url ? 'text-slate-700' : 'text-slate-400 italic'}`}>
                        {viewFullPO.confirmation_attachment_url ? (viewFullPO.confirmation_attachment_name || 'Attached') : 'Not uploaded yet'}
                      </span>
                    </div>
                    {viewFullPO.confirmation_attachment_url ? (
                      <button
                        type="button"
                        onClick={() => purchaseOrdersApi.downloadConfirmation(viewFullPO.id, viewFullPO.confirmation_attachment_name || 'order-confirmation')}
                        className="text-xs text-blue-600 hover:text-blue-800 font-normal shrink-0 px-2 py-1 rounded bg-blue-50 border border-blue-200"
                      >
                        Download
                      </button>
                    ) : (!isGuest && viewFullPO.status !== 'voided' && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = viewFullPO;
                          setViewFullPO(null);
                          openAttachmentModal(target, 'pro_forma');
                        }}
                        className="text-xs text-slate-600 hover:text-blue-700 font-normal shrink-0 px-2 py-1 rounded bg-slate-50 border border-slate-200"
                      >
                        + Attach
                      </button>
                    ))}
                  </div>
                  {/* Slot 2: Actual Invoice / Receipt */}
                  <div className="flex items-center justify-between gap-3 bg-white p-2.5 rounded-lg border border-slate-200">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 size={13} className={viewFullPO.invoice_attachment_url ? 'text-emerald-600 shrink-0' : 'text-slate-300 shrink-0'} />
                      <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">Actual Invoice / Receipt</span>
                      <span className={`truncate ${viewFullPO.invoice_attachment_url ? 'text-slate-700' : 'text-slate-400 italic'}`}>
                        {viewFullPO.invoice_attachment_url ? (viewFullPO.invoice_attachment_name || 'Attached') : 'Not uploaded yet'}
                      </span>
                    </div>
                    {viewFullPO.invoice_attachment_url ? (
                      <button
                        type="button"
                        onClick={() => {
                          const url = viewFullPO.invoice_attachment_url!.startsWith('http') ? viewFullPO.invoice_attachment_url! : encodeURI(decodeURI(viewFullPO.invoice_attachment_url!));
                          window.open(url, '_blank', 'noopener,noreferrer');
                        }}
                        className="text-xs text-emerald-600 hover:text-emerald-800 font-normal shrink-0 px-2 py-1 rounded bg-emerald-50 border border-emerald-200"
                      >
                        View
                      </button>
                    ) : (!isGuest && viewFullPO.status !== 'voided' && (
                      <button
                        type="button"
                        onClick={() => {
                          const target = viewFullPO;
                          setViewFullPO(null);
                          openAttachmentModal(target, 'invoice');
                        }}
                        className="text-xs text-slate-600 hover:text-blue-700 font-normal shrink-0 px-2 py-1 rounded bg-slate-50 border border-slate-200"
                      >
                        + Attach
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="mt-4 p-3.5 bg-blue-50/70 border border-blue-100 rounded-xl text-xs text-blue-900">
                <p className="font-semibold text-blue-950 mb-1">Invoice Submission Information</p>
                <p className="text-blue-800">
                  Send PDF invoices to <strong className="text-blue-950 font-mono">invoice@constructscenery.co.uk</strong> quoting PO <strong className="text-blue-950 font-mono">{viewFullPO.po_number}</strong>.
                </p>
                <p className="text-blue-700 mt-0.5">
                  Addressed to: Construct Scenery Limited, Unit 4C Canal Wharf, Station Road, Langley, SL3 6EG
                </p>
              </div>
            </div>
            <div className="px-6 py-4 border-t border-slate-100 bg-slate-50 flex justify-between items-center">
              <button 
                type="button"
                onClick={async () => {
                  try {
                    await purchaseOrdersApi.downloadPdf(viewFullPO.id, viewFullPO.po_number);
                  } catch (err) {
                    console.error('Download PDF failed:', err);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors shadow-sm"
              >
                <Download size={14} className="text-slate-500" /> Download PDF
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await printPdfBlob(await purchaseOrdersApi.getPdfBlob(viewFullPO.id), `${viewFullPO.po_number}.pdf`);
                  } catch (err) {
                    console.error('Print PDF failed:', err);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors shadow-sm mr-auto ml-2"
              >
                <Printer size={14} className="text-slate-500" /> Print
              </button>
              <button onClick={() => setViewFullPO(null)} className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Production Modal */}
      {showQuickProdModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40" onClick={() => { if (!quickProdLoading) setShowQuickProdModal(false); }}>
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[92vh] flex flex-col" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-3 border-b border-slate-100 flex-shrink-0">
              <h2 className="text-slate-900 font-semibold text-sm">New Production</h2>
              <button onClick={() => setShowQuickProdModal(false)} className="text-slate-400 hover:text-slate-600 transition-colors"><X size={16} /></button>
            </div>
            <form onSubmit={handleQuickAddProduction} className="px-5 py-4 space-y-3 overflow-y-auto flex-1">
              {quickProdError && <p className="text-red-600 text-xs bg-red-50 rounded-lg px-3 py-2">{quickProdError}</p>}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Production Name *</label>
                <input
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  placeholder="e.g. Meridian"
                  value={quickProdForm.name}
                  onChange={(e) => setQuickProdForm(f => ({ ...f, name: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Production Company</label>
                  <input
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. Lionsgate UK"
                    value={quickProdForm.production_company}
                    onChange={(e) => setQuickProdForm(f => ({ ...f, production_company: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Production Designer</label>
                  <input
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. Helena Portman"
                    value={quickProdForm.production_designer}
                    onChange={(e) => setQuickProdForm(f => ({ ...f, production_designer: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Production Type</label>
                  <input
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    placeholder="e.g. Feature Film"
                    value={quickProdForm.production_type}
                    onChange={(e) => setQuickProdForm(f => ({ ...f, production_type: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Initial Status</label>
                  <select
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500 bg-white"
                    value={quickProdForm.status}
                    onChange={(e) => setQuickProdForm(f => ({ ...f, status: e.target.value as ProductionStatus }))}
                  >
                    <option value="pre_production">Pre-Production</option>
                    <option value="active_build">Active Build</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Start Date</label>
                  <input
                    type="date"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={quickProdForm.start_date}
                    onChange={(e) => setQuickProdForm(f => ({ ...f, start_date: e.target.value }))}
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">End Date</label>
                  <input
                    type="date"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    value={quickProdForm.end_date}
                    onChange={(e) => setQuickProdForm(f => ({ ...f, end_date: e.target.value }))}
                  />
                </div>
              </div>

              {/* Contract Type Selector */}
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-2">Contract Type *</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { type: 'on_a_price' as ContractType, label: 'On a Price', desc: 'Fixed fee agreed with production. Internal cost tracking only.' },
                    { type: 'cost_plus' as ContractType, label: 'Cost Plus', desc: 'All costs recharged with margin. Cost report shared with production.' },
                  ].map(ct => (
                    <button
                      key={ct.type}
                      type="button"
                      onClick={() => setQuickProdForm(f => ({ ...f, contract_type: ct.type }))}
                      className={`text-left px-3 py-2 rounded-lg border-2 transition-all ${quickProdForm.contract_type === ct.type
                          ? 'border-blue-500 bg-blue-50'
                          : 'border-slate-200 hover:border-slate-300 bg-white'
                        }`}
                    >
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="text-xs font-semibold text-slate-800">{ct.label}</span>
                        {quickProdForm.contract_type === ct.type && <span className="text-xs text-blue-600 font-semibold bg-blue-100 px-1 py-0.5 rounded">✓</span>}
                      </div>
                      <p className="text-xs text-slate-500 leading-snug">{ct.desc}</p>
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button type="button" onClick={() => setShowQuickProdModal(false)} className="px-4 py-2 text-sm text-slate-600 hover:text-slate-800 transition-colors">Cancel</button>
                <button type="submit" disabled={quickProdLoading}
                  className="flex items-center gap-2 px-5 py-2 bg-blue-600 text-white text-sm font-medium rounded-lg hover:bg-blue-700 disabled:opacity-60 transition-colors"
                >
                  {quickProdLoading && <Loader2 size={14} className="animate-spin" />}
                  Create Production
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add Supplier Modal */}
      {showQuickSupplierModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-4 bg-black/40" onClick={() => { if (!quickSupplierLoading) setShowQuickSupplierModal(false); }}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-lg" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between px-6 py-5 border-b border-slate-100">
              <div>
                <h2 className="text-slate-900 font-semibold text-lg">Add New Supplier</h2>
                <p className="text-slate-400 text-xs mt-0.5">Add a new supplier to the database and auto-populate this order</p>
              </div>
              <button onClick={() => setShowQuickSupplierModal(false)} className="p-2 text-slate-400 hover:text-slate-600 rounded-lg transition-colors">
                <X size={18} />
              </button>
            </div>
            <form onSubmit={handleQuickAddSupplier} className="px-6 py-5 space-y-4 max-h-[85vh] overflow-y-auto">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Supplier Name <span className="text-red-500">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={quickSupplierForm.supplier_name}
                  onChange={(e) => setQuickSupplierForm(f => ({ ...f, supplier_name: e.target.value }))}
                  placeholder="e.g. Treeline Timber Co."
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Supplier Email</label>
                  <input
                    type="email"
                    value={quickSupplierForm.supplier_email}
                    onChange={(e) => setQuickSupplierForm(f => ({ ...f, supplier_email: e.target.value }))}
                    placeholder="orders@supplier.com"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Phone</label>
                  <input
                    type="tel"
                    value={quickSupplierForm.phone}
                    onChange={(e) => setQuickSupplierForm(f => ({ ...f, phone: e.target.value }))}
                    placeholder="e.g. +44 20 1234 5678"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Street Name</label>
                <input
                  type="text"
                  value={quickSupplierForm.street_name}
                  onChange={(e) => setQuickSupplierForm(f => ({ ...f, street_name: e.target.value }))}
                  placeholder="e.g. 12 Industrial Way"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">City</label>
                  <input
                    type="text"
                    value={quickSupplierForm.city}
                    onChange={(e) => setQuickSupplierForm(f => ({ ...f, city: e.target.value }))}
                    placeholder="e.g. Manchester"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">County</label>
                  <input
                    type="text"
                    value={quickSupplierForm.county}
                    onChange={(e) => setQuickSupplierForm(f => ({ ...f, county: e.target.value }))}
                    placeholder="e.g. Greater Manchester"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">Zip / Post Code</label>
                  <input
                    type="text"
                    value={quickSupplierForm.zip_code}
                    onChange={(e) => setQuickSupplierForm(f => ({ ...f, zip_code: e.target.value }))}
                    placeholder="e.g. M1 2AB"
                    className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={quickSupplierForm.notes}
                  onChange={(e) => setQuickSupplierForm(f => ({ ...f, notes: e.target.value }))}
                  placeholder="Optional notes or contact details"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>

              <hr className="border-slate-100" />
              <div>
                <h3 className="text-sm font-medium text-slate-800 mb-3">Catalogue Entry (Optional)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1">Product Description</label>
                    <input
                      type="text"
                      value={quickSupplierForm.product_description}
                      onChange={(e) => setQuickSupplierForm(f => ({ ...f, product_description: e.target.value }))}
                      placeholder="e.g. 18mm Plywood"
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Unit of Measure</label>
                    <input
                      type="text"
                      value={quickSupplierForm.unit_of_measure}
                      onChange={(e) => setQuickSupplierForm(f => ({ ...f, unit_of_measure: e.target.value }))}
                      placeholder="e.g. Sheet, Lin M, Each"
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 mb-1">Unit Price (£)</label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={quickSupplierForm.unit_price}
                      onChange={(e) => setQuickSupplierForm(f => ({ ...f, unit_price: e.target.value }))}
                      placeholder="0.00"
                      className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>
              </div>

              {quickSupplierError && (
                <div className="flex items-center gap-2 text-red-600 text-xs bg-red-50 border border-red-100 rounded-lg px-3 py-2">
                  <AlertCircle size={13} />
                  {quickSupplierError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowQuickSupplierModal(false)}
                  className="px-4 py-2 text-sm text-slate-600 border border-slate-200 rounded-lg hover:bg-white transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={quickSupplierLoading}
                  className="flex items-center gap-2 px-5 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors font-medium disabled:opacity-60"
                >
                  {quickSupplierLoading ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                  Add Supplier
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ── Permanent Delete PO Modal ────────────────────────────────────── */}
      {permanentDeletePO && (
        <div className="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-rose-200 w-full max-w-md p-6 relative space-y-4">
            <div className="flex items-center gap-3 text-rose-600">
              <div className="p-2.5 bg-rose-100 rounded-xl border border-rose-200">
                <AlertCircle size={22} />
              </div>
              <div>
                <h3 className="text-lg font-bold text-slate-900">Permanently Delete Purchase Order?</h3>
                <p className="text-xs text-rose-600 font-medium">This action cannot be undone</p>
              </div>
            </div>
            <div className="text-xs text-slate-600 space-y-2 leading-relaxed">
              <p>
                Are you sure you want to permanently delete purchase order <strong className="font-mono text-slate-900">#{permanentDeletePO.po_number || permanentDeletePO.id}</strong> ({permanentDeletePO.supplier_name})?
                This will completely remove the record and any associated files from the database.
              </p>
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg text-amber-800 text-xs">
                <strong>Financial Safeguard:</strong> Approved purchase orders that have posted to cost reports cannot be deleted.
              </div>
            </div>
            <div className="flex gap-2 justify-end pt-2">
              <button
                onClick={() => setPermanentDeletePO(null)}
                disabled={permanentDeletingPO}
                className="px-4 py-2 text-xs font-semibold bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handlePermanentDelete}
                disabled={permanentDeletingPO}
                className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl transition-colors flex items-center gap-2 shadow-sm disabled:opacity-50"
              >
                {permanentDeletingPO && <Loader2 size={12} className="animate-spin" />}
                Delete Permanently
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Datalist for reusable options */}
      <datalist id="account-codes-list">
        {accountCodes.map((code) => (
          <option key={code} value={code} />
        ))}
      </datalist>
    </>
  );
}
