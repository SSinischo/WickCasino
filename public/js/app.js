/* App shell: navigation, wallet header, lobby and stats views */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct } = GS.util;
  const U = GS.ui;
  const W = GS.wallet;

  const VIEWS = [
    { id: 'lobby', name: 'Lobby', icon: '⌂', scroll: true, rebuild: true },
    { id: 'blackjack', name: 'Blackjack', icon: '🂡', group: 'Table Games', he: '≈0.5%', desc: 'Composition-dependent EV for every action, any deck, Hi-Lo count, and seven side bets (Buster, 21+3, Royal Match…) with editable pay tables.', color: '#1f9c5c' },
    { id: 'baccarat', name: 'Baccarat', icon: '♦', he: '1.06%', desc: 'Exact Banker / Player / Tie odds from the live shoe, Big & Small, Lucky 6, Dragon Bonus and pair bets — every payout editable.', color: '#3b82d6' },
    { id: 'threecard', name: 'Three Card Poker', icon: '♣', he: '3.37%', desc: 'Exact play/fold EV over all 18,424 dealer hands, custom pay tables and hand rankings for custom decks.', color: '#7c4ddb' },
    { id: 'uth', name: "Ultimate Texas Hold'em", icon: '♠', he: '2.19%', desc: 'Win probability every street, exact river EV & dealer outs, raise recommendations, editable Blind and Trips tables — any deck, with its raise chart and odds simulated.', color: '#d8404f' },
    { id: 'craps', name: 'Craps', icon: '⚄', he: '1.41%', desc: 'Casino layout with 3D dice, standard or crapless craps, odds, place, props, Fire Bet — live probabilities on every bet.', color: '#e2a516' },
    { id: 'roulette', name: 'Roulette', icon: '◎', he: '2.70%', desc: 'European, American and French wheels, every inside/outside bet, call bets, coverage heat-map and fairness test.', color: '#c0392b' },
    { id: 'videopoker', name: 'Video Poker', icon: '▣', group: 'Machines', he: '0.46%', desc: 'Up to 100 hands at once — exact expected value of all 32 holds, optimal play highlighted, final-hand odds, exact return for any deck.', color: '#2fd4c4' },
    { id: 'holdem', name: "Texas Hold'em", icon: '🂮', group: 'Poker Room', he: 'no rake', desc: 'No-limit Hold\'em against 1–9 bots — eight playing styles with tilt, table talk and four difficulty levels — with a GTO coach: preflop charts, equity vs ranges, pot odds, MDF and graded decisions.', color: '#16a085' },
    { id: 'pokerlab', name: 'Poker Odds Lab', icon: '⚗', group: 'Tools', desc: "Hold'em equity with live progress: exact cards, per-card filters, ranges or random opponents, any board, any deck or hand ranking.", color: '#a77bff' },
    { id: 'workshop', name: 'Workshop', icon: '🛠', desc: 'Design your own decks (extra suits, stripped ranks, duplicates), dice, roulette wheels and hand rankings — and see exactly how they change the odds.', color: '#ff9f43' },
    { id: 'stats', name: 'Stats & Wallet', icon: '📈', group: 'Account', scroll: true, rebuild: true }
  ];

  const app = { current: null, views: {} };
  GS.app = app;
  const main = document.getElementById('main');
  const nav = document.getElementById('nav');

  // ---------- Nav ----------
  let lastGroup = null;
  VIEWS.forEach(v => {
    if (v.group && v.group !== lastGroup) { nav.appendChild(h('div', { class: 'nav-group' }, v.group)); lastGroup = v.group; }
    const item = h('div', { class: 'nav-item', dataset: { id: v.id }, onclick: () => show(v.id), title: v.name + (v.he ? ' (' + v.he + ')' : '') },
      h('span', { class: 'nav-ico' }, v.icon), h('span', { class: 'nav-lbl' }, v.name), v.he ? h('span', { class: 'nav-he', title: 'House edge (best main bet)' }, v.he) : null);
    nav.appendChild(item);
  });

  // Phone bottom bar: it scrolls sideways (twelve destinations, about five on screen). Fade the edge that has more
  // behind it, and bring the active destination into view whenever the screen changes.
  function syncNavFade() {
    const more = nav.scrollWidth - nav.clientWidth;
    nav.classList.toggle('more-r', more > 4 && nav.scrollLeft < more - 4);
    nav.classList.toggle('more-l', more > 4 && nav.scrollLeft > 4);
  }
  function revealActiveNav() {
    const a = nav.querySelector('.nav-item.active');
    if (!a || nav.scrollWidth <= nav.clientWidth + 4) { syncNavFade(); return; }
    const l = a.getBoundingClientRect().left - nav.getBoundingClientRect().left + nav.scrollLeft, r = l + a.offsetWidth;
    if (l < nav.scrollLeft) nav.scrollLeft = Math.max(0, l - 24);
    else if (r > nav.scrollLeft + nav.clientWidth) nav.scrollLeft = r - nav.clientWidth + 24;
    syncNavFade();
  }
  nav.addEventListener('scroll', syncNavFade, { passive: true });
  window.addEventListener('resize', GS.util.debounce(revealActiveNav, 150));

  // Collapsible sidebar rail (frees ~170px for tables and live odds panels)
  const navToggle = document.getElementById('nav-toggle');
  function applyNavMini(mini) {
    document.body.classList.toggle('nav-mini', !!mini);
    if (navToggle) {
      navToggle.setAttribute('aria-expanded', mini ? 'false' : 'true');
      navToggle.title = mini ? 'Expand navigation sidebar' : 'Collapse navigation sidebar to icon rail';
    }
  }
  const initMini = W.settings.navMini !== undefined ? !!W.settings.navMini : window.innerWidth <= 1480;
  applyNavMini(initMini);
  if (navToggle) navToggle.addEventListener('click', () => {
    const next = !document.body.classList.contains('nav-mini');
    W.setSetting('navMini', next);
    applyNavMini(next);
    window.dispatchEvent(new Event('resize'));
  });

  function show(id, opts) {
    if (!VIEWS.find(v => v.id === id)) id = 'lobby';
    const v = VIEWS.find(x => x.id === id);
    app.current = id;
    nav.querySelectorAll('.nav-item').forEach(n => n.classList.toggle('active', n.dataset.id === id));
    revealActiveNav();
    Object.keys(app.views).forEach(k => { app.views[k].hidden = k !== id; });
    let el = app.views[id];
    const mod = id === 'pokerlab' ? GS.pokerlab : id === 'workshop' ? GS.workshop : GS.games && GS.games[id];
    let justBuilt = false;
    if (!el || v.rebuild) {
      justBuilt = true;
      if (!el) { el = h('div', { class: 'view' + (v.scroll ? ' scroll' : '') }); app.views[id] = el; main.appendChild(el); }
      clear(el);
      try {
        if (id === 'workshop' && opts) mod.onShow(opts);
        if (id === 'lobby') buildLobby(el);
        else if (id === 'stats') buildStats(el);
        else mod.build(el);
      } catch (e) {
        console.error(e);
        el.appendChild(h('div', { class: 'page' }, h('h2', null, 'Something went wrong loading ' + v.name), h('pre', null, String(e.stack || e))));
      }
    } else if (mod && mod.onShow) mod.onShow(opts);
    if (window.WickMobile) { try { WickMobile.enhance(el, id); } catch (e) { console.error(e); } }
    el.hidden = false;
    if (justBuilt && id === 'threecard' && mod && mod.onShow) mod.onShow();   // starts the 6-card study once the table exists
    renderHist();
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
  }
  app.show = show;

  // ---------- Header ----------
  const balEl = document.getElementById('wb-balance');
  const sesEl = document.getElementById('wb-session');
  const allEl = document.getElementById('wb-alltime');
  let lastBal = null;
  function renderHeader() {
    balEl.textContent = fmtMoney(W.balance);
    if (lastBal !== null && Math.abs(lastBal - W.balance) > 0.001) { balEl.classList.remove('balance-bump'); void balEl.offsetWidth; balEl.classList.add('balance-bump'); }
    lastBal = W.balance;
    const s = W.sessionNet;
    sesEl.textContent = fmtMoney(s, { sign: true });
    sesEl.className = 'wb-value ' + (s > 0 ? 'pos' : s < 0 ? 'neg' : '');
    const all = GS.util.round2(W.balance - W.state.deposits);
    allEl.textContent = fmtMoney(all, { sign: true });
    allEl.className = 'wb-value ' + (all > 0 ? 'pos' : all < 0 ? 'neg' : '');
  }
  W.on(renderHeader);
  renderHeader();

  // ---------- Recent results strip (last N rounds of the game on screen; all games elsewhere) ----------
  const HIST_NS = [10, 20, 50];
  const histEl = document.getElementById('hist-strip');
  const histN = () => (HIST_NS.indexOf(W.settings.histN) >= 0 ? W.settings.histN : 20);
  const gameName = g => (VIEWS.find(v => v.id === g) || { name: g }).name;
  const gameIcon = g => (VIEWS.find(v => v.id === g) || { icon: '' }).icon;
  function histRows() {
    const cur = app.current;
    const isGame = !!(cur && GS.games && GS.games[cur]);
    const rows = W.state.history.filter(r => !isGame || r.g === cur).slice(0, histN());
    return { rows, isGame, cur };
  }
  function renderHist() {
    if (!histEl) return;
    const { rows, isGame, cur } = histRows();
    clear(histEl);
    const sel = U.selectEl(HIST_NS.map(n => ({ value: n, label: 'Last ' + n })), histN(), v => { W.setSetting('histN', +v); renderHist(); }, 'hs-n');
    sel.title = 'How many recent rounds to show';
    const w = rows.filter(r => r.n > 0.004).length, l = rows.filter(r => r.n < -0.004).length, p = rows.length - w - l;
    const net = GS.util.round2(rows.reduce((a, r) => a + r.n, 0));
    const sum = h('button', { class: 'hs-sum', title: 'Show these rounds in detail', onclick: histModal },
      h('span', { class: 'hs-scope' }, isGame ? gameName(cur) : 'All games'),
      rows.length ? h('span', { class: 'hs-wlp' }, h('b', { class: 'pos' }, w + 'W'), ' ', h('b', { class: 'neg' }, l + 'L'), ' ', h('b', { class: 'zero' }, p + 'P')) : h('span', { class: 'hs-wlp' }, 'no rounds yet'),
      rows.length ? h('b', { class: 'hs-net ' + (net > 0.004 ? 'pos' : net < -0.004 ? 'neg' : '') }, fmtMoney(net, { sign: true })) : null);
    const pills = h('div', { class: 'hs-pills', onclick: histModal, title: 'Newest on the left · click for details' }, rows.map(r => {
      const cls = r.n > 0.004 ? 'win' : r.n < -0.004 ? 'lose' : 'push';
      const amt = Math.abs(r.n) >= 10000 ? (r.n < 0 ? '−' : '+') + '$' + Math.round(Math.abs(r.n) / 1000) + 'K' : cls === 'push' ? 'push' : fmtMoney(r.n, { sign: true });
      return h('span', {
        class: 'hs-pill ' + cls,
        title: new Date(r.t).toLocaleTimeString() + ' · ' + gameName(r.g) + ' · bet ' + fmtMoney(r.w) + ' → ' + fmtMoney(r.n, { sign: true }) + (r.d ? '\n' + String(r.d).replace(/<[^>]*>/g, '') : '')
      }, isGame ? null : h('i', null, gameIcon(r.g)), amt);
    }));
    histEl.append(sel, sum, pills);
  }
  function histModal() {
    const { rows, isGame, cur } = histRows();
    if (!rows.length) { U.toast('No rounds played yet', 'warn'); return; }
    const head = ['Time'].concat(isGame ? [] : ['Game'], ['Bet', 'Result', 'Balance', 'Details']);
    const body = rows.map(r => ({
      cls: r.n > 0.004 ? 'hit' : '',
      cells: [new Date(r.t).toLocaleTimeString()].concat(isGame ? [] : [gameName(r.g)],
        [fmtMoney(r.w), '<span class="' + (r.n > 0.004 ? 'pos' : r.n < -0.004 ? 'neg' : 'zero') + '">' + fmtMoney(r.n, { sign: true }) + '</span>', fmtMoney(r.b), '<span class="hs-d">' + GS.util.escapeHtml(String(r.d || '').replace(/<[^>]*>/g, '')) + '</span>'])
    }));
    U.modal('Last ' + rows.length + ' rounds · ' + (isGame ? gameName(cur) : 'all games'), U.table(head, body, { cls: 'hs-table' }), { wide: true });
  }
  W.on(e => { if (e.type === 'round' || e.type === 'reset') renderHist(); });
  renderHist();
  document.getElementById('wb-add').addEventListener('click', () => fundsModal());
  const sesReset = document.getElementById('wb-session-reset');
  if (sesReset) sesReset.addEventListener('click', () => { W.resetSession(); U.toast('New session started', 'ok'); if (app.current === 'lobby') show('lobby'); });
  const sndBtn = document.getElementById('sound-toggle');
  function renderSound() { sndBtn.textContent = W.settings.sound ? '🔊' : '🔇'; }
  sndBtn.addEventListener('click', () => { W.setSetting('sound', !W.settings.sound); renderSound(); });
  renderSound();

  function fundsModal() {
    const setInp = h('input', { type: 'number', value: W.balance, min: 0, step: 'any' });
    const applySet = () => {
      const v = parseFloat(setInp.value);
      if (!isFinite(v) || v < 0) { U.toast('Enter a balance of 0 or more', 'warn'); return; }
      W.setBalance(v); U.toast('Balance set to ' + fmtMoney(W.balance), 'ok'); m.close(); if (app.current === 'stats') show('stats');
    };
    setInp.addEventListener('keydown', e => { if (e.key === 'Enter') applySet(); });
    const body = h('div', { class: 'funds' },
      h('p', { class: 'op-note' }, 'This is a simulator — all money is play money. Deposits are tracked separately so your all-time result stays honest.'),
      h('label', { class: 'form-row' }, 'Set exact balance ', setInp, h('button', { class: 'btn primary', onclick: applySet }, 'Set')),
      h('div', { class: 'funds-row' }, [100, 500, 1000, 5000, 10000, 50000].map(v =>
        h('button', { class: 'btn', onclick: () => { W.addFunds(v); U.toast('Added ' + fmtMoney(v), 'ok'); m.close(); if (app.current === 'stats') show('stats'); } }, '+ ' + fmtMoney(v)))));
    const m = U.modal('Add play money', body);
  }

  // ---------- Lobby ----------
  function buildLobby(el) {
    const st = W.state;
    const games = VIEWS.filter(v => v.desc);
    const totRounds = Object.values(st.stats).reduce((a, s) => a + s.rounds, 0);
    el.appendChild(h('div', { class: 'page lobby' },
      h('div', { class: 'hero' },
        h('div', { class: 'hero-txt' },
          h('div', { class: 'hero-kicker' }, 'Play smarter'),
          h('h1', null, 'Every bet, every card — ', h('span', { class: 'grad' }, 'with the real odds.')),
          h('p', null, 'The Wick is a full casino simulator built around live mathematics. Each game shows exact probabilities that update as cards fall and dice land, recommends the optimal play, and shows the formula behind every number.'),
          h('div', { class: 'hero-actions' },
            h('button', { class: 'btn primary lg', onclick: () => show('blackjack') }, 'Play Blackjack'),
            h('button', { class: 'btn lg', onclick: () => show('pokerlab') }, 'Open Poker Odds Lab'),
            h('button', { class: 'btn lg', onclick: () => show('workshop') }, '🛠 Workshop'))),
        h('div', { class: 'hero-stats' },
          stat('Balance', fmtMoney(W.balance), 'gold'),
          stat('Rounds played', totRounds.toLocaleString()),
          stat('Session', fmtMoney(W.sessionNet, { sign: true }), W.sessionNet >= 0 ? 'pos' : 'neg'))),
      h('div', { class: 'tile-grid' }, games.map(g => h('div', { class: 'tile', style: { '--accent': g.color }, onclick: () => show(g.id) },
        h('div', { class: 'tile-top' }, h('div', { class: 'tile-ico' }, g.icon), g.he ? h('div', { class: 'tile-he' }, h('small', null, 'House edge'), g.he) : h('div', { class: 'tile-he' }, h('small', null, 'Tool'), 'Simulator')),
        h('div', { class: 'tile-name' }, g.name),
        h('div', { class: 'tile-desc' }, g.desc),
        tileStats(g.id),
        h('div', { class: 'tile-play' }, g.id === 'pokerlab' ? 'Open lab →' : g.id === 'workshop' ? 'Open workshop →' : 'Play now →')))),
      h('div', { class: 'edge-ladder' },
        h('h3', null, 'House edge ladder — where your money lasts longest'),
        ladder()),
      h('div', { class: 'disclaimer' }, 'The Wick is an educational simulator using play money only. Every casino game here (except a few rare count or shoe situations, which the odds panels flag) has a negative expected value — the house edge shows how much of each bet you lose on average over the long run. If gambling stops being fun, take a break.')));
  }
  function stat(l, v, cls) { return h('div', { class: 'hs ' + (cls || '') }, h('div', { class: 'hs-v' }, v), h('div', { class: 'hs-l' }, l)); }
  function tileStats(id) {
    const s = W.state.stats[id];
    if (!s || !s.rounds) return h('div', { class: 'tile-stats muted' }, 'Not played yet');
    const net = s.returned - s.wagered;
    return h('div', { class: 'tile-stats' }, s.rounds + ' rounds · ', h('span', { class: net >= 0 ? 'pos' : 'neg' }, fmtMoney(net, { sign: true })));
  }
  function ladder() {
    const rows = [
      ['Blackjack — Hi-Lo counter at TC +3', -0.010, 'player advantage'],
      ['Video Poker — 10/7 Double Bonus (optimal)', -0.0017, 'player advantage'],
      ['Craps — Pass + 5× odds', 0.0033], ['Craps — Pass/Come with 3-4-5× odds', 0.0037], ['Video Poker — 9/6 Jacks or Better (optimal)', 0.0046],
      ['Blackjack — 6D H17 DAS LS basic strategy', 0.0054], ['Baccarat — Banker', 0.0106], ['Baccarat — Player', 0.0124], ['Craps — Pass Line', 0.0141],
      ['Roulette — French even-money (La Partage)', 0.0135], ['Ultimate Texas Hold\'em (per ante)', 0.0219],
      ['Roulette — European', 0.027], ['Three Card Poker — Ante/Play', 0.0337], ['Roulette — American', 0.0526],
      ['Three Card Poker — Pair Plus', 0.0728], ['Craps — Any Seven', 0.1667], ['Baccarat — Tie (8:1)', 0.1436]
    ].sort((a, b) => a[1] - b[1]);
    const max = 0.17;
    return h('div', { class: 'ladder' }, rows.map(r => h('div', { class: 'ladder-row' },
      h('span', { class: 'lr-name' }, r[0]),
      h('div', { class: 'lr-bar' }, h('div', { class: 'lr-fill' + (r[1] < 0 ? ' neg' : r[1] < 0.015 ? ' good' : r[1] < 0.04 ? ' mid' : ' bad'), style: { width: Math.max(1.5, Math.abs(r[1]) / max * 100) + '%' } })),
      h('span', { class: 'lr-v ' + (r[1] < 0 ? 'pos' : '') }, (r[1] < 0 ? '+' : '') + fmtPct(Math.abs(r[1]), 2) + (r[2] ? ' ' + r[2] : '')))));
  }

  // ---------- Stats ----------
  function buildStats(el) {
    const st = W.state;
    const games = VIEWS.filter(v => v.desc && v.id !== 'pokerlab' && v.id !== 'workshop');
    let tot = { rounds: 0, wagered: 0, returned: 0, theo: 0, decisions: 0, correct: 0, evLost: 0 };
    Object.values(st.stats).forEach(s => { for (const k in tot) tot[k] += s[k] || 0; });
    const net = GS.util.round2(tot.returned - tot.wagered);
    const luck = net + tot.theo;
    const page = h('div', { class: 'page stats-page' });
    page.appendChild(h('div', { class: 'page-head' }, h('h2', null, 'Stats & Wallet'), h('div', { class: 'spacer' }),
      h('button', { class: 'btn', onclick: fundsModal }, '+ Add funds'),
      h('button', { class: 'btn ghost', onclick: exportCsv }, '⇩ Export CSV'),
      h('button', { class: 'btn red', onclick: resetModal }, 'Reset everything')));
    page.appendChild(h('div', { class: 'stats-tiles' },
      bigTile('Balance', fmtMoney(W.balance), 'gold', 'Deposits: ' + fmtMoney(st.deposits)),
      bigTile('Net result', fmtMoney(net, { sign: true }), net >= 0 ? 'pos' : 'neg', 'Across ' + tot.rounds.toLocaleString() + ' rounds'),
      bigTile('Total wagered', fmtMoney(tot.wagered), '', 'Return to player ' + (tot.wagered ? fmtPct(tot.returned / tot.wagered, 2) : '—')),
      bigTile('Expected result', fmtMoney(-tot.theo, { sign: true }), 'blue', 'Σ bet × house edge (“theoretical”)'),
      bigTile('Luck', fmtMoney(luck, { sign: true }), luck >= 0 ? 'pos' : 'neg', luck >= 0 ? 'Running above expectation' : 'Running below expectation'),
      bigTile('Strategy accuracy', tot.decisions ? fmtPct(tot.correct / tot.decisions, 1) : '—', 'purple', tot.decisions ? tot.decisions + ' decisions · EV lost ' + fmtMoney(tot.evLost) : 'Make decisions in BJ / 3CP / UTH / VP / Hold\'em')));
    const canvas = h('canvas', { class: 'bankroll-canvas' });
    page.appendChild(h('div', { class: 'card-panel' }, h('div', { class: 'cp-head' }, h('h3', null, 'Bankroll over time'), h('span', { class: 'muted' }, st.series.length + ' points')), canvas));
    const rows = games.map(g => {
      const s = st.stats[g.id];
      if (!s || !s.rounds) return { cls: 'na', cells: [g.icon + ' ' + g.name, '0', '—', '—', '—', '—', '—', '—', '—'] };
      const n = s.returned - s.wagered;
      const l = n + s.theo;
      return [g.icon + ' ' + g.name, s.rounds.toLocaleString(), fmtMoney(s.wagered),
        '<span class="' + (n >= 0 ? 'pos' : 'neg') + '">' + fmtMoney(n, { sign: true }) + '</span>',
        s.wagered ? fmtPct(n / s.wagered, 2) : '—',
        '<span class="zero">' + fmtMoney(-s.theo, { sign: true }) + '</span>',
        '<span class="' + (l >= 0 ? 'pos' : 'neg') + '">' + fmtMoney(l, { sign: true }) + '</span>',
        s.wins + ' / ' + s.losses + ' / ' + s.pushes,
        s.decisions ? fmtPct(s.correct / s.decisions, 1) + ' <span class="muted">(' + s.decisions + ')</span>' : '—'];
    });
    page.appendChild(h('div', { class: 'card-panel' }, h('h3', null, 'By game'),
      U.table(['Game', 'Rounds', 'Wagered', 'Net', 'ROI', 'Expected', 'Luck', 'W / L / P', 'Strategy'], rows, { cls: 'big' }),
      U.note('<b>Expected</b> is the theoretical result: each bet × its house edge (for blackjack and the side bets the edge is computed for your rules). <b>Luck</b> = actual − expected: positive means you have been running hot. Strategy accuracy compares your decisions to the optimal play computed by the odds engine.')));
    const hist = st.history.slice(0, 80).map(r => [new Date(r.t).toLocaleString(), (VIEWS.find(v => v.id === r.g) || { name: r.g }).name, fmtMoney(r.w),
      '<span class="' + (r.n > 0 ? 'pos' : r.n < 0 ? 'neg' : 'zero') + '">' + fmtMoney(r.n, { sign: true }) + '</span>', fmtMoney(r.b), '<span class="muted">' + escapeHtml(String(r.d || '').replace(/<[^>]*>/g, '')) + '</span>']);
    page.appendChild(h('div', { class: 'card-panel' }, h('h3', null, 'Recent rounds'), hist.length ? U.table(['Time', 'Game', 'Wager', 'Net', 'Balance', 'Details'], hist, { cls: 'big hist' }) : U.note('No rounds yet — go play something!')));
    el.appendChild(page);
    requestAnimationFrame(() => drawBankroll(canvas, st.series));
  }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function bigTile(l, v, cls, sub) { return h('div', { class: 'big-tile ' + (cls || '') }, h('div', { class: 'bt-l' }, l), h('div', { class: 'bt-v' }, v), h('div', { class: 'bt-s' }, sub)); }

  function drawBankroll(cv, series) {
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 800, hgt = 260;
    cv.width = w * dpr; cv.height = hgt * dpr; cv.style.height = hgt + 'px';
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    const pts = series.length > 1 ? series : [series[0] || { b: W.balance }, { b: W.balance }];
    const vals = pts.map(p => p.b);
    let mn = Math.min(...vals), mx = Math.max(...vals);
    if (mx - mn < 1) { mx += 50; mn -= 50; }
    const pad = (mx - mn) * 0.08; mn -= pad; mx += pad;
    const L = 64, Rr = 14, T = 14, B = 26;
    const X = i => L + (i / (pts.length - 1)) * (w - L - Rr);
    const Y = v => T + (1 - (v - mn) / (mx - mn)) * (hgt - T - B);
    g.font = '11px Segoe UI, sans-serif'; g.fillStyle = '#8d9bb0'; g.strokeStyle = 'rgba(255,255,255,.06)';
    for (let i = 0; i <= 4; i++) {
      const v = mn + (mx - mn) * i / 4, y = Y(v);
      g.beginPath(); g.moveTo(L, y); g.lineTo(w - Rr, y); g.stroke();
      g.fillText(fmtMoney(Math.round(v)), 4, y + 4);
    }
    const start = vals[0];
    g.setLineDash([4, 4]); g.strokeStyle = 'rgba(244,194,91,.45)'; g.beginPath(); g.moveTo(L, Y(start)); g.lineTo(w - Rr, Y(start)); g.stroke(); g.setLineDash([]);
    const grad = g.createLinearGradient(0, T, 0, hgt - B);
    const up = vals[vals.length - 1] >= start;
    grad.addColorStop(0, up ? 'rgba(53,208,127,.35)' : 'rgba(255,95,109,.35)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.beginPath(); g.moveTo(X(0), Y(vals[0]));
    vals.forEach((v, i) => g.lineTo(X(i), Y(v)));
    g.lineTo(X(vals.length - 1), hgt - B); g.lineTo(X(0), hgt - B); g.closePath(); g.fillStyle = grad; g.fill();
    g.beginPath(); vals.forEach((v, i) => i ? g.lineTo(X(i), Y(v)) : g.moveTo(X(i), Y(v)));
    g.strokeStyle = up ? '#35d07f' : '#ff5f6d'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#8d9bb0'; g.fillText('start', L + 4, Y(start) - 5);
    g.fillText(pts.length + ' events', w - Rr - 70, hgt - 8);
  }

  function resetModal() {
    const inp = h('input', { type: 'number', value: 10000, min: 100, step: 100 });
    const m = U.modal('Reset wallet & statistics', h('div', { class: 'funds' },
      h('p', { class: 'op-note' }, 'This clears your balance, statistics, history and chart. It cannot be undone.'),
      h('label', { class: 'form-row' }, 'Starting balance ', inp),
      h('button', { class: 'btn red', onclick: () => { W.resetAll(Math.max(100, +inp.value || 10000)); m.close(); U.toast('Wallet reset', 'ok'); show('stats'); } }, 'Reset now')));
  }
  function exportCsv() {
    const rows = [['time', 'game', 'wager', 'returned', 'net', 'balance', 'details']].concat(W.state.history.map(r => [new Date(r.t).toISOString(), r.g, r.w, r.r, r.n, r.b, '"' + String(r.d || '').replace(/<[^>]*>/g, '').replace(/"/g, '""') + '"']));
    const blob = new Blob([rows.map(r => r.join(',')).join('\n')], { type: 'text/csv' });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'thewick-history.csv' });
    document.body.appendChild(a); a.click(); a.remove();
  }

  // ---------- Boot ----------
  const start = (location.hash || '#lobby').slice(1);
  show(start);
  window.addEventListener('hashchange', () => { const id = location.hash.slice(1); if (id !== app.current) show(id); });
  // the bankroll chart follows the page width; only a width change redraws it (phones resize the height whenever the
  // browser bars slide in or out while scrolling, and rebuilding the page would throw the reader back to the top)
  let statsW = window.innerWidth;
  window.addEventListener('resize', GS.util.debounce(() => {
    if (window.innerWidth === statsW) return;
    statsW = window.innerWidth;
    const cv = app.current === 'stats' && app.views.stats && app.views.stats.querySelector('.bankroll-canvas');
    if (cv) drawBankroll(cv, W.state.series);
  }, 300));
})();
