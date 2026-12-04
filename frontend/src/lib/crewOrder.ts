/**
 * Crew order shared with the backend (backend/services/crewOrder.js):
 * Carpenters, Painters, Stagehands, Riggers, other trades, then office roles.
 * Within a trade: HOD, Supervisor, Chargehand, then by surname.
 */

type CrewLike = {
  crew_member_id?: string;
  crew_trade?: string | null;
  crew_rank?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  crew_number?: string | null;
};

const MAIN_TRADES: Record<string, number> = {
  carpenters: 0, carpenter: 0,
  'scenic painters': 1, painters: 1, painter: 1,
  stagehands: 2, stagehand: 2,
  riggers: 3, rigger: 3,
};
const OTHER_TRADES = new Set([
  'machinists', 'plasterers', 'sculptors', 'metal workers',
  'plasterers lab', 'painters lab', 'sculptors lab', 'metal workers lab',
]);
const RANKS: Record<string, number> = { hod: 0, supervisor: 1, chargehand: 2 };

const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
const tradeGroup = (t: unknown) => {
  const k = norm(t);
  if (k in MAIN_TRADES) return MAIN_TRADES[k];
  return OTHER_TRADES.has(k) ? 4 : 5;
};
const rankGroup = (r: unknown) => RANKS[norm(r)] ?? 3;

export const compareCrew = (a: CrewLike, b: CrewLike) =>
  tradeGroup(a.crew_trade) - tradeGroup(b.crew_trade) ||
  norm(a.crew_trade).localeCompare(norm(b.crew_trade)) ||
  rankGroup(a.crew_rank) - rankGroup(b.crew_rank) ||
  norm(a.last_name).localeCompare(norm(b.last_name)) ||
  norm(a.first_name).localeCompare(norm(b.first_name)) ||
  String(a.crew_number ?? '').localeCompare(String(b.crew_number ?? ''));

// Short labels as used in the weekly "crew to pay" email; anything else is upper-cased.
const SHORT_LABELS: Record<string, string> = {
  carpenters: 'CARP', 'scenic painters': 'PAINT', painters: 'PAINT', stagehands: 'STAGS', riggers: 'RIGGERS',
  'construction accountant': 'ACC', 'construction coordinator': 'COORD',
};

export type CrewSplitGroup = { label: string; names: string[] };

/** "P STEWART" style names grouped by trade, one entry per crew member, in crew order. */
export function buildCrewSplit(sheets: CrewLike[]): { total: number; groups: CrewSplitGroup[] } {
  const seen = new Set<string>();
  const crew = [...sheets].sort(compareCrew).filter(s => {
    const key = s.crew_member_id || `${s.first_name}|${s.last_name}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const groups: CrewSplitGroup[] = [];
  for (const s of crew) {
    const trade = norm(s.crew_trade);
    const label = SHORT_LABELS[trade] ?? (String(s.crew_trade ?? '').trim().toUpperCase() || 'OTHER');
    const name = `${(s.first_name ?? '').trim().charAt(0)} ${(s.last_name ?? '').trim()}`.trim().toUpperCase();
    const last = groups[groups.length - 1];
    if (last && last.label === label) last.names.push(name);
    else groups.push({ label, names: [name] });
  }
  return { total: crew.length, groups };
}

/** Plain-text version for pasting into an email. */
export function crewSplitText(split: { total: number; groups: CrewSplitGroup[] }, weekEnding: string) {
  const lines = split.groups.map(g => `${g.names.length} ${g.label} – ${g.names.join(', ')}`);
  return [`CREW TO PAY W/E ${weekEnding} - TOTAL TO PAY ${split.total}`, '', ...lines].join('\n');
}
