'use strict';
/**
 * Attendance → draft labour on the live cost report (Ben, 8 Dec 2026).
 *
 * Attendance never creates timesheets: the office still imports / enters them, so they keep control
 * of what is posted. But each day the HODs mark, that cost should appear as DRAFT labour straight away.
 *
 * Rule: attendance (IN days + OT hours) for a crew member, production and week that has NO timesheet
 * yet is priced exactly as a timesheet would be — same rate-card version for that week, commercial
 * card, Sunday double time, OT rate — ex VAT, no meals or travel. As soon as any timesheet exists for
 * that crew / production / week, the timesheet's own figures are used instead, so nothing is counted
 * twice. Nothing here writes.
 */
const { resolveRates, normaliseEntries, computeTotals, rateMultiplierFor, isCommercialCard, round2 } = require('./timesheetCalc');

const WEEK_ENDING = `(a.work_date + ((7 - EXTRACT(ISODOW FROM a.work_date)::int) % 7))::date`;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const dayName = iso => DAY_NAMES[new Date(`${iso}T12:00:00Z`).getUTCDay()];

/**
 * Draft attendance labour, one row per crew member / production / week, shaped like the cost report's
 * labour rows (source_type 'attendance', is_booked false). Filters match getLabourCosts.
 */
const getAttendanceLabour = async (db, productionIds, filters = {}) => {
  if (!productionIds.length) return [];
  const conds = [
    'a.production_id = ANY($1::uuid[])',
    'a.is_in',   // OT needs IN (attendance_records check constraint)
    `NOT EXISTS (SELECT 1 FROM timesheets t
                 WHERE t.crew_member_id = a.crew_member_id AND t.production_id = a.production_id
                   AND t.week_ending_date = ${WEEK_ENDING})`,
  ];
  const params = [productionIds];
  let i = 2;
  if (filters.as_at_date)       { conds.push(`a.work_date <= $${i++}`);                               params.push(filters.as_at_date); }
  if (filters.week_ending_date) { conds.push(`${WEEK_ENDING} = $${i++}`);                             params.push(filters.week_ending_date); }
  if (filters.date_from)        { conds.push(`${WEEK_ENDING} >= $${i++}`);                            params.push(filters.date_from); }
  if (filters.date_to)          { conds.push(`${WEEK_ENDING} <= $${i++}`);                            params.push(filters.date_to); }
  if (filters.trade)            { conds.push(`cm.crew_trade = $${i++}`);                              params.push(filters.trade); }
  if (filters.crew_member_id)   { conds.push(`a.crew_member_id = $${i++}`);                           params.push(filters.crew_member_id); }
  if (filters.crew_member)      { conds.push(`(cm.first_name || ' ' || cm.last_name) ILIKE $${i++}`); params.push(`%${filters.crew_member}%`); }

  const { rows } = await db.query(
    `SELECT a.production_id, a.crew_member_id, ${WEEK_ENDING}::text AS week_ending_date,
            json_agg(json_build_object('date', a.work_date::text, 'is_in', a.is_in, 'ot', a.ot_hours) ORDER BY a.work_date) AS days,
            cm.crew_number, cm.first_name, cm.last_name, cm.crew_trade, cm.crew_rank, cm.account_code,
            cm.employment_status, cm.vat_registration_number,
            p.rate_card_type,
            (SELECT s.value FROM app_settings s WHERE s.key = 'commercial_rate_uplift_pct') AS commercial_uplift_pct
     FROM attendance_records a
     JOIN crew_members cm ON cm.id = a.crew_member_id
     JOIN productions p   ON p.id  = a.production_id
     WHERE ${conds.join(' AND ')}
     GROUP BY a.production_id, a.crew_member_id, ${WEEK_ENDING}, cm.id, p.id`,
    params
  );

  const rateCache = new Map();
  const out = [];
  for (const r of rows) {
    const commercial = isCommercialCard(r);
    const multiplier = rateMultiplierFor(r);
    const key = [r.crew_trade, r.crew_rank, r.week_ending_date, commercial, multiplier].join('|');
    if (!rateCache.has(key)) {
      rateCache.set(key, await resolveRates(db, { trade: r.crew_trade, rank: r.crew_rank, weekEndingDate: r.week_ending_date, multiplier, commercial }));
    }
    const rates = rateCache.get(key);
    const entries = normaliseEntries(null, r.days.map(d => ({
      date: d.date, day_of_week: dayName(d.date), full_day_worked: !!d.is_in, overtime_hours: Number(d.ot) || 0,
    })));
    const totals = computeTotals(entries, rates, r);
    const net = round2(totals.gross_total);           // ex VAT, like a timesheet's gross_total
    const vat = round2(totals.vat);
    const flag = name => entries.some(e => e.day_of_week === name && e.full_day_worked);
    out.push({
      id: null, production_id: r.production_id, entry_type: 'labour',
      source_id: null, source_type: 'attendance',
      crew_member_id: r.crew_member_id, trade: r.crew_trade, rank: r.crew_rank, week_ending_date: r.week_ending_date,
      day_monday: flag('Monday'), day_tuesday: flag('Tuesday'), day_wednesday: flag('Wednesday'), day_thursday: flag('Thursday'),
      day_friday: flag('Friday'), day_saturday: flag('Saturday'), day_sunday: flag('Sunday'),
      total_days: entries.filter(e => e.full_day_worked).length,
      ot_hours: entries.reduce((s, e) => s + e.overtime_hours, 0),
      daily_rate: rates.dailyRate, ot_rate: rates.otRate,
      net_amount: net, vat, gross_amount: round2(net + vat),
      set_code: null, date: r.week_ending_date, account_code: r.account_code,
      timesheet_status: 'attendance', is_booked: false, is_attendance: true,
      crew_number: r.crew_number, first_name: r.first_name, last_name: r.last_name,
      initials: `${(r.first_name || '').charAt(0)}${(r.last_name || '').charAt(0)}`.toUpperCase(),
    });
  }
  return out;
};

/** Draft attendance labour total (ex VAT) per production id: Map(production_id → amount). */
const getAttendanceLabourTotals = async (db, productionIds, filters = {}) => {
  const totals = new Map();
  for (const r of await getAttendanceLabour(db, productionIds, filters)) {
    totals.set(r.production_id, round2((totals.get(r.production_id) || 0) + r.net_amount));
  }
  return totals;
};

module.exports = { getAttendanceLabour, getAttendanceLabourTotals };
