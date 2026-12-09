/**
 * Timesheets ← HOD attendance (9 Dec 2026).
 *   POST /api/timesheets/fill-from-attendance  { production_id, week_ending_date, preview }  (preview defaults to true)
 *   POST /api/timesheets/mark-reviewed         { ids: [timesheet id, …] }
 * See services/attendanceTimesheetFill.js for the rules.
 */
const db = require('../config/db');
const { fillFromAttendance, FillError } = require('../services/attendanceTimesheetFill');
const { logAudit } = require('../services/auditService');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isSunday = s => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && new Date(`${s}T12:00:00Z`).toISOString().slice(0, 10) === s && new Date(`${s}T12:00:00Z`).getUTCDay() === 0;
const MAX_REVIEW = 500;

const fill = async (req, res) => {
  const { production_id, week_ending_date } = req.body || {};
  const preview = req.body?.preview !== false;
  if (!UUID_RE.test(String(production_id || ''))) return res.status(400).json({ error: 'Choose a production' });
  if (!isSunday(week_ending_date)) return res.status(400).json({ error: 'week_ending_date must be a Sunday (YYYY-MM-DD)' });
  try {
    const result = await fillFromAttendance(db, { productionId: production_id, weekEnding: week_ending_date, userId: req.user?.id, preview });
    if (!preview && (result.create.length || result.refresh.length)) {
      await logAudit({
        userId: req.user?.id, userName: req.user?.full_name, userRole: req.user?.role,
        productionId: production_id, category: 'payroll', action: 'timesheets_filled_from_attendance',
        entityType: 'timesheet', entityId: null,
        details: `Filled ${result.create.length} new and refreshed ${result.refresh.length} draft timesheets from HOD attendance — ${result.production.name}, w/e ${week_ending_date}`,
        metadata: { week_ending_date, created: result.create.map(r => r.timesheet_id), refreshed: result.refresh.map(r => r.timesheet_id), skipped: result.skipped.length },
      });
    }
    res.status(preview ? 200 : 201).json(result);
  } catch (err) {
    if (err instanceof FillError) return res.status(err.status).json({ error: err.message });
    if (err.code === '23505') return res.status(409).json({ error: 'Someone created one of these timesheets at the same moment — check again.' });
    console.error('fill from attendance:', err);
    res.status(500).json({ error: 'Unable to fill timesheets from attendance' });
  }
};

const markReviewed = async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
  if (!ids.length || ids.length > MAX_REVIEW || !ids.every(id => UUID_RE.test(id)))
    return res.status(400).json({ error: `ids must be 1–${MAX_REVIEW} timesheet ids` });
  try {
    const { rows } = await db.query(
      `UPDATE timesheets SET attendance_reviewed_at = NOW(), attendance_reviewed_by = $2
        WHERE id = ANY($1::uuid[]) AND attendance_filled_at IS NOT NULL AND attendance_reviewed_at IS NULL
        RETURNING id`,
      [ids, req.user?.id || null]
    );
    if (rows.length) {
      await logAudit({
        userId: req.user?.id, userName: req.user?.full_name, userRole: req.user?.role,
        category: 'payroll', action: 'timesheets_attendance_reviewed', entityType: 'timesheet',
        entityId: rows.length === 1 ? rows[0].id : null,
        details: `Marked ${rows.length} timesheet${rows.length === 1 ? '' : 's'} filled from HOD attendance as reviewed`,
        metadata: { ids: rows.map(r => r.id) },
      });
    }
    res.json({ reviewed: rows.length, ids: rows.map(r => r.id) });
  } catch (err) {
    console.error('mark reviewed:', err);
    res.status(500).json({ error: 'Unable to mark as reviewed' });
  }
};

module.exports = { fill, markReviewed };
