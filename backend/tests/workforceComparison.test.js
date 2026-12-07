'use strict';
const request = require('supertest');
const { makeApp, authHeader, dbMock } = require('./setup');
const { validSunday, weekAt } = require('../services/workforceComparison');

const app = makeApp(['/api/dashboard', require('../routes/dashboard')]);
const PROD = '11111111-1111-4111-8111-111111111111';

beforeEach(() => dbMock.reset());

describe('GET /api/dashboard/workforce-comparison', () => {
  test('MD gets 12 weeks, newest first, zero-filled', async () => {
    dbMock.respond([
      { week: '2026-12-06', department: 'Carpenters', count: 4 },
      { week: '2026-12-06', department: 'Unclassified', count: 1 },
      { week: '2026-11-29', department: 'Carpenters', count: 2 },
    ]);
    const res = await request(app).get('/api/dashboard/workforce-comparison?week_ending=2026-12-06').set(authHeader('md'));
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.weeks).toHaveLength(12);
    expect(res.body.weeks[0]).toEqual({ week_ending: '2026-12-06', total: 5, departments: [{ department: 'Carpenters', count: 4 }, { department: 'Unclassified', count: 1 }] });
    expect(res.body.weeks[1].total).toBe(2);
    expect(res.body.weeks[11]).toEqual({ week_ending: '2026-09-20', total: 0, departments: [] });
    expect(dbMock.queries[0].params).toEqual(['2026-12-06', ['distributed', 'amendment_requested', 'finalised'], null]);
  });
  test('production filter is passed through', async () => {
    dbMock.respond([]);
    const res = await request(app).get(`/api/dashboard/workforce-comparison?week_ending=2026-12-06&production_id=${PROD}`).set(authHeader('md'));
    expect(res.status).toBe(200);
    expect(dbMock.queries[0].params[2]).toBe(PROD);
  });
  test.each([['2026-12-05'], ['2026-13-06'], [''], ['06/12/2026']])('week %s → 400', async (w) => {
    const res = await request(app).get(`/api/dashboard/workforce-comparison?week_ending=${w}`).set(authHeader('md'));
    expect(res.status).toBe(400);
  });
  test('bad production id → 400', async () => {
    const res = await request(app).get('/api/dashboard/workforce-comparison?week_ending=2026-12-06&production_id=x').set(authHeader('md'));
    expect(res.status).toBe(400);
  });
  test.each([['accountant'], ['coordinator'], ['guest'], ['hod']])('%s → 403', async (role) => {
    const res = await request(app).get('/api/dashboard/workforce-comparison?week_ending=2026-12-06').set(authHeader(role));
    expect(res.status).toBe(403);
    expect(dbMock.queries).toHaveLength(0);
  });
  test('year boundary', () => {
    expect(weekAt('2027-01-03', 1)).toBe('2026-12-27');
    expect(validSunday('2027-01-03')).toBe(true);
    expect(validSunday('2026-02-29')).toBe(false);
  });
});
