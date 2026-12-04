/**
 * One crew order used wherever the accountant cross-checks a week's pay:
 * the verification pack (XLSX + PDF), the pay run screens and the pay run CSV.
 *
 * Matches the combined timesheet layout: Carpenters, Painters, Stagehands,
 * Riggers, then other trades, then office / non-BECTU roles. Within a trade:
 * HOD, Supervisor, Chargehand, then everyone else by surname.
 */

const MAIN_TRADES = {
  carpenters: 0, carpenter: 0,
  'scenic painters': 1, painters: 1, painter: 1,
  stagehands: 2, stagehand: 2,
  riggers: 3, rigger: 3,
};
const OTHER_TRADES = new Set([
  'machinists', 'plasterers', 'sculptors', 'metal workers',
  'plasterers lab', 'painters lab', 'sculptors lab', 'metal workers lab',
]);
const RANKS = { hod: 0, supervisor: 1, chargehand: 2 };

const norm = v => String(v ?? '').trim().toLowerCase();

const tradeGroup = trade => {
  const t = norm(trade);
  if (t in MAIN_TRADES) return MAIN_TRADES[t];
  return OTHER_TRADES.has(t) ? 4 : 5; // 5 = office / non-BECTU roles, always last
};

const rankGroup = rank => RANKS[norm(rank)] ?? 3;

const compareCrew = (a, b) =>
  tradeGroup(a.crew_trade) - tradeGroup(b.crew_trade) ||
  norm(a.crew_trade).localeCompare(norm(b.crew_trade)) ||
  rankGroup(a.crew_rank) - rankGroup(b.crew_rank) ||
  norm(a.last_name).localeCompare(norm(b.last_name)) ||
  norm(a.first_name).localeCompare(norm(b.first_name)) ||
  String(a.crew_number ?? '').localeCompare(String(b.crew_number ?? ''));

const sortCrew = rows => [...rows].sort(compareCrew);

module.exports = { compareCrew, sortCrew, tradeGroup, rankGroup };
