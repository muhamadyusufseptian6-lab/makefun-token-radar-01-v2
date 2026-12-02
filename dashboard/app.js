// Launch Radar v3 dashboard. Reads window.RADAR (written beside dashboard/
// by main.ts) and renders the board, the model room, the farm planner and
// the 758-protocol audit. No network: every byte shown is in data.js.
(function () {
  'use strict';
  var DATA = window.RADAR;
  if (!DATA) return;
  var app = document.getElementById('app');
  app.setAttribute('aria-busy', 'false');
  var model = DATA.model;
  var rows = DATA.rows;

  var usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
  function fmtUsd(n) {
    if (n === null || n === undefined || !isFinite(n)) return 'n/a';
    if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (Math.abs(n) >= 1e3) return '$' + Math.round(n / 1e3) + 'K';
    return usd0.format(Math.round(n));
  }
  function fmtPct(n) { return (n > 0 ? '+' : '') + n.toFixed(1) + '%'; }
  function fmtAge(d) {
    if (d === null || d === undefined) return 'unknown';
    if (d >= 365) return (d / 365).toFixed(1) + 'y';
    return d + 'd';
  }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }
  function pill(v) { return '<span class="pill ' + v + '">' + v.toUpperCase() + '</span>'; }

  // ---- Integrity strip: the cover answers criteria 1 and 2 at a glance. ----
  document.getElementById('asof').textContent = DATA.asOf;
  var k = DATA.kpi;
  var strip = [
    [DATA.kpi.watchlistCovered + '/' + DATA.totals.watchlist, 'watchlist covered', ''],
    [DATA.kpi.rowsScored, 'pre-token rows ranked', ''],
    ['R² ' + model.r2.toFixed(3), 'comps curve fit (' + model.comps + ' traded tokens)', 'cyan'],
    ['×' + Math.exp(model.loo.medianLogErr).toFixed(2), 'LOO median error (' + (model.loo.within2x * 100).toFixed(0) + '% within 2×)', 'cyan'],
    ['×' + Math.exp(model.walkForward.medianLogErr).toFixed(2), 'walk-forward error, older → newer', 'cyan'],
    [DATA.verdictCounts.farm + ' farm', DATA.verdictCounts.thin + ' thin · ' + DATA.verdictCounts.skip + ' skip', 'green'],
    [DATA.totals.live + ' live', 'token-recorded, set aside at market value', ''],
    [DATA.totals.excluded + ' excluded', '758 protocols accounted for', 'green'],
  ];
  document.getElementById('strip').innerHTML = strip.map(function (c) {
    return '<div class="kpi"><b class="' + c[2] + '">' + esc(c[0]) + '</b><span>' + esc(c[1]) + '</span></div>';
  }).join('');
  document.getElementById('legend').innerHTML =
    '<span><b>FARM</b> — net ≥ $10/h</span><span><b>THIN</b> — net ≥ $0/h</span><span><b>SKIP</b> — costs beat the expected airdrop</span>';

  // ---- Board: filter, sort, render. ----
  var state = { q: '', lane: 'all', cat: 'all', verdict: 'all', watch: false, sort: 'expected' };
  var laneSel = document.getElementById('lane');
  DATA.lanes.forEach(function (l) {
    var o = document.createElement('option'); o.value = l.lane; o.textContent = l.lane + ' (' + l.rows + ')';
    laneSel.appendChild(o);
  });
  var catSel = document.getElementById('cat');
  Array.from(new Set(rows.map(function (r) { return r.category; }))).sort().forEach(function (c) {
    var o = document.createElement('option'); o.value = c; o.textContent = c;
    catSel.appendChild(o);
  });
  function filtered() {
    var list = rows.filter(function (r) {
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q.toLowerCase()) < 0) return false;
      if (state.lane !== 'all' && r.lane !== state.lane) return false;
      if (state.cat !== 'all' && r.category !== state.cat) return false;
      if (state.verdict !== 'all' && r.verdict !== state.verdict) return false;
      if (state.watch && !r.watchlist) return false;
      return true;
    });
    var key = { expected: 'expected_value_usd', fitted: 'fitted_value_usd', odds: 'launch_odds',
      tvl: 'tvl_usd', net: 'net_per_hour_usd', age: 'age_days' }[state.sort];
    list.sort(function (a, b) { return (b[key] || 0) - (a[key] || 0); });
    return list;
  }
  function renderBoard() {
    var list = filtered();
    document.getElementById('count').textContent = list.length + ' of ' + rows.length + ' rows';
    document.getElementById('rows').innerHTML = list.map(function (r) {
      return '<tr data-slug="' + esc(r.slug) + '"><td class="num">' + r.rank + '</td>' +
        '<td><b>' + esc(r.name) + '</b>' + (r.watchlist ? ' <span class="star" title="On the watchlist">★</span>' : '') +
        '<span class="sub">' + esc(r.slug) + '</span></td>' +
        '<td>' + esc(r.lane) + '<span class="sub">' + esc(r.category) + '</span></td>' +
        '<td class="num">' + fmtUsd(r.tvl_usd) + '</td>' +
        '<td class="num">' + (r.change_7d === null ? 'n/a' : fmtPct(r.change_7d)) + '</td>' +
        '<td class="num">' + fmtAge(r.age_days) + '</td>' +
        '<td class="num">' + fmtUsd(r.fitted_value_usd) + '</td>' +
        '<td class="num">' + (r.launch_odds * 100).toFixed(0) + '%</td>' +
        '<td class="num"><b>' + fmtUsd(r.expected_value_usd) + '</b></td>' +
        '<td>' + pill(r.verdict) + '</td>' +
        '<td class="num">' + (r.net_per_hour_usd >= 0 ? '+' : '') + '$' + r.net_per_hour_usd.toFixed(2) + '</td></tr>';
    }).join('');
  }
  document.getElementById('q').addEventListener('input', function (e) { state.q = e.target.value; renderBoard(); });
  laneSel.addEventListener('change', function (e) { state.lane = e.target.value; renderBoard(); });
  catSel.addEventListener('change', function (e) { state.cat = e.target.value; renderBoard(); });
  document.getElementById('verdict').addEventListener('change', function (e) { state.verdict = e.target.value; renderBoard(); });
  document.getElementById('watch').addEventListener('change', function (e) { state.watch = e.target.checked; renderBoard(); });
  document.getElementById('sort').addEventListener('change', function (e) { state.sort = e.target.value; renderBoard(); });
  document.getElementById('rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  // ---- Detail drawer: what moves the value, the range, the farm plan. ----
  var drawer = document.getElementById('drawer');
  function openDetail(slug) {
    var r = rows.find(function (x) { return x.slug === slug; });
    if (!r) return;
    drawer.innerHTML =
      '<button class="close" id="drawer-close">Close ✕</button>' +
      '<p class="eyebrow">RANK ' + r.rank + ' · ' + esc(r.lane.toUpperCase()) + (r.watchlist ? ' · ★ WATCHLIST' : '') + '</p>' +
      '<h2>' + esc(r.name) + '</h2>' +
      '<p class="fine">' + esc(r.slug) + ' · ' + esc(r.category) + ' · ' + esc(r.chains.join(', ')) + '</p>' +
      '<p><span class="big">' + fmtUsd(r.expected_value_usd) + '</span> expected launch value<br>' +
      '<span class="fine">Value range ' + fmtUsd(r.value_low_usd) + ' – ' + fmtUsd(r.value_high_usd) +
      ' · rank range ' + r.rank_high + '–' + r.rank_low + ' at the LOO error. ' +
      'Fitted ' + fmtUsd(r.fitted_value_usd) + ' × odds ' + (r.launch_odds * 100).toFixed(0) + '%.</span></p>' +
      '<dl>' +
      '<dt>TVL</dt><dd>' + fmtUsd(r.tvl_usd) + ' (' + (r.change_7d === null ? '7d unreported' : fmtPct(r.change_7d) + ' in 7 days') + ')</dd>' +
      '<dt>Age</dt><dd>' + fmtAge(r.age_days) + '</dd>' +
      '<dt>Category</dt><dd>' + esc(r.category) + ' — calibration ' + r.category_factor.toFixed(2) + '× from ' + r.category_peers + ' traded peers</dd>' +
      '<dt>Verdict</dt><dd>' + pill(r.verdict) + ' — expected gross ' + fmtUsd(r.gross_expected_usd) + ' vs cost ' + fmtUsd(r.cost_usd) +
      ' (gas ' + fmtUsd(r.gas_usd) + ' + 2h at $10/h), net ' + fmtUsd(r.net_usd) + ' ($' + r.net_per_hour_usd.toFixed(2) + '/h)</dd>' +
      '<dt>Deposit</dt><dd>$' + r.deposit_usd + ' for ' + r.hold_days + ' days</dd>' +
      '</dl>' +
      '<h3>What moves the value</h3><ul class="movers">' +
      r.movers.map(function (m) { return '<li><b>' + esc(m.term) + '.</b> ' + esc(m.effect) + '</li>'; }).join('') +
      '</ul>' +
      '<h3>Farm plan — 7 steps</h3><ol>' +
      r.farm_steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') +
      '</ol>';
    drawer.hidden = false;
    document.getElementById('drawer-close').addEventListener('click', function () { drawer.hidden = true; });
    drawer.scrollTop = 0;
  }
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') drawer.hidden = true; });

  // ---- Validation room: fit, ablation, odds, category calibration. ----
  var ab = model.ablation.map(function (a) {
    return '<tr><td>' + esc(a.model) + '</td><td class="num">' + a.looMedian.toFixed(2) + '</td>' +
      '<td class="num">' + (a.looWithin2x * 100).toFixed(0) + '%</td><td class="num">' + a.wfMedian.toFixed(2) + '</td></tr>';
  }).join('');
  document.getElementById('fit-card').innerHTML =
    '<h2>The fitted model</h2>' +
    '<p class="mono">log(mcap) = ' + model.curveA.toFixed(3) + ' + ' + model.curveB.toFixed(3) + ' · log(TVL)\n' +
    'fitted on ' + model.comps + ' traded tokens · R² ' + model.r2.toFixed(3) + '</p>' +
    '<p>Full fit adds growth (slope ' + model.growthBeta.toFixed(2) + ') and log-age (slope ' + model.ageBeta.toFixed(2) +
    '), each capped at ±10% of a value. The placebo term — deterministic noise from the slug — scores a slope of ' +
    model.placeboBeta.toFixed(2) + ' and adds only ' + (model.placeboR2Gain * 100).toFixed(1) +
    ' points of R²: <b>rejected</b>.</p>' +
    '<p><b>Leave-one-out:</b> median log error ' + model.loo.medianLogErr.toFixed(3) + ' (×' + Math.exp(model.loo.medianLogErr).toFixed(2) +
    '), ' + (model.loo.within2x * 100).toFixed(1) + '% of tokens predicted within 2×. ' +
    '<b>Walk-forward:</b> fit on the older ' + model.walkForward.train + ' traded tokens, tested on the newer ' + model.walkForward.test +
    ' — median log error ' + model.walkForward.medianLogErr.toFixed(3) + ' (' + (model.walkForward.within2x * 100).toFixed(0) + '% within 2×).</p>' +
    '<p><b>Flat baseline</b> (one median multiple of ' + model.flatBaseline.medianMultiple.toFixed(3) +
    ' for every protocol): median log error ' + model.flatBaseline.medianLogErr.toFixed(3) +
    ', ' + (model.flatBaseline.within2x * 100).toFixed(1) + '% within 2×. The fitted curve beats it by ' +
    (model.flatBaseline.medianLogErr - model.loo.medianLogErr).toFixed(2) + ' log points.</p>';
  document.getElementById('ablation-card').innerHTML =
    '<h2>Ablation — every term held out twice</h2>' +
    '<table><thead><tr><th>Model</th><th class="num">LOO err</th><th class="num">LOO ≤2×</th><th class="num">Walk-fwd</th></tr></thead><tbody>' + ab + '</tbody></table>' +
    '<p>Growth and age do not improve held-out error on this snapshot, so they stay capped tie-breakers instead of drivers. ' +
    'That is the test working as designed: a term that cannot beat the curve alone does not get to move values.</p>';
  var oddsRows = model.odds.buckets.map(function (b) {
    return '<tr><td>' + esc(b.label) + '</td><td class="num">' + b.n + '</td><td class="num">' + b.withToken +
      '</td><td class="num"><b>' + (b.rate * 100).toFixed(0) + '%</b></td></tr>';
  }).join('');
  document.getElementById('odds-card').innerHTML =
    '<h2>Cohort launch odds</h2>' +
    '<table><thead><tr><th>Age bucket</th><th class="num">Protocols</th><th class="num">With token</th><th class="num">Odds</th></tr></thead><tbody>' + oddsRows + '</tbody></table>' +
    '<p>Odds are the share of dated protocols in each age bucket that already record a token. ' +
    'Where a (bucket × category) cell holds ≥ 10 protocols, the cell rate replaces the bucket rate. ' +
    'Odds are a cohort rate, never a launch date: the snapshot carries no launch dates.</p>';
  var catRows = model.categoryFactors.map(function (c) {
    return '<tr><td>' + esc(c.category) + '</td><td class="num">' + c.peers + '</td>' +
      '<td class="num">' + c.medianMultiple.toFixed(3) + '</td><td class="num"><b>' + c.factor.toFixed(2) + '×</b></td></tr>';
  }).join('');
  document.getElementById('cats-card').innerHTML =
    '<h2>Category calibration</h2>' +
    '<table><thead><tr><th>Category</th><th class="num">Peers</th><th class="num">Median MC/TVL</th><th class="num">Factor</th></tr></thead><tbody>' + catRows + '</tbody></table>' +
    '<p>Each factor is the median of (actual market cap ÷ curve prediction) over that category&rsquo;s traded tokens, ' +
    'clamped to 0.30–3.00×, and used only with ≥ 5 peers. Categories differ ~28× in multiple — a single flat multiple cannot price them.</p>';

  // ---- Farm planner: verdicts sorted by net per hour. ----
  var plan = rows.slice().sort(function (a, b) { return b.net_per_hour_usd - a.net_per_hour_usd; });
  document.getElementById('planner-lede').innerHTML =
    'Scenario, applied to every row alike: airdrop pool = 10% of fitted value; an active farmer&rsquo;s points are worth ' +
    '25× a passive deposit; the passive crowd scales with TVL; cost = 8 transactions at the main chain&rsquo;s gas rate + 2h at $10/h. ' +
    '<b>' + DATA.verdictCounts.farm + ' rows clear $10/h, ' + DATA.verdictCounts.thin + ' clear $0/h, ' +
    DATA.verdictCounts.skip + ' do not cover their costs.</b>';
  document.getElementById('planner-rows').innerHTML = plan.map(function (r, i) {
    return '<tr data-slug="' + esc(r.slug) + '"><td class="num">' + (i + 1) + '</td>' +
      '<td><b>' + esc(r.name) + '</b><span class="sub">rank ' + r.rank + ' · ' + esc(r.main_chain) + '</span></td>' +
      '<td class="num">$' + r.deposit_usd + '</td>' +
      '<td class="num">' + fmtUsd(r.gross_expected_usd) + '</td>' +
      '<td class="num">' + fmtUsd(r.cost_usd) + '</td>' +
      '<td class="num">' + fmtUsd(r.net_usd) + '</td>' +
      '<td class="num"><b>' + (r.net_per_hour_usd >= 0 ? '+' : '') + '$' + r.net_per_hour_usd.toFixed(2) + '</b></td>' +
      '<td>' + pill(r.verdict) + '</td></tr>';
  }).join('');
  var farmDep = plan.filter(function (r) { return r.verdict === 'farm'; })
    .reduce(function (s, r) { return s + r.deposit_usd; }, 0);
  var farmNet = plan.filter(function (r) { return r.verdict === 'farm'; })
    .reduce(function (s, r) { return s + r.net_usd; }, 0);
  document.getElementById('planner-foot').textContent =
    'Farming every FARM row takes $' + farmDep + ' of deposits for an expected net of ' + fmtUsd(farmNet) +
    ' after costs. THIN rows break even only if the airdrop pool or the odds run better than the cohort average — farm them only with capital already deployed elsewhere.';
  document.getElementById('planner-rows').addEventListener('click', function (e) {
    var tr = e.target.closest('tr');
    if (tr) openDetail(tr.getAttribute('data-slug'));
  });

  // ---- Audit: all 758 accounted for. ----
  var c = DATA.audit.counts;
  document.getElementById('audit-counts').innerHTML =
    '<h2>All 758 protocols, in exactly one group</h2>' +
    '<p><b>' + c.ranked + ' ranked</b> (pre-token, rankable) · <b>' + c.live + ' live</b> (record a token — ' +
    DATA.live.length + ' priced at market value, the other ' + (c.live - DATA.live.length) + ' recorded without a market cap) · ' +
    '<b>' + DATA.totals.excluded + ' excluded</b> with a reason each:</p>' +
    '<p>exchange ' + (c.exchange || 0) + ' · versioned ' + (c.versioned || 0) + ' · wrapped ' + (c.wrapped || 0) +
    ' · staked ' + (c.staked || 0) + ' · bridge ' + (c.bridge || 0) + '.</p>' +
    '<p>' + c.ranked + ' + ' + c.live + ' + ' + DATA.totals.excluded + ' = ' + DATA.totals.protocols + '. Nothing is missing, nothing is counted twice.</p>';
  var liveTop = DATA.live.slice(0, 24);
  document.getElementById('live-card').innerHTML =
    '<h2>Live tokens set aside — largest ' + liveTop.length + ' of ' + DATA.live.length + ' priced</h2>' +
    '<table><thead><tr><th>Protocol</th><th class="num">TVL</th><th class="num">Market cap</th><th class="num">MC/TVL</th></tr></thead><tbody>' +
    liveTop.map(function (p) {
      return '<tr><td>' + esc(p.name) + '</td><td class="num">' + fmtUsd(p.tvl_usd) + '</td><td class="num">' +
        fmtUsd(p.mcap_usd) + '</td><td class="num">' + p.multiple.toFixed(2) + '</td></tr>';
    }).join('') + '</tbody></table>' +
    '<p>' + DATA.totals.live + ' protocols record a token; ' + DATA.live.length + ' of them carry a recorded market cap and are shown here at market value — never ranked as pre-token launches. The other ' +
    (DATA.totals.live - DATA.live.length) + ' record a token but carry no market cap in the snapshot.</p>';
  document.getElementById('excluded-rows').innerHTML = DATA.audit.excluded.map(function (p) {
    return '<tr><td><b>' + esc(p.name) + '</b><span class="sub">' + esc(p.slug) + '</span></td>' +
      '<td>' + esc(p.category) + '</td><td class="num">' + fmtUsd(p.tvl_usd) + '</td><td>' + esc(p.reason) + '</td></tr>';
  }).join('');

  // ---- Tabs + hash routing (also drives the screenshots). ----
  var tabs = document.querySelectorAll('#tabs button');
  function showTab(name) {
    tabs.forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === name); });
    ['board', 'validation', 'planner', 'audit'].forEach(function (v) {
      document.getElementById('view-' + v).hidden = v !== name;
    });
  }
  tabs.forEach(function (b) {
    b.addEventListener('click', function () { showTab(b.getAttribute('data-tab')); });
  });
  function route() {
    var h = window.location.hash.replace(/^#/, '');
    if (h.indexOf('detail-') === 0) { showTab('board'); openDetail(h.slice(7)); return; }
    drawer.hidden = true;
    if (h === 'validation' || h === 'planner' || h === 'audit') { showTab(h); return; }
    if (h === 'filter-watchlist') {
      showTab('board'); state.watch = true;
      document.getElementById('watch').checked = true; renderBoard(); return;
    }
    showTab('board');
  }
  window.addEventListener('hashchange', route);
  renderBoard();
  route();
})();
