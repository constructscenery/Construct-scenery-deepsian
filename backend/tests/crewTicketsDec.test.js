'use strict';
/**
 * Crew tickets (Dec 2026): full-name search, Supporting Docs tick boxes, contact phones,
 * document labels and the restored crew document upload. Real-SQL schema is covered by the Postgres run.
 */
jest.mock('../services/fileStorage', () => ({
  validate: jest.fn(),
  store: jest.fn(async () => ({ url: 'https://bucket.s3/uploads/x.pdf', key: 'uploads/x.pdf', size: 1234 })),
  deleteFile: jest.fn(async () => {}),
}));

const request = require('supertest');
const { makeApp, authHeader, dbMock } = require('./setup');

const app = makeApp(['/api/crew', require('../routes/crew')]);
beforeEach(() => dbMock.reset());

const lastSql = (re) => dbMock.queries.filter(q => re.test(q.sql)).pop();

describe('GET /api/crew?search=', () => {
  test('full name: every word must match, first + last name concatenated', async () => {
    dbMock.respond([]);
    const res = await request(app).get('/api/crew?search=' + encodeURIComponent('  John   Smith ')).set(authHeader('accountant'));
    expect(res.status).toBe(200);
    const q = lastSql(/FROM crew_members cm/);
    expect(q.params).toEqual(expect.arrayContaining(['%John%', '%Smith%']));
    expect(q.params).not.toContain('%  John   Smith %');
    expect(q.sql).toMatch(/CONCAT\(cm\.first_name, ' ', cm\.last_name\) ILIKE/);
    expect((q.sql.match(/cm\.crew_number ILIKE/g) || []).length).toBe(2);
  });

  test('single word still works; blank search adds no condition', async () => {
    dbMock.respond([]);
    await request(app).get('/api/crew?search=John').set(authHeader('md'));
    expect(lastSql(/FROM crew_members cm/).params).toContain('%John%');
    dbMock.reset(); dbMock.respond([]);
    await request(app).get('/api/crew?search=%20%20').set(authHeader('md'));
    expect(lastSql(/FROM crew_members cm/).sql).not.toMatch(/ILIKE/);
  });
});

describe('POST /api/crew — phones + Supporting Docs', () => {
  const body = { first_name: 'Jane', last_name: 'Doe', employment_status: 'paye', crew_trade: 'Carpenters', crew_rank: 'Carpenter' };

  test('stores phones encrypted and the two tick boxes', async () => {
    dbMock.respond([{ max_num: 1 }]);
    dbMock.respond([{ id: 'c1', primary_phone: 'enc(07700900456)', secondary_phone: null }]);
    const res = await request(app).post('/api/crew').set(authHeader('coordinator'))
      .send({ ...body, primary_phone: ' 07700900456 ', secondary_phone: '', supporting_doc_passport: true, supporting_doc_pli: false });
    expect(res.status).toBe(201);
    const ins = lastSql(/INSERT INTO crew_members/);
    expect(ins.sql).toMatch(/primary_phone, secondary_phone, supporting_doc_passport, supporting_doc_pli/);
    expect(ins.params.slice(-4)).toEqual(['enc(07700900456)', null, true, false]);
    expect(res.body.primary_phone).toBe('07700900456');          // decrypted in the response
  });

  test('defaults: no phones, tick boxes false', async () => {
    dbMock.respond([{ max_num: 1 }]);
    dbMock.respond([{ id: 'c1' }]);
    await request(app).post('/api/crew').set(authHeader('md')).send(body);
    expect(lastSql(/INSERT INTO crew_members/).params.slice(-4)).toEqual([null, null, false, false]);
  });
});

describe('PUT /api/crew/:id — phones + Supporting Docs', () => {
  test('clearing a phone stores NULL; tick boxes are booleans; phones encrypted', async () => {
    dbMock.respond([{ id: 'c1' }]);
    const res = await request(app).put('/api/crew/c1').set(authHeader('accountant'))
      .send({ primary_phone: '', secondary_phone: '07123 456789', supporting_doc_pli: true, supporting_doc_passport: 'yes' });
    expect(res.status).toBe(200);
    const upd = lastSql(/UPDATE crew_members SET/);
    const cols = upd.sql.match(/SET (.*) WHERE/)[1].split(', ').map(c => c.split(' = ')[0]);
    const val = c => upd.params[cols.indexOf(c)];
    expect(val('primary_phone')).toBeNull();
    expect(val('secondary_phone')).toBe('enc(07123 456789)');
    expect(val('supporting_doc_pli')).toBe(true);
    expect(val('supporting_doc_passport')).toBe(false);
  });
});

describe('POST /api/crew/:id/documents — upload with label', () => {
  const upload = (fields) => {
    let r = request(app).post('/api/crew/c1/documents').set(authHeader('coordinator'))
      .attach('file', Buffer.from('%PDF-1.4'), { filename: 'passport.pdf', contentType: 'application/pdf' });
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    return r;
  };

  test('saves the label with the document (and the restored meta columns)', async () => {
    dbMock.respond([{ id: 'd1', label: 'Passport' }]);
    const res = await upload({ context_type: 'crew_identity', label: '  Passport ' });
    expect(res.status).toBe(201);
    const ins = lastSql(/INSERT INTO crew_documents/);
    expect(ins.sql).toMatch(/context_type, production_id, file_url, file_key, file_name, file_size, file_mime_type, label/);
    expect(ins.params).toEqual(['c1', 'government_id', 'crew_identity', null, 'https://bucket.s3/uploads/x.pdf', 'uploads/x.pdf', 'passport.pdf', 1234, 'application/pdf', 'Passport']);
  });

  test('label is optional', async () => {
    dbMock.respond([{ id: 'd1' }]);
    const res = await upload({ context_type: 'crew_identity' });
    expect(res.status).toBe(201);
    expect(lastSql(/INSERT INTO crew_documents/).params[9]).toBeNull();
  });

  test('over-long label → 400, nothing stored', async () => {
    const res = await upload({ context_type: 'crew_identity', label: 'x'.repeat(101) });
    expect(res.status).toBe(400);
    expect(lastSql(/INSERT INTO crew_documents/)).toBeUndefined();
  });

  test('contract still needs a production', async () => {
    const res = await upload({ context_type: 'crew_contract', label: 'Contract' });
    expect(res.status).toBe(400);
  });
});
