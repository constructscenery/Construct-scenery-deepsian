'use strict';
/**
 * Route wiring + permissions for barcode tracking (M6) and HOD attendance (M3).
 * Business logic is covered against real PostgreSQL (harness test_m6_m3.js); here: who may call what.
 */
const request = require('supertest');
const { makeApp, authHeader, dbMock } = require('./setup');

jest.mock('../services/fileStorage', () => ({ store: jest.fn(), deleteFile: jest.fn(), validate: jest.fn(), streamToResponse: jest.fn(), getFileBuffer: jest.fn() }));

const app = makeApp(
  ['/api/assets-plant', require('../routes/assetsPlant')],
  ['/api/ladders', require('../routes/ladders')],
  ['/api/scan', require('../routes/scan')],
  ['/api/attendance', require('../routes/attendance')],
  ['/api/dashboard', require('../routes/dashboard')],
);
const ID = '11111111-1111-4111-8111-111111111111';
const RQ = '22222222-2222-4222-8222-222222222222';

beforeEach(() => dbMock.reset());

describe('scanner lookup', () => {
  test.each(['md', 'accountant', 'coordinator', 'guest'])('%s can look up a barcode', async role => {
    dbMock.respond([{ id: ID, name: 'Saw', barcode: 'A1', location: 'Rack' }], []);
    const res = await request(app).get('/api/scan/A1').set(authHeader(role));
    expect(res.status).toBe(200);
    expect(res.body.type).toBe('asset');
    expect(res.body.asset).not.toHaveProperty('cost');
  });
  test('hod cannot use the scanner', async () => {
    expect((await request(app).get('/api/scan/A1').set(authHeader('hod'))).status).toBe(403);
  });
  test('unknown code → 404', async () => {
    dbMock.respond([], []);
    const res = await request(app).get('/api/scan/NOPE').set(authHeader('md'));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('Barcode not recognised');
  });
  test('same code on two records → 409', async () => {
    dbMock.respond([{ id: ID }], [{ id: RQ }]);
    expect((await request(app).get('/api/scan/DUP').set(authHeader('md'))).status).toBe(409);
  });
});

describe('asset routes', () => {
  test('/locations is not treated as an asset id', async () => {
    dbMock.respond([{ id: ID, name: 'Bay 3', is_active: true, asset_count: 2 }]);
    const res = await request(app).get('/api/assets-plant/locations').set(authHeader('coordinator'));
    expect(res.status).toBe(200);
    expect(res.body.locations).toEqual(['Bay 3']);
    expect(res.body.managed).toBe(true);
  });
  test.each(['md', 'accountant', 'coordinator'])('%s can add to the location list', async role => {
    dbMock.respond([{ id: ID, name: 'Bay 9', is_active: true }], []);
    const res = await request(app).post('/api/assets-plant/locations').set(authHeader(role)).send({ name: '  Bay 9 ' });
    expect(res.status).toBe(201);
    expect(dbMock.queries[0].params[0]).toBe('Bay 9');
  });
  test.each(['guest', 'hod'])('%s cannot change the location list', async role => {
    expect((await request(app).post('/api/assets-plant/locations').set(authHeader(role)).send({ name: 'X' })).status).toBe(403);
    expect((await request(app).patch(`/api/assets-plant/locations/${ID}`).set(authHeader(role)).send({ is_active: false })).status).toBe(403);
  });
  test('blank location name → 400', async () => {
    expect((await request(app).post('/api/assets-plant/locations').set(authHeader('md')).send({ name: '  ' })).status).toBe(400);
  });
  test('a move to a location that is not on the list is refused', async () => {
    dbMock.respond([{ id: ID, name: 'Bay 3', is_active: true, asset_count: 0 }], []);   // list, no earlier movement
    const res = await request(app).post(`/api/assets-plant/${ID}/move`).set(authHeader('coordinator')).send({ to_location: 'Somewhere', request_id: RQ });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('UNKNOWN_LOCATION');
  });
  test('guest cannot move an asset', async () => {
    const res = await request(app).post(`/api/assets-plant/${ID}/move`).set(authHeader('guest')).send({ to_location: 'Bay', request_id: RQ });
    expect(res.status).toBe(403);
  });
  test('move needs a request id', async () => {
    const res = await request(app).post(`/api/assets-plant/${ID}/move`).set(authHeader('accountant')).send({ to_location: 'Bay' });
    expect(res.status).toBe(400);
  });
  test('list hides image keys and flags has_image', async () => {
    dbMock.respond([{ id: ID, name: 'Saw', image_key: 's3/key', image_name: 'a.png', image_mime_type: 'image/png' }]);
    const res = await request(app).get('/api/assets-plant').set(authHeader('guest'));
    expect(res.body.assets[0]).toEqual({ id: ID, name: 'Saw', has_image: true });
  });
  test('create rejects a barcode already used by a ladder', async () => {
    dbMock.respond([{ type: 'ladder', id: RQ }]);
    const res = await request(app).post('/api/assets-plant').set(authHeader('md')).send({ name: 'Saw', barcode: 'L-1' });
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/already used by a ladder/);
  });
  test('hod cannot read assets', async () => {
    expect((await request(app).get('/api/assets-plant').set(authHeader('hod'))).status).toBe(403);
  });
});

describe('ladder inspection & clearance permissions', () => {
  test.each(['md', 'accountant', 'coordinator'])('%s may return a ladder to service', async role => {
    const res = await request(app).post(`/api/ladders/${ID}/clear`).set(authHeader(role)).send({ request_id: RQ });
    expect(res.status).toBe(400); // reached the controller: reason is required
    expect(res.body.error).toMatch(/reason/);
  });
  test.each(['guest', 'hod'])('%s may NOT return a ladder to service', async role => {
    expect((await request(app).post(`/api/ladders/${ID}/clear`).set(authHeader(role)).send({ reason: 'x', request_id: RQ })).status).toBe(403);
  });
  test('accountant can record an inspection (fail needs notes)', async () => {
    const res = await request(app).post(`/api/ladders/${ID}/inspections`).set(authHeader('accountant')).send({ result: 'fail', request_id: RQ });
    expect(res.status).toBe(400);
  });
  test('guest cannot record an inspection but can read history', async () => {
    expect((await request(app).post(`/api/ladders/${ID}/inspections`).set(authHeader('guest')).send({ result: 'pass', request_id: RQ })).status).toBe(403);
    dbMock.respond([]);
    expect((await request(app).get(`/api/ladders/${ID}/events`).set(authHeader('guest'))).status).toBe(200);
  });
});

describe('HOD attendance access', () => {
  const hodScope = { crew_member_id: ID, hod_production_id: RQ, crew_trade: 'Carpenters', first_name: 'Paul', last_name: 'Stewart', production_name: 'Instacart' };

  test('hod reads their own week (scope from their login)', async () => {
    dbMock.respond(hodScope, []); // scope, empty roster
    const res = await request(app).get('/api/attendance?week_ending=2026-12-06').set(authHeader('hod'));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ department: 'Carpenters', is_hod: true, production: { id: RQ, name: 'Instacart' }, week_commencing: '2026-11-30' });
    expect(dbMock.queries[0].params).toEqual(['user-hod-001']);
  });
  test('hod without a link is told to ask the office', async () => {
    dbMock.respond({ crew_member_id: null });
    const res = await request(app).get('/api/attendance?week_ending=2026-12-06').set(authHeader('hod'));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('HOD_NOT_CONFIGURED');
  });
  test('hod cannot record another department', async () => {
    dbMock.respond(hodScope, { id: ID, crew_trade: 'Riggers' });
    const res = await request(app).put(`/api/attendance/${ID}/2026-12-02`).set(authHeader('hod')).send({ is_in: true, ot_hours: 0 });
    expect(res.status).toBe(403);
  });
  test('hod cannot record someone who is not on their crew list that week', async () => {
    dbMock.respond(hodScope, { id: ID, crew_trade: 'Carpenters' }, []); // scope, crew, empty roster
    const res = await request(app).put(`/api/attendance/${ID}/2026-12-02`).set(authHeader('hod')).send({ is_in: true, ot_hours: 0 });
    expect(res.status).toBe(403);
    expect(res.body.error).toMatch(/not on your crew list/);
    expect(dbMock.queries.some(q => /INSERT INTO attendance_records/.test(q.sql))).toBe(false);
  });
  test('whole hours only, OT needs IN', async () => {
    expect((await request(app).put(`/api/attendance/${ID}/2026-12-02`).set(authHeader('hod')).send({ is_in: true, ot_hours: 1.5 })).status).toBe(400);
    expect((await request(app).put(`/api/attendance/${ID}/2026-12-02`).set(authHeader('hod')).send({ is_in: false, ot_hours: 2 })).status).toBe(400);
  });
  test.each([
    ['GET', '/api/attendance/summary?production_id=' + RQ],
    ['GET', '/api/attendance/export?production_id=' + RQ + '&week_ending=2026-12-06'],
    ['GET', '/api/dashboard'],
    ['GET', '/api/assets-plant'],
  ])('hod is denied %s %s', async (method, url) => {
    expect((await request(app)[method.toLowerCase()](url).set(authHeader('hod'))).status).toBe(403);
  });
  test('guest can view but not record or export', async () => {
    expect((await request(app).put(`/api/attendance/${ID}/2026-12-02`).set(authHeader('guest')).send({ is_in: true })).status).toBe(403);
    expect((await request(app).get(`/api/attendance/export?production_id=${RQ}&week_ending=2026-12-06`).set(authHeader('guest'))).status).toBe(403);
  });
  test.each(['md', 'accountant', 'coordinator'])('%s can export', async role => {
    dbMock.respond({ id: RQ, name: 'Instacart' }, []);
    const res = await request(app).get(`/api/attendance/export?production_id=${RQ}&week_ending=2026-12-06&format=payroll`).set(authHeader(role));
    expect(res.status).toBe(200);
    expect(res.text.split('\r\n')[0]).toBe('employee_id,full_name,department,mon_in,mon_ot,tue_in,tue_ot,wed_in,wed_ot,thu_in,thu_ot,fri_in,fri_ot,sat_in,sat_ot,sun_in,sun_ot,week_commencing');
  });
});
