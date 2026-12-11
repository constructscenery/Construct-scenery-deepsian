// A late response must never replace data for another selected production/week/filter.
export function createRequestFence() {
  let scope: string | null = null;
  let generation = 0;
  return {
    enter(next: string) { scope = next; generation++; },
    leave() { scope = null; generation++; },
    begin(expected: string): (() => boolean) | null {
      if (scope !== expected) return null;
      const ticket = ++generation;
      return () => scope === expected && generation === ticket;
    },
  };
}
export function pendingTimesheet(status: string) {
  return status === 'distributed' || status === 'amendment_requested';
}
export function pendingPurchaseOrder(status: string) {
  return status === 'submitted' || status === 'invoice_received';
}
export function rowsMatchProduction(rows: readonly {production_id: string}[], production: string) {
  return !production || rows.every(row => row.production_id === production);
}
export function rowsMatchWeek(rows: readonly {production_id: string; week_ending_date: string}[], production: string, week: string) {
  return rowsMatchProduction(rows, production) && rows.every(row => typeof row.week_ending_date === 'string' && row.week_ending_date.slice(0, 10) === week);
}
