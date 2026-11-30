'use strict';
/**
 * 30 Nov 2026 tickets — HTTP contract tests through the real routes + policy middleware (mocked DB).
 *   #1 Monthly PAYE report      GET /api/timesheets/paye-report
 *   #2 Live labour on the On a Price cost report (unbooked timesheets), Cost Plus unchanged
 * Real-SQL behaviour (month boundaries, processed pay runs, no double count, migration up/down for #4)
 * is covered by the Postgres end-to-end run.
 */
const request = require('supertest');
const { makeApp, authHeader, dbMock } = require('./setup');

const app = makeApp(
  ['/api/timesheets', require('../routes/timesheets')],
  ['/api/cost-reports', require('../routes/costReports')],
);

function routeSql(handlers) {
  const answer = async (sql, params) => {
    dbMock.queries.push({ sql, params });
    for (const [re, rows] of handlers) {
      if (re.test(sql)) {
        const r = typeof rows === 'function' ? rows(sql, params) : rows;
        return { rows: r, rowCount: r.length };
      }
    }
    return { rows: [], rowCount: 0 };
  };
  dbMock.query.mockImplementation(answer);
  dbMock.connect.mockImplementation(async () => ({ query: jest.fn(answer), release: jest.fn() }));
}

beforeEach(() => dbMock.reset());

// ─── #1 PAYE report ──────────────────────────────────────────────────────────
const PAYE_SQL = /LEFT JOIN LATERAL[\s\S]*pay_run_items/;
const ts = (o) => ({
  crew_member_id: 'cm-1', grand_total: '1000.00', crew_number: 'C1', first_name: 'Tabitha', last_name: 'Elliot',
  employment_status: 'paye', paye_withholding_rate: '20.00',
  gross_amount: null, withholding_amount: null, net_amount: null, ...o,
});

describe('#1 GET /api/timesheets/paye-report', () => {
  test.each(['md', 'accountant', 'coordinator', 'guest'])('%s can read it (not swallowed by /:id)', async (role) => {
    routeSql([[PAYE_SQL, []]]);
    const res = await request(app).get('/api/timesheets/paye-report?month=2026-11').set(authHeader(role));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ month: '2026-11', production_id: null, crew: [],
      totals: { gross_pay: 0, amount_deducted: 0, actually_paid: 0 } });
    expect(dbMock.queries).toHaveLength(1);
    expect(dbMock.queries[0].sql).toMatch(PAYE_SQL);
  });

  test.each([
    '', '?month=2026-13', '?month=2026-1', '?month=26-11', "?month=2026-11'--",
    '?month=2026-11&production_id=not-a-uuid',
  ])('400 for %s and no query is run', async (qs) => {
    routeSql([]);
    const res = await request(app).get(`/api/timesheets/paye-report${qs}`).set(authHeader('accountant'));
    expect(res.status).toBe(400);
    expect(dbMock.queries).toHaveLength(0);
  });

  test('SQL: finalised timesheets, week ending inside the month, PAYE crew, processed pay runs only', async () => {
    routeSql([[PAYE_SQL, []]]);
    const prod = '11111111-1111-4111-8111-111111111111';
    await request(app).get(`/api/timesheets/paye-report?month=2026-02&production_id=${prod}`).set(authHeader('md'));
    const { sql, params } = dbMock.queries[0];
    expect(params).toEqual(['2026-02-01', prod]);
    expect(sql).toMatch(/t\.status = 'finalised'/);
    expect(sql).toMatch(/week_ending_date >= \$1::date/);
    expect(sql).toMatch(/week_ending_date <\s+\(\$1::date \+ INTERVAL '1 month'\)/);
    expect(sql).toMatch(/pr\.status = 'processed'/);
    expect(sql).toMatch(/cm\.employment_status = 'paye' OR paid\.withholding_amount > 0/);
    expect(sql).toMatch(/t\.production_id = \$2/);
  });

  test('groups per crew member; processed pay runs use stored figures, others the pay-run rule', async () => {
    routeSql([[PAYE_SQL, [
      ts({}),                                                                              // 1000 @ 20% → 200 / 800
      ts({ grand_total: '500.00', gross_amount: '500.00', withholding_amount: '90.00', net_amount: '410.00' }), // paid at old rate
      ts({ crew_member_id: 'cm-3', crew_number: 'C3', first_name: 'Carl', last_name: 'Adams',
           grand_total: '333.33', paye_withholding_rate: '7.5' }),                           // 24.99975 → 25.00
      ts({ crew_member_id: 'cm-4', crew_number: 'C4', first_name: 'Zed', last_name: 'Zulu',
           employment_status: 'self_employed', paye_withholding_rate: '30',
           gross_amount: '200.00', withholding_amount: '40.00', net_amount: '160.00' }),     // was PAYE when paid
    ]]]);
    const res = await request(app).get('/api/timesheets/paye-report?month=2026-11').set(authHeader('accountant'));
    expect(res.status).toBe(200);
    expect(res.body.crew).toEqual([
      { crew_member_id: 'cm-3', crew_number: 'C3', name: 'Carl Adams', timesheet_count: 1, gross_pay: 333.33, amount_deducted: 25, actually_paid: 308.33 },
      { crew_member_id: 'cm-1', crew_number: 'C1', name: 'Tabitha Elliot', timesheet_count: 2, gross_pay: 1500, amount_deducted: 290, actually_paid: 1210 },
      { crew_member_id: 'cm-4', crew_number: 'C4', name: 'Zed Zulu', timesheet_count: 1, gross_pay: 200, amount_deducted: 40, actually_paid: 160 },
    ]);
    expect(res.body.totals).toEqual({ gross_pay: 2033.33, amount_deducted: 355, actually_paid: 1678.33 });
  });

  test('a self-employed timesheet that slips through is never charged PAYE', async () => {
    routeSql([[PAYE_SQL, [ts({ employment_status: 'self_employed', paye_withholding_rate: '30' })]]]);
    const res = await request(app).get('/api/timesheets/paye-report?month=2026-11').set(authHeader('md'));
    expect(res.body.crew[0]).toMatchObject({ gross_pay: 1000, amount_deducted: 0, actually_paid: 1000 });
  });

  test('500 on a database error', async () => {
    dbMock.query.mockImplementation(async () => { throw new Error('boom'); });
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(app).get('/api/timesheets/paye-report?month=2026-11').set(authHeader('md'));
    expect(res.status).toBe(500);
    console.error.mockRestore();
  });
});

// ─── #2 Live labour on the cost report ───────────────────────────────────────
const ON_A_PRICE = { id: 'prod-1', name: 'Star Wars', contract_type: 'on_a_price', status: 'active_build', agreed_price: '100000' };
const COST_PLUS  = { ...ON_A_PRICE, id: 'prod-2', name: 'Dune', contract_type: 'cost_plus' };
const UNBOOKED_ROWS  = /FROM timesheets t\s+JOIN crew_members cm[\s\S]*NOT EXISTS \(SELECT 1 FROM cost_report_entries b/;
const UNBOOKED_TOTAL = /SUM\(t\.gross_total\)[\s\S]*NOT EXISTS \(SELECT 1 FROM cost_report_entries b/;
const BOOKED = { week_ending_date: '2026-11-15', net_amount: '500.00', vat: '0', gross_amount: '500.00', trade: 'Carpenters', rank: 'Carpenter',
  crew_number: 'C2', first_name: 'Bo', last_name: 'Booked', entry_type: 'labour' };
const LIVE   = { ...BOOKED, id: null, week_ending_date: '2026-11-22', net_amount: '2400.00', gross_amount: '2400.00',
  crew_number: 'C1', first_name: 'Li', last_name: 'Live', is_booked: false };

const costReportSql = (prod) => routeSql([
  [/FROM productions WHERE id/, [prod]],
  [UNBOOKED_TOTAL, [{ total: '2400.00' }]],
  [UNBOOKED_ROWS, [LIVE]],
  [/AS total_labour[\s\S]*FROM cost_report_entries/, [{ total_supplier: '700', total_labour: '500', total_costs: '1200', last_updated: null }]],
  [/FROM\s+cost_report_entries cre[\s\S]*entry_type = 'labour'/, [BOOKED]],
]);
const ranUnbooked = () => dbMock.queries.some(q => /NOT EXISTS \(SELECT 1 FROM cost_report_entries b/.test(q.sql));

describe('#2 live labour on the cost report', () => {
  test('On a Price: Labour Costs include timesheets not yet paid; totals and weekly table agree', async () => {
    costReportSql(ON_A_PRICE);
    const res = await request(app).get('/api/cost-reports/prod-1').set(authHeader('accountant'));
    expect(res.status).toBe(200);
    expect(res.body.metrics.total_labour_costs).toBe(2900);
    expect(res.body.metrics.total_costs_to_date).toBe(3600);           // 1200 booked + 2400 live (+ no hire)
    expect(res.body.metrics.budget_remaining).toBe(96400);
    expect(res.body.labour_weekly.map(w => [w.week_ending_date, w.total])).toEqual([['2026-11-22', 2400], ['2026-11-15', 500]]);
  });

  test('On a Price as-at: unbooked limited to weeks up to the date', async () => {
    costReportSql(ON_A_PRICE);
    await request(app).get('/api/cost-reports/prod-1?as_at_date=2026-11-15').set(authHeader('md'));
    const total = dbMock.queries.find(q => UNBOOKED_TOTAL.test(q.sql));
    const rows  = dbMock.queries.find(q => UNBOOKED_ROWS.test(q.sql));
    expect(total.sql).toMatch(/t\.week_ending_date <= \$2/);
    expect(total.params).toEqual(['prod-1', '2026-11-15']);
    expect(rows.params).toEqual(['prod-1', '2026-11-15']);
  });

  test('Type 1 report includes live labour', async () => {
    costReportSql(ON_A_PRICE);
    const res = await request(app).get('/api/cost-reports/prod-1/type1').set(authHeader('coordinator'));
    expect(res.status).toBe(200);
    expect(res.body.lead_summary.total_labour_costs).toBe(2900);
    expect(res.body.labour_summary).toHaveLength(2);
  });

  test('Cost Plus: booked labour only (no unbooked queries)', async () => {
    costReportSql(COST_PLUS);
    const res = await request(app).get('/api/cost-reports/prod-2').set(authHeader('md'));
    expect(res.status).toBe(200);
    expect(res.body.metrics.total_labour_costs).toBe(500);
    expect(ranUnbooked()).toBe(false);
  });

  test('labour CSV: On a Price includes live rows, Cost Plus export does not', async () => {
    costReportSql(ON_A_PRICE);
    let res = await request(app).get('/api/cost-reports/prod-1/export/csv?cost_type=labour').set(authHeader('accountant'));
    expect(res.status).toBe(200);
    expect(res.text.trim().split(/\r?\n/)).toHaveLength(3);            // header + booked + live
    expect(res.text).toContain('Li Live');

    dbMock.reset(); costReportSql(ON_A_PRICE);
    res = await request(app).get('/api/cost-reports/prod-1/export/csv?cost_type=labour&report_type=cost_plus').set(authHeader('accountant'));
    expect(res.text).not.toContain('Li Live');
    expect(ranUnbooked()).toBe(false);

    dbMock.reset(); costReportSql(COST_PLUS);
    res = await request(app).get('/api/cost-reports/prod-2/export/csv?cost_type=labour').set(authHeader('accountant'));
    expect(ranUnbooked()).toBe(false);
  });

  test('raw /entries and the snapshot endpoint stay booked-only', async () => {
    costReportSql(ON_A_PRICE);
    await request(app).get('/api/cost-reports/entries?production_id=prod-1&type=labour').set(authHeader('md'));
    await request(app).get('/api/cost-reports/prod-1/snapshot?as_at_date=2026-11-15').set(authHeader('md'));
    expect(ranUnbooked()).toBe(false);
  });
});
