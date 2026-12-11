// Token Launch Radar model.
//
// One sealed DefiLlama snapshot in, one ranked board out. The board ranks every protocol that
// (a) records no token (no market cap, no CoinGecko id, no symbol), and (b) is not a wrapped,
// staked, bridged or exchange product of a token that already trades, and (c) is not a versioned
// pool of another protocol. The snapshot's watchlist is a floor: every watchlist slug is ranked,
// and the smaller pre-token protocols below the floor are ranked beside them, because finding
// them early is the radar's whole job. Protocols that already record a token are never ranked;
// they are the calibration set.
//
// Implied value is probability-weighted, and every factor comes from the snapshot itself:
//
//   peer multiple   median market-cap / TVL of live-token protocols in the same category,
//                   winsorised to [0.02, 1.5] and shrunk toward the global median on the log
//                   scale (ten phantom peers), clamped to [0.04, 0.90]. A flat multiple would
//                   pretend a lending market and a derivatives venue launch at the same
//                   valuation; the snapshot's own live protocols say otherwise. Each row also
//                   carries a sensitivity band and an evidence-confidence score, so a thin
//                   category is visible instead of silently trusted.
//   gross value     TVL x peer multiple x momentum x maturity x chain breadth
//   momentum        1 + clamp(change_7d, -40, 60) / 100 x 0.35   (unreported: 0.98)
//   maturity        0.70 + 0.30 x (1 - exp(-age_days / 540))      (age unknown: 0.82)
//   chain breadth   1 + min(chains - 1, 6) x 0.015
//   launch odds     how likely a launch is at all: the category's own token propensity
//                   (share of its protocols that record a token, shrunk), adjusted for
//                   protocol age (a sweet spot, neither brand new nor long past launching)
//                   and size (at or above the watchlist floor launches more readily).
//   implied value   gross value x launch odds, rounded to whole dollars, at least $1.
//
// Ranking by the probability-weighted figure is the farming question: a $2B risk curator that
// will probably never issue a token is worth less of a farmer's week than a $250M venue in a
// category where most peers already launched. The gross figure is carried on every row too,
// so a reader who disagrees with the odds can re-rank by it in the dashboard.
//
// Readiness (0-100) is the farm-priority score: launch odds, size, momentum and age combined.
// It never changes the rank; it tells a reader where a small account's effort goes first.
//
// No protocol name is special-cased anywhere below. The same functions score every row, so a
// future snapshot with different names, categories and figures produces a fresh board.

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

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-3-evidence-weighted';

export interface CategoryStat {
  category: string;
  protocols: number;
  with_token: number;
  propensity: number;
  live_peers: number;
  peer_multiple: number;
  raw_peer_median: number | null;
  peer_multiple_low: number;
  peer_multiple_high: number;
}

export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  tier: 'watchlist' | 'early';
  implied_value_usd: number;
  gross_value_usd: number;
  launch_odds: number;
  readiness: number;
  capital_usd: number;
  effort: 'low' | 'medium' | 'high';
  confidence: number;
  confidence_label: 'high' | 'medium' | 'low';
  implied_low_usd: number;
  implied_high_usd: number;
  signal: string;
  plan: {
    hold_days: number;
    actions: number;
    active_minutes: number;
    estimated_gas_usd: number;
    review_trigger: string;
  };
  model: {
    peer_multiple: number;
    peer_multiple_low: number;
    peer_multiple_high: number;
    raw_peer_median: number | null;
    peer_count: number;
    category_propensity: number;
    momentum_multiplier: number;
    maturity_multiplier: number;
    breadth_multiplier: number;
  };
  farm_steps: string[];
}

export interface Funnel {
  scanned: number;
  live_token: number;
  excluded_product: number;
  ranked: number;
  watchlist: number;
  early: number;
  total_implied_usd: number;
  median_implied_usd: number;
  calibration_peers: number;
  top10_implied_usd: number;
}

export interface LivePeer {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  multiple: number;
  change_7d: number | null;
}

export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  global_peer_multiple: number;
  funnel: Funnel;
  categories: CategoryStat[];
  live_peers: LivePeer[];
  rows: BoardRow[];
}

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const PRODUCT_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
const PRODUCT_CATEGORIES = new Set([
  'Bridge',
  'Canonical Bridge',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaked BTC',
  'CEX',
]);

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** Records no token at all in the snapshot. */
export function recordsNoToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** A wrapped, staked, bridged or exchange product, or a versioned pool: not a future launch. */
export function isProductOfLiveToken(p: SnapshotProtocol): boolean {
  if (p.category !== null && PRODUCT_CATEGORIES.has(p.category)) return true;
  if (VERSIONED.test(p.name)) return true;
  if (PRODUCT_WORD.test(p.name)) return true;
  if (EXCHANGE_PREFIX.test(p.name)) return true;
  return false;
}

export function isRankable(p: SnapshotProtocol): boolean {
  return recordsNoToken(p) && !isProductOfLiveToken(p);
}

/** Category calibration from the snapshot's live-token protocols. */
export function categoryStats(snapshot: Snapshot): { stats: Map<string, CategoryStat>; globalMultiple: number } {
  const liveRatios: number[] = [];
  const byCategory = new Map<string, { total: number; withToken: number; ratios: number[] }>();
  for (const p of snapshot.protocols) {
    const category = p.category ?? 'Uncategorised';
    let bucket = byCategory.get(category);
    if (bucket === undefined) {
      bucket = { total: 0, withToken: 0, ratios: [] };
      byCategory.set(category, bucket);
    }
    bucket.total += 1;
    if (!recordsNoToken(p)) bucket.withToken += 1;
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !isProductOfLiveToken(p)) {
      // Market-cap/TVL is multiplicative and heavily right-skewed. Winsorise the tails before
      // any median is taken so a tiny-TVL token cannot price an entire category.
      const ratio = clamp(p.mcap_usd / p.tvl_usd, 0.02, 1.5);
      bucket.ratios.push(ratio);
      liveRatios.push(ratio);
    }
  }
  const globalMultiple = clamp(median(liveRatios) || 0.25, 0.04, 1.1);
  const stats = new Map<string, CategoryStat>();
  for (const [category, bucket] of byCategory) {
    const peers = bucket.ratios.length;
    const rawMedian = peers === 0 ? null : median(bucket.ratios);
    // Empirical-Bayes shrinkage on the log scale: ten phantom peers at the global median.
    // Log space is the honest geometry for a multiple — a 4x outlier and a 0.25x outlier are
    // equally far from the centre — and a one-peer category stays close to the global figure
    // instead of inheriting that peer's valuation.
    const shrunk = rawMedian === null
      ? globalMultiple
      : Math.exp((peers * Math.log(rawMedian) + 10 * Math.log(globalMultiple)) / (peers + 10));
    const peerMultiple = clamp(shrunk, 0.04, 0.9);
    // A deliberately plain uncertainty band: thin categories and dispersed peer ratios widen
    // it. It is a sensitivity range for the reader, not a statistical confidence interval.
    const logSpread = peers < 2
      ? 0.85
      : Math.sqrt(bucket.ratios.reduce((sum, r) => sum + (Math.log(r) - Math.log(rawMedian!)) ** 2, 0) / peers);
    const halfWidth = clamp(0.2 + logSpread / Math.sqrt(peers + 3), 0.28, 0.6);
    stats.set(category, {
      category,
      protocols: bucket.total,
      with_token: bucket.withToken,
      propensity: round4((bucket.withToken + 2) / (bucket.total + 4)),
      live_peers: peers,
      peer_multiple: round4(peerMultiple),
      raw_peer_median: rawMedian === null ? null : round4(rawMedian),
      peer_multiple_low: round4(clamp(peerMultiple * Math.exp(-halfWidth), 0.02, 1.2)),
      peer_multiple_high: round4(clamp(peerMultiple * Math.exp(halfWidth), 0.03, 1.5)),
    });
  }
  return { stats, globalMultiple: round4(globalMultiple) };
}

function momentumMultiplier(change7d: number | null): number {
  if (change7d === null || !Number.isFinite(change7d)) return 0.98;
  return 1 + (clamp(change7d, -40, 60) / 100) * 0.35;
}

function maturityMultiplier(age: number | null): number {
  if (age === null) return 0.82;
  return 0.7 + 0.3 * (1 - Math.exp(-age / 540));
}

function breadthMultiplier(chains: string[]): number {
  return 1 + Math.min(Math.max(chains.length - 1, 0), 6) * 0.015;
}

/**
 * Launch odds in [0.08, 0.85]: category propensity is the base rate, age bends it toward a
 * sweet spot (too new to have a points programme worth farming, or old enough that a launch
 * would probably have happened already), and watchlist-scale TVL lifts it.
 */
export function launchOdds(p: SnapshotProtocol, stat: CategoryStat, age: number | null, floorUsd: number): number {
  let odds = 0.15 + 0.65 * stat.propensity;
  if (age === null) odds *= 0.9;
  else if (age < 90) odds *= 0.75;
  else if (age < 180) odds *= 0.92;
  else if (age <= 900) odds *= 1.08;
  else if (age <= 1500) odds *= 0.95;
  else odds *= 0.82;
  if (p.tvl_usd >= floorUsd) odds *= 1.1;
  else if (p.tvl_usd < 10_000_000) odds *= 0.9;
  return round4(clamp(odds, 0.08, 0.85));
}

/** Farm-priority score, 0-100. Deliberately separate from rank. */
export function readinessScore(p: SnapshotProtocol, odds: number, age: number | null): number {
  const size = clamp((Math.log10(Math.max(p.tvl_usd, 1)) - 6.7) / 2.8, 0, 1);
  const momentum = p.change_7d === null ? 0.45 : clamp(0.5 + p.change_7d / 60, 0, 1);
  const ageFit = age === null ? 0.5 : age < 90 ? 0.35 : age <= 900 ? 1 : age <= 1500 ? 0.7 : 0.45;
  return Math.round(100 * clamp(0.38 * odds + 0.27 * size + 0.18 * momentum + 0.17 * ageFit, 0, 1));
}

function capitalFor(p: SnapshotProtocol, odds: number): number {
  if (p.tvl_usd >= 1_000_000_000) return odds >= 0.4 ? 500 : 250;
  if (p.tvl_usd >= 250_000_000) return 250;
  if (p.tvl_usd >= 50_000_000) return 150;
  if (p.tvl_usd >= 15_000_000) return 100;
  return 50;
}

function effortFor(category: string | null): 'low' | 'medium' | 'high' {
  const c = (category ?? '').toLowerCase();
  if (/derivative|perpetual|option|prediction|basis/.test(c)) return 'high';
  if (/dex|yield|farm|liquidity|leveraged/.test(c)) return 'medium';
  return 'low';
}

/** Prefer a cheap chain the protocol already counts TVL on; Ethereum gas eats small farms. */
const CHEAP_CHAINS = ['Base', 'Arbitrum', 'Optimism', 'Solana', 'Polygon', 'Avalanche', 'BNB Chain', 'Binance', 'Tron', 'Sui', 'Aptos', 'Monad', 'Plume Mainnet', 'Ink'];
export function farmChain(p: SnapshotProtocol): string {
  for (const chain of CHEAP_CHAINS) if (p.chains.includes(chain)) return chain;
  return p.chains[0] ?? 'its main chain';
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (/risk curator|allocator|curator/.test(c))
    return `Deposit $${capital} into a ${name} curated vault on ${chain}, choosing the vault with the longest track record rather than the highest headline yield, and keep the vault shares in the same wallet.`;
  if (/lending|collateral/.test(c))
    return `Supply $${capital} of USDC to ${name} on ${chain}, then borrow a small amount against it and repay within the week, so the wallet shows both sides of the market without leverage risk.`;
  if (/cdp|stablecoin|anchor|decentralized btc|dual-token/.test(c))
    return `Mint or buy $${capital} of ${name}'s stable asset on ${chain} and put it to work in the protocol's own savings or liquidity module instead of leaving it idle in the wallet.`;
  if (/dex|liquidity manager|farm/.test(c))
    return `Add $${capital} of liquidity to ${name}'s deepest stablecoin pool on ${chain} (stable pairs avoid impermanent loss), and make two or three ordinary swaps through the same wallet each month.`;
  if (/derivative|perpetual|option|basis/.test(c))
    return `Deposit $${capital} of margin on ${name} and trade small, hedged positions only: open and close a modest long and short each week, keeping total fees under 1% of capital so volume, not losses, is what accumulates.`;
  if (/yield aggregator|yield|leveraged/.test(c))
    return `Deposit $${capital} into ${name}'s largest stablecoin strategy on ${chain} and let it compound; check the strategy's underlying venues weekly and exit if any of them is exploited or depegs.`;
  if (/rwa/.test(c))
    return `Buy $${capital} of ${name}'s tokenised yield asset on ${chain} if your jurisdiction allows it (complete any KYC the issuer requires), and hold it through at least two distribution dates.`;
  if (/prediction/.test(c))
    return `Fund ${name} with $${capital} and place small positions in liquid markets you understand; size each bet so a total loss on one market costs under 5% of the farm capital.`;
  if (/insurance/.test(c))
    return `Buy $${capital} of cover through ${name} on ${chain} for a position you actually hold, and renew it once, so the wallet shows a real customer rather than a one-off test purchase.`;
  if (/payments|chain/.test(c))
    return `Move $${capital} onto ${chain} and use ${name} for ordinary transfers and payments each week, keeping a balance in the wallet between uses rather than sweeping it out.`;
  if (/restaking|staking pool/.test(c))
    return `Stake $${capital} of the staking asset through ${name} on ${chain}, keep the receipt token, and delegate or vote if the protocol offers a choice of operators.`;
  if (/privacy/.test(c))
    return `Deposit $${capital} into ${name} on ${chain} and make a few ordinary shielded transfers; use only funds you can document, and keep records for tax and compliance.`;
  if (/index/.test(c))
    return `Buy $${capital} of ${name}'s index token on ${chain} and hold it through a rebalance, adding a small top-up once a month.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} through its own app, use its main feature once a week, and keep the position in the same wallet.`;
}

function cadenceFor(age: number | null, odds: number): { holdDays: number; cadence: string } {
  if (age !== null && age < 180) return { holdDays: 90, cadence: 'one qualifying action every week' };
  if (odds >= 0.5) return { holdDays: 60, cadence: 'one qualifying action every week' };
  return { holdDays: 45, cadence: 'one qualifying action every two weeks' };
}


/** Evidence quality, kept apart from value: peer depth and missing fields, never name-based. */
export function confidenceScore(p: SnapshotProtocol, stat: CategoryStat, age: number | null): number {
  const peerDepth = clamp(stat.live_peers / 16, 0, 1);
  const categoryDepth = clamp(stat.protocols / 60, 0, 1);
  const completeness = (age === null ? 0 : 0.55) + (p.change_7d === null ? 0 : 0.45);
  return Math.round(92 * clamp(0.48 * peerDepth + 0.24 * categoryDepth + 0.28 * completeness, 0, 1));
}

function signalFor(p: SnapshotProtocol, odds: number, age: number | null, confidence: number): string {
  if (odds >= 0.65 && p.change_7d !== null && p.change_7d > 5) return 'High odds + momentum';
  if (odds >= 0.65) return 'High launch odds';
  if (p.tvl_usd >= 500_000_000 && odds < 0.4) return 'Scale, lower odds';
  if (age !== null && age < 180 && p.tvl_usd >= 50_000_000) return 'Young and already scaled';
  if (p.change_7d !== null && p.change_7d > 15) return 'Momentum breakout';
  if (confidence < 35) return 'Thin calibration';
  if (p.chains.length >= 8) return 'Broad chain footprint';
  return 'Steady pre-token base';
}

function planEconomics(p: SnapshotProtocol, age: number | null, odds: number) {
  const chain = farmChain(p);
  const { holdDays, cadence } = cadenceFor(age, odds);
  const weekly = cadence.includes('every week');
  const actions = 2 + Math.ceil(holdDays / (weekly ? 7 : 14)) + Math.ceil(holdDays / 30);
  const gasEach = chain === 'Ethereum' ? 10 : chain === 'Bitcoin' ? 4 : 0.6;
  return {
    hold_days: holdDays,
    actions,
    active_minutes: 25 + actions * 10,
    estimated_gas_usd: Math.round(actions * gasEach * 10) / 10,
    review_trigger: p.change_7d !== null && p.change_7d < -10
      ? 'Re-underwrite immediately if TVL falls another 15% or withdrawals slow.'
      : 'Re-underwrite if TVL falls 25% from the snapshot, a venue is exploited, or rewards terms change.',
  };
}

/**
 * A concrete farm plan derived from the protocol's own record: category action, cheapest
 * usable chain, capital tier, cadence, holding window, safety checks and claim hygiene.
 * One wallet, honestly used: no multi-account or sybil advice anywhere in the plan.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null, odds: number, capital: number): string[] {
  const chain = farmChain(p);
  const { holdDays, cadence } = cadenceFor(age, odds);
  const gas = chain === 'Ethereum' ? 'about $6-15 of gas per transaction' : 'under $1 of gas per transaction';
  const steps = [
    `Start with one fresh wallet holding only the $${capital} farm capital plus gas money, back up its seed phrase offline, and verify every contract address against ${p.name}'s own site or docs before signing anything. Cost: ${gas}. Time: 10 minutes.`,
    `${coreAction(p, capital, chain)} Cost: $${capital} of capital plus ${gas}. Time: 15 minutes to set up.`,
    `Use the snapshot as your baseline, not a promise: ${p.name} records $${Math.round(p.tvl_usd / 1_000_000)}M TVL${p.change_7d === null ? ' with no reported 7-day change' : ` and ${p.change_7d >= 0 ? '+' : ''}${p.change_7d.toFixed(1)}% TVL change over 7 days`}${age === null ? '' : ` after ${age} days tracked`}. Screenshot or log that baseline so later points, TVL moves and claim terms can be judged against evidence. Cost: nothing. Time: 5 minutes.`,
    `Keep a rhythm of ${cadence} (a deposit top-up, swap, borrow-and-repay, vote or trade, whichever the protocol counts) from the same wallet, and join its official community channels under the same identity if it runs quests or a points programme. Cost: ${gas} each time. Time: 10 minutes per action.`,
    `Hold the position for at least ${holdDays} days so the wallet appears in more than one snapshot window, and do not split the activity across extra wallets: one honestly used account is what survives sybil filters. Cost: the $${capital} stays deployed. Time: ${holdDays} days.`,
    `Once a month, review the position against the baseline: check TVL trend, any points or rewards page it publishes, withdrawal liquidity, and token approvals, revoking allowances you no longer need. Exit or halve the position if TVL falls 25%, withdrawals slow, or the underlying venue is exploited. Cost: ${gas} if you revoke. Time: 15 minutes a month.`,
    `If a token or claim is announced, claim only from links the protocol itself publishes, never from direct messages or search ads, and expect a claim window rather than a single day. Cost: no fee to check; never pay to claim. Time: 10 minutes.`,
    `Keep a farm log (wallet, dates, amounts, transaction hashes) so the position can be repeated, unwound, or reported for tax; when you exit, withdraw to the same wallet and record the final balance. Cost: nothing but the log. Time: 5 minutes per entry.`,
  ];
  return steps.map((s) => (s.length > 600 ? `${s.slice(0, 596)}...` : s));
}

export function buildRadar(snapshot: Snapshot): RadarData {
  const { stats, globalMultiple } = categoryStats(snapshot);
  const watchlist = new Set(snapshot.watchlist);
  const ranked = snapshot.protocols.filter(isRankable);
  // The watchlist is the floor: if a future snapshot's watchlist ever names a protocol the
  // product filter would drop, coverage wins and the row is ranked anyway.
  const rankedSlugs = new Set(ranked.map((p) => p.slug));
  for (const p of snapshot.protocols) {
    if (watchlist.has(p.slug) && !rankedSlugs.has(p.slug)) ranked.push(p);
  }

  const scored = ranked.map((p) => {
    const stat = stats.get(p.category ?? 'Uncategorised')!;
    const age = ageDays(snapshot.as_of, p.listed_at);
    const momentum = momentumMultiplier(p.change_7d);
    const maturity = maturityMultiplier(age);
    const breadth = breadthMultiplier(p.chains);
    const gross = p.tvl_usd * stat.peer_multiple * momentum * maturity * breadth;
    const odds = launchOdds(p, stat, age, snapshot.floor_usd);
    const implied = Math.max(1, Math.round(gross * odds));
    const capital = capitalFor(p, odds);
    const confidence = confidenceScore(p, stat, age);
    const base = p.tvl_usd * momentum * maturity * breadth;
    // Sensitivity moves both uncertain inputs at once: peer multiple across its category
    // band and launch odds by a fixed ±8 points. The rank uses the base case only.
    const impliedLow = Math.max(1, Math.round(base * stat.peer_multiple_low * clamp(odds - 0.08, 0.03, 0.95)));
    const impliedHigh = Math.max(implied, Math.round(base * stat.peer_multiple_high * clamp(odds + 0.08, 0.03, 0.95)));
    return { p, stat, age, momentum, maturity, breadth, gross, odds, implied, impliedLow, impliedHigh, capital, confidence };
  });
  scored.sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || (a.p.slug < b.p.slug ? -1 : 1));

  const rows: BoardRow[] = scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    listed_at: s.p.listed_at,
    age_days: s.age,
    tier: watchlist.has(s.p.slug) ? 'watchlist' : 'early',
    implied_value_usd: s.implied,
    gross_value_usd: Math.max(1, Math.round(s.gross)),
    launch_odds: s.odds,
    readiness: readinessScore(s.p, s.odds, s.age),
    capital_usd: s.capital,
    effort: effortFor(s.p.category),
    confidence: s.confidence,
    confidence_label: s.confidence >= 65 ? 'high' : s.confidence >= 40 ? 'medium' : 'low',
    implied_low_usd: Math.min(s.implied, s.impliedLow),
    implied_high_usd: s.impliedHigh,
    signal: signalFor(s.p, s.odds, s.age, s.confidence),
    plan: planEconomics(s.p, s.age, s.odds),
    model: {
      peer_multiple: s.stat.peer_multiple,
      peer_multiple_low: s.stat.peer_multiple_low,
      peer_multiple_high: s.stat.peer_multiple_high,
      raw_peer_median: s.stat.raw_peer_median,
      peer_count: s.stat.live_peers,
      category_propensity: s.stat.propensity,
      momentum_multiplier: round4(s.momentum),
      maturity_multiplier: round4(s.maturity),
      breadth_multiplier: round4(s.breadth),
    },
    farm_steps: farmSteps(s.p, s.age, s.odds, s.capital),
  }));

  const liveToken = snapshot.protocols.filter((p) => !recordsNoToken(p)).length;
  const impliedValues = rows.map((r) => r.implied_value_usd);
  const categories = [...stats.values()]
    .filter((s) => rows.some((r) => (r.category ?? 'Uncategorised') === s.category))
    .sort((a, b) => b.protocols - a.protocols);
  // The live-token calibration set, shown separately and never ranked: the largest usable
  // peers (recorded market cap, not a wrapped/staked/bridged product) with the exact
  // market-cap/TVL multiple each contributes before winsorisation and shrinkage.
  const livePeers: LivePeer[] = snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !isProductOfLiveToken(p))
    .sort((a, b) => b.mcap_usd! - a.mcap_usd! || (a.slug < b.slug ? -1 : 1))
    .slice(0, 24)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd!,
      multiple: round4(p.mcap_usd! / p.tvl_usd),
      change_7d: p.change_7d,
    }));
  const calibrationPeers = snapshot.protocols.filter(
    (p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0 && !isProductOfLiveToken(p),
  ).length;
  return {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    global_peer_multiple: globalMultiple,
    funnel: {
      scanned: snapshot.protocols.length,
      live_token: liveToken,
      excluded_product: snapshot.protocols.length - liveToken - rows.length,
      ranked: rows.length,
      watchlist: rows.filter((r) => r.tier === 'watchlist').length,
      early: rows.filter((r) => r.tier === 'early').length,
      total_implied_usd: impliedValues.reduce((a, b) => a + b, 0),
      median_implied_usd: Math.round(median(impliedValues)),
      calibration_peers: calibrationPeers,
      top10_implied_usd: impliedValues.slice(0, 10).reduce((a, b) => a + b, 0),
    },
    categories,
    live_peers: livePeers,
    rows,
  };
}

/** Why a board would be refused, or null. Checked before anything is written. */
export function boardIssue(radar: RadarData, snapshot: Snapshot): string | null {
  const rows = radar.rows;
  if (rows.length < 100 || rows.length > 4000) return `board has ${rows.length} rows`;
  const slugs = new Set(rows.map((r) => r.slug));
  if (slugs.size !== rows.length) return 'board has a duplicate slug';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of rows) if (!known.has(r.slug)) return `board slug ${r.slug} is not in the snapshot`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `board misses watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (r.rank !== i + 1) return `rank ${i + 1} is ${r.rank}`;
    if (i > 0 && r.implied_value_usd > rows[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i}`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const step of r.farm_steps) {
      const len = step.trim().length;
      if (len < 20 || len > 600) return `${r.slug} has a farm step of ${len} characters`;
    }
  }
  if (rows[0]!.implied_value_usd === rows[rows.length - 1]!.implied_value_usd) return 'all rows share one implied value';
  return null;
}

export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
