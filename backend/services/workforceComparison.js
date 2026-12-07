'use strict';
/**
 * Weekly Workforce Comparison (MD dashboard, Warren's V2 increment).
 * Distinct crew on sent-out timesheets per week for the 12 weeks ending `week_ending`,
 * grouped by the crew member's current trade. Same counting rule as the dashboard headcount,
 * so a crew member on two productions counts once. No personal details are returned.
 */
const db = require('../config/db');

// TimesheetStatus.DISTRIBUTED / AMENDMENT_REQUESTED / FINALISED — the "sent out" statuses the headcount uses.
const SENT_OUT_STATUSES = ['distributed', 'amendment_requested', 'finalised'];
const WEEKS = 12;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const SQL = `
  SELECT t.week_ending_date::text AS week,
         COALESCE(NULLIF(BTRIM(c.crew_trade), ''), 'Unclassified') AS department,
         COUNT(DISTINCT t.crew_member_id)::int AS count
  FROM timesheets t
  LEFT JOIN crew_members c ON c.id = t.crew_member_id
  WHERE t.week_ending_date BETWEEN $1::date - ${(WEEKS - 1) * 7} AND $1::date
    AND t.status = ANY($2::text[])
    AND ($3::uuid IS NULL OR t.production_id = $3::uuid)
  GROUP BY 1, 2
  ORDER BY 1, 2`;

function validSunday(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s && d.getUTCDay() === 0;
}

function weekAt(s, n) {
  const d = new Date(`${s}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 7 * n);
  return d.toISOString().slice(0, 10);
}

// GET /api/dashboard/workforce-comparison?week_ending=YYYY-MM-DD[&production_id=uuid]
async function getWorkforceComparison(req, res) {
  const week = req.query.week_ending;
  const production = req.query.production_id || null;
  if (!validSunday(week) || (production !== null && (typeof production !== 'string' || !UUID_RE.test(production)))) {
    return res.status(400).json({ error: 'Invalid week or production' });
  }
  try {
    const { rows } = await db.query(SQL, [week, SENT_OUT_STATUSES, production]);
    const weeks = Array.from({ length: WEEKS }, (_, i) => {
      const date = weekAt(week, i);
      const departments = rows.filter(r => r.week === date).map(r => ({ department: r.department, count: Number(r.count) }));
      return { week_ending: date, total: departments.reduce((s, r) => s + r.count, 0), departments };
    });
    res.set('Cache-Control', 'no-store');
    return res.json({ weeks });
  } catch (err) {
    console.error('workforce comparison failed', err);
    return res.status(500).json({ error: 'Workforce comparison unavailable' });
  }
}

module.exports = { getWorkforceComparison, validSunday, weekAt };
