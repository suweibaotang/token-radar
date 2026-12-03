// Token Radar, model radar-2.
//
// Scores every pre-token protocol in the sealed snapshot by an implied value
// derived from the snapshot's own figures: TVL, seven-day growth, how long
// the protocol has run with no token recorded, and how many chains it runs
// on. One function scores every row; there is no list of names anywhere in
// here, so the ranking follows from the numbers alone.
//
//   base                = tvl_usd x base_multiple
//   growth_pct          = clamp(change_7d, growth_floor, growth_cap)
//   growth_multiplier   = 1 + growth_pct / 100 x growth_weight
//   age_days            = as_of - listed_at (unknown when unrecorded)
//   maturity_multiplier = maturity_floor + min(age, maturity_days)
//                         / maturity_days x maturity_range
//   breadth_multiplier  = 1 + breadth_per_chain x min(chains, breadth_max_chains)
//   implied             = max(1, round(base x growth x maturity x breadth))
//
// The multipliers are shown rounded to four decimals, but the implied value
// is computed from the unrounded ones. A protocol whose listing date is not
// recorded shows age_days null and is scored as if it had run
// unknown_age_days.
//
// The board covers the snapshot's whole watchlist, plus every other
// pre-token protocol that passes the watchlist's own eligibility rule (not
// a wrapped, staked or bridged product, no version-marked name, not an
// exchange's product). Live-token protocols are set aside, ranked by
// market cap, and never mixed into the board.

export const MODEL_VERSION = 'radar-2';

const base_multiple = 0.3;
const growth_weight = 0.6;
const growth_floor = -30;
const growth_cap = 60;
const maturity_floor = 0.6;
const maturity_range = 0.4;
const maturity_days = 1095;
const unknown_age_days = 365;
const breadth_per_chain = 0.02;
const breadth_max_chains = 10;
const live_top = 24;

/** One protocol as the snapshot records it. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The sealed snapshot: meta plus every protocol plus the watchlist. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's parameters, as the dashboard's methodology card shows them. */
export interface ModelParams {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
  breadth_per_chain: number;
  breadth_max_chains: number;
}

/** One row's model breakdown: the multiple and the rounded multipliers. */
export interface RowModel {
  base_multiple: number;
  growth_pct: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

/** One ranked board row: the snapshot's own fields plus score and farm plan. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: string;
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: RowModel;
  farm_steps: string[];
}

/** One board row as the dashboard reads it: flat multipliers, no farm plan. */
export interface DataRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  breadth_multiplier: number;
  watchlist: boolean;
}

/** One live-token protocol, set aside from the ranking and ordered by mcap. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, and the meta. */
export interface Radar {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelParams;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: DataRow[];
  live: LiveRow[];
}

/** The model parameters in the dashboard's key order. */
const modelParams: ModelParams = {
  base_multiple,
  growth_weight,
  growth_floor,
  growth_cap,
  maturity_floor,
  maturity_range,
  maturity_days,
  unknown_age_days,
  breadth_per_chain,
  breadth_max_chains,
};

/** Parse the sealed snapshot text into the shape buildRadar reads. */
export function parseSnapshot(text: string): Snapshot {
  const data = JSON.parse(text) as Snapshot;
  if (!Array.isArray(data.protocols) || !Array.isArray(data.watchlist)) {
    throw new Error('token radar: snapshot holds no protocols or watchlist');
  }
  return data;
}

/** Clamp a number into [lo, hi]. */
function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

/** Round a multiplier to four decimals for display. */
function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** Whole days from a UTC date string (YYYY-MM-DD) to the snapshot date. */
function daysBetween(from: string, to: string): number {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.floor(ms / 86_400_000);
}

/** Days the protocol has run, or null when its listing date is unrecorded. */
function shownAge(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  return Math.max(0, daysBetween(listedAt, asOf));
}

/** Days the protocol has run for scoring: the unknown-age stand-in when unrecorded. */
function scoredAge(asOf: string, listedAt: string | null): number {
  if (listedAt === null) return unknown_age_days;
  return Math.max(0, daysBetween(listedAt, asOf));
}

/** A protocol records a token when either token field is present. */
function hasToken(p: SnapshotProtocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}

/** Categories the watchlist rule treats as wrapped, staked or bridged products. */
const excludedCategories = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

/** Exchange names a protocol name must not begin with. */
const exchangeNames = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** A trailing version marker: a space, then V2 / v2 / 2.0 or the like. */
const versionTail = /\s(?:[vV]\d+(?:\.\d+)?|\d+\.\d+)$/;

/** A whole word wrapped, staked or staking, in any case. */
const wrappedWord = /\b(wrapped|staked|staking)\b/i;

/**
 * The watchlist's own eligibility rule, applied to every early row too:
 * pre-token, not a wrapped/staked/bridged product, no version-marked name,
 * and not an exchange's product. Field rules only, no name list.
 */
function isRankable(p: SnapshotProtocol): boolean {
  if (hasToken(p)) return false;
  if (p.category !== null && excludedCategories.has(p.category)) return false;
  if (versionTail.test(p.name)) return false;
  if (wrappedWord.test(p.name)) return false;
  const lower = p.name.toLowerCase();
  for (const exchange of exchangeNames) {
    if (lower.startsWith(exchange.toLowerCase())) return false;
  }
  return true;
}

/** Score one protocol: its implied value and the breakdown behind it. */
function score(p: SnapshotProtocol, asOf: string): {
  implied_value_usd: number;
  model: RowModel;
} {
  const age = scoredAge(asOf, p.listed_at);
  const growthPct = clamp(p.change_7d ?? 0, growth_floor, growth_cap);
  const growthMult = 1 + (growthPct / 100) * growth_weight;
  const maturity = maturity_floor + (Math.min(age, maturity_days) / maturity_days) * maturity_range;
  const breadth = 1 + breadth_per_chain * Math.min(p.chains.length, breadth_max_chains);
  const implied = Math.max(1, Math.round(p.tvl_usd * base_multiple * growthMult * maturity * breadth));
  return {
    implied_value_usd: implied,
    model: {
      base_multiple,
      growth_pct: growthPct,
      growth_multiplier: round4(growthMult),
      maturity_multiplier: round4(maturity),
      breadth_multiplier: round4(breadth),
      age_days: shownAge(asOf, p.listed_at),
    },
  };
}

/** The farm amount for a protocol, tiered by its TVL. */
function farmAmount(tvlUsd: number): number {
  if (tvlUsd >= 5_000_000_000) return 250;
  if (tvlUsd >= 1_000_000_000) return 150;
  if (tvlUsd >= 100_000_000) return 100;
  return 50;
}

/** The gas for the main farm step, by the amount being put to work. */
function farmGas(amount: number): number {
  return amount >= 150 ? 8 : 4;
}

/** How long to hold a position, by how long the protocol has run. */
function holdDays(age: number): number {
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The main farm action for a category, picked by what the category names. */
function farmAction(category: string | null): string {
  const c = (category ?? '').toLowerCase();
  if (c.includes('curator') || c.includes('allocator')) return 'vault';
  if (c.includes('dex') || c.includes('yield') || c.includes('index') || c.includes('leveraged')) return 'pool';
  if (c.includes('cdp') || c.includes('lending') || c.includes('collateral')) return 'supply';
  if (c.includes('rwa')) return 'mint';
  if (c.includes('derivative')) return 'margin';
  if (c.includes('stak')) return 'stake';
  if (c.includes('stablecoin')) return 'stable';
  if (c.includes('prediction')) return 'market';
  if (c.includes('bridge')) return 'bridge';
  if (c.includes('insurance')) return 'cover';
  return 'deposit';
}

/** The sentence for the main farm step, by action, amount, name and chain. */
function mainStep(action: string, amount: number, name: string, chain: string): string {
  const gas = farmGas(amount);
  const cost = `Cost: $${amount} of capital and about $${gas} of gas. Time: 15 minutes to set up.`;
  switch (action) {
    case 'vault':
      return `Deposit $${amount} into a ${name} vault on ${chain} and hold the shares. ${cost}`;
    case 'pool':
      return `Provide $${amount} of liquidity to ${name}'s main pool on ${chain} and leave the position in place. ${cost}`;
    case 'supply':
      return `Supply $${amount} of USDC to ${name} on ${chain} and keep the position open, so the loan book records your address. ${cost}`;
    case 'mint':
      return `Mint $${amount} of the protocol's yield-bearing asset on ${chain} and hold it. ${cost}`;
    case 'margin':
      return `Deposit $${amount} of USDC as margin on ${name} and open one small hedged position. ${cost}`;
    case 'stake':
      return `Stake $${amount} of the chain's staking asset through ${name} and keep the receipt token. ${cost}`;
    case 'stable':
      return `Mint or deposit $${amount} of the stable asset through ${name} on ${chain}. ${cost}`;
    case 'market':
      return `Fund $${amount} on ${name} and take one market position. ${cost}`;
    case 'bridge':
      return `Bridge $${amount} of USDC to ${chain} through ${name}, then put the bridged funds to work inside its app. ${cost}`;
    case 'cover':
      return `Buy $${amount} of cover from ${name} on ${chain} and keep the policy active. ${cost}`;
    default:
      return `Deposit $${amount} of USDC into ${name} on ${chain} and keep the position open. ${cost}`;
  }
}

/**
 * Six farm steps for a protocol, every one derived from the snapshot:
 * a fresh wallet, the category's main action at the TVL tier's amount on
 * its first chain, a weekly repeat, a hold sized by the protocol's age,
 * a check of the official points page before any claim, and a farm log.
 */
function farmSteps(p: SnapshotProtocol, age: number): string[] {
  const amount = farmAmount(p.tvl_usd);
  const hold = holdDays(age);
  return [
    'Open a fresh wallet that holds only the funds you plan to farm, and store its seed phrase offline, never in a screenshot or a chat. Cost: under $3 of gas for the first transaction. Time: 5 minutes.',
    mainStep(farmAction(p.category), amount, p.name, p.chains[0] ?? 'Ethereum'),
    'Do one qualifying action every week, such as a deposit, a borrow, a swap or a vote, so the address stays active across snapshots. Cost: about $2 of gas a week. Time: 10 minutes a week.',
    `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot. Cost: the $${amount} stays in the position. Time: ${hold} days.`,
    "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes; never pay anyone to claim for you. Cost: no fee to check, and never pay to claim. Time: 10 minutes.",
    'Write the wallet, the dates and every transaction in a farm log so you can repeat the position, or unwind it, without guessing. Cost: nothing but the log. Time: 5 minutes.',
  ];
}

/** Compare two board rows: implied value down, slug up. */
function byValue(a: BoardRow, b: BoardRow): number {
  if (a.implied_value_usd !== b.implied_value_usd) return b.implied_value_usd - a.implied_value_usd;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/** Compare two live rows: market cap down, slug up. */
function byMcap(a: LiveRow, b: LiveRow): number {
  if (a.mcap_usd !== b.mcap_usd) return b.mcap_usd - a.mcap_usd;
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/**
 * Build the board and the radar from a parsed snapshot: the watchlist plus
 * every other rankable pre-token protocol, ranked by implied value, with
 * the live-token protocols (no exchanges) set aside by market cap.
 */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: Radar } {
  const onWatchlist = new Set(snapshot.watchlist);
  const board: BoardRow[] = [];
  for (const p of snapshot.protocols) {
    const watchlisted = onWatchlist.has(p.slug);
    if (!watchlisted && !isRankable(p)) continue;
    const scored = score(p, snapshot.as_of);
    board.push({
      rank: 0,
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      mcap_usd: p.mcap_usd,
      listed_at: p.listed_at,
      gecko_id: p.gecko_id,
      symbol: p.symbol,
      token_status: hasToken(p) ? 'live' : 'pre-token',
      watchlist: watchlisted,
      age_days: scored.model.age_days,
      implied_value_usd: scored.implied_value_usd,
      model: scored.model,
      farm_steps: farmSteps(p, scoredAge(snapshot.as_of, p.listed_at)),
    });
  }
  board.sort(byValue);
  board.forEach((row, i) => {
    row.rank = i + 1;
  });

  const rows: DataRow[] = board.map((row) => ({
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    breadth_multiplier: row.model.breadth_multiplier,
    watchlist: row.watchlist,
  }));

  const live: LiveRow[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.category === 'CEX') continue;
    live.push({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    });
  }
  live.sort(byMcap);
  const liveTop = live.slice(0, live_top);

  const radar: Radar = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model: modelParams,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.length - snapshot.watchlist.length,
    live_size: liveTop.length,
    rows,
    live: liveTop,
  };
  return { board, radar };
}

/** The dashboard's data file: the radar as a window assignment. */
export function dataScript(radar: Radar): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}

/**
 * The gate's own shape checks, run before anything is written: the board
 * must hold 100 to 4,000 rows of snapshot protocols, ranks exactly 1..N,
 * implied value never rising with rank and never all equal, every watchlist
 * slug covered, and farm steps 3 to 12 per row of 20 to 600 characters.
 * Returns the first problem found, or null when the board is clean.
 */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) {
    return `board holds ${board.length} rows, outside 100 to 4000`;
  }
  const slugs = new Set(snapshot.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  for (const row of board) {
    if (!slugs.has(row.slug)) return `row names ${row.slug}, not in the snapshot`;
    if (seen.has(row.slug)) return `row repeats ${row.slug}`;
    seen.add(row.slug);
    if (row.name.trim().length === 0) return `row ${row.slug} has an empty name`;
    if (!Number.isInteger(row.rank) || row.rank < 1) return `row ${row.slug} has a bad rank`;
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd < 1 || row.implied_value_usd > 1e14) {
      return `row ${row.slug} has a bad implied value`;
    }
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) {
      return `row ${row.slug} holds ${row.farm_steps.length} farm steps, outside 3 to 12`;
    }
    for (const step of row.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `row ${row.slug} holds a farm step of ${len} characters, outside 20 to 600`;
    }
  }
  const ranks = board.map((row) => row.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) {
    if (ranks[i] !== i + 1) return `ranks are not exactly 1 to ${board.length}`;
  }
  const values = board.map((row) => row.implied_value_usd);
  for (let i = 1; i < values.length; i++) {
    if (values[i]! > values[i - 1]!) return `implied value rises from rank ${i} to rank ${i + 1}`;
  }
  if (values.length >= 2 && values[0] === values[values.length - 1]) {
    return 'every implied value is the same, so the board ranks nothing';
  }
  const have = new Set(board.map((row) => row.slug));
  const missing = snapshot.watchlist.filter((slug) => !have.has(slug));
  if (missing.length > 0) return `watchlist slugs missing from the board: ${missing.join(', ')}`;
  return null;
}
