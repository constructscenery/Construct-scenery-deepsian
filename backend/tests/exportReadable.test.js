const { makeReadable } = require('../services/exportReadable');

const P = '11111111-1111-1111-1111-111111111111';
const U = '22222222-2222-2222-2222-222222222222';
const C = '33333333-3333-3333-3333-333333333333';
const T = '44444444-4444-4444-4444-444444444444';
const GONE = '99999999-9999-9999-9999-999999999999';
const lookups = {
  users: new Map([[U, 'Ben Keville']]), productions: new Map([[P, 'Addlestone - Build']]), suppliers: new Map(),
  crew: new Map([[C, 'Nigel Crafts (CSC-0001)']]), timesheets: new Map([[T, 'Nigel Crafts · w/e 22/11/2026 · Addlestone - Build']]),
  purchaseOrders: new Map([['55555555-5555-5555-5555-555555555555', 'PO-0044']]), materials: new Map(), payRuns: new Map(),
  budgets: new Map(), forecasts: new Map(), sets: new Map(),
};

describe('Excel export shows names, not IDs', () => {
  test('links become names; the row id is left out; order is kept', () => {
    const [r] = makeReadable([{ id: 'x', crew_member_id: C, production_id: P, week_ending_date: '2026-11-22', created_by: U }], lookups, 'Timesheets');
    expect(Object.keys(r)).toEqual(['crew_member', 'production', 'week_ending_date', 'created_by']);
    expect(r).toEqual({ crew_member: 'Nigel Crafts (CSC-0001)', production: 'Addlestone - Build', week_ending_date: '2026-11-22', created_by: 'Ben Keville' });
  });
  test('an id column is dropped when the sheet already has the name', () => {
    const [r] = makeReadable([{ id: 'x', production_id: P, production_name: 'Addlestone - Build' }], lookups);
    expect(r).toEqual({ production_name: 'Addlestone - Build' });
  });
  test('missing records, blanks and text values', () => {
    const [r] = makeReadable([{ approved_by: GONE, voided_by: null, assigned_to: 'Store', assignment_type: 'location' }], lookups, 'Plant Assets');
    expect(r).toEqual({ approved_by: 'Unknown (deleted)', voided_by: '', assigned_to: 'Store', assignment_type: 'location' });
  });
  test('cost entry source follows source_type; production asset shows the production', () => {
    const [a, b] = makeReadable([
      { source_id: T, source_type: 'timesheet' },
      { source_id: '55555555-5555-5555-5555-555555555555', source_type: 'purchase_order' },
    ], lookups, 'Cost Report Entries');
    expect(a.source).toBe('Nigel Crafts · w/e 22/11/2026 · Addlestone - Build');
    expect(b.source).toBe('PO-0044');
    const [c] = makeReadable([{ assigned_to: P, assignment_type: 'production' }], lookups, 'Plant Assets');
    expect(c.assigned_to).toBe('Addlestone - Build');
  });
  test('empty sheet passes through', () => {
    expect(makeReadable([], lookups)).toEqual([]);
  });
});
