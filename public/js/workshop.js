/* Workshop — create, edit and store decks, dice, roulette wheels and poker hand rankings, see how each one
   changes the odds and house edge, and send them to the games. */
(function () {
  'use strict';
  const { h, clear, fmtPct, fmtOneIn, fmtEV, fmtSignedPct, nCr } = GS.util;
  const C = GS.cards, U = GS.ui, EL = GS.el;

  const TABS = [
    { id: 'decks', name: 'Decks', icon: '🂠', blurb: 'Remove ranks, add suits, change how many copies of each card there are.' },
    { id: 'dice', name: 'Dice', icon: '⚄', blurb: 'Any faces, any values, any weights — fair, loaded or exotic.' },
    { id: 'wheels', name: 'Roulette wheels', icon: '◎', blurb: 'Choose the zeros, remove or weight pockets, change payouts and zero rules.' },
    { id: 'rankings', name: 'Hand rankings', icon: '♛', blurb: 'Order poker hands yourself — or by how rare they are in a given deck.' }];
  const state = { tab: 'decks', sel: { decks: 'std52', dice: 'd6', wheels: 'eu', rankings: 'standard' } };
  let root = null, els = {}, jobTok = null;

  function build(el) { root = el; render(); }
  function onShow(opts) {
    if (opts && opts.tab) { state.tab = opts.tab; if (opts.id) state.sel[opts.tab] = opts.id; }
    if (root) render();
  }
  function kindApi() { return EL[state.tab]; }
  function select(id) { state.sel[state.tab] = id; render(); }

  function render() {
    if (jobTok) jobTok.cancelled = true;
    clear(root);
    const api = kindApi();
    if (!api.exists(state.sel[state.tab])) state.sel[state.tab] = api.builtins[0].id;
    const tabs = h('div', { class: 'ws-tabs' }, TABS.map(t => h('button', { class: 'ws-tab' + (t.id === state.tab ? ' on' : ''), onclick: () => { state.tab = t.id; render(); } }, h('span', { class: 'ws-ti' }, t.icon), t.name)));
    const list = h('div', { class: 'ws-list' });
    api.list().forEach(item => {
      const on = item.id === state.sel[state.tab];
      list.appendChild(h('div', { class: 'ws-item' + (on ? ' on' : ''), onclick: () => select(item.id) },
        h('div', { class: 'ws-item-top' }, h('b', null, item.name), h('span', { class: 'tag ' + (item.builtin ? '' : 'gold') }, item.builtin ? 'built-in' : 'custom')),
        h('div', { class: 'ws-item-d' }, item.desc || summary(item))));
    });
    const newBtn = h('button', { class: 'btn primary', onclick: () => { const c = api.duplicate(api.builtins[0].id, 'My ' + TABS.find(t => t.id === state.tab).name.replace(/s$/, '').toLowerCase()); select(c.id); } }, '+ New');
    const blurb = TABS.find(t => t.id === state.tab).blurb;
    els.editor = h('div', { class: 'ws-editor' });
    els.analPanel = U.oddsPanel('How it changes the odds', { cls: 'ws-analysis', hold: false });
    els.analysis = els.analPanel.el;
    root.appendChild(h('div', { class: 'ws' },
      h('div', { class: 'ws-head' }, h('div', { class: 'game-title' }, '🛠 Workshop', h('small', null, blurb)), h('div', { class: 'spacer' }), tabs),
      h('div', { class: 'ws-body' },
        h('div', { class: 'ws-side' }, h('div', { class: 'ws-side-head' }, h('span', { class: 'pl-lbl dark' }, TABS.find(t => t.id === state.tab).name), newBtn), list),
        els.editor, els.analysis)));
    renderEditor();
  }
  function summary(item) {
    if (state.tab === 'decks') { const d = EL.decks.get(item.id); return d.N + ' cards · ' + d.suits.length + ' suits · ' + d.ranks.length + ' ranks'; }
    if (state.tab === 'dice') { const d = EL.dice.get(item.id); return d.faces.map(f => f.v).join(', '); }
    if (state.tab === 'wheels') { const w = EL.wheels.get(item.id); return w.present.length + ' pockets'; }
    return '';
  }

  function headerFor(item, editable) {
    const api = kindApi();
    const name = h('input', { type: 'text', class: 'ws-name', value: item.name, disabled: !editable, onchange: e => { item.name = e.target.value.replace(/[<>]/g, '').trim() || item.name; api.save(item); render(); } });
    return h('div', { class: 'ws-ed-head' }, name, h('div', { class: 'spacer' }),
      h('button', { class: 'btn ctl', onclick: () => { const c = api.duplicate(item.id); select(c.id); } }, '⧉ Duplicate' + (editable ? '' : ' to edit')),
      editable ? h('button', { class: 'btn ctl red', onclick: () => { if (confirm('Delete “' + item.name + '”?')) { api.remove(item.id); state.sel[state.tab] = api.builtins[0].id; render(); } } }, '🗑 Delete') : null);
  }
  function useRow(buttons) { return h('div', { class: 'ws-use' }, h('span', { class: 'pl-lbl dark' }, 'Use it in'), buttons); }
  function useBtn(label, view, kind, id, extra) {
    return h('button', { class: 'btn ctl', onclick: () => {
      const mod = view === 'pokerlab' ? GS.pokerlab : GS.games[view];
      if (mod && mod.useElement) mod.useElement(kind, id, extra);
      U.toast('Now using it in ' + label, 'ok');
      GS.app.show(view);
    } }, '▶ ' + label);
  }

  function renderEditor() {
    clear(els.editor);
    els.analPanel.set([]);
    const api = kindApi();
    const raw = JSON.parse(JSON.stringify(api.raw(state.sel[state.tab])));
    const editable = !raw.builtin;
    els.editor.appendChild(headerFor(raw, editable));
    if (!editable) els.editor.appendChild(U.note('Built-in elements are read-only. <b>Duplicate</b> this one to make an editable copy.', 'good'));
    if (state.tab === 'decks') deckEditor(raw, editable);
    else if (state.tab === 'dice') diceEditor(raw, editable);
    else if (state.tab === 'wheels') wheelEditor(raw, editable);
    else rankingEditor(raw, editable);
  }
  const saveRaw = raw => { EL[state.tab].save(raw); };

  // =====================================================================
  //  DECKS
  // =====================================================================
  function deckEditor(raw, editable) {
    const counts = raw.counts;
    const commit = () => { saveRaw(raw); drawMatrix(); deckAnalysis(EL.decks.get(raw.id)); updateList(); };
    const presentSuits = () => { const s = []; for (let x = 0; x < 8; x++) if (counts.some((n, id) => (id & 7) === x && n > 0)) s.push(x); return s; };
    const presentRanks = () => { const r = []; for (let x = 0; x < 13; x++) if (counts.some((n, id) => (id >> 3) === x && n > 0)) r.push(x); return r; };
    const setAll = fn => { for (let r = 0; r < 13; r++) for (let s = 0; s < 8; s++) counts[C.make(r, s)] = Math.max(0, Math.min(9, fn(r, s, counts[C.make(r, s)]))); };
    const matrix = h('div', { class: 'ws-matrix' });
    // Tap mode: on touch screens there is no right-click, so a toggle decides whether a tap adds or removes.
    // Right-click (or long-press where the browser fires contextmenu) always does the opposite of a tap.
    let removeMode = false;
    const step = sign => (sign > 0) !== removeMode ? 1 : -1;   // sign: +1 = tap/click, -1 = right-click
    const bump = (id, d) => { counts[id] = Math.max(0, Math.min(9, counts[id] + d)); };
    const tapAll = (ids, sign, e) => { if (e) e.preventDefault(); if (!editable) return; const d = step(sign); ids.forEach(id => bump(id, d)); commit(); };
    function drawMatrix() {
      clear(matrix);
      const t = h('table', { class: 'deck-mx' + (editable ? ' edit' : '') + (editable && removeMode ? ' rm' : '') });
      const hr = h('tr', null, h('th', null, ''));
      for (let s = 0; s < 8; s++) {
        const on = presentSuits().indexOf(s) >= 0;
        const suitIds = sign => {
          const rs = step(sign) > 0 ? presentRanks() : [];
          return (rs.length ? rs : [...Array(13).keys()]).map(r => C.make(r, s));
        };
        hr.appendChild(h('th', { class: 'sh ' + (C.SUIT_COLOR[s] === 'black' ? 'blk' : C.SUIT_COLOR[s]) + (on ? '' : ' off'), title: editable ? 'Click: add a copy of every rank in ' + C.SUIT_NAME[s] + ' · right-click: remove' : C.SUIT_NAME[s],
          onclick: () => tapAll(suitIds(1), 1),
          oncontextmenu: e => tapAll(suitIds(-1), -1, e) }, C.SUIT_SYM[s], h('small', null, C.SUIT_NAME[s])));
      }
      hr.appendChild(h('th', null, 'Σ'));
      t.appendChild(h('thead', null, hr));
      const tb = h('tbody');
      for (let r = 12; r >= 0; r--) {
        let tot = 0;
        const rankIds = sign => (step(sign) > 0 ? presentSuits() : [0, 1, 2, 3, 4, 5, 6, 7]).map(s => C.make(r, s));
        const tr = h('tr', null, h('th', { class: 'rh', title: editable ? 'Click: add one ' + C.RANK_NAME[r] + ' to every suit present · right-click: remove' : '',
          onclick: () => tapAll(rankIds(1), 1),
          oncontextmenu: e => tapAll(rankIds(-1), -1, e) }, C.RANK_LABEL[r]));
        for (let s = 0; s < 8; s++) {
          const id = C.make(r, s), n = counts[id]; tot += n;
          tr.appendChild(h('td', { class: 'c' + Math.min(n, 3) + ' ' + (C.SUIT_COLOR[s] === 'black' ? 'blk' : C.SUIT_COLOR[s]), title: C.str(id) + ': ' + n + (editable ? ' — click +1, right-click −1' : ''),
            onclick: () => tapAll([id], 1),
            oncontextmenu: e => tapAll([id], -1, e) }, n ? (n > 1 ? '×' + n : '●') : ''));
        }
        tr.appendChild(h('td', { class: 'sum' }, tot || ''));
        tb.appendChild(tr);
      }
      t.appendChild(tb);
      matrix.appendChild(t);
      const N = counts.reduce((a, b) => a + b, 0);
      matrix.appendChild(h('div', { class: 'ws-count' }, h('b', null, N + ' cards'), ' · ' + presentSuits().length + ' suits · ' + presentRanks().length + ' ranks' + (counts.some(n => n > 1) ? ' · contains duplicates' : '')));
    }
    drawMatrix();
    if (editable) {
      const P = (label, fn, title) => h('button', { class: 'btn ctl', title: title || '', onclick: () => { fn(); commit(); } }, label);
      els.editor.appendChild(h('div', { class: 'ws-presets' },
        h('span', { class: 'pl-lbl dark' }, 'Quick changes'),
        P('Standard 52', () => setAll((r, s) => s < 4 ? 1 : 0)),
        P('Remove the 10s', () => setAll((r, s, n) => r === 8 ? 0 : n), 'Spanish-21 style'),
        P('Short deck 6–A', () => setAll((r, s, n) => r < 4 ? 0 : n)),
        P('Remove face cards', () => setAll((r, s, n) => r >= 9 && r <= 11 ? 0 : n)),
        P('Double the aces', () => setAll((r, s, n) => r === 12 ? n * 2 : n)),
        P('Add a suit', () => { const ps = presentSuits(); const next = [0, 1, 2, 3, 4, 5, 6, 7].find(s => ps.indexOf(s) < 0); if (next === undefined) return; const rs = presentRanks(); rs.forEach(r => { counts[C.make(r, next)] = 1; }); }),
        P('Remove a suit', () => { const ps = presentSuits(); const s = ps[ps.length - 1]; if (ps.length <= 1) return; for (let r = 0; r < 13; r++) counts[C.make(r, s)] = 0; }),
        P('×2 copies', () => setAll((r, s, n) => n * 2)),
        P('Halve copies', () => setAll((r, s, n) => Math.max(n ? 1 : 0, Math.floor(n / 2))))));
    }
    if (editable) {
      const modeBtn = (rm, label, title) => h('button', { class: 'btn ctl ws-mode-btn' + (rm ? ' rm' : '') + (removeMode === rm ? ' on' : ''), title, 'aria-pressed': String(removeMode === rm),
        onclick: () => { if (removeMode === rm) return; removeMode = rm; mode.querySelectorAll('.ws-mode-btn').forEach(b => { const on = b.classList.contains('rm') === rm; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }); drawMatrix(); } }, label);
      const mode = h('div', { class: 'ws-mode' }, h('span', { class: 'pl-lbl dark' }, 'Tap to'),
        modeBtn(false, '＋ Add', 'Tapping a cell or header adds cards'),
        modeBtn(true, '− Remove', 'Tapping a cell or header removes cards'));
      els.editor.appendChild(mode);
    }
    els.editor.appendChild(matrix);
    if (editable) els.editor.appendChild(U.note('Tap a cell to add a copy of that card — switch <b>Tap to</b> to <b>− Remove</b> to take copies away (on a computer, right-click also removes). Tap a rank or suit header to add/remove a whole row or column. Suits beyond the standard four (★ ✚ ☾ ✿) create a <b>rules variant</b>: five of a kind becomes possible, and duplicate cards make flush houses and flush fives possible. Straights use the ranks present in the deck (A-6-7-8-9 is the low straight in a short deck).'));
    els.editor.appendChild(useRow([useBtn('Blackjack', 'blackjack', 'decks', raw.id), useBtn('Baccarat', 'baccarat', 'decks', raw.id), useBtn('Three Card Poker', 'threecard', 'decks', raw.id), useBtn('Ultimate Hold’em', 'uth', 'decks', raw.id), useBtn('Video Poker', 'videopoker', 'decks', raw.id), useBtn('Poker Odds Lab', 'pokerlab', 'decks', raw.id)]));
    deckAnalysis(EL.decks.get(raw.id));
  }
  function updateList() {
    const items = root.querySelectorAll('.ws-item');
    const list = kindApi().list();
    items.forEach((el, i) => { const it = list[i]; if (it) { el.querySelector('b').textContent = it.name; el.querySelector('.ws-item-d').textContent = it.desc || summary(it); } });
  }

  function deckAnalysis(deck) {
    if (deck.N < 10) { els.analPanel.set([U.note('Add at least 10 cards to analyse this deck.', 'warn')]); return; }
    const nodes = [];
    const std = EL.decks.get('std52');
    // Blackjack
    const s1 = U.section('Blackjack', { badge: '6 decks · H17 DAS LS 3:2' });
    const R = { decks: 6, h17: true, das: true, surrender: 'late', bjPays: 1.5, maxHands: 4, rsa: false, hsa: false, dbl: 'any', peek: true };
    try {
      const e = GS.bjEngine.computeEdgeSync(R, deck.counts), e0 = GS.bjEngine.computeEdgeSync(R, std.counts);
      const comp = GS.bjEngine.compFromCounts(deck.counts), N = deck.N;
      const pBJ = 2 * comp[1] / N * comp[10] / (N - 1);
      s1.body.appendChild(U.statGrid([
        { label: 'House edge', value: fmtPct(e.houseEdge, 2), cls: e.houseEdge > 0 ? 'neg' : 'pos' },
        { label: 'vs standard', value: fmtSignedPct(e.houseEdge - e0.houseEdge, 2), cls: e.houseEdge > e0.houseEdge ? 'neg' : 'pos' },
        { label: 'P(natural)', value: fmtPct(pBJ, 2), cls: 'gold' }]));
      s1.body.appendChild(U.note('Ten-value density ' + fmtPct(comp[10] / N, 1) + ' (standard 30.8%), aces ' + fmtPct(comp[1] / N, 1) + ' (7.7%). Tens and aces favour the player; small cards favour the dealer. Exact analysis of every initial deal.'));
    } catch (err) { s1.body.appendChild(U.note('Not analysable: ' + err.message, 'warn')); }
    nodes.push(s1.el);
    // Baccarat
    const s2 = U.section('Baccarat', { badge: '8 decks' });
    const cnt8 = new Int16Array(C.NID); for (let i = 0; i < C.NID; i++) cnt8[i] = deck.counts[i] * 8;
    const r = GS.bacEngine.outcomeProbs(GS.bacEngine.valCounts(cnt8));
    const ev = GS.bacEngine.betEVs(r, GS.bacEngine.pairOdds(cnt8), { mode: 'comm5', tiePays: 8 });
    s2.body.appendChild(U.stackBar([{ p: r.player, color: 'var(--blue)', label: 'Player', short: 'P' }, { p: r.tie, color: 'var(--green)', label: 'Tie', short: 'T' }, { p: r.banker, color: 'var(--red)', label: 'Banker', short: 'B' }]));
    s2.body.appendChild(U.table(['Bet', 'P(win)', 'House edge'], [['Banker (5%)', fmtPct(r.banker, 3), fmtSignedPct(-ev.banker, 3)], ['Player', fmtPct(r.player, 3), fmtSignedPct(-ev.player, 3)], ['Tie 8:1', fmtPct(r.tie, 3), fmtSignedPct(-ev.tie, 3)]]));
    nodes.push(s2.el);
    // Poker
    const s3 = U.section('Poker — five-card hands', { badge: 'exact · C(' + deck.N + ',5) = ' + GS.util.fmtBig(nCr(deck.N, 5)) });
    const cc = GS.eval.catCounts5(deck);
    const stdOrder = [11, 10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
    const rows = stdOrder.filter(c => cc.counts[c] > 0 || c <= 8).map(c => ({ cls: cc.counts[c] ? '' : 'na', cells: [GS.eval.CAT_NAMES[c], cc.counts[c] ? Math.round(cc.counts[c]).toLocaleString() : '—', cc.counts[c] ? fmtPct(cc.p[c], cc.p[c] < 0.001 ? 4 : 2) : 'impossible', cc.counts[c] ? fmtOneIn(cc.p[c]) : ''] }));
    s3.body.appendChild(U.table(['Hand', 'Combos', 'Prob.', 'Odds'], rows));
    const inv = [];
    for (let i = 0; i < stdOrder.length; i++) for (let j = i + 1; j < stdOrder.length; j++) {
      const hi = stdOrder[i], lo = stdOrder[j];
      if (cc.counts[hi] > 0 && cc.counts[lo] > 0 && cc.p[lo] < cc.p[hi]) inv.push(GS.eval.CAT_NAMES[lo] + ' is rarer than ' + GS.eval.CAT_NAMES[hi]);
    }
    s3.body.appendChild(U.note(inv.length ? '<b class="gold">Ranking no longer matches rarity:</b> ' + inv.slice(0, 4).join('; ') + '. Create a hand ranking “by rarity” for this deck in the Hand rankings tab.' : 'The standard ranking still orders these hands from rarest to most common.', inv.length ? 'warn' : 'good'));
    nodes.push(s3.el);
    // Three card poker
    const s4 = U.section('Three Card Poker', { badge: 'exact' });
    const c3 = GS.eval.catCounts3(deck);
    const PP = [0, 1, 3, 6, 30, 40];
    let ppEV = 0, any = 0; c3.p.forEach((p, i) => { ppEV += p * PP[i]; if (PP[i]) any += p; }); ppEV -= 1 - any;
    s4.body.appendChild(U.table(['Hand', 'Prob.'], [5, 4, 3, 2, 1, 0].map(i => [GS.eval.TCP_NAMES[i], fmtPct(c3.p[i], 3)])));
    s4.body.appendChild(U.note('Pair Plus (1-3-6-30-40) with this deck: EV ' + fmtEV(ppEV, 4) + ' → house edge ' + fmtSignedPct(-ppEV, 2) + ' (standard 7.28%).'));
    nodes.push(s4.el);
    els.analPanel.set(nodes);
  }

  // =====================================================================
  //  DICE
  // =====================================================================
  function diceEditor(raw, editable) {
    const rows = h('div', { class: 'ws-faces' });
    const commit = () => { saveRaw(raw); draw(); diceAnalysis(EL.dice.get(raw.id)); updateList(); };
    function draw() {
      clear(rows);
      const W = raw.faces.reduce((a, f) => a + (+f.w || 0), 0) || 1;
      raw.faces.forEach((f, i) => {
        rows.appendChild(h('div', { class: 'ws-face' },
          h('div', { class: 'die mini' + (f.v >= 1 && f.v <= 6 ? '' : ' num') }, f.v >= 1 && f.v <= 6 ? pips(f.v) : h('b', null, String(f.v))),
          h('label', null, 'Value', h('input', { type: 'number', step: 1, min: -20, max: 40, value: f.v, disabled: !editable, onchange: e => { f.v = Math.round(+e.target.value || 0); commit(); } })),
          h('label', null, 'Weight', h('input', { type: 'number', step: 0.05, min: 0, value: f.w, disabled: !editable, onchange: e => { f.w = Math.max(0, +e.target.value || 0); commit(); } })),
          h('span', { class: 'ws-face-p' }, fmtPct((+f.w || 0) / W, 2)),
          editable && raw.faces.length > 1 ? h('button', { class: 'icon-btn', title: 'Remove face', onclick: () => { raw.faces.splice(i, 1); commit(); } }, '✕') : null));
      });
      if (editable) rows.appendChild(h('div', { class: 'ws-face-add' },
        h('button', { class: 'btn ctl', onclick: () => { const mx = Math.max(0, ...raw.faces.map(f => f.v)); raw.faces.push({ v: mx + 1, w: 1 }); commit(); } }, '+ Add face'),
        h('button', { class: 'btn ctl', onclick: () => { raw.faces.forEach(f => { f.w = 1; }); commit(); } }, 'Make fair'),
        h('button', { class: 'btn ctl', onclick: () => { const f = raw.faces[raw.faces.length - 1]; f.w = (+f.w || 1) * 1.5; commit(); } }, 'Load the last face ×1.5'),
        h('button', { class: 'btn ctl', onclick: () => { raw.faces = [1, 2, 3, 4, 5, 6].map(v => ({ v, w: 1 })); commit(); } }, 'Reset to d6')));
    }
    draw();
    els.editor.appendChild(rows);
    els.editor.appendChild(U.note('Each face has a value and a relative weight (probability ∝ weight). Values can repeat (e.g. 1,2,2,3,3,4). In craps, totals outside 2–12 are treated as “no roll”.'));
    els.editor.appendChild(useRow([useBtn('Craps (both dice)', 'craps', 'dice', raw.id), useBtn('Craps (die A only)', 'craps', 'dice', raw.id, 'A'), useBtn('Craps (die B only)', 'craps', 'dice', raw.id, 'B')]));
    diceAnalysis(EL.dice.get(raw.id));
  }
  const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  function pips(v) { const out = []; for (let i = 1; i <= 9; i++) out.push(h('span', { class: PIPS[v].includes(i) ? 'pip' : 'pip off' })); return out; }
  function diceAnalysis(d) {
    if (!d.faces.length) { els.analPanel.set([U.note('Give the die at least one face with a positive weight.', 'warn')]); return; }
    const nodes = [];
    const vals = Object.keys(d.dist).map(Number).sort((a, b) => a - b);
    const mean = vals.reduce((a, v) => a + v * d.dist[v], 0), vr = vals.reduce((a, v) => a + (v - mean) * (v - mean) * d.dist[v], 0);
    const s0 = U.section('This die', { badge: 'mean ' + mean.toFixed(3) });
    s0.body.appendChild(U.columnChart(vals.map(v => ({ label: v, p: d.dist[v] })), { d: 1, cls: 'short' }));
    s0.body.appendChild(U.note('Mean ' + mean.toFixed(3) + ' (fair d6: 3.5) · variance ' + vr.toFixed(3) + ' (fair d6: 2.917).'));
    nodes.push(s0.el);
    const fair = EL.dice.get('d6');
    const pairs = [['Two of these dice', d, d], ['This die + a fair d6', d, fair]];
    pairs.forEach(([title, a, b]) => {
      const M = GS.crapsEngine.model(a, b), M0 = GS.crapsEngine.STD;
      const s = U.section(title, { badge: 'P(7) ' + fmtPct(M.w(7), 2) });
      const items = [];
      for (let t = 2; t <= 12; t++) items.push({ label: t, p: M.w(t), cls: M.w(t) > M0.w(t) + 1e-9 ? 'good' : M.w(t) < M0.w(t) - 1e-9 ? 'bad' : 'dim', title: t + ': ' + fmtPct(M.w(t), 2) + ' vs fair ' + fmtPct(M0.w(t), 2) });
      s.body.appendChild(U.columnChart(items, { d: 1 }));
      s.body.appendChild(U.note('Green = more likely than with fair dice, red = less likely.' + (M.noRoll > 1e-9 ? ' ' + fmtPct(M.noRoll, 2) + ' of throws total outside 2–12 (no roll in craps).' : '')));
      const bt = GS.crapsEngine.betTable(M, { field12: 3, ats: '34-34-175' }), bt0 = GS.crapsEngine.betTable(M0, { field12: 3, ats: '34-34-175' });
      const rows = [['Pass Line', 'pass'], ["Don't Pass", 'dontPass'], ['Odds on 6', 'odds6'], ['Place 6', 'place6'], ['Field', 'field'], ['Any 7', 'any7'], ['Hard 8', 'hard8'], ['Fire Bet', 'fire']];
      s.body.appendChild(U.table(['Craps bet', 'House edge', 'Fair dice'], rows.map(([n, k]) => ({ cls: bt[k].ev > 1e-9 ? 'hit' : '', cells: [n, '<span class="' + (bt[k].ev > 1e-9 ? 'pos' : '') + '">' + fmtSignedPct(-bt[k].ev, 2) + '</span>', '<span class="muted-s">' + fmtSignedPct(-bt0[k].ev, 2) + '</span>'] }))));
      nodes.push(s.el);
    });
    els.analPanel.set(nodes);
  }

  // =====================================================================
  //  WHEELS
  // =====================================================================
  function wheelEditor(raw, editable) {
    const commit = () => { saveRaw(raw); draw(); wheelAnalysis(EL.wheels.get(raw.id)); updateList(); };
    const wmap = () => { const m = {}; raw.pockets.forEach(([n, w]) => { m[n] = w; }); return m; };
    const setW = (n, w) => { const i = raw.pockets.findIndex(x => x[0] === n); if (w <= 0) { if (i >= 0) raw.pockets.splice(i, 1); } else if (i >= 0) raw.pockets[i][1] = w; else raw.pockets.push([n, w]); };
    const grid = h('div', { class: 'ws-wheel' });
    const RED = GS.rouletteEngine.RED;
    let selN = null;
    const detail = h('div', { class: 'ws-pocket-detail' });
    function draw() {
      clear(grid);
      const m = wmap();
      const cell = n => {
        const w = m[n] || 0;
        const col = n === 0 || n >= 37 ? 'green' : RED.has(n) ? 'red' : 'black';
        return h('button', { class: 'wp ' + col + (w ? '' : ' off') + (selN === n ? ' sel' : ''), title: EL.wheelLabel(n) + (w ? ' — weight ' + w : ' — not on the wheel'),
          onclick: () => { selN = n; draw(); },
          oncontextmenu: e => { e.preventDefault(); if (!editable) return; setW(n, w ? 0 : 1); commit(); } }, EL.wheelLabel(n), w && Math.abs(w - 1) > 1e-9 ? h('small', null, '×' + (+w).toFixed(2).replace(/\.?0+$/, '')) : null);
      };
      grid.appendChild(h('div', { class: 'wp-zeros' }, [38, 37, 0].map(cell)));
      const nums = h('div', { class: 'wp-nums' });
      for (let r = 0; r < 3; r++) for (let c = 0; c < 12; c++) nums.appendChild(cell(3 * c + (3 - r)));
      grid.appendChild(nums);
      clear(detail);
      if (selN !== null) {
        const w = m[selN] || 0;
        detail.appendChild(h('div', { class: 'ws-pd' }, h('b', null, 'Pocket ' + EL.wheelLabel(selN)),
          editable ? h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: w > 0, onchange: e => { setW(selN, e.target.checked ? 1 : 0); commit(); } }), 'on the wheel') : h('span', null, w ? 'on the wheel' : 'not on the wheel'),
          h('label', null, 'Weight ', h('input', { type: 'number', min: 0, step: 0.1, value: w, disabled: !editable || !w, onchange: e => { setW(selN, Math.max(0.01, +e.target.value || 1)); commit(); } })),
          h('span', { class: 'muted-s' }, w ? 'P = ' + fmtPct(EL.wheels.get(raw.id).p(selN), 3) : '')));
      } else detail.appendChild(U.note('Click a pocket to edit its weight' + (editable ? '; right-click toggles it on/off the wheel' : '') + '.'));
    }
    draw();
    els.editor.appendChild(grid);
    els.editor.appendChild(detail);
    if (editable) {
      const P = (label, fn) => h('button', { class: 'btn ctl', onclick: () => { fn(); commit(); } }, label);
      const base = zs => { raw.pockets = zs.concat(Array.from({ length: 36 }, (_, i) => i + 1)).map(n => [n, 1]); };
      els.editor.appendChild(h('div', { class: 'ws-presets' }, h('span', { class: 'pl-lbl dark' }, 'Layouts'),
        P('Single zero', () => base([0])), P('0 and 00', () => base([0, 37])), P('0, 00, 000', () => base([0, 37, 38])), P('No zero', () => base([])),
        P('Bias a random pocket ×1.5', () => { const ps = raw.pockets.filter(x => x[1] > 0); const x = ps[Math.floor(Math.random() * ps.length)]; x[1] = +(x[1] * 1.5).toFixed(3); selN = x[0]; }),
        P('Remove all bias', () => raw.pockets.forEach(x => { x[1] = 1; }))));
    }
    const pays = Object.assign({}, EL.STD_PAYS, raw.pays || {});
    raw.pays = pays;
    const PN = { straight: 'Straight up', split: 'Split', street: 'Street', trio: 'Trio', corner: 'Corner', basket: 'First Four', topline: 'Top Line', line: 'Six line', dozen: 'Dozen', column: 'Column', even: 'Even money' };
    els.editor.appendChild(h('div', { class: 'ws-pays' }, h('div', { class: 'rf-section' }, 'Payouts (to 1)'),
      h('div', { class: 'ws-pays-grid' }, Object.keys(PN).map(k => h('label', null, PN[k], h('input', { type: 'number', min: 0, step: 0.5, value: pays[k], disabled: !editable, onchange: e => { pays[k] = Math.max(0, +e.target.value || 0); commit(); } })))),
      h('label', { class: 'rf-row' }, h('span', { class: 'rf-l' }, 'When a zero hits, even-money bets'),
        U.selectEl([{ value: 'none', label: 'lose (standard)' }, { value: 'partage', label: 'lose half (La Partage)' }, { value: 'prison', label: 'go to prison (En Prison)' }], raw.zeroRule || 'none', v => { if (!editable) return; raw.zeroRule = v; commit(); }))));
    els.editor.appendChild(useRow([useBtn('Roulette', 'roulette', 'wheels', raw.id)]));
    wheelAnalysis(EL.wheels.get(raw.id));
  }
  function wheelAnalysis(W) {
    if (W.present.length < 2) { els.analPanel.set([U.note('Add pockets to the wheel to analyse it.', 'warn')]); return; }
    const nodes = [];
    const RED = GS.rouletteEngine.RED;
    const be = (nums, type, kind) => GS.rouletteEngine.betEV({ nums, payout: W.pays[type], kind: kind || 'inside' }, W);
    const s = U.section('House edge by bet', { badge: W.present.length + ' pockets' });
    const straights = W.present.map(n => [n, be([n], 'straight')]);
    const sMin = Math.min(...straights.map(x => -x[1].ev)), sMax = Math.max(...straights.map(x => -x[1].ev));
    const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
    const evens = [['Red', [...RED]], ['Black', range(1, 36).filter(n => !RED.has(n))], ['Odd', range(1, 36).filter(n => n % 2)], ['Even', range(1, 36).filter(n => n % 2 === 0)], ['1–18', range(1, 18)], ['19–36', range(19, 36)]];
    const dz = [['1st 12', range(1, 12)], ['2nd 12', range(13, 24)], ['3rd 12', range(25, 36)]];
    const rows = [['Straight up (' + W.pays.straight + ':1)', sMin, sMax]];
    const ev = evens.map(([n, nums]) => [n, -be(nums, 'even', 'even').ev]);
    rows.push(['Even money (' + W.pays.even + ':1)', Math.min(...ev.map(x => x[1])), Math.max(...ev.map(x => x[1]))]);
    const dzE = dz.map(([n, nums]) => -be(nums, 'dozen').ev);
    rows.push(['Dozens (' + W.pays.dozen + ':1)', Math.min(...dzE), Math.max(...dzE)]);
    const spl = -be([17, 20], 'split').ev, cor = -be([17, 18, 20, 21], 'corner').ev, st = -be([16, 17, 18], 'street').ev, ln = -be([16, 17, 18, 19, 20, 21], 'line').ev;
    rows.push(['Split 17/20 (' + W.pays.split + ':1)', spl, spl], ['Street 16-18 (' + W.pays.street + ':1)', st, st], ['Corner 17-21 (' + W.pays.corner + ':1)', cor, cor], ['Six line 16-21 (' + W.pays.line + ':1)', ln, ln]);
    s.body.appendChild(U.table(['Bet', 'House edge'], rows.map(([n, a, b]) => ({ cls: a < -1e-9 ? 'hit' : '', cells: [n, Math.abs(a - b) > 1e-6 ? fmtSignedPct(a, 2) + ' … ' + fmtSignedPct(b, 2) : fmtSignedPct(a, 2)] }))));
    const pz = W.zeros.reduce((a, z) => a + W.p(z), 0);
    s.body.appendChild(U.note('P(a zero) = ' + fmtPct(pz, 3) + '. ' + (W.zeroRule === 'partage' ? 'La Partage halves even-money losses on zero.' : W.zeroRule === 'prison' ? 'En Prison gives imprisoned even-money bets a second chance.' : '') + (sMin < -1e-9 ? ' <b class="pos">Some bets now favour the player!</b>' : '')));
    nodes.push(s.el);
    if (!W.equal) {
      const s2 = U.section('Biased pockets');
      const best = straights.slice().sort((a, b) => b[1].ev - a[1].ev).slice(0, 6);
      s2.body.appendChild(U.table(['Pocket', 'P(hit)', 'Straight-up EV'], best.map(([n, r]) => ['<span class="rh-n sm ' + (n === 0 || n >= 37 ? 'green' : RED.has(n) ? 'red' : 'black') + '">' + EL.wheelLabel(n) + '</span>', fmtPct(r.p, 3), fmtSignedPct(r.ev, 2)])));
      s2.body.appendChild(U.note('Real biased wheels were famously exploited by recording thousands of spins. The roulette game’s χ² test checks results against <i>this</i> wheel’s probabilities.'));
      nodes.push(s2.el);
    }
    nodes.push(U.formula('Formula', ['EV(bet) = Σ<sub>n∈bet</sub> w<sub>n</sub>/W · (pay + 1) − 1', 'With equal weights and k numbers paying 36/k − 1: EV = 36/N − 1 for every bet.']));
    els.analPanel.set(nodes);
  }

  // =====================================================================
  //  HAND RANKINGS
  // =====================================================================
  function rankingEditor(raw, editable) {
    const basis = { deckId: GS.util.load('edgelab_ws_rank_deck', 'std52') };
    if (!EL.decks.exists(basis.deckId)) basis.deckId = 'std52';
    const list = h('div', { class: 'ws-rank' });
    let p7 = null;
    const commit = () => { saveRaw(raw); draw(); };
    function probs() { return GS.eval.catCounts5(EL.decks.get(basis.deckId), EL.rankings.get(raw.id)); }
    function draw() {
      clear(list);
      const R = EL.rankings.get(raw.id);
      const cc = probs();
      const order = raw.order.slice().reverse();   // highest first
      const off = new Set(raw.off || []);
      list.appendChild(h('div', { class: 'ws-rank-row head' }, h('span', null, '#'), h('span', null, 'Hand'), h('span', null, '5-card P'), h('span', null, '1 in'), h('span', null, '7-card P'), h('span', null, '')));
      order.forEach((cat, i) => {
        const p = cc.p[cat];
        const higher = order.slice(0, i).filter(c => !off.has(c));
        const inverted = !off.has(cat) && p > 0 && higher.some(c => cc.p[c] > 0 && cc.p[c] > p);
        list.appendChild(h('div', { class: 'ws-rank-row' + (off.has(cat) ? ' off' : '') + (inverted ? ' inv' : '') },
          h('span', { class: 'ws-rk' }, String(12 - i)),
          h('span', null, h('b', null, GS.eval.CAT_NAMES[cat]), h('small', null, GS.el.CAT_DESC[cat])),
          h('span', null, p > 0 ? fmtPct(p, p < 0.0001 ? 5 : 3) : 'impossible'),
          h('span', null, p > 0 ? fmtOneIn(p).replace('1 in ', '') : '—'),
          h('span', null, p7 ? (p7[cat] > 0 ? fmtPct(p7[cat], 3) : '—') : '…'),
          h('span', { class: 'ws-rank-btns' },
            editable ? h('button', { class: 'icon-btn', title: 'Move up', disabled: i === 0, onclick: () => { swap(cat, +1); } }, '▲') : null,
            editable ? h('button', { class: 'icon-btn', title: 'Move down', disabled: i === order.length - 1, onclick: () => { swap(cat, -1); } }, '▼') : null,
            editable && cat !== 0 ? h('label', { class: 'chk', title: 'Disable: hands of this kind fall back to the next category they satisfy' }, h('input', { type: 'checkbox', checked: !off.has(cat), onchange: e => { const s = new Set(raw.off || []); if (e.target.checked) s.delete(cat); else s.add(cat); raw.off = [...s]; commit(); } }), 'on') : null)));
      });
      const invs = order.filter((cat, i) => !off.has(cat) && cc.p[cat] > 0 && order.slice(0, i).some(c => !off.has(c) && cc.p[c] > cc.p[cat]));
      list.appendChild(U.note(invs.length ? '<b class="gold">Highlighted rows</b> are ranked below a more common hand in ' + EL.decks.get(basis.deckId).name + '. Use “Sort by rarity” to rank strictly by probability.' : 'This ranking orders every possible hand from rarest (top) to most common (bottom) for ' + EL.decks.get(basis.deckId).name + '.', invs.length ? 'warn' : 'good'));
      void R;
    }
    function swap(cat, dir) {
      const i = raw.order.indexOf(cat), j = i + dir;
      if (j < 0 || j >= raw.order.length) return;
      const t = raw.order[i]; raw.order[i] = raw.order[j]; raw.order[j] = t;
      p7 = null; commit(); run7();
    }
    function sortByRarity(src) {
      // iterate: category assignment depends on the ranking itself, so re-sort until stable
      for (let it = 0; it < 6; it++) {
        const p = src === 7 && p7 ? p7 : probs().p;
        const before = raw.order.join(',');
        const imp = raw.order.filter(c => !(p[c] > 0)), pos = raw.order.filter(c => p[c] > 0);
        pos.sort((a, b) => p[b] - p[a] || a - b);
        raw.order = pos.concat(imp.sort((a, b) => a - b));
        saveRaw(raw);
        if (raw.order.join(',') === before) break;
        if (src === 7) break;
      }
      p7 = null; draw(); run7();
    }
    const deckSel = U.selectEl(EL.options('decks'), basis.deckId, v => { basis.deckId = v; GS.util.store('edgelab_ws_rank_deck', v); p7 = null; draw(); run7(); });
    els.editor.appendChild(h('div', { class: 'ws-presets' }, h('span', { class: 'pl-lbl dark' }, 'Probabilities for'), deckSel,
      editable ? h('button', { class: 'btn ctl', onclick: () => sortByRarity(5) }, '⇅ Sort by rarity (5-card hands)') : null,
      editable ? h('button', { class: 'btn ctl', onclick: () => sortByRarity(7), title: 'Uses the simulated best-of-7 probabilities (Hold’em)' }, '⇅ Sort by rarity (7-card)') : null,
      editable ? h('button', { class: 'btn ctl', onclick: () => { raw.order = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]; raw.off = []; p7 = null; commit(); run7(); } }, 'Standard order') : null));
    els.editor.appendChild(list);
    els.editor.appendChild(U.note('Top = best hand. A hand is scored as the <b>highest-ranked category it satisfies</b> (a full house also contains three of a kind and a pair), so re-ordering really changes which hands win. 5-card probabilities are exact combinatorial counts; 7-card probabilities are the best five of seven (as in Hold’em), simulated with this ranking.'));
    els.editor.appendChild(useRow([useBtn('Ultimate Hold’em', 'uth', 'rankings', raw.id), useBtn('Three Card Poker (6 Card Bonus)', 'threecard', 'rankings', raw.id), useBtn('Poker Odds Lab', 'pokerlab', 'rankings', raw.id)]));
    draw();
    function run7() {
      if (jobTok) jobTok.cancelled = true;
      const tok = jobTok = { cancelled: false };
      const deck = EL.decks.get(basis.deckId), R = EL.rankings.get(raw.id);
      const ctx = GS.eval.context(deck, R);
      const cards = C.cardsFromCounts(deck.counts);
      if (cards.length < 7) return;
      const cnt = new Float64Array(12);
      const N = 200000;
      const pg = U.progress('Simulating 200,000 seven-card hands…');
      els.analPanel.set([pg.el]);
      const hand = new Array(7);
      function* g() {
        const rnd = GS.util.fastRand, L = cards.length;
        for (let i = 0; i < N; i++) {
          for (let k = 0; k < 7; k++) { const j = k + Math.floor(rnd() * (L - k)); const t = cards[k]; cards[k] = cards[j]; cards[j] = t; hand[k] = cards[k]; }
          cnt[ctx.cat(ctx.eval(hand, 7))]++;
          if ((i & 2047) === 2047) { pg.set(i / N); yield; }
        }
      }
      GS.util.runGen(g(), { token: tok }).then(ok => {
        if (!ok) return;
        p7 = Array.from(cnt, c => c / N);
        draw();
        rankingAnalysis(deck, R, p7);
      });
    }
    run7();
  }
  function rankingAnalysis(deck, R, p7) {
    const s = U.section('Hold’em best-of-seven', { badge: '200k simulated hands' });
    const order = R.order.slice().reverse();
    s.body.appendChild(U.table(['Hand (by this ranking)', 'P(7-card)', 'Odds'], order.filter(c => p7[c] > 0).map(c => [GS.eval.CAT_NAMES[c], fmtPct(p7[c], p7[c] < 0.001 ? 4 : 2), fmtOneIn(p7[c])])));
    s.body.appendChild(U.note('Standard error ≈ √(p(1−p)/200,000): about ±0.1 percentage points for common hands. With seven cards the ranking also decides <i>which</i> five cards are used, so these numbers change when you reorder categories.'));
    const s2 = U.section('How rarity orders these hands');
    const by5 = GS.eval.catCounts5(deck, R).p;
    const rk = arr => order.filter(c => arr[c] > 0).slice().sort((a, b) => arr[a] - arr[b]).map(c => GS.eval.CAT_SHORT[c]);
    s2.body.appendChild(U.note('<b>Rarest → most common (5 cards):</b> ' + rk(by5).join(' › ')));
    s2.body.appendChild(U.note('<b>Rarest → most common (best of 7):</b> ' + rk(p7).join(' › ')));
    s2.body.appendChild(U.note('Note that in Hold’em, “one pair” is more common than “high card” as a final hand — sorting purely by 7-card frequency would rank high card above a pair.'));
    els.analPanel.set([s.el, s2.el]);
  }

  GS.workshop = { build, onShow };
})();
