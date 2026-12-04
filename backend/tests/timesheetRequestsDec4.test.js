'use strict';
/**
 * Ben's 4 Dec requests — one crew order across the verification pack and the pay run CSV.
 * Order: Carpenters, Painters, Stagehands, Riggers, other trades, office roles;
 * within a trade HOD → Supervisor → Chargehand → surname.
 */

const request = require('supertest');
const { makeApp, authHeader, dbMock } = require('./setup');
const { sortCrew } = require('../services/crewOrder');

const app = makeApp(['/api/pay-runs', require('../routes/payRuns')]);

beforeEach(() => dbMock.reset());

const crew = (last, trade, rank, first = 'A') => ({ last_name: last, first_name: first, crew_trade: trade, crew_rank: rank });

describe('sortCrew', () => {
  test('matches the combined timesheet layout', () => {
    const rows = [
      crew('Keville', 'Construction Accountant', 'Construction Accountant'),
      crew('Weller', 'Riggers', 'Rigger'),
      crew('Matthews', 'Riggers', 'HOD'),
      crew('Commins', 'Stagehands', 'Stagehand'),
      crew('Goodman', 'Stagehands', 'HOD'),
      crew('McDermott', 'Scenic Painters', 'Painter'),
      crew('Mears', 'Scenic Painters', 'HOD'),
      crew('Gilbert', 'Carpenters', 'Carpenter'),
      crew('Crafts', 'Carpenters', 'Supervisor'),
      crew('English', 'Carpenters', 'Supervisor'),
      crew('Stewart', 'Carpenters', 'HOD'),
      crew('Hawker', 'Machinists', 'Machinist'),
    ];
    expect(sortCrew(rows).map(r => r.last_name)).toEqual([
      'Stewart', 'Crafts', 'English', 'Gilbert',
      'Mears', 'McDermott',
      'Goodman', 'Commins',
      'Matthews', 'Weller',
      'Hawker',
      'Keville',
    ]);
  });

  test('is case/whitespace tolerant, handles missing trade and does not mutate input', () => {
    const rows = [crew('Zed', null, null), crew('Bee', ' carpenters ', 'hod'), crew('Ann', 'Carpenters', 'Carpenter')];
    const copy = [...rows];
    expect(sortCrew(rows).map(r => r.last_name)).toEqual(['Bee', 'Ann', 'Zed']);
    expect(rows).toEqual(copy);
  });
});

describe('GET /api/pay-runs/:id/export-csv — row order', () => {
  test('CSV rows follow the shared crew order, not crew number', async () => {
    dbMock.respond([{ id: 'pr-1', production_id: 'p1', week_ending_date: '2026-12-06', status: 'processed', prod_name: 'Instacart' }]);
    const item = (crew_number, last_name, crew_trade, crew_rank) => ({
      crew_number, last_name, first_name: 'X', crew_trade, crew_rank,
      sort_code: 'enc(11-11-11)', account_number: 'enc(1)', account_name: `enc(${last_name})`, net_amount: '100',
    });
    dbMock.respond([
      item('CSC-0007', 'Keville', 'Construction Accountant', 'Construction Accountant'),
      item('CSC-0015', 'Matthews', 'Riggers', 'HOD'),
      item('CSC-0021', 'English', 'Carpenters', 'Supervisor'),
      item('CSC-0072', 'Stewart', 'Carpenters', 'HOD'),
      item('CSC-0024', 'Mears', 'Scenic Painters', 'HOD'),
    ]);

    const res = await request(app).get('/api/pay-runs/pr-1/export-csv').set(authHeader('accountant'));
    expect(res.status).toBe(200);
    const refs = res.text.split('\r\n').slice(1).map(l => l.split(',')[4]);
    expect(refs).toEqual([
      'CSC-0072-2026-12-06', 'CSC-0021-2026-12-06', 'CSC-0024-2026-12-06', 'CSC-0015-2026-12-06', 'CSC-0007-2026-12-06',
    ]);
    expect(res.text.split('\r\n')[0]).toBe('Sort Code,Account Number,Account Name,Amount,Reference #');
  });

  test('pay run detail items use the same order', async () => {
    dbMock.respond([{ id: 'pr-1', prod_id: 'p1', prod_name: 'Instacart', week_ending_date: '2026-12-06' }]);
    dbMock.respond([
      { crew_number: 'B', last_name: 'Matthews', crew_trade: 'Riggers', crew_rank: 'HOD' },
      { crew_number: 'A', last_name: 'Stewart', crew_trade: 'Carpenters', crew_rank: 'HOD' },
    ]);
    const res = await request(app).get('/api/pay-runs/pr-1').set(authHeader('accountant'));
    expect(res.status).toBe(200);
    expect(res.body.pay_run_items.map(i => i.last_name)).toEqual(['Stewart', 'Matthews']);
  });
});
