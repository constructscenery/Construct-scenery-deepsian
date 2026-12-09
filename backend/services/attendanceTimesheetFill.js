'use strict';
/**
 * Fill from attendance (9 Dec 2026). The office presses a button; nothing happens automatically (Ben, 8 Dec).
 *
 * For one production and week, each crew member with at least one day IN on the HODs' attendance and
 * NO timesheet yet gets a DRAFT timesheet: days worked and overtime from attendance, everything else
 * (set, meals, travel) left for the office. It is priced by the normal calculator (recalculateAndStore),
 * so the figure matches what the cost report already showed as draft attendance.
 * It is tagged "Filled in by HOD · Needs review" (attendance_reviewed_at IS NULL).
 *
 * Pressing it again refreshes only drafts that were filled from attendance and that nobody has reviewed
 * or edited yet, so later HOD corrections flow in. Any other timesheet is never touched.
 */
const { recalculateAndStore } = require('./timesheetCalc');

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const addDays = (s, n) => { const d = new Date(`${s}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const BLOCKED_STATUS = { pre_production: 'is still in Pre Production', complete: 'is completed', archived: 'is archived' }; // ProductionStatus

class FillError extends Error { constructor(status, message) { super(message); this.status = status; } }

/** Seven entry rows for a week from attendance (date → { is_in, ot }). */
const weekEntries = (weekEnding, byDate) => DAYS.map((day, i) => {
  const date = addDays(weekEnding, i - 6);
  const a = byDate.get(date);
  return { date, day_of_week: day, full_day_worked: !!a?.is_in, overtime_hours: a?.is_in ? Number(a.ot) || 0 : 0 };
});
const summary = entries => ({
  days: entries.filter(e => e.full_day_worked).length,
  ot_hours: entries.reduce((s, e) => s + e.overtime_hours, 0),
});

async function insertEntries(client, timesheetId, entries) {
  const values = entries.map((_, i) => `($1, $${i * 4 + 2}::date, $${i * 4 + 3}, $${i * 4 + 4}, $${i * 4 + 5})`).join(',');
  await client.query(
    `INSERT INTO timesheet_entries (timesheet_id, date, day_of_week, full_day_worked, overtime_hours) VALUES ${values}`,
    [timesheetId, ...entries.flatMap(e => [e.date, e.day_of_week, e.full_day_worked, e.overtime_hours])]
  );
}

/**
 * @returns {{ production, week_ending_date, preview, create[], refresh[], unchanged[], skipped[] }}
 *   create / refresh / unchanged / skipped items: { crew_member_id, crew_number, name, days, ot_hours[, reason, timesheet_id] }
 */
async function fillFromAttendance(db, { productionId, weekEnding, userId, preview = true }) {
  const { rows: [prod] } = await db.query('SELECT id, name, status FROM productions WHERE id = $1', [productionId]);
  if (!prod) throw new FillError(404, 'Production not found');
  if (BLOCKED_STATUS[prod.status]) throw new FillError(400, `${prod.name} ${BLOCKED_STATUS[prod.status]} — timesheets can't be created on it`);
  const monday = addDays(weekEnding, -6);

  const client = await db.connect();
  try {
    await client.query('BEGIN');
    // Lock the week's timesheets for this production so two people pressing at once can't double-create.
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`attendance-fill|${productionId}|${weekEnding}`]);

    const { rows: att } = await client.query(
      `SELECT a.crew_member_id, a.work_date::text AS date, a.is_in, a.ot_hours AS ot
         FROM attendance_records a
        WHERE a.production_id = $1 AND a.work_date BETWEEN $2::date AND $3::date`,
      [productionId, monday, weekEnding]
    );
    const byCrew = new Map();
    for (const r of att) {
      if (!byCrew.has(r.crew_member_id)) byCrew.set(r.crew_member_id, new Map());
      byCrew.get(r.crew_member_id).set(r.date, r);
    }
    const { rows: existing } = await client.query(
      `SELECT t.id, t.crew_member_id, t.status, t.attendance_filled_at, t.attendance_reviewed_at,
              EXISTS (SELECT 1 FROM pay_run_items pri JOIN pay_runs pr ON pr.id = pri.pay_run_id
                       WHERE pri.timesheet_id = t.id AND pr.status = 'processed') AS paid,  -- PayRunStatus.PROCESSED
              (SELECT json_agg(json_build_object('date', te.date::text, 'worked', te.full_day_worked, 'ot', te.overtime_hours))
                 FROM timesheet_entries te WHERE te.timesheet_id = t.id) AS entries
         FROM timesheets t
        WHERE t.production_id = $1 AND t.week_ending_date = $2::date`,
      [productionId, weekEnding]
    );
    const tsByCrew = new Map(existing.map(t => [t.crew_member_id, t]));
    // Refreshable: filled from attendance, still a draft, never reviewed/edited, not on a processed pay run.
    const refreshable = t => t.attendance_filled_at && !t.attendance_reviewed_at && t.status === 'draft' && !t.paid; // TimesheetStatus.DRAFT

    const crewIds = [...new Set([
      ...[...byCrew.entries()].filter(([, days]) => [...days.values()].some(d => d.is_in)).map(([id]) => id),
      ...existing.filter(refreshable).map(t => t.crew_member_id),
    ])];
    const { rows: crewRows } = crewIds.length
      ? await client.query('SELECT id, crew_number, first_name, last_name, is_active FROM crew_members WHERE id = ANY($1::uuid[])', [crewIds])
      : { rows: [] };
    const crewById = new Map(crewRows.map(c => [c.id, c]));

    const out = { create: [], refresh: [], unchanged: [], skipped: [] };
    const plans = [];
    for (const id of crewIds) {
      const c = crewById.get(id);
      if (!c) continue;
      const entries = weekEntries(weekEnding, byCrew.get(id) || new Map());
      const item = { crew_member_id: id, crew_number: c.crew_number, name: `${c.first_name} ${c.last_name}`.trim(), ...summary(entries) };
      const ts = tsByCrew.get(id);
      if (!ts) {
        if (!c.is_active) { out.skipped.push({ ...item, reason: 'Crew member is deactivated — reactivate them in the Crew Database first' }); continue; }
        out.create.push(item); plans.push({ kind: 'create', item, entries });
      } else if (refreshable(ts)) {
        const cur = new Map((ts.entries || []).map(e => [e.date, e]));
        const same = entries.every(e => { const x = cur.get(e.date); return x && !!x.worked === e.full_day_worked && Number(x.ot) === e.overtime_hours; })
          && cur.size === entries.length;
        if (same) out.unchanged.push({ ...item, timesheet_id: ts.id });
        else { out.refresh.push({ ...item, timesheet_id: ts.id }); plans.push({ kind: 'refresh', item, entries, ts }); }
      } else {
        const why = ts.attendance_filled_at && ts.attendance_reviewed_at ? 'already reviewed by the office'
          : ts.status === 'draft' ? 'already has a draft timesheet' : `already has a timesheet (${String(ts.status).replace(/_/g, ' ')})`;
        out.skipped.push({ ...item, timesheet_id: ts.id, reason: `Not changed — ${why}` });
      }
    }

    if (!preview) {
      for (const p of plans) {
        let id;
        if (p.kind === 'create') {
          ({ rows: [{ id }] } = await client.query(
            `INSERT INTO timesheets (crew_member_id, production_id, week_ending_date, status, created_by, attendance_filled_at, attendance_filled_by)
             VALUES ($1, $2, $3::date, 'draft', $4, NOW(), $4) RETURNING id`,  // TimesheetStatus.DRAFT
            [p.item.crew_member_id, productionId, weekEnding, userId || null]
          ));
          p.item.timesheet_id = id;
        } else {
          id = p.ts.id;
          await client.query('DELETE FROM timesheet_entries WHERE timesheet_id = $1', [id]);
          await client.query('UPDATE timesheets SET attendance_filled_at = NOW(), attendance_filled_by = $2, updated_at = NOW() WHERE id = $1', [id, userId || null]);
        }
        await insertEntries(client, id, p.entries);
        await recalculateAndStore(client, id);
      }
    }
    await client.query(preview ? 'ROLLBACK' : 'COMMIT');
    return { production: { id: prod.id, name: prod.name }, week_ending_date: weekEnding, preview, ...out };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { fillFromAttendance, FillError, weekEntries };
