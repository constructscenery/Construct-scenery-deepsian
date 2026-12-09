/**
 * Crew Attendance (Addendum 7, Phase 1 + management view).
 * Rules confirmed by Warren 5 Dec 2026: IN = full day, OT = whole hours, one production per HOD, online only.
 *
 * HOD (UserRole.HOD): sees and edits only their own department (their crew record's trade) on their one
 * production (users.hod_production_id). Everything is derived server-side from the logged-in user — the tablet
 * never chooses a production or department.
 * MD / Accountant / Coordinator: any production/department, can correct any record (admin override), export.
 * Guest: read-only.
 */
const db = require('../config/db');
const { sortCrew } = require('../services/crewOrder');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_OT = 24;
const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const DAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const isHod = req => req.user?.role === 'hod'; // UserRole.HOD

/** Today in UK time as YYYY-MM-DD. */
const londonToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date());

const validDate = s => {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The Sunday that ends the week containing `s`. */
const weekEndingOf = s => { const dow = new Date(`${s}T12:00:00Z`).getUTCDay(); return addDays(s, dow === 0 ? 0 : 7 - dow); };
const weekDates = weekEnding => Array.from({ length: 7 }, (_, i) => addDays(weekEnding, i - 6));

/** Short role badge for the tablet (display only — never affects access). */
const roleBadge = rank => {
  const r = String(rank || '').trim().toLowerCase();
  if (r === 'hod') return 'HOD';
  if (r === 'supervisor') return 'SUP';
  if (r === 'chargehand') return 'CH';
  if (r.includes('lab')) return 'LAB';
  return null;
};

/**
 * Resolves who is asking and what they may see.
 * HOD → { production, department, crewMemberId } from their user record (403 if not set up).
 * Staff → production/department from the query string.
 */
async function resolveScope(req, { productionId, department } = {}) {
  if (isHod(req)) {
    const { rows: [u] } = await db.query(
      `SELECT u.crew_member_id, u.hod_production_id, cm.crew_trade, cm.first_name, cm.last_name, p.name AS production_name
         FROM users u
         LEFT JOIN crew_members cm ON cm.id = u.crew_member_id
         LEFT JOIN productions  p  ON p.id  = u.hod_production_id
        WHERE u.id = $1`,
      [req.user.id]
    );
    if (!u?.crew_member_id || !u?.hod_production_id || !u?.crew_trade || !u?.production_name) {
      return { error: { status: 403, body: { error: 'Your HOD login is not set up yet. Ask the office to link you to your crew record and production.', code: 'HOD_NOT_CONFIGURED' } } };
    }
    return {
      hod: true,
      productionId: u.hod_production_id,
      productionName: u.production_name,
      department: String(u.crew_trade).trim(),
      hodName: `${u.first_name || ''} ${u.last_name || ''}`.trim(),
    };
  }
  if (!UUID_RE.test(String(productionId || ''))) return { error: { status: 400, body: { error: 'production_id is required' } } };
  const { rows: [p] } = await db.query('SELECT id, name FROM productions WHERE id = $1', [productionId]);
  if (!p) return { error: { status: 404, body: { error: 'Production not found' } } };
  const dept = String(department || '').trim();
  return { hod: false, productionId: p.id, productionName: p.name, department: dept || null };
}

/**
 * Crew on a production for a week (optionally one department):
 * assigned to the production for that week, or on a timesheet for it this/last week, or already has attendance.
 */
async function loadRoster(productionId, weekEnding, department) {
  const monday = addDays(weekEnding, -6);
  const { rows } = await db.query(
    `SELECT cm.id, cm.crew_number, cm.first_name, cm.last_name, cm.crew_trade, cm.crew_rank
       FROM crew_members cm
      WHERE ($4::text IS NULL OR LOWER(BTRIM(cm.crew_trade)) = LOWER(BTRIM($4)))
        AND (
          EXISTS (SELECT 1 FROM attendance_records a
                   WHERE a.crew_member_id = cm.id AND a.production_id = $1 AND a.work_date BETWEEN $2::date AND $3::date)
          OR (cm.deleted_at IS NULL AND COALESCE(cm.is_archived, false) = false AND (
            EXISTS (SELECT 1 FROM production_crew pc
                     WHERE pc.crew_member_id = cm.id AND pc.production_id = $1
                       AND (pc.start_date IS NULL OR pc.start_date <= $3::date)
                       AND (pc.end_date   IS NULL OR pc.end_date   >= $2::date))
            OR EXISTS (SELECT 1 FROM timesheets t
                        WHERE t.crew_member_id = cm.id AND t.production_id = $1
                          AND t.week_ending_date BETWEEN ($3::date - 7) AND $3::date)
          ))
        )`,
    [productionId, monday, weekEnding, department]
  );
  return sortCrew(rows);
}

async function loadWeek(productionId, weekEnding, crewIds) {
  const days = weekDates(weekEnding);
  if (!crewIds.length) return { records: [], locked: new Set(), verifiedDays: new Map() };
  const [{ rows: records }, { rows: lockedRows }, { rows: verified }] = await Promise.all([
    db.query(
      `SELECT crew_member_id, work_date::text AS work_date, is_in, ot_hours, updated_at
         FROM attendance_records
        WHERE production_id = $1 AND work_date BETWEEN $2::date AND $3::date AND crew_member_id = ANY($4::uuid[])`,
      [productionId, days[0], days[6], crewIds]
    ),
    db.query(
      // TimesheetStatus.FINALISED — once a week is verified for payroll, attendance for it is locked
      `SELECT crew_member_id FROM timesheets
        WHERE production_id = $1 AND week_ending_date = $2::date AND status = 'finalised' AND crew_member_id = ANY($3::uuid[])`,
      [productionId, weekEnding, crewIds]
    ),
    // Days / OT on those verified timesheets (no money) — what was actually paid, shown on the locked rows.
    db.query(
      `SELECT t.crew_member_id, te.date::text AS date, te.full_day_worked, te.overtime_hours
         FROM timesheets t JOIN timesheet_entries te ON te.timesheet_id = t.id
        WHERE t.production_id = $1 AND t.week_ending_date = $2::date AND t.status = 'finalised' AND t.crew_member_id = ANY($3::uuid[])`, // TimesheetStatus.FINALISED
      [productionId, weekEnding, crewIds]
    ),
  ]);
  const verifiedDays = new Map(); // crew id → Map(date → { is_in, ot })
  for (const e of verified) {
    if (!verifiedDays.has(e.crew_member_id)) verifiedDays.set(e.crew_member_id, new Map());
    verifiedDays.get(e.crew_member_id).set(e.date, { is_in: !!e.full_day_worked, ot: Number(e.overtime_hours) || 0 });
  }
  return { records, locked: new Set(lockedRows.map(r => r.crew_member_id)), verifiedDays };
}

/** verifiedDays (tablet view only): locked people show the days/OT from their verified timesheet, not attendance. */
function shapeWeek(scope, weekEnding, roster, records, locked, verifiedDays = null) {
  const days = weekDates(weekEnding);
  const byKey = new Map(records.map(r => [`${r.crew_member_id}|${r.work_date}`, r]));
  let lastUpdated = null;
  for (const r of records) if (!lastUpdated || new Date(r.updated_at) > new Date(lastUpdated)) lastUpdated = r.updated_at;
  return {
    production: { id: scope.productionId, name: scope.productionName },
    department: scope.department,
    is_hod: scope.hod,
    hod_name: scope.hodName || null,
    week_ending: weekEnding,
    week_commencing: days[0],
    today: londonToday(),
    days: days.map((date, i) => ({ date, day: DAY_NAMES[i], short: DAY_SHORT[i] })),
    last_updated: lastUpdated,
    crew: roster.map(c => ({
      id: c.id,
      crew_number: c.crew_number,
      first_name: c.first_name,
      last_name: c.last_name,
      department: c.crew_trade,
      rank: c.crew_rank,
      badge: roleBadge(c.crew_rank),
      locked: locked.has(c.id),
      days_from: locked.has(c.id) && verifiedDays?.has(c.id) ? 'timesheet' : 'attendance',
      days: days.map(date => {
        if (locked.has(c.id) && verifiedDays?.has(c.id)) {
          const v = verifiedDays.get(c.id).get(date);
          return { date, is_in: !!v?.is_in, ot_hours: v ? v.ot : 0 };
        }
        const r = byKey.get(`${c.id}|${date}`);
        return { date, is_in: !!r?.is_in, ot_hours: r ? Number(r.ot_hours) : 0 };
      }),
    })),
  };
}

// ─── GET /api/attendance?week_ending=YYYY-MM-DD[&production_id&department] ────
const getWeek = async (req, res) => {
  try {
    const weekEnding = req.query.week_ending ? String(req.query.week_ending) : weekEndingOf(londonToday());
    if (!validDate(weekEnding) || new Date(`${weekEnding}T12:00:00Z`).getUTCDay() !== 0)
      return res.status(400).json({ error: 'week_ending must be a Sunday (YYYY-MM-DD)' });
    const scope = await resolveScope(req, { productionId: req.query.production_id, department: req.query.department });
    if (scope.error) return res.status(scope.error.status).json(scope.error.body);
    const roster = await loadRoster(scope.productionId, weekEnding, scope.department);
    const { records, locked, verifiedDays } = await loadWeek(scope.productionId, weekEnding, roster.map(c => c.id));
    res.set('Cache-Control', 'no-store');
    res.json(shapeWeek(scope, weekEnding, roster, records, locked, verifiedDays));
  } catch (err) {
    console.error('attendance getWeek:', err);
    res.status(500).json({ error: 'Unable to load attendance' });
  }
};

// ─── PUT /api/attendance/:crewMemberId/:date — { is_in, ot_hours, production_id (staff only) } ──
const upsertDay = async (req, res) => {
  const { crewMemberId, date } = req.params;
  const { is_in, ot_hours } = req.body || {};
  if (!UUID_RE.test(String(crewMemberId))) return res.status(400).json({ error: 'Invalid crew member' });
  if (!validDate(date)) return res.status(400).json({ error: 'Invalid date' });
  if (typeof is_in !== 'boolean') return res.status(400).json({ error: 'is_in must be true or false' });
  const ot = ot_hours === undefined || ot_hours === null ? 0 : Number(ot_hours);
  if (!Number.isInteger(ot) || ot < 0 || ot > MAX_OT) return res.status(400).json({ error: `Overtime must be whole hours between 0 and ${MAX_OT}` });
  if (!is_in && ot > 0) return res.status(400).json({ error: 'Mark the person IN before adding overtime' });
  if (date > londonToday()) return res.status(400).json({ error: "You can't record attendance for a future day" });

  try {
    const scope = await resolveScope(req, { productionId: req.body?.production_id });
    if (scope.error) return res.status(scope.error.status).json(scope.error.body);

    const { rows: [crew] } = await db.query('SELECT id, crew_trade FROM crew_members WHERE id = $1', [crewMemberId]);
    if (!crew) return res.status(404).json({ error: 'Crew member not found' });
    if (scope.hod && String(crew.crew_trade || '').trim().toLowerCase() !== scope.department.toLowerCase())
      return res.status(403).json({ error: 'You can only record attendance for your own department' });

    const weekEnding = weekEndingOf(date);
    // A HOD can only mark the people on their crew list for that week — the same list the tablet shows.
    if (scope.hod) {
      const roster = await loadRoster(scope.productionId, weekEnding, scope.department);
      if (!roster.some(c => String(c.id).toLowerCase() === String(crewMemberId).toLowerCase()))
        return res.status(403).json({ error: 'This person is not on your crew list for that week' });
    }
    const { rows: [lock] } = await db.query(
      `SELECT 1 FROM timesheets WHERE production_id = $1 AND crew_member_id = $2 AND week_ending_date = $3::date AND status = 'finalised'`, // TimesheetStatus.FINALISED
      [scope.productionId, crewMemberId, weekEnding]
    );
    if (lock) return res.status(409).json({ error: 'This week is already verified for payroll — ask the office to change it', code: 'LOCKED' });

    const { rows: [saved] } = await db.query(
      `INSERT INTO attendance_records (production_id, crew_member_id, work_date, is_in, ot_hours, recorded_by, updated_at)
       VALUES ($1, $2, $3::date, $4, $5, $6, NOW())
       ON CONFLICT (production_id, crew_member_id, work_date)
       DO UPDATE SET is_in = EXCLUDED.is_in, ot_hours = EXCLUDED.ot_hours, recorded_by = EXCLUDED.recorded_by, updated_at = NOW()
       RETURNING crew_member_id, work_date::text AS work_date, is_in, ot_hours, updated_at`,
      [scope.productionId, crewMemberId, date, is_in, ot, req.user?.id || null]
    );
    res.json({ record: { ...saved, ot_hours: Number(saved.ot_hours) } });
  } catch (err) {
    console.error('attendance upsertDay:', err);
    res.status(500).json({ error: 'Not saved. Check the connection and try again.' });
  }
};

// ─── GET /api/attendance/summary?production_id&date — live management view ────
const getSummary = async (req, res) => {
  try {
    const date = req.query.date ? String(req.query.date) : londonToday();
    if (!validDate(date)) return res.status(400).json({ error: 'Invalid date' });
    const scope = await resolveScope(req, { productionId: req.query.production_id });
    if (scope.error) return res.status(scope.error.status).json(scope.error.body);
    const weekEnding = weekEndingOf(date);
    const roster = await loadRoster(scope.productionId, weekEnding, null);
    const { records } = await loadWeek(scope.productionId, weekEnding, roster.map(c => c.id));
    const deptOf = new Map(roster.map(c => [c.id, String(c.crew_trade || 'Other').trim() || 'Other']));
    const depts = new Map();
    for (const c of roster) {
      const d = deptOf.get(c.id);
      if (!depts.has(d)) depts.set(d, { department: d, crew_total: 0, in_today: 0, ot_today: 0, ot_week_to_date: 0, days_week_to_date: 0 });
      depts.get(d).crew_total++;
    }
    let lastUpdated = null;
    for (const r of records) {
      const d = depts.get(deptOf.get(r.crew_member_id));
      if (!d || r.work_date > date) continue;
      if (r.is_in) d.days_week_to_date++;
      d.ot_week_to_date += Number(r.ot_hours);
      if (r.work_date === date) { if (r.is_in) d.in_today++; d.ot_today += Number(r.ot_hours); }
      if (!lastUpdated || new Date(r.updated_at) > new Date(lastUpdated)) lastUpdated = r.updated_at;
    }
    const departments = sortCrew([...depts.values()].map(d => ({ ...d, crew_trade: d.department }))).map(({ crew_trade, ...d }) => d);
    res.set('Cache-Control', 'no-store');
    res.json({
      production: { id: scope.productionId, name: scope.productionName },
      date, week_ending: weekEnding,
      total_in_today: departments.reduce((s, d) => s + d.in_today, 0),
      total_crew: departments.reduce((s, d) => s + d.crew_total, 0),
      total_ot_today: departments.reduce((s, d) => s + d.ot_today, 0),
      departments,
      last_updated: lastUpdated,
      generated_at: new Date().toISOString(),
    });
  } catch (err) {
    console.error('attendance getSummary:', err);
    res.status(500).json({ error: 'Unable to load attendance summary' });
  }
};

// ─── GET /api/attendance/export?production_id&week_ending&format=timesheet|payroll ──
// timesheet: TheOffice timesheet import columns → Timesheets → Import (preview before anything changes).
// payroll:   Addendum 7 §8 fixed column order, one row per crew member (N / 0 when nothing recorded).
const csvCell = v => { const s = String(v ?? ''); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const ukDate = s => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;

const exportWeek = async (req, res) => {
  try {
    const weekEnding = String(req.query.week_ending || '');
    if (!validDate(weekEnding) || new Date(`${weekEnding}T12:00:00Z`).getUTCDay() !== 0)
      return res.status(400).json({ error: 'week_ending must be a Sunday (YYYY-MM-DD)' });
    const format = req.query.format === 'payroll' ? 'payroll' : 'timesheet';
    const scope = await resolveScope(req, { productionId: req.query.production_id, department: req.query.department });
    if (scope.error) return res.status(scope.error.status).json(scope.error.body);
    const roster = await loadRoster(scope.productionId, weekEnding, scope.department);
    const { records, locked } = await loadWeek(scope.productionId, weekEnding, roster.map(c => c.id));
    const week = shapeWeek(scope, weekEnding, roster, records, locked);

    let lines;
    if (format === 'payroll') {
      const header = ['employee_id', 'full_name', 'department',
        ...DAY_SHORT.flatMap(d => [`${d.toLowerCase()}_in`, `${d.toLowerCase()}_ot`]), 'week_commencing'];
      lines = [header.join(','), ...week.crew.map(c => [
        c.crew_number, `${c.first_name} ${c.last_name}`, String(c.department || '').toUpperCase(),
        ...c.days.flatMap(d => [d.is_in ? 'Y' : 'N', d.ot_hours]), ukDate(week.week_commencing),
      ].map(csvCell).join(','))];
    } else {
      // Only crew with at least one day IN — an empty row would create a £0 timesheet.
      const header = ['Production', 'Crew Number', 'First Name', 'Last Name', 'Week Ending Date',
        ...DAY_SHORT.flatMap(d => [`${d} Worked`, `${d} OT`])];
      lines = [header.join(','), ...week.crew.filter(c => c.days.some(d => d.is_in)).map(c => [
        scope.productionName, c.crew_number, c.first_name, c.last_name, weekEnding,
        ...c.days.flatMap(d => [d.is_in ? 'Y' : 'N', d.ot_hours]),
      ].map(csvCell).join(','))];
    }
    const safe = String(scope.productionName).replace(/[^a-zA-Z0-9]+/g, '_');
    const name = format === 'payroll' ? `Attendance_Payroll_${safe}_w-e-${weekEnding}.csv` : `Attendance_TimesheetImport_${safe}_w-e-${weekEnding}.csv`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(lines.join('\r\n'));
  } catch (err) {
    console.error('attendance export:', err);
    res.status(500).json({ error: 'Unable to export attendance' });
  }
};

module.exports = { getWeek, upsertDay, getSummary, exportWeek, weekEndingOf, roleBadge, londonToday };
