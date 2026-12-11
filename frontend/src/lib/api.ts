// Empty string → same-origin requests; Next.js rewrites proxy to the backend.
// Set BACKEND_URL in the Next.js server environment for production.
const BASE_URL = '';

type RequestOptions = {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  skipAuth?: boolean;
  redirectOnUnauthorized?: boolean;
  cache?: RequestCache;
};

async function request<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, skipAuth = false, redirectOnUnauthorized = true, cache } = opts;

  const requestHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    ...headers,
  };

  if (!skipAuth) {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    if (token) requestHeaders['Authorization'] = `Bearer ${token}`;
  }

  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: requestHeaders,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    cache,
  });

  // If 401 try once to refresh token
  if (res.status === 401 && !skipAuth) {
    const refreshed = await tryRefresh();
    if (refreshed) {
      requestHeaders['Authorization'] = `Bearer ${localStorage.getItem('cs_token')}`;
      const retryRes = await fetch(`${BASE_URL}${path}`, {
        method,
        headers: requestHeaders,
        body: body !== undefined ? JSON.stringify(body) : undefined,
      });
      if (!retryRes.ok) {
        const err = await retryRes.json().catch(() => ({ error: 'Request failed' }));
        throw new Error(err.error ?? 'Request failed');
      }
      return retryRes.json() as Promise<T>;
    }
    // Refresh failed — clear auth and redirect to login
    clearAuth();
    if (redirectOnUnauthorized && typeof window !== 'undefined') window.location.href = '/login';
    throw new Error('Session expired');
  }

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(err.error ?? 'Request failed');
  }

  // 204 No Content
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

async function tryRefresh(): Promise<boolean> {
  const refresh_token = localStorage.getItem('cs_refresh_token');
  if (!refresh_token) return false;
  try {
    const res = await fetch(`${BASE_URL}/api/auth/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ refresh_token }),
    });
    if (!res.ok) return false;
    const data = await res.json();
    localStorage.setItem('cs_token', data.access_token);
    localStorage.setItem('cs_refresh_token', data.refresh_token);
    return true;
  } catch {
    return false;
  }
}

export function clearAuth() {
  localStorage.removeItem('cs_token');
  localStorage.removeItem('cs_refresh_token');
  localStorage.removeItem('cs_user');
}

/** Error that keeps the HTTP status and the server's JSON body (e.g. { code: 'MOVED', current_location }). */
export class ApiRequestError extends Error {
  status: number;
  body: Record<string, unknown>;
  constructor(message: string, status: number, body: Record<string, unknown>) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.body = body;
  }
}

/**
 * JSON request that keeps status/body on failure (scanner + attendance need the error code).
 * Refreshes the access token once on 401, like request(), so an all-day tablet stays signed in.
 * A network failure rejects with the browser's TypeError — callers show "not saved".
 */
async function requestJson<T>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const send = () => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    return fetch(`${BASE_URL}${path}`, {
      method: opts.method || 'GET',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  };
  let res = await send();
  if (res.status === 401 && await tryRefresh()) res = await send();
  if (res.status === 401) {
    clearAuth();
    if (typeof window !== 'undefined') window.location.href = '/login';
    throw new ApiRequestError('Session expired', 401, {});
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiRequestError((data as { error?: string }).error || `Request failed (${res.status})`, res.status, data as Record<string, unknown>);
  return data as T;
}

// ─── Auth endpoints ────────────────────────────────────────────────────────────
export const authApi = {
  login: (email: string, password: string) =>
    request<{ access_token: string; refresh_token: string; user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: { email, password },
      skipAuth: true,
    }),

  me: () => request<{ user: AuthUser }>('/api/auth/me', { redirectOnUnauthorized: false }),

  logout: (refresh_token: string) =>
    request<{ message: string }>('/api/auth/logout', {
      method: 'POST',
      body: { refresh_token },
    }),

  forgotPassword: (email: string) =>
    request<{ message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
      skipAuth: true,
    }),

  verifyOtp: (email: string, otp: string) =>
    request<{ message: string }>('/api/auth/verify-otp', {
      method: 'POST',
      body: { email, otp },
      skipAuth: true,
    }),

  resetPassword: (email: string, otp: string, new_password: string) =>
    request<{ message: string }>('/api/auth/reset-password', {
      method: 'POST',
      body: { email, otp, new_password },
      skipAuth: true,
    }),
};

export type UserRole =
  | 'managing_director'
  | 'construction_accountant'
  | 'construction_coordinator'
  | 'guest'
  | 'hod'; // Head of Department — tablet attendance only

export type AuthUser = {
  id: string;
  email: string;
  full_name: string;
  role: UserRole;
  avatar_url?: string | null;
};

// ─── User administration (MD only) ─────────────────────────────────────────────
export type ManagedUser = AuthUser & {
  is_active: boolean;
  /** HOD logins only */
  crew_member_id?: string | null;
  hod_production_id?: string | null;
  hod_crew_name?: string | null;
  hod_department?: string | null;
  hod_production_name?: string | null;
  display_password?: string | null;
  created_at: string;
  updated_at: string;
};

export const usersApi = {
  list: () => request<ManagedUser[]>('/api/users'),

  create: (data: { email: string; password: string; full_name: string; role: string; crew_member_id?: string; hod_production_id?: string }) =>
    request<{ message: string; user: ManagedUser }>('/api/users', {
      method: 'POST',
      body: data,
    }),

  update: (id: string, data: Partial<{ full_name: string; email: string; role: string; is_active: boolean; crew_member_id: string; hod_production_id: string }>) =>
    request<{ message: string; user: ManagedUser }>(`/api/users/${id}`, {
      method: 'PATCH',
      body: data,
    }),

  changePassword: (id: string, password: string) =>
    request<{ message: string; display_password: string }>(`/api/users/${id}/password`, {
      method: 'PATCH',
      body: { password },
    }),

  delete: (id: string) =>
    request<{ message: string }>(`/api/users/${id}`, {
      method: 'DELETE',
    }),
};

// ─── Profile self-service ──────────────────────────────────────────────────────
export const profileApi = {
  update: (data: { full_name?: string; email?: string; current_password?: string; new_password?: string }) =>
    request<{ message: string; user: AuthUser }>('/api/auth/profile', {
      method: 'PATCH',
      body: data,
    }),

  uploadAvatar: (file: File): Promise<{ message: string; avatar_url: string }> => {
    const formData = new FormData();
    formData.append('avatar', file);
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    return fetch('/api/auth/profile/avatar', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: formData,
    }).then(async r => {
      if (!r.ok) { const e = await r.json().catch(() => ({ error: 'Upload failed' })); throw new Error(e.error); }
      return r.json();
    });
  },
};

// ─── Production types ──────────────────────────────────────────────────────────
export type ProductionStatus = 'pre_production' | 'active_build' | 'strike' | 'complete' | 'archived';
export type ContractType     = 'on_a_price' | 'cost_plus';
export type RateCardType     = 'standard' | 'commercial';
export type SetStatus        = 'not_started' | 'in_progress' | 'nearing_completion' | 'complete' | 'handed_over';

export type Production = {
  id: string;
  name: string;
  production_code?: string | null;
  production_company: string | null;
  production_designer: string | null;
  production_type: string | null;
  supervising_art_director?: string | null;
  supervising_art_director_mobile?: string | null;
  supervising_art_director_email?: string | null;
  financial_controller?: string | null;
  financial_controller_mobile?: string | null;
  financial_controller_email?: string | null;
  art_dept_coordinator?: string | null;
  art_dept_coordinator_mobile?: string | null;
  art_dept_coordinator_email?: string | null;
  notes?: string | null;
  start_date: string | null;
  end_date: string | null;
  contract_type: ContractType;
  /** CS-08 — commercial pays every rate-card rate + commercial_rate_uplift_pct */
  rate_card_type?: RateCardType;
  /** FB-02 — On a Price budget / agreed price, ex VAT (decimal string from Postgres; null = not set) */
  agreed_price?: string | number | null;
  status: ProductionStatus;
  created_by: string;
  created_at: string;
  updated_at: string;
  total_sets: number;
  completed_sets: number;
  archived_at: string | null;
  archived_by: string | null;
  rollback_notice: string | null;
  post_production_percentometer: {
    status: 'processing' | 'complete' | 'failed';
    labour_total?: number;
    materials_total?: number;
    grand_total?: number;
    labour_pct?: string;
    materials_pct?: string;
    computed_at?: string;
    error?: string;
  } | null;
};

export type ProductionAuditLogEntry = {
  id: string;
  action: 'archived' | 'unarchived';
  created_at: string;
  performed_by: string;
  production_name: string | null;
  metadata: Record<string, unknown>;
};

export type ProductionSet = {
  id: string;
  production_id: string;
  set_number: string | null;
  set_name: string;
  shoot_week: string | null;
  handover_date: string | null;
  completion_status: SetStatus;
  notes: string | null;
  days_until_handover: number | null;
  countdown_colour: 'green' | 'amber' | 'red' | null;
  linked_po_count: number;
};

export type ProductionDocument = {
  id: string;
  production_id: string;
  document_type: string;
  file_url: string;
  file_key: string | null;
  file_name: string;
  file_size: number | null;
  file_mime_type: string | null;
  uploaded_by: string;
  uploaded_at: string;
};

export type ProductionDetail = Production & {
  sets: ProductionSet[];
  production_documents: ProductionDocument[];
  days_remaining: number | null;
  sets_outstanding: number;
  has_linked_pos: boolean;
  has_linked_timesheets: boolean;
};

// ─── Dashboard types ───────────────────────────────────────────────────────────
export type DashboardData = {
  generated_at: string;
  current_week: { start: string; end: string };
  po_spend: {
    today_total: number;
    week_total: number;
    by_production: Array<{ production: string; total: number }>;
  };
  current_week_labour: {
    week_ending: string;
    total: number;
    by_production: Array<{ production: string; total: number; pending: number; approved: number }>;
  };
  active_productions: Array<{
    id: string;
    name: string;
    status: ProductionStatus;
    contract_type: ContractType;
    total_budget: number | null;
    total_costs_to_date: number;
    amount_remaining: number | null;
    percent_remaining: string | null;
    rag_status: 'green' | 'amber' | 'red' | 'unknown';
  }>;
  crew_headcount: {
    week_ending?: string;
    total: number;
    by_production: Array<{ production_id?: string; production: string; headcount: number }>;
  };
  forecasting_variance: Array<{
    forecast_name: string;
    production: string;
    forecast_total: number;
    forecast_labour: number;
    forecast_materials: number;
    actual_cost: number;
    actual_labour: number;
    actual_materials: number;
    variance_gbp: number;
    variance_percentage: string;
    status: 'over_forecast' | 'under_forecast' | 'on_track';
  }>;
  production_pipeline: Array<{
    id: string;
    name: string;
    start_date: string | null;
    end_date: string | null;
    current_phase: ProductionStatus;
    days_remaining: number | null;
  }>;
  pending_approvals: {
    purchase_orders: number;
    timesheets: number;
    total: number;
  };
  cash_flow: { note: string; data: null };
};

// ─── Productions API ───────────────────────────────────────────────────────────
export const productionsApi = {
  delete: (id: string) => request<void>(`/api/productions/${id}`, { method: 'DELETE' }),
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<Production[]>(`/api/productions${qs}`);
  },
  create: (data: Partial<Production>) =>
    request<Production>('/api/productions', { method: 'POST', body: data }),
  getById: (id: string) =>
    request<ProductionDetail>(`/api/productions/${id}`),
  update: (id: string, data: Partial<Production>) =>
    request<Production>(`/api/productions/${id}`, { method: 'PUT', body: data }),
  /** CS-08 — re-price unfinalised timesheets with the production's current rate card (no emails). */
  recalculateTimesheets: (id: string) =>
    request<{ recalculated: number; changed: number; skipped: Array<{ timesheet_id: string; name: string; week_ending_date: string; reason: string }> }>(
      `/api/productions/${id}/recalculate-timesheets`, { method: 'POST' }),
  archivePreview: (id: string) =>
    request<{ production_name: string; po_count: number; timesheet_weeks: number; crew_count: number }>(
      `/api/productions/${id}/archive-preview`
    ),
  getAuditLog: () =>
    request<ProductionAuditLogEntry[]>('/api/productions/audit-log'),
  archive: (id: string) =>
    request<{ message: string; production: Production }>(`/api/productions/${id}/archive`, { method: 'POST' }),
  unarchive: (id: string) =>
    request<{ message: string; production: Production }>(`/api/productions/${id}/unarchive`, { method: 'POST' }),
  transitionStatus: (id: string, body: {
    to_status: string;
    is_rollback?: boolean;
    reason?: string;
    checklist_confirmed?: boolean;
  }) =>
    request<{ message: string; production: Production }>(`/api/productions/${id}/transition`, {
      method: 'POST', body,
    }),
  listArchived: () =>
    request<Production[]>(`/api/productions?include_archived=true`).then(all =>
      all.filter(p => p.status === 'archived')
    ),

  getSets: (id: string) =>
    request<ProductionSet[]>(`/api/productions/${id}/sets`),
  createSet: (id: string, data: Partial<ProductionSet>) =>
    request<ProductionSet>(`/api/productions/${id}/sets`, { method: 'POST', body: data }),
  updateSet: (id: string, setId: string, data: Partial<ProductionSet>) =>
    request<ProductionSet>(`/api/productions/${id}/sets/${setId}`, { method: 'PUT', body: data }),
  patchSet: (id: string, setId: string, completion_status: string) =>
    request<ProductionSet>(`/api/productions/${id}/sets/${setId}`, { method: 'PATCH', body: { completion_status } }),
  deleteSet: (id: string, setId: string) =>
    request<{ message: string }>(`/api/productions/${id}/sets/${setId}`, { method: 'DELETE' }),

  getDocuments: (id: string) =>
    request<ProductionDocument[]>(`/api/productions/${id}/documents`),
  uploadDocument: (id: string, formData: FormData) =>
    fetch(`/api/productions/${id}/documents`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}`,
      },
      body: formData,
    }).then(async r => {
      if (!r.ok) { const e = await r.json().catch(() => ({ error: 'Upload failed' })); throw new Error(e.error); }
      return r.json() as Promise<ProductionDocument>;
    }),
  deleteDocument: (id: string, docId: string) =>
    request<{ message: string }>(`/api/productions/${id}/documents/${docId}`, { method: 'DELETE' }),
};

// ─── Dashboard API ─────────────────────────────────────────────────────────────
// get() backs Warren's Dashboard (MD only). Accountant/Coordinator use their
// own scoped overview endpoints, which deliberately exclude Cost
// Report/Forecasting financial data they're not permitted to see.
export const dashboardApi = {
  get: (weekEnding?: string) => request<DashboardData>(`/api/dashboard${weekEnding ? `?week_ending=${encodeURIComponent(weekEnding)}` : ''}`),

  accountantOverview: () => request<{
    current_week_labour: DashboardData['current_week_labour'];
    active_productions:  DashboardData['active_productions'];
  }>('/api/dashboard/accountant-overview'),

  coordinatorOverview: () => request<{
    active_count:        number;
    crew_headcount:       DashboardData['crew_headcount'];
    open_po_count:        number;
    production_pipeline:  DashboardData['production_pipeline'];
  }>('/api/dashboard/coordinator-overview'),
};

// ─── Timesheet types ───────────────────────────────────────────────────────────
export type TimesheetStatus = 'draft' | 'submitted' | 'distributed' | 'amendment_requested' | 'finalised';

export type Timesheet = {
  id: string;
  crew_member_id: string;
  production_id: string;
  week_ending_date: string;
  status: TimesheetStatus;
  grand_total: string | null;
  gross_total?: string | null;
  vat?: string | null;
  net_total_amount?: string | null;
  overtime_amount?: string | null;
  travel_amount?: string | null;
  mileage_amount?: string | null;
  per_diem_amount?: string | null;
  ad_hoc_amount?: string | null;
  food_amount?: string | null;
  days_worked?: number | null;
  overtime_hours_total?: number | null;
  invoice_attachment_url: string | null;
  invoice_attachment_name: string | null;
  /** FB-06 — set when a self-employed timesheet was verified without an invoice */
  invoice_override_reason?: string | null;
  invoice_override_by?: string | null;
  invoice_override_at?: string | null;
  // joined from crew_members
  first_name?: string;
  last_name?: string;
  email?: string;
  crew_number?: string;
  crew_trade?: string;
  crew_rank?: string;
  employment_status?: 'paye' | 'self_employed' | string | null;
  paye_withholding_rate?: string | number | null;
  vat_registration_number?: string | null;
  // joined from productions
  prod_name?: string;
  amended_at?: string | null;
  attendance_days?: Array<{ day: string; worked: boolean }>;
  /** Created from HOD attendance with "Fill from attendance"; needs review while attendance_reviewed_at is null. */
  attendance_filled_at?: string | null;
  attendance_reviewed_at?: string | null;
};

export type AttendanceFillItem = {
  crew_member_id: string; crew_number: string | null; name: string; days: number; ot_hours: number;
  timesheet_id?: string; reason?: string;
};
export type AttendanceFillResult = {
  production: { id: string; name: string }; week_ending_date: string; preview: boolean;
  create: AttendanceFillItem[]; refresh: AttendanceFillItem[]; unchanged: AttendanceFillItem[]; skipped: AttendanceFillItem[];
};

export type WeeklyTimesheetDocument = {
  id: string;
  production_id: string;
  week_ending_date: string;
  file_url: string;
  file_name: string;
  file_size?: number;
  uploaded_at: string;
  uploader_first_name?: string | null;
  uploader_last_name?: string | null;
};

export const timesheetsApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<Timesheet[]>(`/api/timesheets${qs}`, { cache: 'no-store' });
  },
  getById: (id: string) => request<Timesheet>(`/api/timesheets/${id}`, { cache: 'no-store' }),
  create: (data: { crew_member_id: string; production_id: string; week_ending_date: string }) =>
    request<Timesheet>('/api/timesheets', { method: 'POST', body: data }),
  delete: (id: string) =>
    request<{ success: boolean; message: string }>(`/api/timesheets/${id}`, { method: 'DELETE' }),
  submit: (id: string) =>
    request<{ message: string; timesheet: Timesheet }>(`/api/timesheets/${id}/submit`, { method: 'POST' }),
  bulkDistribute: (data: { week_ending_date?: string; production_id?: string; timesheet_ids?: string[] }) =>
    request<{ message: string; results?: { sent: string[]; failed: string[]; no_email: string[] } }>('/api/timesheets/bulk-distribute', { method: 'POST', body: data }),
  /** Draft timesheets from HOD attendance for a production/week (preview first; nothing is created until preview: false). */
  fillFromAttendance: (data: { production_id: string; week_ending_date: string; preview: boolean }) =>
    request<AttendanceFillResult>('/api/timesheets/fill-from-attendance', { method: 'POST', body: data }),
  /** Clears "Filled in by HOD · Needs review". */
  markReviewed: (ids: string[]) =>
    request<{ reviewed: number; ids: string[] }>('/api/timesheets/mark-reviewed', { method: 'POST', body: { ids } }),
  /** FB-05 — verify many timesheets with the single-verify rules; never overrides a missing invoice */
  bulkVerify: (timesheet_ids: string[]) =>
    request<BulkVerifyResult>('/api/timesheets/bulk-verify', { method: 'POST', body: { timesheet_ids } }),
  getWeeklyDocuments: (params: { production_id: string; week_ending_date: string }) => {
    const qs = '?' + new URLSearchParams(params).toString();
    return request<WeeklyTimesheetDocument[]>(`/api/timesheets/weekly-documents${qs}`, { cache: 'no-store' });
  },
  uploadWeeklyDocument: async (formData: FormData): Promise<WeeklyTimesheetDocument> => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const res = await fetch('/api/timesheets/weekly-documents', {
      method: 'POST',
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: formData,
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.message || data.error || 'Upload failed');
    return data;
  },
  deleteWeeklyDocument: (id: string) =>
    request<{ success: boolean; message: string }>(`/api/timesheets/weekly-documents/${id}`, { method: 'DELETE' }),
  /** Monthly PAYE report — finalised timesheets whose week ends in `month` (YYYY-MM) */
  payeReport: (params: { month: string; production_id?: string }) => {
    const qs = '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return request<PayeReport>(`/api/timesheets/paye-report${qs}`, { cache: 'no-store' });
  },
};

export type PayeReportRow = {
  crew_member_id: string;
  crew_number: string | null;
  name: string;
  timesheet_count: number;
  gross_pay: number;
  amount_deducted: number;
  actually_paid: number;
};

export type PayeReport = {
  month: string;
  production_id: string | null;
  crew: PayeReportRow[];
  totals: { gross_pay: number; amount_deducted: number; actually_paid: number };
};

export type BulkVerifyResult = {
  message: string;
  verified_count: number;
  skipped_count: number;
  verified: string[];
  skipped: Array<{ timesheet_id: string; code: 'NOT_FOUND' | 'NOT_READY' | 'INVOICE_REQUIRED'; reason: string }>;
};

export type GatewayError = {
  error_code: 'CREW_NOT_FOUND' | 'CREW_INACTIVE' | 'CREW_RECORD_INCOMPLETE' | 'NO_PRODUCTION_ENGAGEMENT' | 'RATE_NOT_CONFIGURED' | 'PRODUCTION_NOT_ACTIVE';
  error: string;
  missing_fields?: string[];
  crew_member_id?: string;
  crew_name?: string;
};

// ─── Purchase Order types ──────────────────────────────────────────────────────
export type POStatus = 'draft' | 'submitted' | 'issued' | 'invoice_received' | 'approved' | 'voided';

export type POHistoryEntry = {
  id: string;
  action: string;
  details: string | null;
  created_at: string;
  user_name: string | null;
  user_role: string | null;
};

export type PurchaseOrder = {
  id: string;
  po_number: string;
  title: string | null;
  supplier_name: string;
  supplier_id: string | null;
  supplier_email: string | null;
  supplier_address: string | null;
  street_name: string | null;
  zip_code: string | null;
  city: string | null;
  county: string | null;
  date_of_po: string;
  production_id: string;
  set_code: string | null;
  account_code: string | null;
  description: string | null;
  notes?: string | null;
  department?: string | null;
  net_amount: string;
  vat: string;
  gross_amount: string;
  status: POStatus;
  paid_from: string;
  invoice_attachment_url: string | null;
  invoice_attachment_name: string | null;
  confirmation_attachment_url: string | null;
  confirmation_attachment_name: string | null;
  approved_by: string | null;
  approved_at: string | null;
  voided_by?: string | null;
  voided_at?: string | null;
  void_reason?: string | null;
  created_at: string;
  is_archived?: boolean;
  deleted_at?: string | null;
  // joined
  prod_name?: string;
  prod_status?: string;
  supplier_phone?: string | null;
  supplier_contact_name?: string | null;
  created_by_name?: string | null;
  document_count?: number;
};

export const purchaseOrdersApi = {
  getAccountCodes: () => request<string[]>('/api/purchase-orders/account-codes'),
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<PurchaseOrder[]>(`/api/purchase-orders${qs}`);
  },
  getById: (id: string) => request<PurchaseOrder>(`/api/purchase-orders/${id}`),
  create: (data: Partial<PurchaseOrder>) =>
    request<{ message: string; purchase_order: PurchaseOrder }>('/api/purchase-orders', { method: 'POST', body: data }),
  update: (id: string, data: Partial<PurchaseOrder>) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}`, { method: 'PUT', body: data }),
  submit: (id: string) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}/submit`, {
      method: 'POST', body: {},
    }),
  approve: (id: string) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}/approve`, {
      method: 'POST', body: {},
    }),
  revertToDraft: (id: string) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}/revert-to-draft`, {
      method: 'POST', body: {},
    }),
  sendToSupplier: (id: string) =>
    request<{ message: string }>(`/api/purchase-orders/${id}/issue`, { method: 'POST', body: {} }),
  void: (id: string, reason: string) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}/void`, {
      method: 'POST', body: { reason },
    }),
  unvoid: (id: string) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}/unvoid`, {
      method: 'POST', body: {},
    }),
  history: (id: string) => request<POHistoryEntry[]>(`/api/purchase-orders/${id}/history`),
  /** The PO PDF as a Blob (used by Download and Print). */
  getPdfBlob: async (id: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const res = await fetch(`/api/purchase-orders/${id}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Failed to download PDF');
    return res.blob();
  },
  downloadPdf: async (id: string, po_number: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const res = await fetch(`/api/purchase-orders/${id}/pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) throw new Error('Failed to download PDF');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${po_number}.pdf`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  attachInvoice: (id: string, formData: FormData) =>
    fetch(`/api/purchase-orders/${id}/attach-invoice`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}`,
      },
      body: formData,
    }).then(async r => {
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(e.error ?? r.statusText);
      }
      return r.json() as Promise<{ message: string; purchase_order: PurchaseOrder }>;
    }),
  downloadInvoice: (id: string) =>
    request<{ url: string; filename: string }>(`/api/purchase-orders/${id}/invoice/download`),
  viewInvoice: async (id: string) => (await documentFetch(`/api/purchase-orders/${id}/invoice/view`)).blob(),
  viewConfirmation: async (id: string) => (await documentFetch(`/api/purchase-orders/${id}/confirmation/download`)).blob(),
  deleteInvoice: (id: string) =>
    request<{ message: string }>(`/api/purchase-orders/${id}/invoice`, { method: 'DELETE' }),
  deleteConfirmation: (id: string) =>
    request<{ message: string }>(`/api/purchase-orders/${id}/confirmation`, { method: 'DELETE' }),
  attachConfirmation: (id: string, formData: FormData) =>
    fetch(`/api/purchase-orders/${id}/attach-confirmation`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}`,
      },
      body: formData,
    }).then(async r => {
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error(e.error ?? r.statusText);
      }
      return r.json() as Promise<{ message: string; purchase_order: PurchaseOrder }>;
    }),
  downloadConfirmation: async (id: string, filename: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const res = await fetch(`/api/purchase-orders/${id}/confirmation/download`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!res.ok) throw new Error('Failed to download order confirmation');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename || 'order-confirmation';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  delete: (id: string, permanent?: boolean) =>
    request<{ message: string; soft_deleted?: boolean; permanently_deleted?: boolean }>(
      `/api/purchase-orders/${id}${permanent ? '?permanent=true' : ''}`,
      { method: 'DELETE' }
    ),
  restore: (id: string) =>
    request<{ message: string; purchase_order: PurchaseOrder }>(`/api/purchase-orders/${id}/restore`, { method: 'PATCH' }),
  bulkDownload: async (kind: 'invoices-zip' | 'final-backup', ids: string[], filename: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const res = await fetch(`/api/purchase-orders/bulk/${kind}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ ids }),
    });
    if (!res.ok) {
      const e = await res.json().catch(() => ({}));
      throw new Error((e as { error?: string }).error ?? 'Download failed');
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  import: (formData: FormData) =>
    fetch('/api/purchase-orders/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}`,
      },
      body: formData,
    }).then(async r => {
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error((e as { error?: string }).error ?? r.statusText); }
      return r.json() as Promise<{
        total_rows: number;
        imported_count: number;
        skipped_count: number;
        errors: Array<{ row: number; data: Record<string, string>; error: string }>;
      }>;
    }),
};

// ─── Crew types ────────────────────────────────────────────────────────────────
export type EmploymentStatus = 'paye' | 'self_employed';
export type CrewAvailabilityStatus = 'available' | 'booked' | 'unavailable';

export type CrewMember = {
  id: string;
  crew_number: string;
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  home_address: string | null;
  employment_status: EmploymentStatus;
  crew_trade: string | null;
  crew_rank: string | null;
  email: string | null;
  is_active: boolean;
  company_name: string | null;
  company_registration_number: string | null;
  vat_registration_number: string | null;
  paye_withholding_rate: number | null;
  account_name: string | null;
  account_number: string | null;
  sort_code: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relationship: string | null;
  emergency_contact_phone: string | null;
  qualifications: string[];
  company_utr: string | null;
  primary_phone?: string | null;
  secondary_phone?: string | null;
  supporting_doc_passport?: boolean;
  supporting_doc_pli?: boolean;
  created_at: string;
  is_archived?: boolean;
  deleted_at?: string | null;
  active_productions?: string[];
  availability_status?: CrewAvailabilityStatus;
};

export type CrewDocument = {
  id: string;
  crew_member_id: string;
  document_type: 'government_id' | 'contract' | 'other';
  context_type: 'crew_identity' | 'crew_contract' | null;
  label?: string | null;
  production_id: string | null;
  production_name?: string | null;
  file_url: string;
  file_key: string | null;
  file_name: string;
  file_size: number | null;
  file_mime_type: string | null;
  uploaded_at: string;
};

export type CrewProductionHistory = {
  id: string;
  crew_member_id: string;
  production_id: string;
  prod_id: string;
  prod_name: string;
  prod_status: string;
  start_date: string | null;
  end_date: string | null;
  contract_url: string | null;
};

export type CrewTimesheetHistory = {
  id: string;
  week_ending_date: string;
  status: string;
  grand_total: string | null;
  prod_id: string;
  prod_name: string;
};

export type CrewDetail = CrewMember & {
  production_history: CrewProductionHistory[];
  timesheet_history: CrewTimesheetHistory[];
  documents: CrewDocument[];
};

export type CrewRegistrationRequest = {
  id: string;
  status: 'pending' | 'approved' | 'rejected';
  first_name: string;
  last_name: string;
  date_of_birth: string | null;
  home_address: string | null;
  email: string;
  phone: string | null;
  employment_status: EmploymentStatus;
  crew_trade: string;
  company_name: string | null;
  company_registration_number: string | null;
  vat_registration_number: string | null;
  company_utr: string | null;
  account_name: string | null;
  account_number: string | null;
  sort_code: string | null;
  emergency_contact_name: string | null;
  emergency_contact_relationship: string | null;
  emergency_contact_phone: string | null;
  qualifications: string[];
  notes: string | null;
  reviewed_by: string | null;
  reviewed_by_name?: string | null;
  reviewed_at: string | null;
  rejection_reason: string | null;
  created_crew_member_id: string | null;
  created_crew_number?: string | null;
  created_at: string;
  updated_at: string;
};

export type PublicCrewRegistrationData = {
  first_name: string;
  last_name: string;
  date_of_birth?: string;
  home_address?: string;
  email: string;
  phone?: string;
  employment_status: EmploymentStatus;
  crew_trade: string;
  company_name?: string;
  company_registration_number?: string;
  vat_registration_number?: string;
  company_utr?: string;
  account_name?: string;
  account_number?: string;
  sort_code?: string;
  emergency_contact_name?: string;
  emergency_contact_relationship?: string;
  emergency_contact_phone?: string;
  qualifications?: string[];
  notes?: string;
};

// ─── Crew Earnings Report Types ──────────────────────────────────────────────
export type CrewEarningsPeriod = {
  start_date: string | null;
  end_date: string | null;
};

export type CrewEarningsSummary = {
  total_timesheets: number;
  timesheet_count?: number;
  total_days_worked: number;
  total_overtime_hours: number;
  total_basic_pay: number;
  total_overtime_pay: number;
  total_weekend_pay: number;
  total_meal_allowances: number;
  total_mileage_travel: number;
  total_vat: number;
  total_gross: number;
  grand_total: number;
};

export type CrewEarningsWeekItem = {
  timesheet_id: string;
  week_ending_date: string;
  status: string;
  production_id: string;
  production_name: string;
  production_code: string;
  days_worked: number;
  overtime_hours: number;
  weekly_rate: number;
  basic_pay: number;
  overtime_amount: number;
  sixth_day_payment: number;
  seventh_day_payment: number;
  meal_allowance_total: number;
  mileage_and_travel: number;
  vat: number;
  gross_total: number;
  grand_total: number;
};

export type CrewEarningsReportResponse = {
  crew_member: {
    id: string;
    first_name: string;
    last_name: string;
    name?: string;
    crew_number?: string;
    email?: string;
    employment_status?: string;
    trade?: string;
    rank?: string;
    company_name?: string;
  };
  crew?: {
    id: string;
    first_name: string;
    last_name: string;
    name?: string;
    crew_number?: string;
    email?: string;
    employment_status?: string;
    trade?: string;
    rank?: string;
    company_name?: string;
  };
  period: CrewEarningsPeriod;
  summary: CrewEarningsSummary;
  weeks: CrewEarningsWeekItem[];
  breakdown?: CrewEarningsWeekItem[];
};

export const crewApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<CrewMember[]>(`/api/crew${qs}`);
  },
  getById: (id: string) => request<CrewDetail>(`/api/crew/${id}`),
  create: (data: Partial<CrewMember>) =>
    request<CrewMember>('/api/crew', { method: 'POST', body: data }),
  update: (id: string, data: Partial<CrewMember>) =>
    request<CrewMember>(`/api/crew/${id}`, { method: 'PUT', body: data }),
  getTrades: () =>
    request<{ bectu: Record<string, string[]>; non_bectu: string[] }>('/api/crew/trades'),
  linkToProduction: (id: string, data: { production_id: string; start_date?: string; end_date?: string }) =>
    request<{ id: string }>(`/api/crew/${id}/productions`, { method: 'POST', body: data }),
  /** Removes the production link only — timesheets, attendance and documents stay. */
  unlinkFromProduction: (id: string, productionId: string) =>
    request<{ message: string; production_name: string; timesheets_kept: number }>(`/api/crew/${id}/productions/${productionId}`, { method: 'DELETE' }),
  uploadDocument: (id: string, formData: FormData) =>
    fetch(`/api/crew/${id}/documents`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}`,
      },
      body: formData,
    }).then(async r => {
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error((e as { error?: string }).error ?? r.statusText); }
      return r.json() as Promise<CrewDocument>;
    }),
  deleteDocument: (crewId: string, docId: string) =>
    request<{ message: string }>(`/api/crew/${crewId}/documents/${docId}`, { method: 'DELETE' }),
  delete: (id: string, permanent?: boolean) =>
    request<{ message: string; soft_deleted?: boolean; permanently_deleted?: boolean }>(
      `/api/crew/${id}${permanent ? '?permanent=true' : ''}`,
      { method: 'DELETE' }
    ),
  restore: (id: string) =>
    request<{ message: string; member: CrewMember }>(`/api/crew/${id}/restore`, { method: 'PATCH' }),
  updateAvailability: (id: string, availability_status: CrewAvailabilityStatus) =>
    request<CrewMember>(`/api/crew/${id}/availability`, { method: 'PATCH', body: { availability_status } }),

  // ── Registration Requests & Invites ─────────────────────────────────────────
  sendInvite: (data: { email: string; name?: string; message?: string }) =>
    request<{ message: string; inviteUrl: string }>('/api/crew/send-invite', { method: 'POST', body: data }),
  listRequests: (status: 'pending' | 'approved' | 'rejected' | 'all' = 'pending') =>
    request<{
      requests: CrewRegistrationRequest[];
      counts: { pending: number; approved: number; rejected: number; total: number };
    }>(`/api/crew/requests?status=${status}`),
  getRequestById: (id: string) =>
    request<CrewRegistrationRequest>(`/api/crew/requests/${id}`),
  approveRequest: (id: string, data: { crew_rank: string; paye_withholding_rate?: number }) =>
    request<{ message: string; crew_member: CrewMember }>(`/api/crew/requests/${id}/approve`, { method: 'POST', body: data }),
  rejectRequest: (id: string, data: { reason?: string }) =>
    request<{ message: string; request: CrewRegistrationRequest }>(`/api/crew/requests/${id}/reject`, { method: 'POST', body: data }),
  deleteRequest: (id: string) =>
    request<{ message: string }>(`/api/crew/requests/${id}`, { method: 'DELETE' }),

  // ── Earnings Report ──────────────────────────────────────────────────────────
  getEarningsReport: (id: string, params?: { start_date?: string; end_date?: string; production_id?: string; status?: string }) => {
    const qs = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
    return request<CrewEarningsReportResponse>(`/api/crew/${id}/earnings-report${qs}`);
  },
  sendEarningsReport: (id: string, data: { start_date?: string; end_date?: string; recipient_email?: string; custom_message?: string; production_id?: string }) =>
    request<{ message: string; recipient: string; message_id?: string }>(`/api/crew/${id}/earnings-report/send`, { method: 'POST', body: data }),

  // ── Public Portal endpoints (no auth required) ──────────────────────────────
  getPublicTrades: () =>
    request<{ bectu: Record<string, string[]>; non_bectu: string[] }>('/api/public/crew/trades'),
  submitPublicRegistration: (data: PublicCrewRegistrationData) =>
    request<{ message: string; id: string }>('/api/public/crew/register', { method: 'POST', body: data }),
};

// ─── Cost Report types ─────────────────────────────────────────────────────────
export type CostReportSupplierItem = {
  date: string;
  supplier: string;
  description: string | null;
  po_number: string | null;
  set_code: string | null;
  account_code: string | null;
  cost_ex_vat: number;
  vat: number;
  total: number;
  purchase_method: string;
};

export type CostReportLabourWeek = {
  week_ending_date: string;
  /** FB-01 / ADR-06: ex VAT; total_vat + total_inc_vat alongside */
  total: number;
  total_vat?: number;
  total_inc_vat?: number;
  /** attendance = draft from HOD attendance (no timesheet yet for that week) */
  crew: Array<{ crew_number: string; name: string; trade: string | null; rank: string | null; net_total?: number; vat?: number; grand_total: number; attendance?: boolean; days?: number; ot_hours?: number }>;
};

/** FB-01 / ADR-05 — one row of "Amounts invoiced to production": an allocated Xero invoice or a manual entry. */
export type CostReportInvoice = {
  id: string;
  production_id?: string;
  source?: 'xero' | 'manual';
  invoice_description: string | null;
  contact_name?: string | null;
  po_number: string | null;
  date: string | null;
  invoice_number: string | null;
  /** ex VAT */
  amount: string | number;
  vat?: number;
  gross?: number;
  xero_status?: string;
  notes: string | null;
  /** manual invoice whose number matches a counted Xero invoice — shown, not counted */
  duplicate_of_xero?: boolean;
  counted?: boolean;
};

export type CostReport = {
  production: Production;
  contract_type: ContractType;
  as_at_date: string;
  metrics: {
    vat_basis?: 'ex_vat';
    /** FB-02 — On a Price budget (agreed price, ex VAT); null when not set or Cost Plus */
    budget?: number | null;
    budget_remaining?: number | null;
    invoiced_xero?: number;
    invoiced_manual?: number;
    total_supplier_costs: number;
    total_labour_costs: number;
    total_hire_costs?: number;
    total_costs_to_date: number;
    total_invoiced_to_production: number;
    current_profit: number;
    /** null when nothing has been invoiced */
    profit_percentage_of_turnover: string | null;
  };
  supplier_costs: CostReportSupplierItem[];
  labour_weekly: CostReportLabourWeek[];
  invoices_to_production: CostReportInvoice[];
};

export const costReportApi = {
  get: (productionId: string, asAtDate?: string) => {
    const qs = asAtDate ? `?as_at_date=${asAtDate}` : '';
    return request<CostReport>(`/api/cost-reports/${productionId}${qs}`);
  },
  addInvoice: (productionId: string, data: {
    invoice_description?: string;
    po_number?: string;
    date?: string;
    invoice_number?: string;
    amount: number;
    notes?: string;
  }) => request<CostReportInvoice>(`/api/cost-reports/${productionId}/invoices`, {
    method: 'POST', body: data,
  }),
  exportPDF: (productionId: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return fetch(`/api/cost-reports/${productionId}/export/pdf${qs}`, {
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    });
  },
};

// ─── Forecasting types ─────────────────────────────────────────────────────────
export type Forecast = {
  id: string;
  scenario_name: string;
  production_id: string | null;
  prod_name?: string;
  total_labour: number;
  total_materials: number;
  combined_total: number;
  percentometer_carpenter_cost: number | null;
  percentometer_total: number | null;
  /** FB-07 — ATL % the scenario was calculated with (null = saved before ATL existed) */
  percentometer_atl_pct?: number | string | null;
  created_at: string;
  created_by: string;
};

/** FB-07 — one line of the Percentometer result (Ben's spreadsheet). */
export type PercentometerBreakdownLine = {
  cost_type: string;
  /** the stored ratio, e.g. 42 (null for the above-the-line line) */
  base_percentage: number | null;
  /** share of the total after above-the-line costs, e.g. 31.5 */
  percentage: number;
  estimated_value: number;
  is_atl: boolean;
};
export type PercentometerCrewRow = { grade: string; weekly_rate: number; headcount: number; weeks: number; cost?: number };
export type PercentometerResult = {
  known_cost: number;
  known_cost_type: string;
  atl_pct: number;
  total_estimated_job_cost: number;
  breakdown: PercentometerBreakdownLine[];
  crew?: PercentometerCrewRow[];
};

export type PercentometerRatio = {
  id?: string;
  cost_type: string;
  percentage: number;
};

export type CatalogueItem = {
  id: string;
  supplier_name: string;
  item_description: string;
  unit: string | null;
  unit_price: string;
  category: string | null;
  last_used_date: string | null;
  created_at: string;
};

export const forecastingApi = {
  getAllForecasts: (productionId?: string) => {
    const qs = productionId ? `?production_id=${productionId}` : '';
    return request<Forecast[]>(`/api/forecasting/forecasts${qs}`);
  },
  createForecast: (data: {
    name: string;
    production_id?: string | null;
    percentometer_carpenter_cost?: number | null;
    percentometer_atl_pct?: number | null;
    labour_items?: unknown[];
    materials_items?: unknown[];
  }) => request<Forecast>('/api/forecasting/forecasts', { method: 'POST', body: data }),
  deleteForecast: (id: string) =>
    request<{ message: string }>(`/api/forecasting/forecasts/${id}`, { method: 'DELETE' }),

  getRatios: () =>
    request<PercentometerRatio[]>('/api/forecasting/percentometer/ratios'),
  updateRatios: (ratios: Array<{ cost_type: string; percentage: number }>) =>
    request<PercentometerRatio[]>('/api/forecasting/percentometer/ratios', {
      method: 'PUT', body: { ratios },
    }),
  /** FB-07 — pass known_cost, or crew rows to build the carpenter cost; atl_pct defaults to the saved setting */
  calculate: (input: { known_cost?: number; crew?: PercentometerCrewRow[]; atl_pct?: number }) =>
    request<PercentometerResult>('/api/forecasting/percentometer/calculate', {
      method: 'POST', body: { ...input, known_cost_type: 'Carpenters' },
    }),
  getPercentometerSettings: () =>
    request<{ atl_pct: number; default_atl_pct: number }>('/api/forecasting/percentometer/settings'),

  getCatalogue: () => request<CatalogueItem[]>('/api/forecasting/catalogue'),
  createCatalogueItem: (data: Partial<CatalogueItem>) =>
    request<CatalogueItem>('/api/forecasting/catalogue', { method: 'POST', body: data }),
  updateCatalogueItem: (id: string, data: Partial<CatalogueItem>) =>
    request<CatalogueItem>(`/api/forecasting/catalogue/${id}`, { method: 'PUT', body: data }),
  deleteCatalogueItem: (id: string) =>
    request<{ message: string }>(`/api/forecasting/catalogue/${id}`, { method: 'DELETE' }),

  getBectuRates: () =>
    request<Record<string, Record<string, number>>>('/api/forecasting/bectu-rates'),
};

// ─── Addendum 4: Tool 1 — Cost Forecasts types ──────────────────────────────
export type CostForecastStatus = 'draft' | 'approved' | 'locked';

export type CostForecastCrewLine = {
  id: string;
  cost_forecast_id: string;
  section: string;
  trade: string;
  rank: string;
  display_label?: string;
  cost_code: string | null;
  bectu_rate_id: string | null;
  unit_rate: string | number;
  units: string | number;
  rate_unit: 'daily' | 'weekly';
  line_total: string | number;
  sort_order: number;
  // FB-08 (item 9) — synced card rates (× rate multiplier) and the user's extras
  daily_rate?: string | number;
  default_ot_rate?: string | number;
  ot_hours?: string | number;
  /** typed override; null/'' = default_ot_rate */
  ot_rate?: string | number | null;
  travel_hours?: string | number;
  per_diem_days?: string | number;
  saturday_days?: string | number;
  /** typed override; null/'' = daily rate × 1 */
  saturday_rate?: string | number | null;
  sunday_days?: string | number;
  /** typed override; null/'' = daily rate × 2 */
  sunday_rate?: string | number | null;
  margin_applied?: boolean;
  margin_amount?: string | number;
};

export type CostForecastNonLabourLine = {
  id: string;
  cost_forecast_id: string;
  category: string;
  cost_code: string | null;
  description: string;
  unit_rate: string | number;
  quantity: string | number;
  unit_type: string;
  line_total: string | number;
  is_custom: boolean;
  sort_order: number;
  margin_applied?: boolean;
  margin_amount?: string | number;
};

export type CostForecast = {
  id: string;
  production_id: string;
  production_name?: string;
  production_code?: string;
  title: string;
  start_date: string;
  end_date: string;
  num_weeks?: number;
  default_view: 'daily' | 'weekly';
  status: CostForecastStatus;
  version: number;
  parent_forecast_id: string | null;
  locked_at: string | null;
  locked_by: string | null;
  locked_by_name?: string | null;
  rates_snapshot?: unknown;
  total_crew_cost: string | number;
  total_non_labour_cost: string | number;
  /** cost without margin (dashboard variance uses the crew cost) */
  grand_total_cost: string | number;
  // FB-08 (item 9)
  rate_card_type?: RateCardType;
  production_rate_card_type?: RateCardType;
  rate_multiplier?: string | number;
  travel_hourly_rate?: string | number;
  per_diem_rate?: string | number;
  margin_enabled?: boolean;
  margin_pct?: string | number;
  margin_total?: string | number;
  grand_total_with_margin?: string | number | null;
  notes: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
  crew_lines?: CostForecastCrewLine[];
  non_labour_lines?: CostForecastNonLabourLine[];
};

export const costForecastsApi = {
  list: (params?: { production_id?: string; status?: string }) => {
    const qs = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
    return request<CostForecast[]>(`/api/forecasting/cost-forecasts${qs}`);
  },
  getById: (id: string) => request<CostForecast>(`/api/forecasting/cost-forecasts/${id}`),
  create: (data: {
    production_id: string;
    title: string;
    start_date: string;
    end_date: string;
    default_view?: 'daily' | 'weekly';
    notes?: string;
  }) => request<CostForecast>('/api/forecasting/cost-forecasts', { method: 'POST', body: data }),
  update: (id: string, data: {
    title?: string;
    start_date?: string;
    end_date?: string;
    default_view?: 'daily' | 'weekly';
    notes?: string;
    rate_card_type?: RateCardType;
    travel_hourly_rate?: number;
    per_diem_rate?: number;
    margin_enabled?: boolean;
    margin_pct?: number;
    crew_lines?: CostForecastCrewLine[];
    non_labour_lines?: CostForecastNonLabourLine[];
  }) => request<CostForecast>(`/api/forecasting/cost-forecasts/${id}`, { method: 'PUT', body: data }),
  lock: (id: string) => request<CostForecast>(`/api/forecasting/cost-forecasts/${id}/lock`, { method: 'POST' }),
  version: (id: string) => request<CostForecast>(`/api/forecasting/cost-forecasts/${id}/version`, { method: 'POST' }),
  delete: (id: string) => request<{ message: string; id: string }>(`/api/forecasting/cost-forecasts/${id}`, { method: 'DELETE' }),
};

// ─── Addendum 4: Tool 2 — Weekly Labour Flows types ──────────────────────────
export type LabourFlowWeek = {
  weekNumber: number;
  weekMonday: string;
  weekEndingDate: string;
  label: string;
  subLabel: string;
};

export type LabourFlowRow = {
  id: string;
  labour_flow_id: string;
  section: string;
  trade: string;
  rank: string;
  display_label?: string;
  cost_code: string | null;
  bectu_rate_id: string | null;
  weekly_rate: string | number;
  headcounts: Record<string, number>;
  row_total_units: number;
  row_total_cost: string | number;
  sort_order: number;
};

export type LabourFlow = {
  id: string;
  production_id: string;
  production_name?: string;
  production_code?: string;
  title: string;
  start_date: string;
  end_date: string;
  num_weeks: number;
  status: CostForecastStatus;
  version: number;
  parent_flow_id: string | null;
  locked_at: string | null;
  locked_by: string | null;
  locked_by_name?: string | null;
  rates_snapshot?: unknown;
  grand_total_cost: string | number;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
  weeks?: LabourFlowWeek[];
  rows?: LabourFlowRow[];
  week_totals?: Record<number, number>;
  department_weekly_totals?: Record<string, Record<number, number>>;
};

export type LabourBurnRateItem = {
  week: string;
  week_label: string;
  week_number: number;
  week_monday: string;
  week_ending_date: string;
  forecasted_weekly: number;
  actual_weekly_pay: number;
  finalised_weekly_pay: number;
  timesheet_count: number;
};

export type LabourBurnRateResponse = {
  flow: LabourFlow | null;
  burn_rate: LabourBurnRateItem[];
};

export const labourFlowsApi = {
  list: (params?: { production_id?: string; status?: string }) => {
    const qs = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
    return request<LabourFlow[]>(`/api/forecasting/labour-flows${qs}`);
  },
  getBurnRate: (params?: { id?: string; labour_flow_id?: string; production_id?: string }) => {
    const qs = params ? '?' + new URLSearchParams(params as Record<string, string>).toString() : '';
    return request<LabourBurnRateResponse>(`/api/forecasting/labour-flows/burn-rate${qs}`);
  },
  getById: (id: string) => request<LabourFlow>(`/api/forecasting/labour-flows/${id}`),
  create: (data: {
    production_id: string;
    title: string;
    start_date: string;
    end_date: string;
  }) => request<LabourFlow>('/api/forecasting/labour-flows', { method: 'POST', body: data }),
  update: (id: string, data: {
    title?: string;
    start_date?: string;
    end_date?: string;
    rows?: Array<{ id: string; weekly_rate?: number; headcounts: Record<string, number> }>;
  }) => request<LabourFlow>(`/api/forecasting/labour-flows/${id}`, { method: 'PUT', body: data }),
  lock: (id: string) => request<LabourFlow>(`/api/forecasting/labour-flows/${id}/lock`, { method: 'POST' }),
  version: (id: string) => request<LabourFlow>(`/api/forecasting/labour-flows/${id}/version`, { method: 'POST' }),
  delete: (id: string) => request<{ message: string; id: string }>(`/api/forecasting/labour-flows/${id}`, { method: 'DELETE' }),
  /** Authenticated CSV export — uses fetch + blob so the JWT is included in the request. */
  exportCsv: async (id: string, filename?: string): Promise<void> => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : '';
    const res = await fetch(`/api/forecasting/labour-flows/${id}/export/csv`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const errBody = await res.json().catch(() => ({ error: res.statusText }));
      throw new Error(errBody.error || `Export failed (${res.status})`);
    }
    const blob = await res.blob();
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = filename || `labour-flow-${id}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  },
};

// ─── Tool 3: Weekly Custom Estimator (Warren's Multi-Week Estimator) ────────
export type WeeklyEstimateRoleLine = {
  id: string;
  trade: string;
  rank: string;
  quantity: number;
  unit_type: 'days' | 'weeks'; // 'D' or 'W'
  days_count?: number;
  weeks_count?: number;
  daily_rate: number;
  weekly_rate: number;
  travel_hours: number;
  travel_hourly_rate: number;
  overtime_hours: number; // General OT
  overtime_hourly_rate: number;
  saturday_ot_hours?: number; // Saturday OT
  saturday_ot_rate?: number;
  sunday_ot_hours?: number; // Sunday OT
  sunday_ot_rate?: number;
  line_cost: number;
};

export type WeeklyEstimateVehicleLine = {
  id: string;
  name: string;
  quantity: number;
  rate: number;
  unit_type: 'days' | 'weeks';
  units_count: number;
  line_cost: number;
};

export type WeeklyEstimateWeekConfig = {
  week_number: number;
  week_label: string;
  roles: WeeklyEstimateRoleLine[];
  vehicles: WeeklyEstimateVehicleLine[];
  week_subtotal: number;
  week_margin_amount: number;
  week_total_with_margin: number;
};

export type WeeklyEstimateSummary = {
  num_weeks: number;
  subtotal_labour: number;
  subtotal_travel: number;
  subtotal_overtime: number;
  subtotal_ot_general?: number;
  subtotal_ot_saturday?: number;
  subtotal_ot_sunday?: number;
  subtotal_vehicles: number;
  net_subtotal: number;
  margin_enabled: boolean;
  margin_percentage: number;
  margin_amount: number;
  grand_total_with_margin: number;
};

export type WeeklyCustomEstimate = {
  id: string;
  production_id: string | null;
  production_name?: string | null;
  production_code?: string | null;
  production_status?: string | null;
  title: string;
  num_weeks: number;
  start_date: string | null;
  margin_enabled: boolean;
  margin_percentage: number;
  weeks_config: WeeklyEstimateWeekConfig[];
  summary_totals: WeeklyEstimateSummary;
  notes: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  created_at: string;
  updated_at: string;
};

export type WeeklyEstimatesRatesLookup = {
  rates: Array<{
    id: string;
    trade: string;
    rank: string;
    daily_rate: number;
    overtime_rate: number;
    weekly_rate: number;
    rate_type: string;
  }>;
  presets: {
    vehicles: Array<{ name: string; default_weekly_rate: number; default_daily_rate: number }>;
    defaultTravelHourlyRate: number;
    defaultMarginPercentage: number;
  };
};

export const weeklyEstimatesApi = {
  list: (params?: { production_id?: string }) => {
    const qs = params?.production_id ? `?production_id=${params.production_id}` : '';
    return request<{ estimates: WeeklyCustomEstimate[] }>(`/api/forecasting/weekly-custom-estimates${qs}`);
  },
  getById: (id: string) =>
    request<{ estimate: WeeklyCustomEstimate }>(`/api/forecasting/weekly-custom-estimates/${id}`),
  create: (data: Partial<WeeklyCustomEstimate>) =>
    request<{ estimate: WeeklyCustomEstimate }>('/api/forecasting/weekly-custom-estimates', {
      method: 'POST',
      body: data,
    }),
  update: (id: string, data: Partial<WeeklyCustomEstimate>) =>
    request<{ estimate: WeeklyCustomEstimate }>(`/api/forecasting/weekly-custom-estimates/${id}`, {
      method: 'PUT',
      body: data,
    }),
  delete: (id: string) =>
    request<{ message: string; id: string }>(`/api/forecasting/weekly-custom-estimates/${id}`, {
      method: 'DELETE',
    }),
  getRatesLookup: () =>
    request<WeeklyEstimatesRatesLookup>('/api/forecasting/weekly-custom-estimates/rates/lookup'),
};

// ─── Crew Rates types ─────────────────────────────────────────────────────────
export type CrewRate = {
  id: string;
  trade: string;
  rank: string;
  daily_rate: string | null;
  overtime_rate: string | null;
  weekly_rate: string | null;
  /** RC: Set commercial rates — null means Auto (standard × commercial uplift %). */
  commercial_daily_rate?: string | null;
  commercial_overtime_rate?: string | null;
  commercial_weekly_rate?: string | null;
  /** Sunday day rate — null means Auto (2 × day rate). Commercial null = Auto (Sunday + uplift %, else 2 × commercial day). */
  sunday_rate?: string | null;
  commercial_sunday_rate?: string | null;
  rate_year: string;
  rate_type: 'bectu' | 'non_bectu';
  effective_from: string | null;
  effective_to: string | null;
  created_by?: string | null;
  created_by_name?: string | null;
  change_note?: string | null;
  created_at: string;
};

/** Fields a rate change can send (RC). Numbers as text; null clears (commercial → Auto). */
export type CrewRateChange = Partial<Record<
  'daily_rate' | 'overtime_rate' | 'weekly_rate' | 'commercial_daily_rate' | 'commercial_overtime_rate' | 'commercial_weekly_rate'
  | 'sunday_rate' | 'commercial_sunday_rate',
  string | null
>> & { change_note?: string | null };

export const crewRatesApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<CrewRate[]>(`/api/crew-rates${qs}`);
  },
  /** Saves a change as a new version from today (or corrects today's version). Returns the current version. */
  update: (id: string, data: CrewRateChange) =>
    request<CrewRate>(`/api/crew-rates/${id}`, { method: 'PATCH', body: data }),
  /** Every version of this rate's grade, newest first. */
  versions: (id: string) => request<CrewRate[]>(`/api/crew-rates/${id}/versions`),
  importCSV: (formData: FormData) =>
    fetch('/api/crew-rates/import', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}`,
      },
      body: formData,
    }).then(async r => {
      if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error((e as { error?: string }).error ?? r.statusText); }
      return r.json() as Promise<{
        message: string; inserted: number; expired: number;
        commercial_overrides_not_carried?: Array<{ trade: string; rank: string }>;
      }>;
    }),
};

// ─── Pay Run types & API ───────────────────────────────────────────────────────
export type PayRunStatus = 'draft' | 'processed';
export type PayRun = {
  id: string;
  production_id: string;
  week_ending_date: string;
  status: PayRunStatus;
  created_by: string;
  processed_at: string | null;
  created_at: string;
  prod_name?: string;
};
export type PayRunItem = {
  timesheet_id: string;
  crew_number: string;
  crew_name: string;
  employment_type: 'paye' | 'self_employed';
  gross_amount: number;
  withholding_amount: number;
  net_amount: number;
  sort_code: string | null;
  account_number: string | null;
  account_name: string | null;
  payment_reference: string;
};
export type PayRunPreview = {
  production_name: string;
  week_ending_date: string;
  items: PayRunItem[];
  total_gross: number;
  total_net: number;
};
export const payRunsApi = {
  getAvailableWeeks: (production_id: string) =>
    request<Array<{ week_ending_date: string; timesheet_count: number; total_ex_vat: number; total_incl_vat: number; pay_run_id: string | null; pay_run_status: string | null; processed_at: string | null }>>(
      `/api/pay-runs/available-weeks?production_id=${production_id}`
    ),
  getPreview: (production_id: string, week_ending_date: string) =>
    request<PayRunPreview>(`/api/pay-runs/preview?production_id=${production_id}&week_ending_date=${week_ending_date}`),
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<PayRun[]>(`/api/pay-runs${qs}`);
  },
  getById: (id: string) =>
    request<PayRun & { items: PayRunItem[] }>(`/api/pay-runs/${id}`),
  create: (data: { production_id: string; week_ending_date: string }) =>
    request<{ message: string; pay_run: PayRun }>('/api/pay-runs', { method: 'POST', body: data }),
  process: (id: string) =>
    request<{ message: string; pay_run: PayRun }>(`/api/pay-runs/${id}/process`, { method: 'POST', body: {} }),
  syncLabour: (id: string) =>
    request<{ message: string }>(`/api/pay-runs/${id}/sync-labour`, { method: 'POST', body: {} }),
  exportCsv: (id: string) =>
    fetch(`/api/pay-runs/${id}/export-csv`, {
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    }),
};

// ─── Materials Catalogue types & API ───────────────────────────────────────────
export type MaterialsCatalogueItem = {
  id: string;
  material_name: string | null;
  description: string | null;
  category: string | null;
  supplier_name: string | null;
  product_description: string;
  unit_of_measure: string | null;
  unit_price: number;
  price_updated_date: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};
export const materialsCatalogueApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<MaterialsCatalogueItem[]>(`/api/materials-catalogue${qs}`);
  },
  create: (data: Partial<MaterialsCatalogueItem>) =>
    request<MaterialsCatalogueItem>('/api/materials-catalogue', { method: 'POST', body: data }),
  update: (id: string, data: Partial<MaterialsCatalogueItem>) =>
    request<MaterialsCatalogueItem>(`/api/materials-catalogue/${id}`, { method: 'PATCH', body: data }),
  delete: (id: string) =>
    request<{ message: string }>(`/api/materials-catalogue/${id}`, { method: 'DELETE' }),
  importCSV: (formData: FormData) =>
    fetch('/api/materials-catalogue/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
      body: formData,
    }).then(async r => { if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error((e as { error?: string }).error ?? r.statusText); } return r.json() as Promise<{ imported: number }>; }),
};

export type MaterialsInventoryItem = {
  id: string;
  material_id: string;
  material_name: string;
  description: string | null;
  category: string | null;
  quantity: number;
  quantity_purchased: number;
  unit_of_measure: string;
  production_id: string | null;
  production_name: string | null;
  location: string | null;
  notes: string | null;
  has_photo?: boolean;
  created_at: string;
  updated_at: string;
};

export type MaterialsInventorySummaryItem = {
  material_id: string;
  material_name: string;
  unit_of_measure: string;
  production_id: string | null;
  production_name: string | null;
  total_bought: number;
  remaining_stock: number;
};

export const materialsInventoryApi = {
  list: () => request<MaterialsInventoryItem[]>('/api/materials-inventory'),
  summary: () => request<MaterialsInventorySummaryItem[]>('/api/materials-inventory/summary'),
  create: (data: Partial<MaterialsInventoryItem>) =>
    request<MaterialsInventoryItem>('/api/materials-inventory', { method: 'POST', body: data }),
  update: (id: string, data: Partial<MaterialsInventoryItem>) =>
    request<MaterialsInventoryItem>(`/api/materials-inventory/${id}`, { method: 'PUT', body: data }),
  restock: (id: string, quantity: number) =>
    request<MaterialsInventoryItem>(`/api/materials-inventory/${id}/restock`, { method: 'POST', body: { quantity } }),
  delete: (id: string) =>
    request<{ message: string }>(`/api/materials-inventory/${id}`, { method: 'DELETE' }),
  photo: async (id: string) => (await documentFetch(`/api/materials-inventory/${id}/photo`)).blob(),
  uploadPhoto: async (id: string, file: File): Promise<MaterialsInventoryItem> => {
    const body = new FormData();
    body.append('photo', file);
    return (await documentFetch(`/api/materials-inventory/${id}/photo`, { method: 'POST', body })).json();
  },
  deletePhoto: (id: string) =>
    request<MaterialsInventoryItem>(`/api/materials-inventory/${id}/photo`, { method: 'DELETE' }),
};

// ─── Suppliers Database API ────────────────────────────────────────────────────
export type Supplier = {
  id: string;
  name: string;
  category: string | null;
  primary_contact_name: string | null;
  email: string | null;
  street_name: string | null;
  city: string | null;
  county: string | null;
  zip_code: string | null;
  phone: string | null;
  account_number: string | null;
  credit_terms: string | null;
  payment_terms: string | null;
  lead_times: string | null;
  notes: string | null;
  is_archived?: boolean;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
};
export const supplierApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<Supplier[]>(`/api/suppliers${qs}`);
  },
  getAll: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ suppliers: Supplier[] }>(`/api/suppliers${qs}`);
  },
  getNames: () => request<string[]>('/api/suppliers/names'),
  getById: (id: string) => request<Supplier>(`/api/suppliers/${id}`),
  create: (data: Partial<Supplier>) =>
    request<Supplier>('/api/suppliers', { method: 'POST', body: data }),
  update: (id: string, data: Partial<Supplier>) =>
    request<Supplier>(`/api/suppliers/${id}`, { method: 'PUT', body: data }),
  delete: (id: string, permanent?: boolean) =>
    request<{ message: string; soft_deleted?: boolean; permanently_deleted?: boolean }>(
      `/api/suppliers/${id}${permanent ? '?permanent=true' : ''}`,
      { method: 'DELETE' }
    ),
  restore: (id: string) =>
    request<{ message: string; supplier: Supplier }>(`/api/suppliers/${id}/restore`, { method: 'PATCH' }),
  getHistory: (id: string) => request<SupplierPurchaseOrder[]>(`/api/suppliers/${id}/history`),
  getAllHistory: () => request<SupplierPurchaseOrder[]>('/api/suppliers/history'),
};
export const suppliersApi = supplierApi;

export type SupplierPurchaseOrder = {
  id: string;
  po_number: string;
  title: string | null;
  date_of_po: string;
  status: string;
  net_amount: number;
  vat: number;
  gross_amount: number;
  supplier_name: string;
  supplier_category: string | null;
  supplier_location: string | null;
  production_id: string;
  production_name: string;
  production_status: string;
};

// ─── Percentometer new API (versioned ratios + actuals) ────────────────────────
export type PercentometerActualsRow = {
  cost_type: string;
  historical_pct: number;
  estimated_gbp: number;
  actual_gbp: number;
  actual_pct: number;
  variance_gbp: number;
  variance_pct: number | null;
  rag: 'green' | 'amber' | 'red' | 'unknown';
};
export const percentometerApi = {
  getRatios: (current = true) =>
    request<Array<{ id: string; cost_type: string; percentage: number; effective_from: string; effective_to: string | null }>>(`/api/percentometer/ratios${current ? '?current=true' : ''}`),
  calculate: (known_cost: number, known_cost_type = 'Carpenters') =>
    request<{ known_cost: number; total_estimated_job_cost: number; breakdown: Array<{ cost_type: string; percentage: number; estimated_value: number }> }>(
      '/api/percentometer/calculate', { method: 'POST', body: { known_cost, known_cost_type } }
    ),
  updateRatio: (id: string, percentage: number) =>
    request<{ id: string; cost_type: string; percentage: number; effective_from: string }>(`/api/percentometer/ratios/${id}`, { method: 'PATCH', body: { percentage } }),
  getActuals: (productionId: string) =>
    request<{ status: string; grand_total?: number; computed_at?: string; comparison?: PercentometerActualsRow[]; message?: string }>(`/api/percentometer/actuals/${productionId}`),
};

// ─── Crew Import API ───────────────────────────────────────────────────────────
export type CrewImportPreviewRow = {
  row: number; first_name: string; last_name: string;
  crew_trade: string; crew_rank: string;
  employment_status: string | null;
  is_duplicate: boolean; errors: string[]; valid: boolean;
};
export const crewImportApi = {
  preview: (formData: FormData) =>
    fetch('/api/crew/import/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
      body: formData,
    }).then(async r => { if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error((e as { error?: string }).error ?? r.statusText); }
      return r.json() as Promise<{ total_rows: number; valid_rows: number; invalid_rows: number; preview: CrewImportPreviewRow[] }>; }),
  import: (formData: FormData) =>
    fetch('/api/crew/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
      body: formData,
    }).then(async r => { if (!r.ok) { const e = await r.json().catch(() => ({})); throw new Error((e as { error?: string }).error ?? r.statusText); }
      return r.json() as Promise<{ total_rows: number; created: number; skipped: number; created_records: Array<{ row: number; crew_number: string; first_name: string; last_name: string }>; skipped_records: Array<{ row: number; first_name: string; last_name: string; reason: string }> }>; }),
};

// ─── Timesheet Import API ─────────────────────────────────────────────────────
export type TimesheetImportPreviewRow = {
  row: number;
  valid: boolean;
  errors: string[];
  action: 'create' | 'update';
  is_duplicate: boolean;
  existing_timesheet_id: string | null;
  crew_member_id: string | null;
  crew_number: string;
  crew_name: string;
  crew_trade: string;
  crew_rank: string;
  production_id: string | null;
  production_name: string;
  week_ending_date: string;
  rank_override: string | null;
  rate_override: number | null;
  daily_rate: number;
  overtime_rate: number;
  days_worked: number;
  overtime_hours: number;
  weekly_rate: number;
  sixth_day_payment: number;
  seventh_day_payment: number;
  overtime_amount: number;
  meal_allowance_total: number;
  mileage_and_travel: number;
  gross_total: number;
  vat: number;
  grand_total: number;
  entries: Array<{
    date: string;
    day_of_week: string;
    full_day_worked: boolean;
    overtime_hours: number;
    set_number: string | null;
  }>;
};

export type TimesheetImportResult = {
  total_rows: number;
  created: number;
  updated: number;
  skipped: number;
  created_records: Array<{
    row: number;
    timesheet_id: string;
    crew_number: string;
    crew_name: string;
    production_name: string;
    week_ending_date: string;
    gross_total: number;
  }>;
  updated_records: Array<{
    row: number;
    timesheet_id: string;
    crew_number: string;
    crew_name: string;
    production_name: string;
    week_ending_date: string;
    gross_total: number;
  }>;
  skipped_records: Array<{
    row: number;
    crew_name: string;
    production_name: string;
    week_ending_date: string;
    reason: string;
  }>;
};

export const timesheetImportApi = {
  preview: (formData: FormData) =>
    fetch('/api/timesheets/import/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
      body: formData,
    }).then(async r => {
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error((e as { error?: string }).error ?? r.statusText);
      }
      return r.json() as Promise<{ total_rows: number; valid_rows: number; invalid_rows: number; preview: TimesheetImportPreviewRow[] }>;
    }),

  import: (formData: FormData) =>
    fetch('/api/timesheets/import', {
      method: 'POST',
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
      body: formData,
    }).then(async r => {
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        throw new Error((e as { error?: string }).error ?? r.statusText);
      }
      return r.json() as Promise<TimesheetImportResult>;
    }),
};

// ─── App Settings API ─────────────────────────────────────────────────────────
export const settingsApi = {
  get: () => request<Record<string, { value: unknown; updated_at: string }>>('/api/settings'),
  patch: (key: string, value: unknown) =>
    request<{ key: string; value: unknown; updated_at: string }>(`/api/settings/${key}`, { method: 'PATCH', body: { value } }),
};

// ─── Dashboard new dedicated endpoints ────────────────────────────────────────
export type CostSummaryItem = {
  production_id: string; production_name: string; contract_type: ContractType;
  total_budget: number | null; total_costs_to_date: number;
  amount_remaining: number | null; budget_utilisation_pct: number | null;
  rag_status: 'green' | 'amber' | 'red' | 'unknown';
};
export type ForecastVarianceItem = {
  production_id: string; production_name: string;
  forecast_total: number; actual_total: number;
  variance_amount: number; variance_pct: number | null;
};
export type WeeklyPLProduction = {
  production_id: string; production_name: string;
  weeks: Array<{ week_ending_date: string; margin_earned: number; warrens_salary: number; luton_uplift: number; box_rental_uplift: number; weekly_profit: number; running_total_profit: number }>;
};
export type DashboardLabourCosts = {
  current_week_ending: string;
  total_labour_this_week: number;
  breakdown: Array<{ production_id: string; production_name: string; amount: number; crew_count: number; status: 'approved' | 'pending' }>;
};
export type DashboardCrewHeadcount = {
  week_ending: string;
  total_active_crew: number;
  breakdown: Array<{ production_id: string; production_name: string; crew_count: number }>;
};
export type DashboardPOSpend = {
  week_start: string;
  week_ending: string;
  total_approved_today: number;
  total_approved_this_week: number;
  breakdown: Array<{ production_name: string; amount: number }>;
};
const weekQS = (weekEnding?: string) => (weekEnding ? `?week_ending=${encodeURIComponent(weekEnding)}` : '');
export const dashboardNewApi = {
  costSummary: () => request<CostSummaryItem[]>('/api/dashboard/cost-summary'),
  labourCosts: (weekEnding?: string) => request<DashboardLabourCosts>(`/api/dashboard/labour-costs${weekQS(weekEnding)}`),
  crewHeadcount: (weekEnding?: string) => request<DashboardCrewHeadcount>(`/api/dashboard/crew-headcount${weekQS(weekEnding)}`),
  forecastVariance: () => request<ForecastVarianceItem[]>('/api/dashboard/forecast-variance'),
  weeklyPL: () => request<WeeklyPLProduction[]>('/api/dashboard/weekly-pl'),
  poSpend: (weekEnding?: string) => request<DashboardPOSpend>(`/api/dashboard/po-spend${weekQS(weekEnding)}`),
  productionPL: () => request<ProductionPLResponse>('/api/dashboard/production-pl', { cache: 'no-store' }),
};

// Warren's V2 dashboard — Weekly Workforce Comparison (MD only). Distinct crew on sent-out timesheets, by current trade.
export type WorkforceWeek = { week_ending: string; total: number; departments: Array<{ department: string; count: number }> };
export const workforceComparisonApi = {
  get: (weekEnding: string, productionId?: string) =>
    request<{ weeks: WorkforceWeek[] }>(
      `/api/dashboard/workforce-comparison?week_ending=${encodeURIComponent(weekEnding)}${productionId ? `&production_id=${encodeURIComponent(productionId)}` : ''}`,
      { cache: 'no-store' }),
};

// CS-01 — live production P&L (ex VAT; draft timesheets included). See services/liveCostService.js.
export type ProductionPLItem = {
  production_id: string; production_name: string; production_code: string | null;
  status: string; contract_type: ContractType;
  budget_revenue: number | null; invoiced_to_date: number;
  labour_charged: number; labour_booked: number; labour_unbooked: number; draft_timesheets: number;
  /** draft labour from HOD attendance not yet on a timesheet (included in labour_unbooked) */
  labour_attendance?: number;
  materials_charged: number; materials_po: number; materials_po_approved: number; materials_hire: number; po_count?: number; po_total_all?: number;
  management_costs: number;
  profit_loss: number | null; profit_pct: number | null;
};
export type ProductionPLTotals = {
  /** FB-03: null when no production has a budget */
  budget_revenue: number | null; labour_charged: number; materials_charged: number; profit_loss: number | null; management_costs: number;
  budgeted_count?: number;
};
export type ProductionPLResponse = {
  generated_at: string; vat_basis: 'ex_vat'; productions: ProductionPLItem[]; totals: ProductionPLTotals;
};

// ─── Extended Forecast API (link + forecast variance per production) ──────────
export const forecastLinkApi = {
  link: (id: string, production_id: string, is_primary: boolean) =>
    request<{ id: string; scenario_name: string; production_id: string; is_primary: boolean; combined_total: number }>(`/api/forecasting/forecasts/${id}/link`, { method: 'PATCH', body: { production_id, is_primary } }),
  getProductionVariance: (productionId: string) =>
    request<{ linked: boolean; production_id?: string; scenario_name?: string; forecast_total?: number; actual_total?: number; variance_amount?: number; variance_pct?: number; status?: string; message?: string }>(`/api/productions/${productionId}/forecast-variance`),
};

// ─── Extended Cost Report API ──────────────────────────────────────────────────
export const costReportExtApi = {
  getType1: (productionId: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<unknown>(`/api/cost-reports/${productionId}/type1${qs}`);
  },
  getType2: (productionId: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<unknown>(`/api/cost-reports/${productionId}/type2${qs}`);
  },
  getSnapshot: (productionId: string, asAtDate: string) =>
    request<{ as_at_date: string; total_supplier_costs: number; total_labour_costs: number; total_costs_to_date: number }>(`/api/cost-reports/${productionId}/snapshot?as_at_date=${asAtDate}`),
  exportCSV: (productionId: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return fetch(`/api/cost-reports/${productionId}/export/csv${qs}`, {
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    });
  },
  exportPDF: (productionId: string, params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return fetch(`/api/cost-reports/${productionId}/export/pdf${qs}`, {
      headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    });
  },
  omitEntry: (productionId: string, data: { entry_id: string; week_ending_date: string; omit_reason?: string }) =>
    request<unknown>(`/api/cost-reports/${productionId}/omit-entry`, { method: 'POST', body: data }),
  unomitEntry: (productionId: string, entryId: string, week_ending_date?: string) => {
    const qs = week_ending_date ? `?week_ending_date=${week_ending_date}` : '';
    return request<{ message: string }>(`/api/cost-reports/${productionId}/omit-entry/${entryId}${qs}`, { method: 'DELETE' });
  },
  updatePoBilling: (productionId: string, sourceId: string, data: { cs_invoice_number?: string; amount_invoiced?: number; notes?: string }) =>
    request<unknown>(`/api/cost-reports/${productionId}/po-billing/${sourceId}`, { method: 'PATCH', body: data }),
  updateMarginsReference: (productionId: string, data: { items?: string[]; notes?: string }) =>
    request<unknown>(`/api/cost-reports/${productionId}/margins-reference`, { method: 'PUT', body: data }),
  upsertWeeklyPL: (productionId: string, weekEndingDate: string, data: { warrens_salary?: number; luton_uplift?: number; box_rental_uplift?: number; notes?: string; cs_invoice_number?: string; po_reference?: string }) =>
    request<unknown>(`/api/cost-reports/${productionId}/weekly-pl/${weekEndingDate}`, { method: 'PUT', body: data }),
  getNextInvoiceNumber: (productionId: string) =>
    request<{ next_invoice_number: string }>(`/api/cost-reports/${productionId}/next-invoice-number`),
  deleteInvoice: (productionId: string, invoiceId: string) =>
    request<{ message: string }>(`/api/cost-reports/${productionId}/invoices/${invoiceId}`, { method: 'DELETE' }),
  upsertBudget: (productionId: string, data: {
    margin_rate?: number;
    contracted_weeks?: number;
    notes?: string;
    budget_lines?: Array<{
      account_code?: string | null;
      description?: string;
      weekly_cost?: number;
      weeks?: number;
      total?: number;
      bectu_rate?: number | null;
      agreed_rate?: number | null;
      line_margin_rate?: number | null;
      is_above_line?: boolean;
      set_id?: string | null;
      notes?: string | null;
      line_type?: string;
    }>;
  }) =>
    request<unknown>(`/api/cost-reports/${productionId}/budget`, { method: 'POST', body: data }),
};

// ─── Module 8: Assets & Hire Equipment ───────────────────────────────────────

export type VehicleComplianceStatus = 'compliant' | 'due_soon' | 'overdue' | 'none';

export interface VehicleComplianceInfo {
  date: string | null;
  days_remaining: number | null;
  status: VehicleComplianceStatus;
  label: string;
}

export interface Vehicle {
  id: string;
  registration_number: string;
  make: string;
  model: string;
  year_of_manufacture: number | null;
  mileage: number | null;
  number_plate: string | null;
  colour: string | null;
  vehicle_type: string | null;
  owner_assigned_to: string | null;
  notes: string | null;
  mot_expiry_date: string | null;
  insurance_renewal_date: string | null;
  tax_renewal_date: string | null;
  tax_direct_debit: boolean;
  mot_compliance?: VehicleComplianceInfo;
  insurance_compliance?: VehicleComplianceInfo;
  tax_compliance?: VehicleComplianceInfo;
  overall_status?: VehicleComplianceStatus;
  created_at: string;
  updated_at: string;
}

export interface HireEquipment {
  id: string;
  equipment_type: string;
  supplier_id: string | null;
  supplier_name: string;
  supplier_official_name?: string | null;
  description: string | null;
  production_id: string;
  production_name?: string;
  production_status?: string;
  hire_start_date: string;
  weekly_hire_rate: number;
  return_date: string | null;
  status: 'active' | 'returned';
  notes: string | null;
  days_hired?: number;
  weeks_hired?: number;
  total_cost?: number;
  created_at: string;
  updated_at: string;
}

export interface AssetsHireSummary {
  total_vehicles: number;
  deadlines_due_soon: number;
  deadlines_overdue: number;
  mot_due_count: number;
  insurance_due_count: number;
  tax_due_count: number;
  active_hires_count: number;
  total_hires_count: number;
  active_weekly_run_rate: number;
  total_hire_cost_to_date: number;
}

export const vehiclesApi = {
  getAll: (params?: { search?: string; status?: string; vehicle_type?: string }) => {
    const qs = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => !!v) as [string, string][]).toString() : '';
    return request<{ vehicles: Vehicle[] }>(`/api/vehicles${qs}`);
  },
  getById: (id: string) =>
    request<{ vehicle: Vehicle }>(`/api/vehicles/${id}`),
  create: (data: Partial<Vehicle>) =>
    request<{ message: string; vehicle: Vehicle }>('/api/vehicles', { method: 'POST', body: data }),
  update: (id: string, data: Partial<Vehicle>) =>
    request<{ message: string; vehicle: Vehicle }>(`/api/vehicles/${id}`, { method: 'PUT', body: data }),
  delete: (id: string) =>
    request<{ message: string }>(`/api/vehicles/${id}`, { method: 'DELETE' }),
  triggerComplianceCheck: () =>
    request<{ message: string; sent: number; skipped: number }>('/api/vehicles/compliance-check', { method: 'POST' }),
};

export const hireEquipmentApi = {
  getAll: (params?: { production_id?: string; status?: string; supplier_name?: string; search?: string }) => {
    const qs = params ? '?' + new URLSearchParams(Object.entries(params).filter(([, v]) => !!v) as [string, string][]).toString() : '';
    return request<{ hire_equipment: HireEquipment[] }>(`/api/hire-equipment${qs}`);
  },
  getById: (id: string) =>
    request<{ hire_equipment: HireEquipment }>(`/api/hire-equipment/${id}`),
  create: (data: Partial<HireEquipment>) =>
    request<{ message: string; hire_equipment: HireEquipment }>('/api/hire-equipment', { method: 'POST', body: data }),
  update: (id: string, data: Partial<HireEquipment>) =>
    request<{ message: string; hire_equipment: HireEquipment }>(`/api/hire-equipment/${id}`, { method: 'PUT', body: data }),
  return: (id: string, data: { return_date?: string; notes?: string }) =>
    request<{ message: string; hire_equipment: HireEquipment }>(`/api/hire-equipment/${id}/return`, { method: 'POST', body: data }),
  delete: (id: string) =>
    request<{ message: string }>(`/api/hire-equipment/${id}`, { method: 'DELETE' }),
};

export const assetsHireApi = {
  getSummary: () =>
    request<{ summary: AssetsHireSummary }>('/api/assets-hire/summary'),
};

// ─── Buildings, Assets & IT ──────────────────────────────────────────────────

export interface Building {
  id: string;
  name: string;
  address: string | null;
  ownership_status: string | null;
  lease_expiry: string | null;
  landlord_contact: string | null;
  access_code: string | null;
  utilities: any | null;
  insurance_policies: any | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export interface Asset {
  id: string;
  name: string;
  category: string | null;
  description: string | null;
  make: string | null;
  model: string | null;
  serial_number: string | null;
  purchase_date: string | null;
  cost: number | null;
  condition: string | null;
  assigned_to: string | null;
  assignment_type: 'production' | 'location' | null;
  maintenance_schedule: any | null;
  depreciation: any | null;
  notes: string | null;
  /** Barcode tracking */
  barcode?: string | null;
  location?: string | null;
  last_service_date?: string | null;
  has_image?: boolean;
  created_at: string;
  updated_at: string;
}

export type AssetMovement = {
  id: string;
  from_location: string | null;
  to_location: string;
  source: 'scanner' | 'cms';
  moved_by_name: string | null;
  moved_at: string;
};

export interface ITResource {
  id: string;
  name: string;
  type: string | null;
  vendor: string | null;
  subscription_start: string | null;
  renewal_date: string | null;
  cost: number | null;
  billing_cycle: 'monthly' | 'annual' | 'one_time' | 'free' | null;
  reminder_enabled: boolean;
  reminder_days: number;
  credentials?: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export const buildingsApi = {
  getAll: () => request<{ buildings: Building[] }>('/api/buildings'),
  getById: (id: string) => request<{ building: Building }>(`/api/buildings/${id}`),
  create: (data: Partial<Building>) => request<{ message: string; building: Building }>('/api/buildings', { method: 'POST', body: data }),
  update: (id: string, data: Partial<Building>) => request<{ message: string; building: Building }>(`/api/buildings/${id}`, { method: 'PUT', body: data }),
  delete: (id: string) => request<{ message: string }>(`/api/buildings/${id}`, { method: 'DELETE' }),
};

export type AssetLocationItem = { id: string | null; name: string; is_active: boolean; asset_count: number | null };

export const assetsPlantApi = {
  getAll: () => request<{ assets: Asset[] }>('/api/assets-plant'),
  /** Gives an asset with no barcode the next CS-nnnnnn code (409 if it already has one). */
  generateBarcode: (id: string) => request<{ asset: Asset }>(`/api/assets-plant/${id}/barcode`, { method: 'POST' }),
  getById: (id: string) => request<{ asset: Asset }>(`/api/assets-plant/${id}`),
  create: (data: Partial<Asset>) => request<{ message: string; asset: Asset }>('/api/assets-plant', { method: 'POST', body: data }),
  update: (id: string, data: Partial<Asset>) => request<{ message: string; asset: Asset }>(`/api/assets-plant/${id}`, { method: 'PUT', body: data }),
  delete: (id: string) => request<{ message: string }>(`/api/assets-plant/${id}`, { method: 'DELETE' }),
  locations: () => request<{ locations: string[]; managed?: boolean }>('/api/assets-plant/locations', { cache: 'no-store' }),
  /** Managed location list incl. hidden ones, with asset counts (Warren, 8 Dec: kept by Ben & Sian). */
  locationItems: () => request<{ items: AssetLocationItem[]; managed: boolean }>('/api/assets-plant/locations?all=true', { cache: 'no-store' }),
  createLocation: (name: string) => request<{ location: AssetLocationItem }>('/api/assets-plant/locations', { method: 'POST', body: { name } }),
  updateLocation: (id: string, data: { name?: string; is_active?: boolean }) =>
    request<{ location: AssetLocationItem; records_renamed: number }>(`/api/assets-plant/locations/${id}`, { method: 'PATCH', body: data }),
  movements: (id: string) => request<{ movements: AssetMovement[] }>(`/api/assets-plant/${id}/movements`, { cache: 'no-store' }),
  /** Scanner move. Throws ApiRequestError (409 code MOVED with current_location) when someone moved it first. */
  move: (id: string, data: { to_location: string; expected_location: string | null; request_id: string }) =>
    requestJson<{ message: string; movement: AssetMovement; replayed: boolean }>(`/api/assets-plant/${id}/move`, { method: 'POST', body: data }),
  image: async (id: string) => (await documentFetch(`/api/assets-plant/${id}/image`)).blob(),
  uploadImage: async (id: string, file: File): Promise<{ asset: Asset }> => {
    const body = new FormData();
    body.append('image', file);
    return (await documentFetch(`/api/assets-plant/${id}/image`, { method: 'POST', body })).json();
  },
  deleteImage: (id: string) => request<{ asset: Asset }>(`/api/assets-plant/${id}/image`, { method: 'DELETE' }),
};

export const itResourcesApi = {
  getAll: () => request<{ it_resources: ITResource[] }>('/api/it-resources'),
  getById: (id: string) => request<{ it_resource: ITResource }>(`/api/it-resources/${id}`),
  getCredentials: (id: string) => request<{ credentials: string }>(`/api/it-resources/${id}/credentials`),
  create: (data: Partial<ITResource>) => request<{ message: string; it_resource: ITResource }>('/api/it-resources', { method: 'POST', body: data }),
  update: (id: string, data: Partial<ITResource>) => request<{ message: string; it_resource: ITResource }>(`/api/it-resources/${id}`, { method: 'PUT', body: data }),
  delete: (id: string) => request<{ message: string }>(`/api/it-resources/${id}`, { method: 'DELETE' }),
};

export interface LadderReminder {
  status: 'overdue' | 'due_soon' | 'valid' | 'unknown';
  label: string;
  is_overdue: boolean;
  is_due_soon: boolean;
  days_until: number | null;
}

export interface Ladder {
  id: string;
  barcode: string;
  ladder_type: string;
  inspection_date: string;
  condition: string;
  next_inspection_due: string;
  location?: string | null;
  inspector_name?: string | null;
  reminder_days?: number;
  notes?: string | null;
  is_archived?: boolean;
  deleted_at?: string | null;
  reminder?: LadderReminder;
  /** LadderStatus — a failed inspection sets out_of_service until a separate clearance */
  status?: 'in_service' | 'out_of_service';
  created_at?: string;
  updated_at?: string;
}

export type LadderEvent = {
  id: string;
  kind: 'inspection' | 'clearance';
  result: 'pass' | 'fail' | null;
  notes: string | null;
  next_inspection_due: string | null;
  recorded_by_name: string | null;
  recorded_at: string;
};

export const laddersApi = {
  getAll: (params?: Record<string, string>) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request<{ ladders: Ladder[] }>(`/api/ladders${qs}`);
  },
  getById: (id: string) => request<{ ladder: Ladder }>(`/api/ladders/${id}`),
  create: (data: Partial<Ladder>) => request<{ message: string; ladder: Ladder }>('/api/ladders', { method: 'POST', body: data }),
  update: (id: string, data: Partial<Ladder>) => request<{ message: string; ladder: Ladder }>(`/api/ladders/${id}`, { method: 'PUT', body: data }),
  delete: (id: string, permanent?: boolean) =>
    request<{ message: string; soft_deleted?: boolean; permanently_deleted?: boolean }>(
      `/api/ladders/${id}${permanent ? '?permanent=true' : ''}`,
      { method: 'DELETE' }
    ),
  restore: (id: string) => request<{ message: string; ladder: Ladder }>(`/api/ladders/${id}/restore`, { method: 'PATCH' }),
  events: (id: string) => request<{ events: LadderEvent[] }>(`/api/ladders/${id}/events`, { cache: 'no-store' }),
  inspect: (id: string, data: { result: 'pass' | 'fail'; notes?: string; next_inspection_due?: string; request_id: string }) =>
    requestJson<{ event: LadderEvent; ladder: Ladder; replayed: boolean }>(`/api/ladders/${id}/inspections`, { method: 'POST', body: data }),
  returnToService: (id: string, data: { reason: string; request_id: string }) =>
    requestJson<{ event: LadderEvent; ladder: Ladder; replayed: boolean }>(`/api/ladders/${id}/clear`, { method: 'POST', body: data }),
};

// ─── Barcode scanner ───────────────────────────────────────────────────────────
export type ScanAsset = Pick<Asset, 'id' | 'name' | 'description' | 'category' | 'barcode' | 'location' | 'condition' | 'last_service_date' | 'has_image'>;
export type ScanLadder = Ladder & { last_inspection: { result: 'pass' | 'fail'; notes: string | null; recorded_by_name: string | null; recorded_at: string } | null };
export type ScanResult = { type: 'asset'; asset: ScanAsset } | { type: 'ladder'; ladder: ScanLadder };
export const scanApi = {
  /** Throws ApiRequestError: 404 not recognised, 409 duplicate code. */
  lookup: (code: string) => requestJson<ScanResult>(`/api/scan/${encodeURIComponent(code.trim())}`),
  /** Next free CS-nnnnnn label code for a new asset/ladder form (checked again on save). */
  nextCode: () => request<{ code: string }>('/api/scan/next-code', { cache: 'no-store' }),
};

// ─── Crew attendance (Addendum 7) ──────────────────────────────────────────────
export type AttendanceDay = { date: string; is_in: boolean; ot_hours: number };
export type AttendanceCrew = {
  id: string; crew_number: string; first_name: string; last_name: string;
  department: string | null; rank: string | null; badge: string | null; locked: boolean;
  /** 'timesheet' when the week is verified for payroll: days/OT come from the verified timesheet (read-only). */
  days_from?: 'attendance' | 'timesheet';
  days: AttendanceDay[];
};
export type AttendanceWeek = {
  production: { id: string; name: string };
  department: string | null;
  is_hod: boolean;
  hod_name: string | null;
  week_ending: string;
  week_commencing: string;
  today: string;
  days: { date: string; day: string; short: string }[];
  last_updated: string | null;
  crew: AttendanceCrew[];
};
export type AttendanceSummary = {
  production: { id: string; name: string };
  date: string; week_ending: string;
  total_in_today: number; total_crew: number; total_ot_today: number;
  departments: { department: string; crew_total: number; in_today: number; ot_today: number; ot_week_to_date: number; days_week_to_date: number }[];
  last_updated: string | null;
  generated_at: string;
};
export const attendanceApi = {
  /** HOD: no params needed — production and department come from their login. */
  week: (params: { week_ending?: string; production_id?: string; department?: string } = {}) => {
    const qs = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]).toString();
    return requestJson<AttendanceWeek>(`/api/attendance${qs ? `?${qs}` : ''}`);
  },
  /** Throws ApiRequestError (409 code LOCKED once the week is verified for payroll). */
  save: (crewMemberId: string, date: string, data: { is_in: boolean; ot_hours: number; production_id?: string }) =>
    requestJson<{ record: { crew_member_id: string; work_date: string; is_in: boolean; ot_hours: number; updated_at: string } }>(
      `/api/attendance/${crewMemberId}/${date}`, { method: 'PUT', body: data }),
  summary: (production_id: string, date?: string) =>
    requestJson<AttendanceSummary>(`/api/attendance/summary?${new URLSearchParams({ production_id, ...(date ? { date } : {}) })}`),
  exportCsv: async (production_id: string, week_ending: string, format: 'timesheet' | 'payroll') =>
    (await documentFetch(`/api/attendance/export?${new URLSearchParams({ production_id, week_ending, format })}`)).blob(),
};


export type AuditCategory = 'financial' | 'payroll' | 'rate_card' | 'safety_document' | 'role' | 'production' | 'general';

export interface AuditLogEntry {
  id: string;
  user_id?: string | null;
  production_id?: string | null;
  action: string;
  category: AuditCategory;
  entity_type?: string | null;
  entity_id?: string | null;
  details?: string | null;
  user_name: string;
  user_role: string;
  metadata?: Record<string, any> | null;
  created_at: string;
  production_name?: string | null;
}

export interface AuditSummary {
  total: number;
  financial: number;
  payroll: number;
  rate_card: number;
  safety_document: number;
  role: number;
  last_24h: number;
  last_event_at: string | null;
}

export const auditLogApi = {
  getAll: (params?: Record<string, string>) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return request<{ total: number; limit: number; offset: number; logs: AuditLogEntry[] }>(`/api/audit-log${qs}`);
  },
  getSummary: () => request<{ summary: AuditSummary }>('/api/audit-log/summary'),
  exportCsvUrl: (params?: Record<string, string>) => {
    const qs = params ? `?${new URLSearchParams(params).toString()}` : '';
    return `/api/audit-log/export${qs}`;
  },
};

export default request;

export type HistoricalCostReportType = 'type1' | 'type2';
export type HistoricalCostReport = {
  id: string;
  production_id: string | null;
  production_name: string;
  report_type: HistoricalCostReportType;
  source: 'automatic' | 'manual_upload';
  is_legacy: boolean;
  report_date: string;
  file_name: string;
  file_size: number | string;
  created_at: string;
};

export const historicalCostReportsApi = {
  delete: (id: string) => request<void>(`/api/cost-reports/historical/${id}`, { method: 'DELETE' }),
  list: (filters: Record<string, string> = {}) => request<HistoricalCostReport[]>(`/api/cost-reports/historical?${new URLSearchParams(filters)}`, { cache: 'no-store' }),
  upload: async (body: FormData): Promise<HistoricalCostReport> => (await documentFetch('/api/cost-reports/historical/upload', { method: 'POST', body })).json(),
  view: async (id: string) => (await documentFetch(`/api/cost-reports/historical/${id}/view`)).blob(),
};

export type AttachedDocument = {
  id: string;
  file_name: string;
  file_size: number | string;
  file_mime_type: string;
  uploaded_by: string | null;
  uploaded_at: string;
};

export type DocumentOwner = 'buildings' | 'freelancers' | 'role_contacts' | 'containers' | 'purchase_orders' | 'assets';
const documentPath = (owner: DocumentOwner, id: string) => {
  if (owner === 'buildings') return `/api/buildings/${id}/documents`;
  if (owner === 'freelancers') return `/api/crew/freelancers/${id}/documents`;
  if (owner === 'role_contacts') return `/api/crew/role-contacts/${id}/documents`;
  if (owner === 'containers') return `/api/containers/${id}/documents`;
  if (owner === 'purchase_orders') return `/api/purchase-orders/${id}/documents`;
  if (owner === 'assets') return `/api/assets-plant/${id}/documents`;
  return `/api/crew/role-contacts/${id}/documents`;
};

async function documentFetch(path: string, options: RequestInit = {}) {
  const token = localStorage.getItem('cs_token');
  const response = await fetch(path, { ...options, cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.error || (response.status === 413 ? 'File is too large. Maximum size is 25 MB.' : 'Unable to access document'));
  }
  return response;
}

export const attachedDocumentsApi = {
  list: (owner: DocumentOwner, id: string) => request<AttachedDocument[]>(documentPath(owner, id), { cache: 'no-store' }),
  upload: async (owner: DocumentOwner, id: string, file: File): Promise<AttachedDocument> => {
    const body = new FormData();
    body.append('file', file);
    return (await documentFetch(documentPath(owner, id), { method: 'POST', body })).json();
  },
  view: async (owner: DocumentOwner, id: string, docId: string) => (await documentFetch(`${documentPath(owner, id)}/${docId}/view`)).blob(),
  delete: (owner: DocumentOwner, id: string, docId: string) => request<void>(`${documentPath(owner, id)}/${docId}`, { method: 'DELETE' }),
};

export type FreelancerCallPriority = 'first_call' | 'backup' | 'never_call';

export type FreelancerContact = {
  id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  skills: string | null;
  notes: string | null;
  is_favourite: boolean;
  call_priority: FreelancerCallPriority;
  created_at: string;
  updated_at: string;
};

export type FreelancerInput = Omit<FreelancerContact, 'id' | 'created_at' | 'updated_at'>;

export const freelancersApi = {
  list: () => request<FreelancerContact[]>('/api/crew/freelancers'),
  create: (body: FreelancerInput) => request<FreelancerContact>('/api/crew/freelancers', { method: 'POST', body }),
  update: (id: string, body: Partial<FreelancerInput>) => request<FreelancerContact>(`/api/crew/freelancers/${id}`, { method: 'PATCH', body }),
  delete: (id: string) => request<void>(`/api/crew/freelancers/${id}`, { method: 'DELETE' }),
};

// ── Role Contacts (DESIGNER, SUPV. ART, ART DIR., FIN. CONTROL, PRODUCER, UPM, LINE PROD)
export type CrewRoleType = 
  | 'designer'
  | 'supv_art'
  | 'art_dir'
  | 'fin_control'
  | 'producer'
  | 'upm'
  | 'line_prod';

export type CrewRoleContact = {
  id: string;
  role_type: CrewRoleType;
  full_name: string;
  email: string | null;
  phone: string | null;
  company_or_production: string | null;
  notes: string | null;
  is_favourite: boolean;
  call_priority: FreelancerCallPriority;
  created_at: string;
  updated_at: string;
};

export type CrewRoleContactInput = Omit<CrewRoleContact, 'id' | 'created_at' | 'updated_at'>;

export const crewRoleContactsApi = {
  list: (params?: { role_type?: CrewRoleType; search?: string; call_priority?: string; is_favourite?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.role_type) q.set('role_type', params.role_type);
    if (params?.search) q.set('search', params.search);
    if (params?.call_priority) q.set('call_priority', params.call_priority);
    if (params?.is_favourite !== undefined) q.set('is_favourite', String(params.is_favourite));
    const qs = q.toString();
    return request<CrewRoleContact[]>(`/api/crew/role-contacts${qs ? `?${qs}` : ''}`);
  },
  getById: (id: string) => request<CrewRoleContact>(`/api/crew/role-contacts/${id}`),
  create: (body: CrewRoleContactInput) => request<CrewRoleContact>('/api/crew/role-contacts', { method: 'POST', body }),
  update: (id: string, body: Partial<CrewRoleContactInput>) => request<CrewRoleContact>(`/api/crew/role-contacts/${id}`, { method: 'PATCH', body }),
  delete: (id: string) => request<void>(`/api/crew/role-contacts/${id}`, { method: 'DELETE' }),
};

// ── Containers Module 8 ──
export type ContainerStatus = 'available' | 'on_hire' | 'in_use' | 'maintenance' | 'decommissioned';
export type ContainerOwnership = 'owned' | 'hired';
export type ContainerCondition = 'good' | 'fair' | 'damaged' | 'needs_repair';

export type Container = {
  id: string;
  container_number: string;
  container_type: string;
  size: string | null;
  status: ContainerStatus;
  ownership_status: ContainerOwnership;
  location: string | null;
  assigned_production_id: string | null;
  production_name?: string | null;
  production_code?: string | null;
  supplier: string | null;
  hire_start_date: string | null;
  hire_end_date: string | null;
  weekly_cost: number | null;
  condition: ContainerCondition;
  contents_description: string | null;
  notes: string | null;
  is_archived: boolean;
  created_at: string;
  updated_at: string;
};

export type ContainerInput = Partial<Omit<Container, 'id' | 'created_at' | 'updated_at' | 'production_name' | 'production_code'>>;

export const containersApi = {
  getAll: (params?: { search?: string; status?: string; ownership_status?: string; production_id?: string; include_archived?: boolean }) => {
    const q = new URLSearchParams();
    if (params?.search) q.set('search', params.search);
    if (params?.status) q.set('status', params.status);
    if (params?.ownership_status) q.set('ownership_status', params.ownership_status);
    if (params?.production_id) q.set('production_id', params.production_id);
    if (params?.include_archived) q.set('include_archived', 'true');
    const qs = q.toString();
    return request<Container[]>(`/api/containers${qs ? `?${qs}` : ''}`);
  },
  getById: (id: string) => request<Container>(`/api/containers/${id}`),
  create: (body: ContainerInput) => request<Container>('/api/containers', { method: 'POST', body }),
  update: (id: string, body: ContainerInput) => request<Container>(`/api/containers/${id}`, { method: 'PATCH', body }),
  delete: (id: string, hard = false) => request<void>(`/api/containers/${id}${hard ? '?hard=true' : ''}`, { method: 'DELETE' }),
  restore: (id: string) => request<Container>(`/api/containers/${id}/restore`, { method: 'PATCH' }),
};

export type SafetyHealthDocumentType = 'risk_template' | 'risk_assessment' | 'coshh' | 'insurance';
export type SafetyHealthDocumentStatus = 'active' | 'pending_alteration';
export type SafetyHealthDocument = {
  id: string;
  document_type: SafetyHealthDocumentType;
  file_name: string;
  file_size: number | null;
  file_mime_type: string | null;
  assessment_date: string | null;
  expiry_date: string | null;
  reminder_enabled: boolean;
  reminder_days: number;
  location: string | null;
  production_id: string | null;
  production_name?: string | null;
  production_ids?: string[];
  productions?: Array<{ id: string; name: string }>;
  tags: string[];
  status: SafetyHealthDocumentStatus;
  public_token: string | null;
  uploaded_by: string | null;
  uploaded_at: string;
};

export const safetyHealthApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<SafetyHealthDocument[]>(`/api/safety-health${qs}`);
  },
  upload: (formData: FormData) => fetch('/api/safety-health/upload', {
    method: 'POST',
    headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    body: formData,
  }).then(async response => {
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error ?? response.statusText); }
    return response.json() as Promise<SafetyHealthDocument>;
  }),
  replace: (id: string, formData: FormData) => fetch(`/api/safety-health/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    body: formData,
  }).then(async response => {
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error ?? response.statusText); }
    return response.json() as Promise<SafetyHealthDocument>;
  }),
  delete: (id: string) => request<{ message: string }>(`/api/safety-health/${id}`, { method: 'DELETE' }),
  download: async (id: string, filename: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const response = await fetch(`/api/safety-health/${id}/download`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (!response.ok) throw new Error('Unable to download document');
    const url = URL.createObjectURL(await response.blob());
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click(); URL.revokeObjectURL(url);
  },
  /** Email a package of H&S documents. FormData: to, cc, subject, message, document_ids (JSON), files[] */
  email: (formData: FormData) => fetch('/api/safety-health/email', {
    method: 'POST',
    headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    body: formData,
  }).then(async response => {
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error ?? response.statusText); }
    return response.json() as Promise<{ message: string; recipients: string[]; attachments: string[] }>;
  }),
  publicUrl: (token: string) => `${window.location.origin}/api/public/safety-health/${token}`,
  publicList: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<SafetyHealthDocument[]>(`/api/public/safety-health${qs}`, { skipAuth: true, cache: 'no-store' });
  },
};

export type DataSyncRecord = {
  id: string;
  filename: string;
  s3_key: string;
  s3_url: string;
  file_size: string | number;
  tables_synced: number;
  total_records: number;
  metadata: Record<string, unknown>;
  status: string;
  triggered_by_type: 'MANUAL' | 'SCHEDULED';
  triggered_by_user_id: string | null;
  triggered_by_user_name: string | null;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
};

export type DataSyncStatus = {
  latestSync: DataSyncRecord | null;
  totalSyncs: number;
  successfulSyncs: number;
  scheduledSyncs: number;
  cronSchedule: string;
  cronScheduleHuman: string;
  bucket: string;
  region: string;
};

export const dataSyncApi = {
  triggerSync: () => request<{ message: string; sync: DataSyncRecord }>('/api/data-sync/trigger', { method: 'POST' }),
  getHistory: (limit = 50) => request<{ history: DataSyncRecord[] }>(`/api/data-sync/history?limit=${limit}`),
  getStatus: () => request<DataSyncStatus>('/api/data-sync/status'),
  downloadUrl: (id: string, specificFile?: string) =>
    `/api/data-sync/download/${id}${specificFile ? `?file=${encodeURIComponent(specificFile)}` : ''}`,
  downloadFile: async (id: string, filename: string, specificFile?: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const qs = specificFile ? `?file=${encodeURIComponent(specificFile)}` : '';
    const response = await fetch(`/api/data-sync/download/${id}${qs}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error('Failed to download backup file');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = specificFile || filename;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  },
};

// ─── EXPENDITURE TYPES ────────────────────────────────────────────────────────
export type ExpenditureType = {
  code: string;
  expenditure_type: string;
};

export const expenditureTypesApi = {
  list: () => request<ExpenditureType[]>('/api/expenditure-types'),
};

export type UnitList = {
  id: string;
  production_id: string | null;
  production_name?: string | null;
  production_code?: string | null;
  file_name: string;
  file_url: string;
  file_key: string | null;
  file_size: number | string | null;
  file_mime_type: string | null;
  date: string | null;
  name: string | null;
  email: string | null;
  phone_number: string | null;
  company_name: string | null;
  notes: string | null;
  uploaded_by: string | null;
  uploaded_by_name?: string | null;
  created_at: string;
  updated_at: string;
};

export const unitListsApi = {
  list: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<UnitList[]>(`/api/unit-lists${qs}`);
  },
  getById: (id: string) => request<UnitList>(`/api/unit-lists/${id}`),
  upload: (formData: FormData) => fetch('/api/unit-lists', {
    method: 'POST',
    headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
    body: formData,
  }).then(async response => {
    if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error ?? response.statusText); }
    return response.json() as Promise<UnitList>;
  }),
  update: (id: string, formData: FormData | Partial<UnitList>) => {
    if (formData instanceof FormData) {
      return fetch(`/api/unit-lists/${id}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${typeof window !== 'undefined' ? localStorage.getItem('cs_token') ?? '' : ''}` },
        body: formData,
      }).then(async response => {
        if (!response.ok) { const error = await response.json().catch(() => ({})); throw new Error(error.error ?? response.statusText); }
        return response.json() as Promise<UnitList>;
      });
    }
    return request<UnitList>(`/api/unit-lists/${id}`, { method: 'PUT', body: formData });
  },
  delete: (id: string) => request<{ message: string; id: string }>(`/api/unit-lists/${id}`, { method: 'DELETE' }),
  viewUrl: (id: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    return `/api/unit-lists/${id}/view${token ? `?token=${encodeURIComponent(token)}` : ''}`;
  },
  viewBlob: async (id: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const response = await fetch(`/api/unit-lists/${id}/view`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      const err = await response.json().catch(() => ({}));
      throw new Error(err.error || 'Unable to open document');
    }
    return response.blob();
  },
  download: async (id: string, filename: string) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('cs_token') : null;
    const response = await fetch(`/api/unit-lists/${id}/view`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) throw new Error('Unable to download document');
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  },
};



// ── Addendum 6 — Sales (Xero invoices) ──
export type SalesInvoiceStatus = 'outstanding' | 'overdue' | 'paid';

export type SalesInvoice = {
  id: string;
  xero_invoice_id: string;
  invoice_number: string | null;
  contact_name: string | null;
  invoice_date: string | null;
  due_date: string | null;
  sub_total: string;
  total_tax: string;
  total: string;
  amount_paid: string;
  amount_credited: string;
  amount_due: string;
  currency_code: string;
  xero_status: string;
  reference: string | null;
  production_id: string | null;
  production_name: string | null;
  production_code: string | null;
  allocated_at: string | null;
  /** CS-06 — 'auto' = linked from the Xero reference; 'manual' = linked/unlinked by a person. */
  allocation_source?: 'auto' | 'manual' | null;
  first_synced_at: string;
  sales_status: SalesInvoiceStatus;
};

export type SalesInvoiceDetail = SalesInvoice & {
  suggested_production: { id: string; name: string; production_code: string | null } | null;
  suggestion_count: number;
};

export type SalesSummaryRow = {
  production_id: string | null;
  production_name: string | null;
  production_code: string | null;
  invoice_count: number;
  total_invoiced: number;
  received: number;
  outstanding: number;
  overdue: number;
};

export type SalesSummary = {
  productions: SalesSummaryRow[];
  totals: Omit<SalesSummaryRow, 'production_id' | 'production_name' | 'production_code'>;
};

export type SalesInvoiceNote = { text: string; user: string | null; date: string | null };

export type SalesInvoiceFilters = {
  status?: string;
  production_id?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
};

const salesQuery = (filters?: SalesInvoiceFilters) => {
  const params = new URLSearchParams();
  Object.entries(filters || {}).forEach(([k, v]) => { if (v) params.set(k, v); });
  const qs = params.toString();
  return qs ? `?${qs}` : '';
};

export const salesApi = {
  listInvoices: (filters?: SalesInvoiceFilters) =>
    request<SalesInvoice[]>(`/api/sales/invoices${salesQuery(filters)}`, { cache: 'no-store' }),
  getInvoice: (id: string) => request<SalesInvoiceDetail>(`/api/sales/invoices/${id}`, { cache: 'no-store' }),
  getNotes: (id: string) =>
    request<{ available: boolean; notes: SalesInvoiceNote[] }>(`/api/sales/invoices/${id}/notes`, { cache: 'no-store' }),
  allocate: (id: string, production_id: string | null) =>
    request<SalesInvoice>(`/api/sales/invoices/${id}/allocation`, { method: 'PATCH', body: { production_id } }),
  summary: () => request<SalesSummary>('/api/sales/summary', { cache: 'no-store' }),
  unallocatedReminder: () => request<{ count: number; days: number }>('/api/sales/unallocated-reminder', { cache: 'no-store' }),
  autoAllocate: () => request<{ allocated: number }>('/api/sales/auto-allocate', { method: 'POST' }),
  exportCsv: async (filters?: SalesInvoiceFilters) => {
    const res = await documentFetch(`/api/sales/invoices/export${salesQuery(filters)}`);
    const disposition = res.headers.get('Content-Disposition') || '';
    const name = /filename="([^"]+)"/.exec(disposition)?.[1] || 'sales-invoices.csv';
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
};

// ── Addendum 6 — Xero connection ──
export type XeroConnectionStatus = 'connected' | 'needs_reconnect' | 'disconnected' | 'not_connected';

export type XeroStatus = {
  configured: boolean;
  status: XeroConnectionStatus;
  tenant_name: string | null;
  connected_at: string | null;
  connected_by_name: string | null;
  last_synced_at: string | null;
  last_sync_attempt_at: string | null;
  last_sync_status: 'success' | 'failed' | null;
  last_sync_error: string | null;
  last_sync_count: number | null;
};

export type XeroSyncResult = { ran: boolean; reason?: string; count?: number; auto_allocated?: number; status: XeroStatus };

export const xeroApi = {
  status: () => request<XeroStatus>('/api/xero/status', { cache: 'no-store' }),
  connectUrl: () => request<{ url: string }>('/api/xero/connect', { cache: 'no-store' }),
  sync: (mode: 'auto' | 'manual') => request<XeroSyncResult>('/api/xero/sync', { method: 'POST', body: { mode } }),
  disconnect: () => request<XeroStatus>('/api/xero/connection', { method: 'DELETE' }),
};

// ── Addendum 6 — Quotes ──
export type QuoteStatus = 'draft' | 'sent' | 'approved' | 'declined' | 'awaiting_po_ref' | 'invoice_raised';
export type QuoteRecipientType = 'internal' | 'external';
export type QuoteLineType = 'labour_grade' | 'labour_department' | 'materials' | 'plant_hire' | 'misc';
export type VatTreatment = 'standard' | 'zero' | 'exempt';
export type DiscountType = 'percent' | 'fixed';

export type QuoteLine = {
  id: string;
  quote_id: string;
  line_type: QuoteLineType;
  sort_order: number;
  description: string;
  bectu_rate_id: string | null;
  quantity: string;
  unit: string | null;
  unit_rate: string;
  line_total: string;
  note: string | null;
};

export type Quote = {
  id: string;
  reference: string;
  title: string;
  quote_date: string;
  valid_until: string;
  recipient_type: QuoteRecipientType;
  production_id: string | null;
  production_name: string | null;
  production_code: string | null;
  department: string | null;
  recipient_name: string | null;
  recipient_company: string | null;
  recipient_email: string | null;
  introduction: string | null;
  footer_notes: string | null;
  discount_type: DiscountType | null;
  discount_value: string;
  vat_treatment: VatTreatment;
  subtotal: string;
  discount_amount: string;
  vat_amount: string;
  total: string;
  status: QuoteStatus;
  status_note: string | null;
  po_reference: string | null;
  revision: number;
  /** Only in the response to a send by link — never in list/detail reads. */
  share_token?: string | null;
  sent_at: string | null;
  approved_at: string | null;
  declined_at: string | null;
  invoice_raised_at: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

export type QuoteSendMethod = 'email' | 'download' | 'link';

/** One send of a quote — the history list on the quote page. */
export type QuoteSend = {
  id: string;
  revision: number;
  method: QuoteSendMethod;
  sent_to: string | null;
  sent_at: string;
  sent_by_name: string | null;
};

export type QuoteDetail = Quote & { lines: QuoteLine[]; sends: QuoteSend[] };

export type QuoteHeaderInput = Partial<Pick<Quote,
  'title' | 'quote_date' | 'valid_until' | 'recipient_type' | 'production_id' | 'department' |
  'recipient_name' | 'recipient_company' | 'recipient_email' | 'introduction' | 'footer_notes' |
  'discount_type' | 'vat_treatment'>> & { discount_value?: number | string };

export type QuoteLineInput = {
  line_type?: QuoteLineType;
  description?: string;
  bectu_rate_id?: string | null;
  quantity?: number | string;
  unit?: string | null;
  unit_rate?: number | string;
  note?: string | null;
};

export type QuoteFilters = {
  status?: string;
  production_id?: string;
  recipient_type?: string;
  date_from?: string;
  date_to?: string;
  search?: string;
};

export const quotesApi = {
  list: (filters?: QuoteFilters) => {
    const params = new URLSearchParams();
    Object.entries(filters || {}).forEach(([k, v]) => { if (v) params.set(k, v); });
    const qs = params.toString();
    return request<Quote[]>(`/api/quotes${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
  },
  get: (id: string) => request<QuoteDetail>(`/api/quotes/${id}`, { cache: 'no-store' }),
  create: (body: QuoteHeaderInput) => request<QuoteDetail>('/api/quotes', { method: 'POST', body }),
  update: (id: string, body: QuoteHeaderInput) => request<QuoteDetail>(`/api/quotes/${id}`, { method: 'PATCH', body }),
  delete: (id: string) => request<void>(`/api/quotes/${id}`, { method: 'DELETE' }),
  addLine: (id: string, body: QuoteLineInput) => request<QuoteDetail>(`/api/quotes/${id}/lines`, { method: 'POST', body }),
  updateLine: (id: string, lineId: string, body: QuoteLineInput) =>
    request<QuoteDetail>(`/api/quotes/${id}/lines/${lineId}`, { method: 'PATCH', body }),
  deleteLine: (id: string, lineId: string) =>
    request<QuoteDetail>(`/api/quotes/${id}/lines/${lineId}`, { method: 'DELETE' }),
  reorderLines: (id: string, line_ids: string[]) =>
    request<QuoteDetail>(`/api/quotes/${id}/lines/reorder`, { method: 'PUT', body: { line_ids } }),
  changeStatus: (id: string, body: { status: QuoteStatus; po_reference?: string; note?: string }) =>
    request<QuoteDetail>(`/api/quotes/${id}/status`, { method: 'POST', body }),
  /** Email, download or share by link. Moves a Draft to Sent; on a Sent quote it is a re-send. */
  send: (id: string, body: { method: QuoteSendMethod; to?: string }) =>
    request<QuoteDetail>(`/api/quotes/${id}/send`, { method: 'POST', body }),
  /** Reopen a Sent quote as the next revision (Draft). */
  revise: (id: string) => request<QuoteDetail>(`/api/quotes/${id}/revise`, { method: 'POST', body: {} }),
  /** Download the quote PDF — the current version, or a past send exactly as it went out. */
  downloadPdf: async (id: string, sendId?: string) => {
    const res = await documentFetch(`/api/quotes/${id}/pdf${sendId ? `?send_id=${sendId}` : ''}`);
    const name = /filename="([^"]+)"/.exec(res.headers.get('Content-Disposition') || '')?.[1] || 'quote.pdf';
    const url = URL.createObjectURL(await res.blob());
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  },
  /** Public preview link for a quote that has been shared by link. */
  shareUrl: (token: string) => `${window.location.origin}/api/public/quotes/${token}`,
};

// ── CS-03 / CS-04 — set codes ──
export type SetCodeOption = { code: string; name: string; source: 'production' | 'universal'; category: string };
export type UniversalSetCode = {
  id: string; code: string; name: string; category: 'management'; is_active: boolean; created_at: string; updated_at: string;
};
export type SetImportRow = {
  row: number; valid: boolean; errors: string[]; action: 'create' | 'update'; existing_set_id: string | null;
  set_number: string; set_name: string; shoot_week: string | null; handover_date: string | null;
  completion_status: string | null; notes: string | null;
};
export type SetImportPlan = {
  rows: SetImportRow[];
  summary: { total_rows: number; create: number; update: number; invalid: number };
};
export type ImportResult = { created: number; updated: number; errors: Array<{ row: number; errors?: string[]; error?: string }> };

const csvBody = (file: File) => { const body = new FormData(); body.append('csv', file); return body; };
const downloadBlob = (blob: Blob, name: string) => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

export const setCodesApi = {
  /** Dropdown source: the production's sets + active universal codes. */
  list: (productionId?: string | null) =>
    request<SetCodeOption[]>(`/api/set-codes${productionId ? `?production_id=${encodeURIComponent(productionId)}` : ''}`, { cache: 'no-store' }),
  listUniversal: (includeInactive = false) =>
    request<UniversalSetCode[]>(`/api/universal-set-codes${includeInactive ? '?include_inactive=true' : ''}`, { cache: 'no-store' }),
  createUniversal: (data: { code: string; name: string }) =>
    request<UniversalSetCode>('/api/universal-set-codes', { method: 'POST', body: data }),
  updateUniversal: (id: string, data: Partial<Pick<UniversalSetCode, 'code' | 'name' | 'is_active'>>) =>
    request<UniversalSetCode>(`/api/universal-set-codes/${id}`, { method: 'PATCH', body: data }),
  importUniversal: async (file: File): Promise<ImportResult> =>
    (await documentFetch('/api/universal-set-codes/import', { method: 'POST', body: csvBody(file) })).json(),
  previewSetImport: async (productionId: string, file: File): Promise<SetImportPlan> =>
    (await documentFetch(`/api/productions/${productionId}/sets/import/preview`, { method: 'POST', body: csvBody(file) })).json(),
  importSets: async (productionId: string, file: File): Promise<ImportResult> =>
    (await documentFetch(`/api/productions/${productionId}/sets/import`, { method: 'POST', body: csvBody(file) })).json(),
  downloadSetTemplate: async () =>
    downloadBlob(await (await documentFetch('/api/productions/sets/import/template')).blob(), 'sets-import-template.csv'),
};

// ── CS-05 — production history (live costs, ex VAT) ──
export type ProductionHistoryWeek = {
  week_ending_date: string;
  labour_total: number; labour_management: number; crew_count: number; timesheet_count: number; draft_count: number;
  po_total: number; po_management: number; po_count: number; total: number;
};
export type ProductionHistory = {
  production: { id: string; name: string; production_code: string | null; status: string; contract_type: ContractType };
  summary: ProductionPLItem;
  weeks: ProductionHistoryWeek[];
};
export type ProductionHistoryWeekDetail = {
  week_ending_date: string;
  timesheets: Array<{
    timesheet_id: string; name: string; crew_number: string | null; trade: string | null; rank: string | null;
    status: string; paid: boolean; days_worked: number; overtime_hours: number; sets: string | null;
    net: number; management_share: number;
  }>;
  purchase_orders: Array<{
    id: string; po_number: string; supplier_name: string; title: string | null; description: string | null;
    set_code: string | null; date_of_po: string; status: POStatus; net_amount: number; counts_in_costs: boolean;
  }>;
  totals: { labour: number; purchase_orders: number };
};
export type ProductionSetCostRow = {
  set_code: string | null; set_name: string; source: 'production' | 'management' | 'unknown' | 'unassigned';
  labour: number; materials: number; total: number;
};
export const productionHistoryApi = {
  get: (productionId: string) => request<ProductionHistory>(`/api/productions/${productionId}/history`, { cache: 'no-store' }),
  week: (productionId: string, weekEnding: string) =>
    request<ProductionHistoryWeekDetail>(`/api/productions/${productionId}/history/weeks/${weekEnding}`, { cache: 'no-store' }),
  setCosts: (productionId: string) =>
    request<{ rows: ProductionSetCostRow[]; totals: { labour: number; materials: number; total: number } }>(`/api/productions/${productionId}/set-costs`, { cache: 'no-store' }),
};

export type DailyControlNumbers = {
 headcount:number; crew_days:number; ot_hours:number; provisional_labour:number; verified_labour:number; labour:number;
 po_pending:number; po_approved:number; po_total:number; recorded:number; unrecorded:number; unpriced:number; duplicate:number;
};
export type DailyControlRoomResponse = {
 from:string; to:string; today:string; generated_at:string; vat_basis:'ex_vat'; basis:string; totals:DailyControlNumbers;
 productions:(DailyControlNumbers & {id:string;name:string;trade_headcounts?:{trade:string;headcount:number}[]})[];
 departments:(DailyControlNumbers & {id:string;name:string})[];
 days:(DailyControlNumbers & {date:string})[];
};
export const dailyControlRoomApi = {
 get:(from:string,to:string)=>request<DailyControlRoomResponse>('/api/dashboard/daily-control-room?'+new URLSearchParams({from,to}),{cache:'no-store'}),
};

export type FinancialHealthFinding={rule:string;production_id:string|null;production_name:string;scope:'open'|'historical'|'unallocated';count:number;net:string|null};
export type FinancialHealthReport={checked_at:string;rules:string[];findings:FinancialHealthFinding[]};
export const financialHealthApi={get:()=>request<FinancialHealthReport>('/api/dashboard/financial-health',{cache:'no-store'})};
