'use strict';
// Exact decimal half-away-from-zero rounding. All stored money uses integer pence.
// Inputs are decimal strings or finite JS numbers; exponent notation is supported.
function scaled(value, places = 2) {
  if (value === null || value === undefined || typeof value === 'boolean' || (typeof value !== 'string' && typeof value !== 'number')) throw new Error('Invalid decimal');
  const s = String(value).trim();
  const m = /^([+-]?)(\d+)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/.exec(s);
  if (!m || !Number.isFinite(Number(s))) throw new Error('Invalid decimal: ' + s);
  const frac = m[3] || '', exp = Number(m[4] || 0);
  if (Math.abs(exp) > 100 || !Number.isInteger(places) || places < 0 || places > 12) throw new Error('Decimal outside supported range');
  const digits = BigInt(m[2] + frac);
  const shift = places + exp - frac.length;
  let n = shift >= 0 ? digits * 10n ** BigInt(shift) : roundDiv(digits, 10n ** BigInt(-shift));
  if (m[1] === '-') n = -n;
  return safe(n);
}
function safe(n) {
  const result = Number(n);
  if (!Number.isSafeInteger(result)) throw new Error('Money outside safe range');
  return result;
}
function roundDiv(n, d) {
  if (d <= 0n) throw new Error('Invalid divisor');
  return n < 0n ? -roundDiv(-n, d) : (n * 2n + d) / (2n * d);
}
const pence = v => scaled(v, 2);
const pounds = n => n / 100;
const roundMoney = n => pounds(pence(n));
const mulScaled = (a, b, divisor) => safe(roundDiv(BigInt(a) * BigInt(b), BigInt(divisor)));
const vat20 = net => mulScaled(net, 1, 5);
function withholding(gross, percent) {
  const n = pence(gross);
  const pct = scaled(percent, 6);
  if (pct < 0 || pct > 100000000) throw new Error('Withholding rate must be 0–100%');
  return pounds(mulScaled(n, pct, 100000000));
}
function poAmounts(netValue, vatValue, grossValue) {
  const net = pence(netValue);
  const vat = vatValue === undefined ? vat20(net) : pence(vatValue);
  const gross = grossValue === undefined ? net + vat : pence(grossValue);
  if ([net, vat, gross].some(n => n < 0 || n > 999999999999) || net + vat !== gross) throw new Error('PO amounts must be non-negative and net + VAT must equal gross');
  return { net: pounds(net), vat: pounds(vat), gross: pounds(gross) };
}
module.exports = { scaled, pence, pounds, roundMoney, mulScaled, vat20, withholding, poAmounts };
