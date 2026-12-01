/* Roulette — any Workshop wheel (single/double/triple zero, no zero, biased pockets, custom payouts),
   La Partage and En Prison rules, every inside/outside bet, call bets, outcome heat-map and fairness test */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtEV, fmtOneIn, round2 } = GS.util;
  const U = GS.ui;

  const RED = new Set([1, 3, 5, 7, 9, 12, 14, 16, 18, 19, 21, 23, 25, 27, 30, 32, 34, 36]);
  const ORDER_EU = [0, 32, 15, 19, 4, 21, 2, 25, 17, 34, 6, 27, 13, 36, 11, 30, 8, 23, 10, 5, 24, 16, 33, 1, 20, 14, 31, 9, 22, 18, 29, 7, 28, 12, 35, 3, 26];
  const ORDER_US = [0, 28, 9, 26, 30, 11, 7, 20, 32, 17, 5, 22, 34, 15, 3, 24, 36, 13, 1, 37, 27, 10, 25, 29, 12, 8, 19, 31, 18, 6, 21, 33, 16, 4, 23, 35, 14, 2];
  const lbl = n => GS.el.wheelLabel(n);
  const color = n => n === 0 || n >= 37 ? 'green' : RED.has(n) ? 'red' : 'black';
  const numAt = (r, c) => 3 * c + (3 - r);
  const keyOf = nums => 'n' + nums.slice().sort((a, b) => a - b).join('-');

  // ---------- Engine ----------
  function wheelOrder(W) {
    let base = W.has(37) ? ORDER_US.slice() : ORDER_EU.slice();
    base = base.filter(n => W.has(n));
    if (W.has(38)) base.splice(Math.floor(base.length / 2), 0, 38);
    if (W.has(37) && base.indexOf(37) < 0) base.splice(Math.floor(base.length / 2), 0, 37);
    return base;
  }
  // EV per unit of a bet definition {nums, payout, kind} on wheel W (with zero rule for even-money bets)
  function betEV(d, W) {
    let p = 0; d.nums.forEach(n => { p += W.p(n); });
    let ev = p * (d.payout + 1) - 1;
    if (d.kind === 'even' && W.zeroRule !== 'none') {
      const pz = W.zeros.reduce((a, z) => a + W.p(z), 0);
      if (W.zeroRule === 'partage') ev += pz * 0.5;
      else if (W.zeroRule === 'prison') ev += pz * p;   // imprisoned stake: freed (returned) with prob p, else lost
    }
    return { p, ev };
  }
  GS.rouletteEngine = { betEV, wheelOrder, RED, color };

  // ---------- State ----------
  const RKEY = 'edgelab_rl_wheel';
  let wheelId = GS.util.load(RKEY, null);
  if (typeof wheelId !== 'string') { try { wheelId = localStorage.getItem('edgelab_rl_wheel') || 'eu'; } catch (e) { wheelId = 'eu'; } }
  if (!GS.el.wheels.exists(wheelId)) wheelId = 'eu';
  let W = GS.el.wheels.get(wheelId);
  let phase = 'bet', history = [], spinning = false;
  let els = {}, group, spots = {}, defs = {}, odds, numEls = {}, showMap = true, autopilot = null, rig = null, zoomSpin = GS.util.load('edgelab_rl_zoom', true);
  let wheelAngle = 0, order = [], prison = {};
  // ⚡ Fast spin: the wheel jumps straight to the landed pocket. A spin in progress can also be skipped (tap the wheel / Space).
  let fastSpin = GS.util.load('edgelab_rl_fast', false), skipReq = false, lastIdx = null;
  // Sideways phones show the right half of a big wheel, with the camera turning with the ball so it stays at the edge
  const camQ = window.matchMedia ? window.matchMedia('(max-height: 500px) and (pointer: coarse)') : null;
  const lockCam = () => !!(camQ && camQ.matches);
  if (camQ) { const re = () => { if (els.canvas && !spinning) drawWheel(wheelAngle, lastIdx); }; if (camQ.addEventListener) camQ.addEventListener('change', re); else camQ.addListener(re); }
  // Space / Enter spins (the button says so); during a spin it skips to the result
  document.addEventListener('keydown', e => {
    if ((e.key !== ' ' && e.key !== 'Enter') || !U.hotkey(e, 'roulette')) return;
    e.preventDefault();
    if (spinning) skipReq = true; else if (els.spin && !els.spin.disabled) spin();
  });

  function defineBets() {
    defs = {};
    const P = W.pays;
    const add = (key, nums, name, kind, type) => { defs[key] = { key, nums, name, kind, type, payout: P[type] !== undefined ? P[type] : 36 / nums.length - 1 }; };
    for (let n = 1; n <= 36; n++) add(keyOf([n]), [n], 'Straight ' + n, 'inside', 'straight');
    W.zeros.forEach(z => add(keyOf([z]), [z], 'Straight ' + lbl(z), 'inside', 'straight'));
    for (let c = 0; c < 12; c++) {
      for (let r = 0; r < 2; r++) { const a = numAt(r, c), b = numAt(r + 1, c); add(keyOf([a, b]), [a, b], 'Split ' + Math.min(a, b) + '/' + Math.max(a, b), 'inside', 'split'); }
      if (c < 11) for (let r = 0; r < 3; r++) { const a = numAt(r, c), b = numAt(r, c + 1); add(keyOf([a, b]), [a, b], 'Split ' + a + '/' + b, 'inside', 'split'); }
      if (c < 11) for (let r = 0; r < 2; r++) { const ns = [numAt(r, c), numAt(r + 1, c), numAt(r, c + 1), numAt(r + 1, c + 1)]; add(keyOf(ns), ns, 'Corner ' + ns.slice().sort((x, y) => x - y).join('-'), 'inside', 'corner'); }
      const st = [numAt(0, c), numAt(1, c), numAt(2, c)];
      add('st' + c, st, 'Street ' + st.slice().sort((a, b) => a - b).join('-'), 'inside', 'street');
      if (c < 11) { const six = st.concat([numAt(0, c + 1), numAt(1, c + 1), numAt(2, c + 1)]); add('six' + c, six, 'Six line ' + Math.min(...six) + '-' + Math.max(...six), 'inside', 'line'); }
    }
    if (W.zkey === '0,37') {
      add(keyOf([0, 37]), [0, 37], 'Split 0/00', 'inside', 'split');
      add(keyOf([37, 3]), [37, 3], 'Split 00/3', 'inside', 'split'); add(keyOf([37, 2]), [37, 2], 'Split 00/2', 'inside', 'split');
      add(keyOf([0, 2]), [0, 2], 'Split 0/2', 'inside', 'split'); add(keyOf([0, 1]), [0, 1], 'Split 0/1', 'inside', 'split');
      add(keyOf([37, 2, 3]), [37, 2, 3], 'Trio 00-2-3', 'inside', 'trio'); add(keyOf([0, 1, 2]), [0, 1, 2], 'Trio 0-1-2', 'inside', 'trio'); add(keyOf([0, 37, 2]), [0, 37, 2], 'Trio 0-00-2', 'inside', 'trio');
      add('topline', [0, 37, 1, 2, 3], 'Top Line 0-00-1-2-3', 'inside', 'topline');
    } else if (W.zkey === '0') {
      add(keyOf([0, 3]), [0, 3], 'Split 0/3', 'inside', 'split'); add(keyOf([0, 2]), [0, 2], 'Split 0/2', 'inside', 'split'); add(keyOf([0, 1]), [0, 1], 'Split 0/1', 'inside', 'split');
      add(keyOf([0, 2, 3]), [0, 2, 3], 'Trio 0-2-3', 'inside', 'trio'); add(keyOf([0, 1, 2]), [0, 1, 2], 'Trio 0-1-2', 'inside', 'trio');
      add('basket', [0, 1, 2, 3], 'First Four 0-1-2-3', 'inside', 'basket');
    } else if (W.zeros.length >= 2) {
      add('zbasket', W.zeros.slice(), 'Zero basket ' + W.zeros.map(lbl).join('-'), 'inside', W.zeros.length === 3 ? 'trio' : 'split');
    }
    const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
    add('low', range(1, 18), '1–18', 'even', 'even'); add('high', range(19, 36), '19–36', 'even', 'even');
    add('even', range(1, 36).filter(n => n % 2 === 0), 'Even', 'even', 'even'); add('odd', range(1, 36).filter(n => n % 2), 'Odd', 'even', 'even');
    add('red', [...RED], 'Red', 'even', 'even'); add('black', range(1, 36).filter(n => !RED.has(n)), 'Black', 'even', 'even');
    for (let d = 0; d < 3; d++) add('doz' + d, range(12 * d + 1, 12 * d + 12), (d === 0 ? '1st' : d === 1 ? '2nd' : '3rd') + ' 12', 'dozen', 'dozen');
    for (let r = 0; r < 3; r++) { const ns = []; for (let c = 0; c < 12; c++) ns.push(numAt(r, c)); add('col' + r, ns, 'Column ' + (3 - r), 'dozen', 'column'); }
  }
  const edgeOf = d => -betEV(d, W).ev;

  // =====================================================================
  //  UI
  // =====================================================================
  let rootEl = null;
  function build(root) { rootEl = root; render(); }

  function render() {
    if (group) { group.list().forEach(s => { if (prison[s.id]) { delete prison[s.id]; } }); group.clearAll(); }
    prison = {};
    clear(rootEl);
    W = GS.el.wheels.get(wheelId);
    order = wheelOrder(W);
    defineBets();
    group = new U.BetGroup();
    spots = {}; numEls = {};
    const canBet = sp => !spinning && !prison[sp.id];
    const onChange = () => { if (phase === 'done') phase = 'bet'; refresh(); };
    const mk = (key, o) => {
      const d = defs[key];
      const sp = new U.BetSpot(Object.assign({ id: key, canBet, canRemove: s => !spinning && !prison[s.id], lockedMsg: 'This bet is in prison until the next spin', onChange, title: d.name + ' — pays ' + d.payout + ':1' }, o));
      group.add(sp); spots[key] = sp;
      sp.el.addEventListener('mouseenter', () => highlight(d.nums, true));
      sp.el.addEventListener('mouseleave', () => highlight(d.nums, false));
      return sp;
    };
    const grid = h('div', { class: 'rl-grid' });
    for (let r = 0; r < 3; r++) for (let c = 0; c < 12; c++) {
      const n = numAt(r, c);
      const sp = mk(keyOf([n]), { label: String(n), cls: 'rl-num ' + color(n) + (W.has(n) ? '' : ' absent'), canBet: s => !spinning && W.has(n) && !prison[s.id], closedMsg: n + ' is not on this wheel' });
      sp.el.style.gridRow = r + 1; sp.el.style.gridColumn = c + 1;
      numEls[n] = sp.el;
      grid.appendChild(sp.el);
    }
    const hot = h('div', { class: 'rl-hot-layer' });
    const place = (key, x, y, cls) => { if (!defs[key]) return; const sp = mk(key, { cls: 'rl-hot ' + (cls || '') }); sp.el.style.left = (x * 100) + '%'; sp.el.style.top = (y * 100) + '%'; hot.appendChild(sp.el); };
    for (let c = 0; c < 12; c++) {
      for (let r = 0; r < 2; r++) place(keyOf([numAt(r, c), numAt(r + 1, c)]), (c + 0.5) / 12, (r + 1) / 3, 'hs');
      if (c < 11) for (let r = 0; r < 3; r++) place(keyOf([numAt(r, c), numAt(r, c + 1)]), (c + 1) / 12, (r + 0.5) / 3, 'vs');
      if (c < 11) for (let r = 0; r < 2; r++) place(keyOf([numAt(r, c), numAt(r + 1, c), numAt(r, c + 1), numAt(r + 1, c + 1)]), (c + 1) / 12, (r + 1) / 3, 'cn');
      place('st' + c, (c + 0.5) / 12, 1, 'st');
      if (c < 11) place('six' + c, (c + 1) / 12, 1, 'cn');
    }
    if (W.zkey === '0,37') {
      place(keyOf([37, 3]), 0, 0.5 / 3, 'vs'); place(keyOf([37, 2]), 0, 1.25 / 3, 'vs'); place(keyOf([0, 2]), 0, 1.75 / 3, 'vs'); place(keyOf([0, 1]), 0, 2.5 / 3, 'vs');
      place(keyOf([37, 2, 3]), 0, 1 / 3, 'cn'); place(keyOf([0, 1, 2]), 0, 2 / 3, 'cn'); place(keyOf([0, 37, 2]), 0, 1.5 / 3, 'cn');
      place('topline', 0, 1, 'cn'); place(keyOf([0, 37]), -0.5 / 12, 0.5, 'hs');
    } else if (W.zkey === '0') {
      place(keyOf([0, 3]), 0, 0.5 / 3, 'vs'); place(keyOf([0, 2]), 0, 1.5 / 3, 'vs'); place(keyOf([0, 1]), 0, 2.5 / 3, 'vs');
      place(keyOf([0, 2, 3]), 0, 1 / 3, 'cn'); place(keyOf([0, 1, 2]), 0, 2 / 3, 'cn'); place('basket', 0, 1, 'cn');
    } else if (defs.zbasket) place('zbasket', -0.5 / 12, 0.5, 'hs');
    const zeros = h('div', { class: 'rl-zeros z' + W.zeros.length });
    W.zeros.slice().reverse().forEach(n => { const sp = mk(keyOf([n]), { label: lbl(n), cls: 'rl-num green zero' }); numEls[n] = sp.el; zeros.appendChild(sp.el); });
    if (!W.zeros.length) zeros.appendChild(h('div', { class: 'rl-nozero' }, 'no zero'));
    const cols = h('div', { class: 'rl-cols' }, [0, 1, 2].map(r => mk('col' + r, { label: W.pays.column + ' to 1', cls: 'rl-out col' }).el));
    const dozens = h('div', { class: 'rl-dozens' }, [0, 1, 2].map(d => mk('doz' + d, { label: defs['doz' + d].name, cls: 'rl-out' }).el));
    const evens = h('div', { class: 'rl-evens' },
      mk('low', { label: '1 to 18', cls: 'rl-out' }).el, mk('even', { label: 'Even', cls: 'rl-out' }).el,
      mk('red', { label: '<span class="diamond red"></span>', cls: 'rl-out' }).el, mk('black', { label: '<span class="diamond black"></span>', cls: 'rl-out' }).el,
      mk('odd', { label: 'Odd', cls: 'rl-out' }).el, mk('high', { label: '19 to 36', cls: 'rl-out' }).el);
    const board = h('div', { class: 'rl-board' }, zeros, h('div', { class: 'rl-center' }, h('div', { class: 'rl-numwrap' }, grid, hot), dozens, evens), cols);

    els.canvas = h('canvas', { class: 'rl-wheel', width: 960, height: 960 });
    els.result = h('div', { class: 'rl-result' });
    els.hist = h('div', { class: 'rl-hist' });
    els.msg = U.msgLine();
    const single = W.zkey === '0' && W.all36;
    const callBets = single ? h('div', { class: 'rl-calls' },
      h('span', { class: 'rl-calls-t' }, 'Call bets'),
      callBtn('Voisins du Zéro', [[0, 2, 3], [0, 2, 3], [4, 7], [12, 15], [18, 21], [19, 22], [32, 35], [25, 26, 28, 29], [25, 26, 28, 29]], '17 numbers around zero, 9 chips'),
      callBtn('Tiers', [[5, 8], [10, 11], [13, 16], [23, 24], [27, 30], [33, 36]], '12 numbers opposite zero, 6 splits'),
      callBtn('Orphelins', [[1], [6, 9], [14, 17], [17, 20], [31, 34]], '8 numbers, 5 chips'),
      callBtn('Jeu Zéro', [[0, 3], [12, 15], [26], [32, 35]], '7 numbers, 4 chips'),
      neighborsCtl()) : h('div', { class: 'rl-calls' }, h('span', { class: 'rl-calls-t' }, 'Neighbours'), neighborsCtl());
    const P = W.pays, PL = U.payLabel;
    const payCard = U.placard('Payouts', [['Straight up', PL(P.straight)], ['Split', PL(P.split)], ['Street', PL(P.street)], ['Corner', PL(P.corner)], ['Six line', PL(P.line)], ['Dozen · Column', PL(P.dozen)], ['Red/Black · Odd/Even · Hi/Lo', PL(P.even)]],
      { sub: W.zeroRule === 'partage' ? 'La Partage: half back on zero' : W.zeroRule === 'prison' ? 'En Prison on zero' : W.zeros.length ? W.zeros.length + ' zero' + (W.zeros.length > 1 ? 's' : '') : 'no zero', cls: 'rl-pays' });
    els.wrap = h('div', { class: 'rl-wheel-wrap', title: 'While the wheel spins, tap it (or press Space) to skip to the result' }, els.canvas, h('div', { class: 'rl-pointer' }), els.result);
    els.wrap.addEventListener('click', () => { if (spinning) skipReq = true; });
    const zoomChk = U.switchEl('Zoom the wheel while it spins', zoomSpin, v => { zoomSpin = v; GS.util.store('edgelab_rl_zoom', v); }, 'Bring the wheel to the centre of the table, enlarged, while it spins');
    zoomChk.classList.add('rl-zoomchk');
    els.shade = h('div', { class: 'rl-shade' });
    els.felt = h('div', { class: 'felt rl-felt' }, U.feltDecor({ title: 'The Wick Casino', sub: 'Roulette', motif: '◎', cls: 'rl-decor' }), els.shade,
      h('div', { class: 'rl-top' }, els.wrap,
        h('div', { class: 'rl-side' }, h('div', { class: 'zone-label' }, 'Last results'), els.hist, callBets, h('div', { class: 'rl-wheelinfo', html: wheelInfo() }), zoomChk), payCard),
      board, els.msg);
    els.spin = h('button', { class: 'btn primary xl', onclick: spin }, 'Spin ', U.kbd('Space'));
    const wheelSel = U.selectEl(GS.el.options('wheels'), wheelId, v => { if (spinning) return; setWheel(v); }, 'head-sel');
    const mapChk = U.switchEl('Outcome map', showMap, v => { showMap = v; refresh(); }, 'Colour every number by what you win or lose if it hits');
    const fastChk = U.switchEl('⚡ Fast spin', fastSpin, v => { fastSpin = v; GS.util.store('edgelab_rl_fast', v); if (v) skipReq = true; }, 'Skip the wheel animation: the ball lands at once. (Without it, tap the wheel or press Space during a spin to skip.)');
    fastChk.classList.add('rl-fastchk');
    const controls = h('div', { class: 'controls' }, U.chipTray(), U.betControls(group, () => refresh()), mapChk, fastChk, h('div', { class: 'spacer' }), els.spin);
    odds = U.oddsPanel('Live Odds · Roulette');
    if (autopilot && autopilot.running()) autopilot.stop();
    autopilot = U.autopilot({ id: 'roulette', round: autoRound, ready: () => (group.total() > 0 || group.last ? null : 'Place a bet first — autopilot repeats your bet') });
    if (!rig) rig = GS.rig.create({
      game: 'roulette', type: 'wheel', title: 'Set the spin — Roulette', n: 20,
      hint: 'Click pockets to queue the next winning numbers. Each is used once (or the sequence repeats); with an empty queue the wheel spins at random with its pocket weights.',
      pockets: () => wheelOrder(W).slice().sort((a, b) => (a >= 37 || a === 0 ? -100 + a : a) - (b >= 37 || b === 0 ? -100 + b : b)).map(n => ({ v: n, label: lbl(n), cls: color(n) })),
      // the odds panel follows the set spins (spin() refreshes once the ball has landed)
      onChange: () => { if (rig && !spinning && els.spin) refresh(); }
    });
    const head = h('div', { class: 'game-head' }, h('div', { class: 'game-title' }, 'Roulette', h('small', null, W.name)), h('div', { class: 'spacer' }),
      autopilot.el, wheelSel, rig.button, h('button', { class: 'btn head-btn', onclick: () => GS.app.show('workshop', { tab: 'wheels', id: wheelId }) }, '🛠 Edit wheels'), U.helpButton('Roulette — Rules & Payouts', RULES_HTML));
    rootEl.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, controls), odds.el));
    if (window.WickMobile) WickMobile.enhance(rootEl, 'roulette');   // the phone layout (also after a wheel change rebuilds the table)
    lastIdx = null;
    drawWheel(wheelAngle, null);
    refresh();
  }
  function wheelInfo() {
    const n = W.present.length;
    const bits = [n + ' pockets', W.zeros.length ? 'zeros: ' + W.zeros.map(lbl).join(', ') : 'no zero'];
    if (!W.equal) bits.push('<b class="gold">biased pockets</b>');
    if (!W.stdPays) bits.push('<b class="gold">custom payouts</b>');
    if (W.zeroRule !== 'none') bits.push(W.zeroRule === 'partage' ? 'La Partage' : 'En Prison');
    return bits.join(' · ');
  }
  function setWheel(id) {
    wheelId = id; GS.util.store(RKEY, id); history = []; render();
  }
  function useElement(kind, id) { if (kind !== 'wheels') return; wheelId = id; GS.util.store(RKEY, id); if (rootEl && !spinning) { history = []; render(); } }

  function callBtn(name, parts, title) {
    return h('button', {
      class: 'btn ctl', title: name + ': ' + title, onclick: () => {
        const need = parts.length * GS.ui.chip;
        if (!GS.wallet.canAfford(need)) { U.toast('Need ' + fmtMoney(need) + ' for ' + name, 'err'); return; }
        parts.forEach(p => { const k = p.length === 4 && p.includes(0) ? 'basket' : keyOf(p); if (spots[k]) spots[k].tryAdd(GS.ui.chip, true); });
        GS.sound.play('chip'); refresh();
      }
    }, name);
  }
  function neighborsCtl() {
    const sel = h('select', { class: 'sm' }, order.slice().sort((a, b) => a - b).map(n => h('option', { value: n }, lbl(n))));
    return h('span', { class: 'rl-nb' }, h('button', {
      class: 'btn ctl', title: 'A number plus two neighbours on each side of the wheel (5 straight-ups)', onclick: () => {
        const n = +sel.value, i = order.indexOf(n), L = order.length;
        const nums = [-2, -1, 0, 1, 2].map(o => order[(i + o + L) % L]);
        if (!GS.wallet.canAfford(5 * GS.ui.chip)) { U.toast('Insufficient funds', 'err'); return; }
        nums.forEach(x => spots[keyOf([x])] && spots[keyOf([x])].tryAdd(GS.ui.chip, true));
        GS.sound.play('chip'); refresh();
      }
    }, 'Neighbours of'), sel);
  }

  function highlight(nums, on) { nums.forEach(n => numEls[n] && numEls[n].classList.toggle('cover', on)); }

  // ---------- Wheel drawing (pocket arcs are proportional to their weights) ----------
  function arcs() {
    const tot = order.reduce((a, n) => a + W.weight[n], 0);
    let acc = 0;
    return order.map(n => { const a0 = acc / tot * Math.PI * 2; acc += W.weight[n]; return { n, a0, a1: acc / tot * Math.PI * 2 }; });
  }
  function drawWheel(angle, ballIdx, ballAngleOverride, ballR) {
    const cv = els.canvas, g = cv.getContext('2d');
    const W2 = cv.width, Rr = W2 / 2;
    const A = arcs();
    // where the ball is (screen angle; 0 = 3 o'clock) — before the wheel is drawn, so the camera can follow it
    let ba = null, br = Rr * 0.665;
    if (ballAngleOverride !== undefined && ballAngleOverride !== null) { ba = ballAngleOverride; br = Rr * (ballR || 0.93); }
    else if (ballIdx !== null && ballIdx !== undefined && A[ballIdx]) { const a = A[ballIdx]; ba = angle + (a.a0 + a.a1) / 2 - Math.PI / 2; }
    // camera locked to the ball (sideways phones): turn the whole picture so the ball sits at the right-hand edge
    if (lockCam() && ba !== null) { angle -= ba; ba = 0; }
    g.clearRect(0, 0, W2, W2);
    const rim = g.createRadialGradient(Rr, Rr, Rr * 0.6, Rr, Rr, Rr);
    rim.addColorStop(0, '#5a3418'); rim.addColorStop(0.85, '#8b5a2b'); rim.addColorStop(1, '#3a2010');
    g.fillStyle = rim; g.beginPath(); g.arc(Rr, Rr, Rr - 2, 0, Math.PI * 2); g.fill();
    g.save(); g.translate(Rr, Rr); g.rotate(angle);
    A.forEach(({ n, a0, a1 }) => {
      const s0 = -Math.PI / 2 + a0, s1 = -Math.PI / 2 + a1;
      g.beginPath(); g.moveTo(0, 0); g.arc(0, 0, Rr * 0.86, s0, s1); g.closePath();
      g.fillStyle = color(n) === 'green' ? '#119a4f' : color(n) === 'red' ? '#c9283a' : '#15181d';
      g.fill(); g.strokeStyle = 'rgba(230,200,140,.7)'; g.lineWidth = 1.5; g.stroke();
      g.save(); g.rotate((s0 + s1) / 2 + Math.PI / 2);
      g.fillStyle = '#fff'; g.font = 'bold ' + Math.round(Rr * (lbl(n).length > 2 ? 0.055 : 0.075)) + 'px Segoe UI, sans-serif'; g.textAlign = 'center';
      g.fillText(lbl(n), 0, -Rr * 0.76);
      g.restore();
    });
    const cone = g.createRadialGradient(0, 0, 0, 0, 0, Rr * 0.62);
    cone.addColorStop(0, '#d9b36a'); cone.addColorStop(0.3, '#7a4a20'); cone.addColorStop(1, '#3b2312');
    g.fillStyle = cone; g.beginPath(); g.arc(0, 0, Rr * 0.62, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(230,200,140,.6)'; g.lineWidth = 3; g.stroke();
    for (let i = 0; i < 4; i++) { g.save(); g.rotate(i * Math.PI / 2); g.fillStyle = '#e8c87a'; g.fillRect(-4, -Rr * 0.45, 8, Rr * 0.45); g.restore(); }
    g.fillStyle = '#f1d48a'; g.beginPath(); g.arc(0, 0, Rr * 0.08, 0, Math.PI * 2); g.fill();
    g.restore();
    if (ba !== null) {
      const bx = Rr + Math.cos(ba) * br, by = Rr + Math.sin(ba) * br;
      const bg = g.createRadialGradient(bx - 3, by - 3, 1, bx, by, Rr * 0.035);
      bg.addColorStop(0, '#fff'); bg.addColorStop(1, '#bbb');
      g.fillStyle = bg; g.beginPath(); g.arc(bx, by, Rr * 0.032, 0, Math.PI * 2); g.fill();
    }
  }

  // Bring the wheel to the middle of the table, enlarged, for the spin (and back afterwards)
  async function zoom(on) {
    const wrap = els.wrap;
    if (!wrap) return;
    if (on) {
      if (!zoomSpin || GS.util.timeScale === 0 || fastSpin || lockCam()) return;
      const fr = els.felt.getBoundingClientRect(), wr = wrap.getBoundingClientRect();
      if (!wr.width || !fr.width) return;
      const target = Math.min(fr.height * 0.9, fr.width * 0.66);
      const k = Math.max(1, target / wr.width);
      const dx = (fr.left + fr.width / 2) - (wr.left + wr.width / 2), dy = (fr.top + fr.height / 2) - (wr.top + wr.height / 2);
      wrap.classList.add('zoomed'); els.shade.classList.add('on');
      wrap.style.transform = 'translate(' + dx + 'px,' + dy + 'px) scale(' + k + ')';
    } else {
      wrap.style.transform = ''; els.shade.classList.remove('on');
      setTimeout(() => wrap.classList.remove('zoomed'), 480 * GS.util.timeScale);
    }
    await GS.util.sleep(480);
  }
  async function autoRound() {
    await GS.util.until(() => !spinning, 30000);
    if (group.total() <= 0) {
      if (!group.last) return 'Autopilot stopped — no bet to repeat';
      const need = Object.values(group.last).reduce((a, b) => a + b, 0);
      if (!GS.wallet.canAfford(need)) return 'Autopilot stopped — not enough funds to rebet ' + fmtMoney(need);
    }
    await spin();
    return true;
  }

  async function spin() {
    if (spinning) return;
    if (group.total() <= 0 && !(group.last && group.rebet())) U.toast('No bets — spinning anyway so you can watch', 'warn');
    group.remember();
    const wager = round2(group.list().reduce((a, s) => a + (prison[s.id] ? 0 : s.amount), 0));
    const theo = group.list().reduce((a, s) => a + (prison[s.id] ? 0 : s.amount * edgeOf(defs[s.id])), 0);
    spinning = true; els.spin.disabled = true; refresh();
    els.msg.textContent = 'No more bets';
    els.result.className = 'rl-result'; els.result.textContent = '';
    const A = arcs();
    const forced = rig ? rig.next('spins') : undefined;
    let idx = forced !== undefined ? order.indexOf(forced) : -1;
    if (forced !== undefined && idx < 0) U.toast(lbl(forced) + ' is not on this wheel — spinning at random', 'warn');
    if (idx < 0) idx = GS.util.weightedIndex(order.map(n => W.weight[n]));
    const result = order[idx];
    const mid = (A[idx].a0 + A[idx].a1) / 2;
    const startA = wheelAngle;
    let target = -mid;
    while (target < startA + Math.PI * 6) target += Math.PI * 2;
    const dur = fastSpin ? 0 : 4200 * GS.util.timeScale;
    skipReq = false;
    await zoom(true);
    const t0 = performance.now();
    GS.sound.play('spin');
    // the ball orbits about five times against the wheel and ends its orbit exactly over the pocket it drops into
    const a75 = startA + (target - startA) * (1 - Math.pow(0.25, 3)), endA = a75 + mid - Math.PI / 2;
    const travel = (((endA + Math.PI / 2) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI) - 10 * Math.PI;
    if (dur > 0) await new Promise(res => {
      function frame() {
        const t = skipReq ? 1 : Math.min(1, (performance.now() - t0) / dur);   // a skip fast-forwards to the landing
        const e = 1 - Math.pow(1 - t, 3);
        const a = startA + (target - startA) * e;
        if (t < 0.75) { const bt = t / 0.75; drawWheel(a, null, -Math.PI / 2 + travel * (1 - Math.pow(1 - bt, 2)), bt < 0.8 ? 0.93 : 0.93 - 0.265 * (bt - 0.8) / 0.2); }
        else drawWheel(a, idx);
        if (t < 1) setTimeout(frame, 16); else res();
      }
      frame();
    });
    wheelAngle = target % (Math.PI * 2);
    lastIdx = idx;
    drawWheel(wheelAngle, idx);
    els.result.textContent = lbl(result);
    els.result.className = 'rl-result show ' + color(result);
    if (els.wrap.classList.contains('zoomed')) { await GS.util.sleep(skipReq ? 350 : 1100); await zoom(false); }
    skipReq = false;
    // settle
    let ret = 0, prisonWager = 0;
    const isZero = W.zeros.indexOf(result) >= 0;
    const newPrison = {};
    group.list().forEach(s => {
      if (!s.amount) return;
      const d = defs[s.id];
      let r = 0;
      if (prison[s.id]) {
        // imprisoned stake: a win frees it (returned without profit), anything else loses it
        prisonWager += s.amount;
        r = d.nums.includes(result) ? s.amount : 0;
        r = round2(r); if (r) GS.wallet.credit(r);
        ret += r; s.showResult(r, s.amount);
        return;
      }
      if (d.nums.includes(result)) r = s.amount * (1 + d.payout);
      else if (isZero && d.kind === 'even' && W.zeroRule === 'partage') r = s.amount / 2;
      else if (isZero && d.kind === 'even' && W.zeroRule === 'prison') { newPrison[s.id] = true; return; }
      r = round2(r);
      if (r) GS.wallet.credit(r);
      ret += r;
      s.showResult(r, s.amount);
    });
    history.unshift(result);
    if (history.length > 500) history.pop();
    els.result.textContent = lbl(result);
    els.result.className = 'rl-result show ' + color(result);
    const settledWager = round2(wager + prisonWager - Object.keys(newPrison).reduce((a, k) => a + spots[k].amount, 0));
    const net = round2(ret - settledWager);
    const info = lbl(result) + ' ' + color(result) + (result >= 1 && result <= 36 ? (result % 2 ? ' · odd' : ' · even') + (result <= 18 ? ' · low' : ' · high') : '');
    els.msg.textContent = info + (Object.keys(newPrison).length ? ' · even-money bets go to prison' : '');
    if (settledWager > 0 || ret > 0) {
      GS.wallet.recordRound('roulette', { wager: settledWager, returned: ret, theo, desc: 'Result ' + info + ' (' + group.list().filter(s => s.amount).map(s => defs[s.id].name + ' ' + fmtMoney(s.amount)).join(', ') + ')' });
      U.banner(els.felt, (net > 0 ? 'You win ' + fmtMoney(net) : net < 0 ? 'You lose ' + fmtMoney(-net) : 'Push') + '<small>' + info + '</small>', net > 0 ? (net >= 20 * Math.max(settledWager, 1) ? 'big' : 'win') : net < 0 ? 'lose' : 'push');
      GS.sound.play(net > 0 ? (net >= 20 * settledWager ? 'bigwin' : 'win') : net < 0 ? 'lose' : 'push');
    }
    // keep imprisoned bets on the layout, clear everything else
    group.list().forEach(s => { if (!newPrison[s.id]) s.set(0); });
    group.hist = [];
    prison = newPrison;
    group.list().forEach(s => s.el.classList.toggle('prison', !!prison[s.id]));
    GS.rig.consumeTag('roulette');   // a set spin with nothing at stake must not tag a later round
    spinning = false; els.spin.disabled = false; phase = 'done';
    refresh();
  }

  // The pocket the k-th upcoming spin is set to land on (🎛 Set spin; 0 = next spin), or null when it is random
  function setSpin(k) {
    if (!rig) return null;
    const up = rig.upcoming('spins');
    const v = up[k];
    return v === undefined || v === null || !W.has(v) ? null : v;
  }
  // P(pocket) on the next spin: certain when it is set, the wheel's own weights otherwise
  function nextP(p) { const f = setSpin(0); return f === null ? W.p(p) : (p === f ? 1 : 0); }
  // Net result per unit of one bet if pocket p hits (an imprisoned bet is only freed or lost)
  function netUnit(d, p, imprisoned) {
    if (imprisoned) return d.nums.includes(p) ? 0 : -1;
    if (d.nums.includes(p)) return d.payout;
    if (W.zeros.indexOf(p) >= 0 && d.kind === 'even' && W.zeroRule === 'partage') return -0.5;
    if (W.zeros.indexOf(p) >= 0 && d.kind === 'even' && W.zeroRule === 'prison') {
      // the stake is freed if the following spin wins it — known when that spin is set too
      const f = setSpin(1);
      return -(1 - (f !== null ? (d.nums.includes(f) ? 1 : 0) : betEV({ nums: d.nums, payout: 0, kind: 'x' }, W).p));
    }
    return -1;
  }
  // Net result (in $) for each pocket given current bets
  function outcomeMap() {
    const m = {};
    W.present.forEach(p => { m[p] = 0; });
    group.list().forEach(s => {
      if (!s.amount) return;
      const d = defs[s.id];
      W.present.forEach(p => { m[p] += s.amount * netUnit(d, p, !!prison[s.id]); });
    });
    return m;
  }

  function refresh() {
    els.spin.firstChild.textContent = group.total() <= 0 && group.last ? 'Rebet & Spin ' : 'Spin ';
    clear(els.hist);
    history.slice(0, 18).forEach((n, i) => els.hist.appendChild(h('span', { class: 'rh-n ' + color(n) + (i === 0 ? ' last' : '') }, lbl(n))));
    const total = group.total();
    const m = outcomeMap();
    Object.keys(numEls).forEach(k => {
      const el = numEls[k];
      el.classList.remove('mapwin', 'maplose', 'mapeven');
      el.removeAttribute('data-net');
      if (showMap && total > 0 && m[k] !== undefined) {
        const v = m[k];
        el.classList.add(v > 0.004 ? 'mapwin' : v < -0.004 ? 'maplose' : 'mapeven');
        el.dataset.net = (v >= 0 ? '+' : '−') + Math.abs(Math.round(v));
      }
    });
    renderOdds(m);
  }

  // =====================================================================
  //  ODDS PANEL
  // =====================================================================
  function typeEdges() {
    const out = {};
    Object.values(defs).forEach(d => {
      const t = d.kind === 'even' ? 'even' : d.type;
      const e = edgeOf(d);
      if (!out[t]) out[t] = { min: e, max: e, n: 0, sum: 0, pay: d.payout, k: d.nums.length };
      out[t].min = Math.min(out[t].min, e); out[t].max = Math.max(out[t].max, e); out[t].n++; out[t].sum += e;
    });
    return out;
  }
  function renderOdds(m) {
    if (!odds) return;
    const N = W.present.length;
    const nodes = [];
    const active = group.list().filter(s => s.amount > 0);
    const total = group.total();
    const te = typeEdges();
    const bestType = Object.entries(te).sort((a, b) => a[1].min - b[1].min)[0];
    let rec, det;
    if (bestType && bestType[1].min < -1e-9) { rec = 'Player edge!'; det = 'With this wheel the best ' + bestType[0] + ' bet has a <b class="pos">player advantage of ' + fmtPct(-bestType[1].min, 2) + '</b>' + (W.equal ? ' — the payouts exceed the true odds.' : ' — the biased pockets make some numbers worth betting.'); }
    else if (W.zkey === '0,37' || W.zeros.length >= 2) { rec = 'Switch wheels'; det = 'Extra zeros raise the edge to <b>' + fmtPct(te.straight.min, 2) + '</b> per bet. A single-zero wheel is 2.70%, and French even-money bets (La Partage / En Prison) about 1.35–1.39%.'; }
    else if (W.zeroRule !== 'none') { rec = 'Even-money bets'; det = (W.zeroRule === 'partage' ? 'La Partage returns half' : 'En Prison imprisons') + ' even-money bets when zero hits, cutting their edge to <b>' + fmtPct(te.even.min, 2) + '</b>. Inside bets, dozens and columns stay at ' + fmtPct(te.straight.min, 2) + '.'; }
    else if (!W.zeros.length && W.equal && W.stdPays) { rec = 'A fair game'; det = 'With no zero and standard payouts every bet is exactly break-even (EV 0). The zero pocket is the entire house edge.'; }
    else { rec = 'Every bet: ' + fmtPct(te.straight.min, 2); det = 'On this wheel every bet with standard payouts has the same expected loss. Choose the French wheel and even-money bets to halve it.'; }
    nodes.push(U.recommend(rec, det, bestType && bestType[1].min < 0 ? '' : 'alt'));

    const forced = setSpin(0);
    const setNote = tail => {
      const up = rig ? rig.upcoming('spins') : [];
      const seq = up.map(v => (v === null || v === undefined || !W.has(v) ? '?' : '<span class="rh-n sm ' + color(v) + '">' + lbl(v) + '</span>')).slice(0, 8).join(' ');
      return U.note('<b class="gold">🎛 Set spin:</b> ' + (forced !== null ? 'the next spin lands on <span class="rh-n sm ' + color(forced) + '">' + lbl(forced) + '</span>' : 'the next spin is random') + (up.length > 1 ? ' · queue ' + seq + (up.length > 8 ? ' …' : '') : '') + (rig.repeats() ? ' (repeating)' : '') + '. ' + tail);
    };
    const armed = !!(rig && rig.armed() && rig.upcoming('spins').length);
    if (active.length) {
      const vals = W.present.map(p => m[p]);
      const ws = W.present.map(p => nextP(p));
      let pWin = 0, pLose = 0, ev = 0;
      vals.forEach((v, i) => { if (v > 0.004) pWin += ws[i]; else if (v < -0.004) pLose += ws[i]; ev += v * ws[i]; });
      const cover = group.list().filter(s => s.amount).reduce((set, s) => { defs[s.id].nums.forEach(n => { if (W.has(n)) set.add(n); }); return set; }, new Set()).size;
      const s = U.section('Your layout', { badge: (forced !== null ? 'set spin · ' : '') + fmtMoney(total) + ' bet' });
      if (armed) s.body.appendChild(setNote('The figures in this section follow the set spin.'));
      s.body.appendChild(U.statGrid([
        { label: 'Pockets covered', value: cover + ' / ' + N, cls: 'gold' },
        { label: 'P(profit)', value: fmtPct(pWin, 1), cls: 'pos' },
        { label: 'Expected', value: fmtMoney(ev, { sign: true }), cls: ev >= 0 ? 'pos' : 'neg' }]));
      s.body.appendChild(U.stackBar([
        { p: pWin, color: 'var(--green)', label: 'Profit', short: 'Win' },
        { p: Math.max(0, 1 - pWin - pLose), color: 'var(--blue)', label: 'Break even', short: '=' },
        { p: pLose, color: 'var(--red)', label: 'Loss', short: 'Loss' }]));
      const dist = {};
      vals.forEach((v, i) => { const k = Math.round(v * 100) / 100; dist[k] = (dist[k] || 0) + ws[i]; });
      const keys = Object.keys(dist).map(Number).sort((a, b) => a - b);
      s.body.appendChild(U.note('Possible results of this spin:'));
      s.body.appendChild(U.table(['Net', 'Probability'], keys.map(k => ({ cls: k > 0 ? 'hit' : '', cells: ['<span class="' + (k > 0 ? 'pos' : k < 0 ? 'neg' : 'zero') + '">' + fmtMoney(k, { sign: true }) + '</span>', fmtPct(dist[k], 2) + ' · ' + fmtOneIn(dist[k])] }))));
      const sd = Math.sqrt(vals.reduce((a, v, i) => a + ws[i] * (v - ev) * (v - ev), 0));
      s.body.appendChild(U.formula('Expected value & volatility', [
        'E[net] = Σ<sub>pockets</sub> P(pocket) · net(pocket) = <span class="r">' + fmtMoney(ev, { sign: true }) + '</span> = ' + GS.util.fmtSignedPct(ev / total, 2) + ' of ' + fmtMoney(total),
        'σ = √( Σ P(pocket)·(net − E)² ) = ' + fmtMoney(sd) + ' per spin',
        'Over 100 spins: expected ' + fmtMoney(ev * 100, { sign: true }) + ' ± ' + fmtMoney(sd * 10) + ' (1σ)']));
      nodes.push(s.el);
      const s2 = U.section('Bet by bet', { badge: forced !== null ? 'set spin' : '' });
      // with a set spin: the chance and the expected result of this spin; otherwise the bet's long-run edge
      s2.body.appendChild(U.table(['Bet', 'Amt', 'P(win)', 'Pays', forced !== null ? 'EV this spin' : 'Edge'], active.map(sp => {
        const d = defs[sp.id], b = betEV(d, W);
        let pw = b.p, last = GS.util.fmtSignedPct(-b.ev, 2);
        if (forced !== null) {
          pw = d.nums.includes(forced) ? 1 : 0;
          const e = netUnit(d, forced, !!prison[sp.id]);
          last = '<span class="' + U.evClass(e) + '">' + fmtMoney(e * sp.amount, { sign: true }) + '</span>';
        }
        return [d.name + (prison[sp.id] ? ' <span class="tag">prison</span>' : ''), fmtMoney(sp.amount), fmtPct(pw, 2), d.payout + ':1', last];
      })));
      s2.body.appendChild(U.formula('Why (almost) every bet costs the same', [
        'A bet covering k numbers pays (36/k − 1):1, so it returns 36/k × stake when it wins.',
        W.equal ? 'EV = (k/N)·(36/k) − 1 = 36/N − 1 = 36/' + N + ' − 1 = <span class="r">' + fmtEV(36 / N - 1, 4) + '</span>' : 'With weighted pockets: EV = Σ<sub>n∈bet</sub> w<sub>n</sub>/W · (pay + 1) − 1 — each number has its own probability.',
        W.zeroRule === 'partage' ? 'La Partage even-money: EV = P(win)·2 + P(zero)·½ − 1' : '',
        W.zeroRule === 'prison' ? 'En Prison even-money: EV = P(win)·2 + P(zero)·P(win) − 1 (the imprisoned stake is freed by a win on the next spin)' : '']));
      nodes.push(s2.el);
    }
    if (armed && !active.length) {
      const sx = U.section('Next spin', { badge: forced !== null ? 'set' : 'random', hold: false });
      sx.body.appendChild(setNote(forced !== null ? 'Any bet covering ' + lbl(forced) + ' wins on this spin (a straight-up pays ' + W.pays.straight + ':1); everything else loses' + (W.zeros.indexOf(forced) >= 0 && W.zeroRule !== 'none' ? ', except that even-money bets get the ' + (W.zeroRule === 'partage' ? 'La Partage half back' : 'En Prison treatment') : '') + '.' : 'Place bets to see what the set spins do to them.'));
      nodes.push(sx.el);
    }
    const s0 = U.section('Wheel & bet menu', { badge: N + ' pockets', collapsed: active.length > 0 });
    const order2 = ['straight', 'split', 'street', 'trio', 'corner', 'basket', 'topline', 'line', 'dozen', 'column', 'even'];
    const nm = { straight: 'Straight up', split: 'Split', street: 'Street', trio: 'Trio', corner: 'Corner', basket: 'First Four', topline: 'Top Line', line: 'Six line', dozen: 'Dozen', column: 'Column', even: 'Red/Black, Odd/Even, High/Low' };
    s0.body.appendChild(U.table(['Bet', 'Pays', 'House edge'], order2.filter(t => te[t]).map(t => {
      const e = te[t];
      const range = Math.abs(e.max - e.min) > 1e-6 ? GS.util.fmtSignedPct(e.min, 2) + ' … ' + GS.util.fmtSignedPct(e.max, 2) : GS.util.fmtSignedPct(e.min, 2);
      return { cls: e.min < -1e-9 ? 'hit' : '', cells: [nm[t], e.pay + ':1', range] };
    })));
    if (!W.equal) {
      const nums = W.present.slice().sort((a, b) => W.p(b) - W.p(a));
      s0.body.appendChild(U.note('Most likely pockets: ' + nums.slice(0, 5).map(n => '<span class="rh-n sm ' + color(n) + '">' + lbl(n) + '</span> ' + fmtPct(W.p(n), 2)).join(' ') + '. A straight-up on ' + lbl(nums[0]) + ' has EV ' + GS.util.fmtSignedPct(W.p(nums[0]) * (W.pays.straight + 1) - 1, 2) + '.'));
    }
    s0.body.appendChild(U.note('Hover any bet on the layout to see the numbers it covers. With bets down, the board becomes a <b>heat-map</b> of what you win or lose on every number. Build your own wheels in the 🛠 Workshop.'));
    nodes.push(s0.el);
    nodes.push(historySection());
    odds.set(nodes);
  }

  function historySection() {
    const N = W.present.length;
    const n = history.length;
    const s = U.section('Wheel statistics', { badge: n + ' spins', collapsed: true });
    if (!n) { s.body.appendChild(U.note('Spin a few times to build statistics (you can spin with no bets to watch).')); return s.el; }
    const counts = {}; W.present.forEach(p => { counts[p] = 0; });
    history.forEach(x => { if (counts[x] !== undefined) counts[x]++; });
    const reds = history.filter(x => color(x) === 'red').length, blacks = history.filter(x => color(x) === 'black').length, greens = n - reds - blacks;
    s.body.appendChild(U.stackBar([
      { p: reds / n, color: '#d8404f', label: 'Red', short: 'R' }, { p: blacks / n, color: '#2a2f38', label: 'Black', short: 'B' }, { p: greens / n, color: 'var(--green)', label: 'Green', short: 'G' }]));
    const sorted = W.present.slice().sort((a, b) => counts[b] - counts[a]);
    s.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'Hot numbers'), h('span', { html: sorted.slice(0, 5).map(x => '<span class="rh-n sm ' + color(x) + '">' + lbl(x) + '</span>×' + counts[x]).join(' ') })));
    s.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'Cold numbers'), h('span', { html: sorted.slice(-5).reverse().map(x => '<span class="rh-n sm ' + color(x) + '">' + lbl(x) + '</span>×' + counts[x]).join(' ') })));
    let k = 1; const c0 = color(history[0]);
    while (k < n && color(history[k]) === c0) k++;
    const pc = W.present.filter(x => color(x) === c0).reduce((a, x) => a + W.p(x), 0);
    const pRed = W.present.filter(x => color(x) === 'red').reduce((a, x) => a + W.p(x), 0);
    s.body.appendChild(U.note('Current streak: <b>' + k + '× ' + c0 + '</b> — probability ' + fmtPct(Math.pow(pc, k), 3) + ' (' + fmtOneIn(Math.pow(pc, k)) + '). The next spin is still ' + fmtPct(pRed, 2) + ' red: <b>the wheel has no memory</b> (gambler’s fallacy).'));
    // chi-square goodness-of-fit against THIS wheel's probabilities
    let chi = 0; W.present.forEach(p => { const E = n * W.p(p); chi += (counts[p] - E) * (counts[p] - E) / E; });
    const pv = GS.util.chiSquareP(chi, N - 1);
    s.body.appendChild(U.formula('Does the wheel behave as specified? χ² goodness-of-fit', [
      'χ² = Σ<sub>pockets</sub> (observed − expected)² / expected, expected = n · P(pocket)',
      'χ² = ' + chi.toFixed(2) + ' with ' + (N - 1) + ' degrees of freedom → p-value = <span class="r">' + pv.toFixed(3) + '</span>',
      n < 5 * N ? '<span class="c">Needs ≥ ' + 5 * N + ' spins (5 per pocket) for the test to be reliable.</span>' : (pv < 0.05 ? 'p &lt; 0.05: unusual deviation (with a correct RNG this happens 5% of the time).' : 'p ≥ 0.05: consistent with the wheel’s specification.')]));
    return s.el;
  }

  const RULES_HTML = `
<h4>How to play</h4><p>Place chips on the layout, then spin. Click (tap) to add the selected chip; right-click — or press and hold on a phone — to remove. Click the <i>lines</i> between numbers for splits, the outer edge of a column for a street, intersections for corners, and the outer edge between two columns for a six-line.</p>
<h4>Standard payouts</h4><table><tr><th>Bet</th><th>Numbers</th><th>Pays</th></tr>
<tr><td>Straight up</td><td>1</td><td>35:1</td></tr><tr><td>Split</td><td>2</td><td>17:1</td></tr><tr><td>Street / Trio</td><td>3</td><td>11:1</td></tr><tr><td>Corner / First Four</td><td>4</td><td>8:1</td></tr><tr><td>Top Line (American)</td><td>5</td><td>6:1</td></tr><tr><td>Six line</td><td>6</td><td>5:1</td></tr><tr><td>Dozen / Column</td><td>12</td><td>2:1</td></tr><tr><td>Red/Black · Odd/Even · 1–18/19–36</td><td>18</td><td>1:1</td></tr></table>
<h4>Wheels</h4><ul><li><b>European</b>: 37 pockets (single 0). House edge 2.70% on every bet.</li><li><b>French — La Partage</b>: even-money bets lose only half when 0 hits (1.35%).</li><li><b>French — En Prison</b>: on 0 an even-money bet is imprisoned for one spin; if it then wins, the stake is returned (1.39%).</li><li><b>American</b>: 38 pockets (0 and 00), 5.26%; Top Line 7.89%. <b>Triple zero</b>: 39 pockets, 7.69%.</li><li><b>Custom wheels</b> from the Workshop can remove numbers, add zeros, weight pockets (a biased wheel) or change payouts — the odds panel recomputes every edge.</li></ul>
<h4>Call bets (single-zero wheels)</h4><ul><li><b>Voisins du Zéro</b>: 17 numbers between 22 and 25 — 9 chips.</li><li><b>Tiers du Cylindre</b>: 12 numbers opposite zero — 6 splits.</li><li><b>Orphelins</b>: 1 + splits 6/9, 14/17, 17/20, 31/34 — 5 chips.</li><li><b>Jeu Zéro</b>: 0/3, 12/15, 26, 32/35 — 4 chips.</li><li><b>Neighbours</b>: a number and the two on each side of it on the wheel.</li></ul>`;

  GS.games = GS.games || {};
  GS.games.roulette = { id: 'roulette', name: 'Roulette', build, useElement };
})();
