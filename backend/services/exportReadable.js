'use strict';
/**
 * Human-readable Excel export (9 Dec 2026).
 *
 * The backup workbook is built with SELECT *, so every link to another record was a raw UUID
 * (PRODUCTION ID, CREATED BY, CREW MEMBER ID, …). This replaces each one with what a person recognises:
 *   *_by / *_by_user_id   → the user's name
 *   production_id         → production name        supplier_id   → supplier name
 *   crew_member_id        → "First Last (C123)"    timesheet_id  → "First Last · w/e 06/12/2026 · Production"
 *   pay_run_id            → "Production · w/e …"   material_id   → material name
 *   budget_id / forecast_id / set_id → the budget's production, forecast name, set number + name
 *   cost_report_entries.source_id → PO number or timesheet, by source_type
 *   assets.assigned_to (assignment_type = production) → production name
 * The row's own internal id is left out. A link whose record no longer exists shows "Unknown (deleted)".
 * If the sheet already has the name column (e.g. production_name), the id column is simply dropped.
 * Read-only: nothing here writes to the database.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ukDate = d => {
  if (!d) return '';
  const s = d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : s;
};

/** Loads every name the export needs, once per run. A table that doesn't exist yet just gives an empty map. */
async function buildLookups(db) {
  const load = async (sql, fn) => {
    try { const { rows } = await db.query(sql); return new Map(rows.map(r => [String(r.id), fn(r)])); }
    catch { return new Map(); }
  };
  const productions = await load('SELECT id, name FROM productions', r => r.name);
  const crew = await load('SELECT id, first_name, last_name, crew_number FROM crew_members',
    r => `${[r.first_name, r.last_name].filter(Boolean).join(' ')}${r.crew_number ? ` (${r.crew_number})` : ''}`.trim());
  return {
    users: await load('SELECT id, full_name, email FROM users', r => r.full_name || r.email),
    productions,
    suppliers: await load('SELECT id, name FROM suppliers', r => r.name),
    crew,
    materials: await load('SELECT id, material_name, product_description FROM materials_catalogue', r => r.material_name || r.product_description),
    purchaseOrders: await load('SELECT id, po_number FROM purchase_orders', r => r.po_number || 'PO (no number)'),
    timesheets: await load(
      `SELECT t.id, cm.first_name, cm.last_name, t.week_ending_date, p.name AS production
         FROM timesheets t LEFT JOIN crew_members cm ON cm.id = t.crew_member_id LEFT JOIN productions p ON p.id = t.production_id`,
      r => [[r.first_name, r.last_name].filter(Boolean).join(' ') || 'Timesheet', `w/e ${ukDate(r.week_ending_date)}`, r.production].filter(Boolean).join(' · ')),
    budgets: await load(
      `SELECT b.id, p.name AS production FROM cost_plus_budgets b LEFT JOIN productions p ON p.id = b.production_id`,
      r => `${r.production || 'Production'} — Cost Plus budget`),
    forecasts: await load(
      `SELECT f.id, f.name, p.name AS production FROM forecasts f LEFT JOIN productions p ON p.id = f.production_id`,
      r => [r.name, r.production].filter(Boolean).join(' · ') || 'Forecast'),
    sets: await load('SELECT id, set_number, set_name FROM sets', r => [r.set_number, r.set_name].filter(Boolean).join(' ') || 'Set'),
    payRuns: await load(
      `SELECT pr.id, pr.week_ending_date, p.name AS production FROM pay_runs pr LEFT JOIN productions p ON p.id = pr.production_id`,
      r => [r.production, `w/e ${ukDate(r.week_ending_date)}`].filter(Boolean).join(' · ')),
  };
}

// FK column → [lookup, readable column name]
const FK = {
  production_id: ['productions', 'production'],
  hod_production_id: ['productions', 'hod_production'],
  supplier_id: ['suppliers', 'supplier'],
  crew_member_id: ['crew', 'crew_member'],
  timesheet_id: ['timesheets', 'timesheet'],
  pay_run_id: ['payRuns', 'pay_run'],
  material_id: ['materials', 'material'],
  materials_catalogue_id: ['materials', 'material'],
  budget_id: ['budgets', 'budget'],
  forecast_id: ['forecasts', 'forecast'],
  set_id: ['sets', 'set'],
};
const isUserColumn = k => /_by$|_by_user_id$|^user_id$/.test(k);

function resolve(map, value) {
  if (value === null || value === undefined || value === '') return '';
  const v = String(value);
  if (!UUID_RE.test(v)) return value; // already text (e.g. a legacy free-text "assigned to")
  return map.get(v) ?? 'Unknown (deleted)';
}

/**
 * Returns rows with links turned into names. `sheetName` is only used for the two row-aware cases.
 * Column order is kept; a converted column takes the readable name (production_id → production).
 */
function makeReadable(rows, lookups, sheetName = '') {
  if (!rows || !rows.length) return rows;
  const keys = Object.keys(rows[0]);
  const has = new Set(keys);
  return rows.map(r => {
    const out = {};
    for (const k of keys) {
      const v = r[k];
      if (k === 'id') continue; // internal record id — meaningless to a reader
      if (FK[k]) {
        const [lookup, readable] = FK[k];
        if (has.has(`${readable}_name`) || has.has(readable)) continue; // the name is already in the sheet
        out[readable] = resolve(lookups[lookup], v);
      } else if (isUserColumn(k)) {
        out[k.replace(/_user_id$/, '').replace(/^user_id$/, 'user')] = resolve(lookups.users, v);
      } else if (k === 'source_id' && sheetName === 'Cost Report Entries') {
        out.source = r.source_type === 'purchase_order' ? resolve(lookups.purchaseOrders, v)
          : r.source_type === 'timesheet' ? resolve(lookups.timesheets, v) : resolve(new Map(), v);
      } else if (k === 'assigned_to' && sheetName === 'Plant Assets' && r.assignment_type === 'production') {
        out[k] = resolve(lookups.productions, v);
      } else {
        out[k] = v;
      }
    }
    return out;
  });
}

module.exports = { buildLookups, makeReadable, UUID_RE };
