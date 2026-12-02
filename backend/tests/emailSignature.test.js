'use strict';
/**
 * Email signature (Warren's clickable logo → contact card) on every outbound email.
 * Both send points are covered: config/email.js (nodemailer/SES) and services/emailing/sesSender.js.
 */
require('./setup');

jest.mock('nodemailer', () => {
  const sendMail = jest.fn(async () => ({ messageId: 'm-1' }));
  return { createTransport: () => ({ sendMail }), __sendMail: sendMail };
});

const sig = require('../services/emailSignature');
const ses = require('../services/emailing/sesSender');

const ORIGINAL_URL = process.env.FRONTEND_URL;
afterEach(() => {
  if (ORIGINAL_URL === undefined) delete process.env.FRONTEND_URL; else process.env.FRONTEND_URL = ORIGINAL_URL;
  ses.setTransportForTests(null);
});

describe('emailSignature', () => {
  test('appends the linked logo to an HTML fragment', () => {
    process.env.FRONTEND_URL = 'https://database.constructscenery.co.uk/';
    const out = sig.withSignatureHtml('<div>Hello</div>');
    expect(out.startsWith('<div>Hello</div>')).toBe(true);
    expect(out).toContain('href="https://database.constructscenery.co.uk/construct_scenery_contact.vcf"');
    expect(out).toContain('src="https://database.constructscenery.co.uk/construct_scene_theoffice_final_lozenge.png"');
    expect(out).toContain('width="220"');
    expect(out).toContain('width:220px');
    expect(out.match(/<img /g)).toHaveLength(1);           // one logo per email
  });

  test('goes before </body> in a full document', () => {
    const out = sig.withSignatureHtml('<html><body><p>x</p></BODY></html>');
    expect(out.indexOf(sig.MARKER)).toBeLessThan(out.indexOf('</BODY>'));
    expect(out.endsWith('</BODY></html>')).toBe(true);
  });

  test('is added once, and empty bodies are left alone', () => {
    const once = sig.withSignatureHtml('<p>x</p>');
    expect(sig.withSignatureHtml(once)).toBe(once);
    expect(sig.withSignatureHtml(undefined)).toBeUndefined();
    expect(sig.withSignatureHtml('')).toBe('');
    expect(sig.withSignatureText(undefined)).toBeUndefined();
    const t = sig.withSignatureText('Hi\n\n');
    expect(t).toMatch(/^Hi\n\n--\nTheOffice @ Construct Scenery\nSave our contact details: https?:\/\/\S+\/construct_scenery_contact\.vcf$/);
    expect(sig.withSignatureText(t)).toBe(t);
  });

  test('a FRONTEND_URL with quotes cannot break out of the attribute', () => {
    process.env.FRONTEND_URL = 'https://x.test/"><script>';
    expect(sig.withSignatureHtml('<p>x</p>')).not.toContain('"><script>');
  });

  test('defaults to the live app domain', () => {
    delete process.env.FRONTEND_URL;
    expect(sig.contactCardUrl()).toBe('https://database.constructscenery.co.uk/construct_scenery_contact.vcf');
    expect(sig.contactPageUrl()).toBe('https://database.constructscenery.co.uk/public/contact');
  });
});

describe('every send point adds it', () => {
  test('crew emailing (sesSender)', async () => {
    const transport = jest.fn(async () => ({ messageId: 'x' }));
    ses.setTransportForTests(transport);
    await ses.sendEmail({ to: 'a@b.c', subject: 'S', html: '<p>Body</p>', text: 'Body' });
    const sent = transport.mock.calls[0][0];
    expect(sent.html.startsWith('<p>Body</p>')).toBe(true);
    expect(sent.html).toContain(sig.MARKER);
    expect(sent.text).toContain('construct_scenery_contact.vcf');
  });

  test('all other emails (config/email.js)', async () => {
    const { sendEmail } = jest.requireActual('../config/email');
    const { __sendMail } = require('nodemailer');
    jest.spyOn(console, 'log').mockImplementation(() => {});
    await sendEmail({ to: 'a@b.c', subject: 'PO', html: '<div>PO</div>' });
    const opts = __sendMail.mock.calls[0][0];
    expect(opts.html.startsWith('<div>PO</div>')).toBe(true);
    expect(opts.html).toContain(sig.MARKER);
    expect(opts.text).toBeUndefined();               // no text part invented
    console.log.mockRestore();
  });
});
