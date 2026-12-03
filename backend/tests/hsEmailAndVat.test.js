'use strict';
/**
 * Dec 2026: email a package of Health & Safety documents; VAT re-applied to open timesheets when a crew
 * member's VAT status changes. Real-SQL behaviour is covered by the Postgres run.
 */
jest.mock('../services/fileStorage', () => ({
  getFileBuffer: jest.fn(async url => Buffer.from(`file:${url}`)),
  store: jest.fn(), deleteFile: jest.fn(), streamToResponse: jest.fn(), validate: jest.fn(),
}));
jest.mock('../services/auditService', () => ({ logAudit: jest.fn(async () => {}) }));

const request = require('supertest');
const { makeApp, authHeader, dbMock } = require('./setup');
const { sendEmail } = require('../config/email');
const { logAudit } = require('../services/auditService');

const app = makeApp(
  ['/api/safety-health', require('../routes/safetyHealth')],
  ['/api/crew', require('../routes/crew')],
);
beforeEach(() => { dbMock.reset(); sendEmail.mockClear(); sendEmail.mockResolvedValue(true); logAudit.mockClear(); require('../services/fileStorage').getFileBuffer.mockClear(); });

const SMP = { id: '11111111-1111-4111-8111-111111111111', file_url: 'https://b.s3/uploads/smp.pdf', file_name: 'Safety Management Plan.pdf', file_size: 1000, file_mime_type: 'application/pdf' };
const TWIMC = { id: '22222222-2222-4222-8222-222222222222', file_url: 'https://b.s3/uploads/twimc.pdf', file_name: 'TWIMC insurance letter.pdf', file_size: 2000, file_mime_type: 'application/pdf' };

const send = (role, fields, attach = []) => {
  let r = request(app).post('/api/safety-health/email').set(authHeader(role));
  for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
  for (const a of attach) r = r.attach('files', a.buf, { filename: a.name, contentType: a.type });
  return r;
};

describe('POST /api/safety-health/email', () => {
  test.each(['md', 'accountant', 'coordinator'])('%s sends library documents + an uploaded file', async role => {
    dbMock.respond([TWIMC, SMP]);                      // DB order differs from the chosen order
    const res = await send(role, {
      to: 'client@studio.com; Second@Studio.com ', cc: 'second@studio.com, boss@studio.com',
      subject: 'H&S pack', message: 'Hello <b>team</b>\nSee attached', document_ids: JSON.stringify([SMP.id, TWIMC.id]),
    }, [{ buf: Buffer.from('%PDF-1.4'), name: 'site plan.pdf', type: 'application/pdf' }]);
    expect(res.status).toBe(200);
    const mail = sendEmail.mock.calls[0][0];
    expect(mail.to).toEqual(['client@studio.com', 'second@studio.com']);
    expect(mail.cc).toEqual(['boss@studio.com']);                          // duplicates of To dropped
    expect(mail.subject).toBe('H&S pack');
    expect(mail.attachments.map(a => a.filename)).toEqual(['Safety Management Plan.pdf', 'TWIMC insurance letter.pdf', 'site plan.pdf']);
    expect(mail.attachments[0].content.toString()).toBe('file:https://b.s3/uploads/smp.pdf');
    expect(mail.html).toContain('Hello &lt;b&gt;team&lt;/b&gt;<br>See attached');   // escaped, line breaks kept
    expect(mail.replyTo).toMatch(/@cs\.com$/);                              // replies go to the sender
    expect(res.body.recipients).toEqual(['client@studio.com', 'second@studio.com', 'boss@studio.com']);
    expect(logAudit).toHaveBeenCalledWith(expect.objectContaining({ action: 'safety_documents_emailed' }));
  });

  test('guest cannot send', async () => {
    const res = await send('guest', { to: 'a@b.co', subject: 'x', document_ids: JSON.stringify([SMP.id]) });
    expect(res.status).toBe(403);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test.each([
    [{ subject: 'x', document_ids: '[]' }, /recipient/],
    [{ to: 'not-an-email', subject: 'x', document_ids: JSON.stringify(['11111111-1111-4111-8111-111111111111']) }, /not a valid email/],
    [{ to: 'a@b.co', subject: '', document_ids: JSON.stringify(['11111111-1111-4111-8111-111111111111']) }, /Subject/],
    [{ to: 'a@b.co', subject: 'x', document_ids: '[]' }, /at least one document/],
    [{ to: 'a@b.co', subject: 'x', document_ids: JSON.stringify(['nope']) }, /Invalid document/],
    [{ to: Array.from({ length: 21 }, (_, i) => `p${i}@b.co`).join(','), subject: 'x', document_ids: JSON.stringify(['11111111-1111-4111-8111-111111111111']) }, /20 recipients/],
  ])('400 %#', async (fields, msg) => {
    const res = await send('md', fields);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(msg);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('unknown document → 400', async () => {
    dbMock.respond([SMP]);
    const res = await send('md', { to: 'a@b.co', subject: 'x', document_ids: JSON.stringify([SMP.id, TWIMC.id]) });
    expect(res.status).toBe(400);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  test('over 20 MB in total → 400 before downloading anything', async () => {
    dbMock.respond([{ ...SMP, file_size: 21 * 1024 * 1024 }]);
    const res = await send('md', { to: 'a@b.co', subject: 'x', document_ids: JSON.stringify([SMP.id]) });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/20 MB/);
    expect(require('../services/fileStorage').getFileBuffer).not.toHaveBeenCalled();
  });

  test('wrong file type → 400', async () => {
    const res = await send('md', { to: 'a@b.co', subject: 'x' }, [{ buf: Buffer.from('x'), name: 'evil.exe', type: 'application/x-msdownload' }]);
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/not a PDF, Word document or image/);
  });

  test('email provider failure → 502 with the reason, nothing logged as sent', async () => {
    dbMock.respond([SMP]);
    sendEmail.mockRejectedValueOnce(new Error('Email address is not verified'));
    const res = await send('md', { to: 'a@b.co', subject: 'x', document_ids: JSON.stringify([SMP.id]) });
    expect(res.status).toBe(502);
    expect(res.body.error).toMatch(/not verified/);
    expect(logAudit).not.toHaveBeenCalled();
  });
});

describe('PUT /api/crew/:id — VAT status change re-applies VAT to open timesheets', () => {
  const vatSql = () => dbMock.queries.find(q => /UPDATE timesheets/.test(q.sql));

  test('becoming VAT registered updates open timesheets only', async () => {
    dbMock.respond({ rows: [] });                                                   // BEGIN
    dbMock.respond([{ employment_status: 'self_employed', vat_registration_number: null }]);   // before
    dbMock.respond([{ id: 'c1', employment_status: 'self_employed', vat_registration_number: 'GB123' }]); // update
    dbMock.respond([{ id: 't1' }, { id: 't2' }, { id: 't3' }]);                     // timesheets
    dbMock.respond({ rows: [] });                                                   // COMMIT
    const res = await request(app).put('/api/crew/c1').set(authHeader('accountant'))
      .send({ employment_status: 'self_employed', vat_registration_number: 'GB123' });
    expect(res.status).toBe(200);
    expect(res.body.vat_timesheets_updated).toBe(3);
    const q = vatSql();
    expect(q.params).toEqual(['c1', true]);
    expect(q.sql).toMatch(/status <> 'finalised'/);
    expect(q.sql).toMatch(/gross_total \* 0\.20/);
  });

  test('no VAT change (e.g. edit phone with the same status) → timesheets untouched', async () => {
    dbMock.respond({ rows: [] });
    dbMock.respond([{ employment_status: 'self_employed', vat_registration_number: 'GB123' }]);
    dbMock.respond([{ id: 'c1', employment_status: 'self_employed', vat_registration_number: 'GB123' }]);
    dbMock.respond({ rows: [] });
    const res = await request(app).put('/api/crew/c1').set(authHeader('md'))
      .send({ employment_status: 'self_employed', vat_registration_number: 'GB123', primary_phone: '07700' });
    expect(res.status).toBe(200);
    expect(res.body.vat_timesheets_updated).toBe(0);
    expect(vatSql()).toBeUndefined();
  });

  test('switching to PAYE removes VAT', async () => {
    dbMock.respond({ rows: [] });
    dbMock.respond([{ employment_status: 'self_employed', vat_registration_number: 'GB123' }]);
    dbMock.respond([{ id: 'c1', employment_status: 'paye', vat_registration_number: null }]);
    dbMock.respond([{ id: 't1' }]);
    dbMock.respond({ rows: [] });
    const res = await request(app).put('/api/crew/c1').set(authHeader('md')).send({ employment_status: 'paye', vat_registration_number: null });
    expect(res.body.vat_timesheets_updated).toBe(1);
    expect(vatSql().params).toEqual(['c1', false]);
  });

  test('unknown crew → 404', async () => {
    dbMock.respond({ rows: [] });
    dbMock.respond([]);
    dbMock.respond([]);
    const res = await request(app).put('/api/crew/nope').set(authHeader('md')).send({ employment_status: 'paye' });
    expect(res.status).toBe(404);
  });
});
