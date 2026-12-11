'use strict';
/* Token Launch Radar dashboard: renders window.RADAR (written by main.ts into ../data.js).
   Static and offline: no fetch, no external assets, filters and detail views are local.
   Deep links: #detail=<slug>, #category=<name>, #chain=<name>, #tier=watchlist|early, #q=<text>. */

const RADAR = window.RADAR;
const $ = (id) => document.getElementById(id);
const rows = RADAR.rows;
const maxImplied = rows.length ? rows[0].implied_value_usd : 1;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function money(n) {
  if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return '$' + (n / 1e6).toFixed(n >= 1e8 ? 0 : 1) + 'M';
  if (n >= 1e3) return '$' + (n / 1e3).toFixed(0) + 'K';
  return '$' + Math.round(n);
}
const fullMoney = (n) => '$' + Math.round(n).toLocaleString('en-US');
const pct = (n) => (n === null || n === undefined ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%');
const cleanSource = (s) => String(s || '').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim();

/* ---------- header, stats, start-here ---------- */
$('snapshot-meta').textContent =
  'Snapshot as of ' + RADAR.as_of + ' · ' + cleanSource(RADAR.source) +
  ' · watchlist floor ' + money(RADAR.floor_usd) + ' TVL · model ' + RADAR.model_version;
$('footer-meta').textContent =
  'Computed from the sealed snapshot dated ' + RADAR.as_of + ' (' + cleanSource(RADAR.source) + '). ' +
  'Implied values are this model’s claim, not a forecast.';

const f = RADAR.funnel;
$('funnel-total').textContent = f.scanned.toLocaleString('en-US') + ' scanned';
const funnelRows = [
  [f.live_token, 'record a token · separated', 'live'],
  [f.excluded_product, 'wrapped / staked / bridged · set aside', 'excluded'],
  [f.ranked, 'pre-token protocols ranked', 'ranked'],
  [f.watchlist, 'watchlist covered · ' + f.early + ' earlier finds', 'watch'],
];
$('funnel').innerHTML = funnelRows.map(([n, label, cls]) =>
  '<div class="funnel-row ' + cls + '"><b>' + n.toLocaleString('en-US') + '</b><span>' + esc(label) + '</span>' +
  '<i style="width:' + Math.max(4, Math.round(100 * n / f.scanned)) + '%"></i></div>').join('');
$('hero-proof').innerHTML =
  '<span><b>' + f.watchlist + '/' + f.watchlist + '</b> watchlist covered</span>' +
  '<span><b>' + f.calibration_peers + '</b> live valuation peers</span>' +
  '<span><b>' + money(f.top10_implied_usd) + '</b> top-10 implied value</span>' +
  '<span><b>0</b> live tokens ranked</span>' +
  '<span><b>' + money(f.total_implied_usd) + '</b> total implied</span>';
const startHere = [...rows].sort((a, b) => b.readiness - a.readiness || a.rank - b.rank).slice(0, 5);
$('start-here').innerHTML = startHere.map((r) =>
  '<button type="button" class="card" data-slug="' + esc(r.slug) + '">' +
  '<span class="rank">#' + r.rank + ' · readiness ' + r.readiness + '</span>' +
  '<h3>' + esc(r.name) + '</h3>' +
  '<p class="big">' + money(r.implied_value_usd) + ' implied</p>' +
  '<p>' + esc(r.category || 'Uncategorised') + ' · ' + money(r.tvl_usd) + ' TVL · ' + pct(r.change_7d) + ' in 7d</p>' +
  '<p class="signal">' + esc(r.signal) + ' · conf. ' + r.confidence + '</p>' +
  '<p>' + money(r.implied_low_usd) + '–' + money(r.implied_high_usd) + ' · odds ' + Math.round(r.launch_odds * 100) + '% · farm $' + r.capital_usd + '+' + r.plan.estimated_gas_usd + ' gas/' + r.plan.hold_days + 'd</p>' +
  '</button>').join('');

/* ---------- category calibration ---------- */
$('calibration-note').textContent =
  'Peer multiples are medians of live-token protocols in each category, shrunk toward the global ×' +
  RADAR.global_peer_multiple.toFixed(2) + ' when a category has few live peers. Token propensity is the ' +
  'share of the category that already records a token — the launch-odds base rate.';
$('categories').innerHTML = RADAR.categories.map((c) =>
  '<tr><td>' + esc(c.category) + '</td><td class="num">×' + c.peer_multiple.toFixed(2) + '</td>' +
  '<td class="num">' + c.live_peers + '</td><td class="num">' + Math.round(c.propensity * 100) + '%</td></tr>').join('');

$('live-note').textContent = 'The ' + f.calibration_peers + ' usable peers are live-token protocols with a recorded market cap, excluding wrapped/staked/bridged products. Largest 24 shown; category medians use every usable peer, then shrink on the log scale.';
$('live-peers').innerHTML = RADAR.live_peers.map((r) =>
  '<tr><td><b>' + esc(r.name) + '</b><span class="subcell">' + esc(r.chains.slice(0, 3).join(', ')) + '</span></td>' +
  '<td>' + esc(r.category || 'Uncategorised') + '</td><td class="num">' + money(r.mcap_usd) + '</td>' +
  '<td class="num">' + money(r.tvl_usd) + '</td><td class="num">×' + r.multiple.toFixed(3) + '</td>' +
  '<td class="num">' + pct(r.change_7d) + '</td></tr>').join('');

/* ---------- filters ---------- */
const categories = [...new Set(rows.map((r) => r.category || 'Uncategorised'))].sort();
$('f-category').innerHTML = '<option value="">All categories</option>' +
  categories.map((c) => '<option>' + esc(c) + '</option>').join('');
const chains = [...new Set(rows.flatMap((r) => r.chains))].sort();
$('f-chain').innerHTML = '<option value="">All chains</option>' +
  chains.map((c) => '<option>' + esc(c) + '</option>').join('');

function currentFilters() {
  return {
    q: $('f-search').value.trim().toLowerCase(),
    category: $('f-category').value,
    chain: $('f-chain').value,
    tier: $('f-tier').value,
    sort: $('f-sort').value,
    minReady: Number($('f-ready').value),
    positive: $('f-positive').checked,
  };
}

function visibleRows() {
  const flt = currentFilters();
  const out = rows.filter((r) => {
    if (flt.category && (r.category || 'Uncategorised') !== flt.category) return false;
    if (flt.chain && !r.chains.includes(flt.chain)) return false;
    if (flt.tier && r.tier !== flt.tier) return false;
    if (r.readiness < flt.minReady) return false;
    if (flt.positive && !(r.change_7d > 0)) return false;
    if (flt.q) {
      const hay = (r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase();
      if (!hay.includes(flt.q)) return false;
    }
    return true;
  });
  const by = {
    rank: (a, b) => a.rank - b.rank,
    gross: (a, b) => b.gross_value_usd - a.gross_value_usd,
    readiness: (a, b) => b.readiness - a.readiness || a.rank - b.rank,
    odds: (a, b) => b.launch_odds - a.launch_odds || a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    momentum: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    age: (a, b) => (a.age_days ?? 1e9) - (b.age_days ?? 1e9),
  };
  return out.sort(by[flt.sort] || by.rank);
}

function rowHtml(r) {
  const change = r.change_7d === null
    ? '<span class="dim">—</span>'
    : '<span class="' + (r.change_7d >= 0 ? 'pos' : 'neg') + '">' + pct(r.change_7d) + '</span>';
  const badge = r.tier === 'watchlist'
    ? '<span class="badge watch">watchlist</span>'
    : '<span class="badge early">radar find</span>';
  return '<tr data-slug="' + esc(r.slug) + '" tabindex="0">' +
    '<td class="rankcell">' + r.rank + '</td>' +
    '<td class="proto"><b>' + esc(r.name) + badge + '</b><span>' + esc(r.category || 'Uncategorised') +
      (r.age_days === null ? '' : ' · tracked ' + r.age_days + 'd') + '</span></td>' +
    '<td class="num"><b>' + money(r.implied_value_usd) + '</b><span class="range">' + money(r.implied_low_usd) + '–' + money(r.implied_high_usd) + '</span><div class="bar"><i style="width:' +
      Math.max(2, Math.round(100 * Math.sqrt(r.implied_value_usd / maxImplied))) + '%"></i></div></td>' +
    '<td class="num">' + money(r.gross_value_usd) + '</td>' +
    '<td class="num">' + Math.round(r.launch_odds * 100) + '%</td>' +
    '<td><div class="ready"><span>' + r.readiness + '</span><div class="bar"><i style="width:' + r.readiness + '%"></i></div></div></td>' +
    '<td class="num">' + money(r.tvl_usd) + '</td>' +
    '<td class="num">' + change + '</td>' +
    '<td class="signalcell"><b>' + esc(r.signal) + '</b><span>confidence ' + r.confidence + ' · ' + esc(r.chains.slice(0, 2).join(', ') + (r.chains.length > 2 ? ' +' + (r.chains.length - 2) : '')) + '</span></td>' +
    '<td>$' + r.capital_usd + ' + ~$' + r.plan.estimated_gas_usd + ' gas<br><span class="dim">' + r.plan.hold_days + 'd · ' + r.plan.actions + ' actions</span></td>' +
    '<td><button type="button" data-open="' + esc(r.slug) + '">Plan</button></td></tr>';
}

function render() {
  const view = visibleRows();
  $('rows').innerHTML = view.map(rowHtml).join('');
  $('empty').hidden = view.length > 0;
  $('result-count').textContent = view.length + ' of ' + rows.length + ' ranked protocols shown' +
    (view.length ? ' · combined implied value ' + money(view.reduce((a, r) => a + r.implied_value_usd, 0)) : '');
  $('f-ready-val').textContent = $('f-ready').value;
}

/* ---------- detail drawer ---------- */
let lastFocus = null;
function openDetail(slug) {
  const r = rows.find((x) => x.slug === slug);
  if (!r) return;
  lastFocus = document.activeElement;
  const m = r.model;
  const above = rows[r.rank - 2];
  const below = rows[r.rank];
  const gapAbove = above ? Math.max(0, above.implied_value_usd - r.implied_value_usd) : 0;
  const gapBelow = below ? Math.max(0, r.implied_value_usd - below.implied_value_usd) : 0;
  const drivers = [
    [r.tvl_usd >= 500_000_000 ? 'institutional-scale TVL' : r.tvl_usd >= 50_000_000 ? 'watchlist-scale TVL' : 'early-stage TVL', money(r.tvl_usd)],
    ['launch odds', Math.round(r.launch_odds * 100) + '%'],
    ['category peer multiple', '×' + m.peer_multiple.toFixed(3) + ' from ' + m.peer_count + ' live peers'],
    ['7-day momentum', pct(r.change_7d)],
    ['evidence confidence', r.confidence + '/100 (' + r.confidence_label + ')'],
  ];
  const breakdown = [
    ['TVL', fullMoney(r.tvl_usd)],
    ['Peer multiple (' + esc(r.category || 'Uncategorised') + ', ' + m.peer_count + ' live peers)', '×' + m.peer_multiple.toFixed(3)],
    ['Momentum (7-day TVL ' + pct(r.change_7d) + ')', '×' + m.momentum_multiplier.toFixed(3)],
    ['Maturity (' + (r.age_days === null ? 'age unreported' : r.age_days + ' days tracked') + ')', '×' + m.maturity_multiplier.toFixed(3)],
    ['Chain breadth (' + r.chains.length + ' chain' + (r.chains.length === 1 ? '' : 's') + ')', '×' + m.breadth_multiplier.toFixed(3)],
    ['Gross launch value', fullMoney(r.gross_value_usd)],
    ['Launch odds (category propensity ' + Math.round(m.category_propensity * 100) + '%)', Math.round(r.launch_odds * 100) + '%'],
    ['Implied value (probability-weighted)', fullMoney(r.implied_value_usd)],
    ['Sensitivity range (multiple band × odds ±8 pts)', money(r.implied_low_usd) + '–' + money(r.implied_high_usd)],
    ['Peer band used', '×' + m.peer_multiple_low.toFixed(3) + '–×' + m.peer_multiple_high.toFixed(3) + (m.raw_peer_median === null ? ' · no raw category median' : ' · raw median ×' + m.raw_peer_median.toFixed(3))],
  ];
  $('drawer-body').innerHTML =
    '<p class="eyebrow">Rank #' + r.rank + ' · ' + (r.tier === 'watchlist' ? 'watchlist' : 'radar find') + '</p>' +
    '<h2 id="drawer-title">' + esc(r.name) + '</h2>' +
    '<p class="sub">' + esc(r.category || 'Uncategorised') + ' · ' + esc(r.chains.join(', ') || 'chain unreported') +
    (r.listed_at ? ' · tracked since ' + esc(r.listed_at) : '') + ' · records no token in the snapshot</p>' +
    '<div class="metrics">' +
    '<div class="metric"><b>' + money(r.implied_value_usd) + '</b><span>implied value</span></div>' +
    '<div class="metric"><b>' + money(r.gross_value_usd) + '</b><span>gross launch value</span></div>' +
    '<div class="metric"><b>' + Math.round(r.launch_odds * 100) + '%</b><span>launch odds</span></div>' +
    '<div class="metric"><b>' + r.readiness + ' / 100</b><span>readiness</span></div>' +
    '<div class="metric"><b>' + money(r.tvl_usd) + '</b><span>TVL · ' + pct(r.change_7d) + ' in 7d</span></div>' +
    '<div class="metric"><b>$' + r.capital_usd + '</b><span>suggested farm capital · ' + esc(r.effort) + ' effort</span></div>' +
    '</div>' +
    '<h3>Model breakdown</h3><table class="breakdown">' +
    breakdown.map(([k, v]) => '<tr><td>' + k + '</td><td>' + v + '</td></tr>').join('') + '</table>' +
    '<h3>Why it ranks here</h3><div class="why">' +
    drivers.map(([k, v]) => '<span><b>' + esc(v) + '</b>' + esc(k) + '</span>').join('') + '</div>' +
    '<p class="rank-gap">' + (above ? money(gapAbove) + ' behind #' + above.rank + ' ' + esc(above.name) : 'Board leader') +
    (below ? ' · ' + money(gapBelow) + ' ahead of #' + below.rank + ' ' + esc(below.name) : '') +
    '. A higher peer multiple, stronger momentum or higher launch odds moves it up; the sensitivity range shows how much room the evidence leaves.</p>' +
    '<h3>Farm plan</h3><div class="plan-summary">' +
    '<span><b>$' + r.capital_usd + '</b>capital</span><span><b>~$' + r.plan.estimated_gas_usd + '</b>estimated gas</span>' +
    '<span><b>' + r.plan.hold_days + ' days</b>minimum hold</span><span><b>' + r.plan.actions + '</b>planned actions</span>' +
    '<span><b>' + r.plan.active_minutes + ' min</b>active time</span></div>' +
    '<p class="trigger"><b>Review trigger:</b> ' + esc(r.plan.review_trigger) + '</p><ol class="steps">' +
    r.farm_steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' +
    '<p class="note">One honestly used wallet, sized so a total loss is survivable. “Records no token” is the snapshot’s ' +
    'record, not proof none exists, and a launch may never happen. Verify contracts against the protocol’s own site before signing.</p>' +
    '<p><button type="button" id="copy-plan">Copy farm plan</button></p>';
  $('backdrop').hidden = false;
  $('drawer').hidden = false;
  $('drawer-close').focus();
  const copy = $('copy-plan');
  if (copy && navigator.clipboard) {
    copy.addEventListener('click', () => {
      const text = r.name + ' (rank #' + r.rank + ', implied ' + fullMoney(r.implied_value_usd) + ')\n' +
        r.farm_steps.map((s, i) => (i + 1) + '. ' + s).join('\n');
      navigator.clipboard.writeText(text).then(() => { copy.textContent = 'Copied'; });
    });
  }
}
function closeDetail() {
  $('backdrop').hidden = true;
  $('drawer').hidden = true;
  if (lastFocus && lastFocus.focus) lastFocus.focus();
}
$('drawer-close').addEventListener('click', closeDetail);
$('backdrop').addEventListener('click', closeDetail);
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('drawer').hidden) closeDetail(); });
document.addEventListener('click', (e) => {
  const card = e.target.closest('[data-slug]');
  if (card) openDetail(card.getAttribute('data-slug'));
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.matches && e.target.matches('tr[data-slug]')) {
    openDetail(e.target.getAttribute('data-slug'));
  }
});

/* ---------- controls, export, deep links ---------- */
for (const id of ['f-search', 'f-category', 'f-chain', 'f-tier', 'f-sort', 'f-ready', 'f-positive']) {
  $(id).addEventListener('input', render);
  $(id).addEventListener('change', render);
}
$('controls').addEventListener('submit', (e) => e.preventDefault());
$('f-reset').addEventListener('click', () => {
  $('f-search').value = ''; $('f-category').value = ''; $('f-chain').value = '';
  $('f-tier').value = ''; $('f-sort').value = 'rank'; $('f-ready').value = '0';
  $('f-positive').checked = false; render();
});
$('export').addEventListener('click', () => {
  const view = visibleRows();
  const head = 'rank,name,slug,category,tier,tvl_usd,change_7d,implied_value_usd,gross_value_usd,launch_odds,readiness,capital_usd,chains';
  const lines = view.map((r) => [r.rank, '"' + r.name.replace(/"/g, '""') + '"', r.slug,
    '"' + (r.category || '').replace(/"/g, '""') + '"', r.tier, r.tvl_usd,
    r.change_7d === null ? '' : r.change_7d, r.implied_value_usd, r.gross_value_usd,
    r.launch_odds, r.readiness, r.capital_usd, '"' + r.chains.join('; ') + '"'].join(','));
  const blob = new Blob([head + '\n' + lines.join('\n') + '\n'], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'token-radar-view.csv';
  a.click();
  URL.revokeObjectURL(a.href);
});

function applyHash() {
  const params = new URLSearchParams(location.hash.replace(/^#/, ''));
  if (params.get('category')) $('f-category').value = params.get('category');
  if (params.get('chain')) $('f-chain').value = params.get('chain');
  if (params.get('tier')) $('f-tier').value = params.get('tier');
  if (params.get('q')) $('f-search').value = params.get('q');
  if (params.get('sort')) $('f-sort').value = params.get('sort');
  if (params.get('ready')) $('f-ready').value = params.get('ready');
  if (params.get('positive')) $('f-positive').checked = params.get('positive') === '1';
  render();
  const detail = params.get('detail');
  if (detail) openDetail(detail); else closeDetail();
}
window.addEventListener('hashchange', applyHash);
applyHash();
document.querySelector('main, #board').removeAttribute('aria-busy');
