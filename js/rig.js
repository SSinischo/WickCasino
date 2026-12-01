/* "Set the outcome" — lets the player stack the deck, load the dice or pick the next spin, so any situation can be
   set up and studied. Every game asks the rig for the card / roll / pocket at the moment it draws; anything left
   on "random" is drawn normally. Rounds that used a set outcome are tagged in the history. */
(function () {
  'use strict';
  const { h, clear } = GS.util;
  const C = GS.cards;
  const U = GS.ui;

  const usedBy = {};          // game id -> true when the current round used a set outcome (cleared when recorded)
  const KEY = id => 'edgelab_rig_' + id;

  // ---------- helpers for the games ----------
  // Draw `want` from a Shoe if it is still in the unseen part, otherwise a random card.
  function drawFrom(shoe, want, label) {
    if (want === undefined || want === null || want < 0) return shoe.draw();
    if (shoe.pos >= shoe.cards.length) shoe.reset();
    const j = shoe.cards.indexOf(want, shoe.pos);
    if (j < 0) { U.toast((label ? label + ': ' : '') + C.str(want) + ' is not left in the shoe — dealt a random card', 'warn'); return shoe.draw(); }
    const t = shoe.cards[shoe.pos]; shoe.cards[shoe.pos] = shoe.cards[j]; shoe.cards[j] = t;
    return shoe.draw();
  }
  // Put chosen cards at fixed positions of a shuffled array deck. wants: [[pos, card|undefined], ...]
  function arrange(deck, wants) {
    const fixed = new Set();
    const missing = [];
    wants.forEach(([pos, c]) => {
      if (c === undefined || c === null || c < 0 || pos >= deck.length) return;
      let j = -1;
      for (let i = 0; i < deck.length; i++) if (deck[i] === c && !fixed.has(i)) { j = i; break; }
      if (j < 0) { missing.push(c); return; }
      const t = deck[pos]; deck[pos] = deck[j]; deck[j] = t;
      fixed.add(pos);
    });
    if (missing.length) U.toast(missing.map(C.str).join(' ') + ' not available in this deck — dealt at random', 'warn');
    return deck;
  }

  // ---------- the rig ----------
  // o: { game, type: 'cards' | 'dice' | 'wheel', title, hint,
  //      cards: groups: [{ label, slots: [{k, label}] } | { label, queue: 'name', n, item: i => label }], counts: () => Int16Array(NID) of available cards
  //      dice:  dice: () => [facesA, facesB] (arrays of face values), n (max rolls)
  //      wheel: pockets: () => [{ v, label, cls }], n (max spins)
  //      canEdit: () => null | message, onChange() }
  function create(o) {
    const st = Object.assign({ slots: {}, queues: {}, keep: false }, GS.util.load(KEY(o.game), {}));
    st.slots = st.slots || {}; st.queues = st.queues || {};
    let qi = {};
    const noun = o.type === 'dice' ? 'dice' : o.type === 'wheel' ? 'spin' : 'cards';
    const btn = h('button', { class: 'btn head-btn rig-btn', title: 'Set the outcome: choose the ' + (o.type === 'dice' ? 'next rolls' : o.type === 'wheel' ? 'next winning numbers' : 'cards that will be dealt') + ' to study any situation', onclick: () => open() });
    const save = () => GS.util.store(KEY(o.game), st);
    const count = () => Object.values(st.slots).filter(v => v !== null && v !== undefined).length +
      Object.values(st.queues).reduce((a, q) => a + q.filter(v => v !== null && v !== undefined).length, 0);
    function render() {
      const n = count();
      btn.classList.toggle('armed', n > 0);
      btn.textContent = '🎛 ' + (n ? (o.type === 'dice' ? n + ' roll' + (n > 1 ? 's' : '') + ' set' : o.type === 'wheel' ? n + ' spin' + (n > 1 ? 's' : '') + ' set' : n + ' card' + (n > 1 ? 's' : '') + ' set') + (st.keep ? ' ⟳' : '') : (o.type === 'dice' ? 'Set dice' : o.type === 'wheel' ? 'Set spin' : 'Set cards'));
      btn.title = n ? 'Outcome is set (' + (st.keep ? 'repeats every round' : 'used once, then random again') + ') — click to edit' : btn.title;
      if (o.onChange) o.onChange();
    }
    const mark = () => { usedBy[o.game] = true; };

    const api = {
      button: btn,
      armed: () => count() > 0,
      // call at the start of each round (restarts queue positions for repeating setups)
      begin() { qi = {}; },
      // a named card slot (consumed unless the setup repeats)
      card(k) {
        const v = st.slots[k];
        if (v === undefined || v === null) return undefined;
        if (!st.keep) { delete st.slots[k]; save(); render(); }
        mark();
        return v;
      },
      // next value of a queue (cards in order / dice rolls / spins)
      next(q) {
        const arr = st.queues[q] || [];
        if (!arr.length) return undefined;
        let v;
        if (st.keep) { const i = qi[q] || 0; if (o.type !== 'cards') { v = arr[i % arr.length]; qi[q] = i + 1; } else { v = arr[i]; qi[q] = i + 1; } }
        else { v = arr.shift(); while (arr.length && (arr[arr.length - 1] === null || arr[arr.length - 1] === undefined)) arr.pop(); save(); render(); }
        if (v === undefined || v === null) return undefined;
        mark();
        return v;
      },
      clear() { st.slots = {}; st.queues = {}; qi = {}; save(); render(); },
      render,
      // ----- read-only views for the odds panels (never consume anything) -----
      repeats: () => !!st.keep,
      // the value a named slot will deal, or undefined
      peek(k) { const v = st.slots[k]; return v === undefined || v === null ? undefined : v; },
      // every named slot that is set: { key: value }
      slots() { const o = {}; Object.keys(st.slots).forEach(k => { if (st.slots[k] !== null && st.slots[k] !== undefined) o[k] = st.slots[k]; }); return o; },
      // the queued values in the order they will be used, starting with the next one (null/undefined = random).
      // For a repeating dice/wheel sequence this is one full cycle starting at the current position.
      upcoming(q) {
        const arr = st.queues[q] || [];
        if (!arr.length) return [];
        if (!st.keep) return arr.slice();
        const i = qi[q] || 0;
        if (o.type === 'cards') return arr.slice(i);
        const out = [];
        for (let k = 0; k < arr.length; k++) out.push(arr[(i + k) % arr.length]);
        return out;
      },
      // a stable string describing everything that is set (for caching odds computed from it)
      signature() { return JSON.stringify([st.slots, st.queues, !!st.keep, qi]); }
    };

    // ---------- editor ----------
    function open() {
      const why = o.canEdit ? o.canEdit() : null;
      if (why) { U.toast(why, 'warn'); return; }
      const draft = { slots: Object.assign({}, st.slots), queues: {}, keep: st.keep };
      Object.keys(st.queues).forEach(k => { draft.queues[k] = st.queues[k].slice(); });
      const keepSw = U.switchEl(o.type === 'cards' ? 'Use this setup every round' : 'Repeat this sequence', draft.keep, v => { draft.keep = v; }, o.type === 'cards' ? 'Off: the cards are used once, then dealing is random again' : 'Off: each roll/spin is used once');
      let body;
      if (o.type === 'cards') body = cardsEditor(draft);
      else if (o.type === 'dice') body = diceEditor(draft);
      else body = wheelEditor(draft);
      const m = U.modal(o.title || 'Set the ' + noun, h('div', { class: 'rig-modal' },
        o.hint ? h('div', { class: 'op-note', html: o.hint }) : null,
        body,
        h('div', { class: 'rf-actions' }, keepSw, h('div', { class: 'spacer' }),
          h('button', { class: 'btn ghost', onclick: () => { draft.slots = {}; draft.queues = {}; body.redraw && body.redraw(); } }, 'Clear all'),
          h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
          h('button', { class: 'btn primary', onclick: () => {
            st.slots = {}; Object.keys(draft.slots).forEach(k => { if (draft.slots[k] !== null && draft.slots[k] !== undefined) st.slots[k] = draft.slots[k]; });
            st.queues = {};
            Object.keys(draft.queues).forEach(k => { const q = draft.queues[k].slice(); while (q.length && (q[q.length - 1] === null || q[q.length - 1] === undefined)) q.pop(); if (q.length) st.queues[k] = q; });
            st.keep = draft.keep; qi = {};
            save(); render(); m.close();
            const n = count();
            U.toast(n ? 'Outcome set — ' + n + ' ' + (o.type === 'cards' ? 'card' : o.type === 'dice' ? 'roll' : 'spin') + (n > 1 ? 's' : '') + (st.keep ? ', repeating' : ', used next') : 'Back to random', 'ok');
          } }, 'Apply'))), { wide: true });
    }

    // ----- cards -----
    function cardsEditor(draft) {
      const wrap = h('div', { class: 'rig-cards' });
      const slotList = [];   // {get, set, label, el}
      let active = 0;
      const slotsEl = h('div', { class: 'rig-slots' });
      const gridEl = h('div', { class: 'rig-grid' });
      const quick = h('input', { type: 'text', class: 'rig-quick', placeholder: 'Quick entry, e.g.  As Kh 10d 7c ?  (? = random)' });
      quick.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyQuick(); } });
      function build() {
        clear(slotsEl); slotList.length = 0;
        (o.groups || []).forEach(g => {
          const row = h('div', { class: 'rig-group' }, h('div', { class: 'rig-gl' }, g.label));
          const cells = h('div', { class: 'rig-cells' });
          if (g.slots) g.slots.forEach(s => slotList.push({ label: s.label, get: () => draft.slots[s.k], set: v => { draft.slots[s.k] = v; }, cells }));
          else {
            const q = draft.queues[g.queue] = draft.queues[g.queue] || [];
            for (let i = 0; i < g.n; i++) slotList.push({ label: g.item ? g.item(i) : '#' + (i + 1), get: () => q[i], set: v => { q[i] = v; }, cells });
          }
          row.appendChild(cells);
          slotsEl.appendChild(row);
        });
        slotList.forEach((s, i) => {
          s.el = h('button', { class: 'rig-slot', type: 'button', title: s.label, onclick: () => { active = i; paint(); } });
          s.cells.appendChild(s.el);
        });
        paint();
      }
      function used() { const u = new Int16Array(C.NID); slotList.forEach(s => { const v = s.get(); if (v !== undefined && v !== null) u[v]++; }); return u; }
      function paint() {
        slotList.forEach((s, i) => {
          const v = s.get();
          clear(s.el);
          s.el.classList.toggle('active', i === active);
          s.el.classList.toggle('set', v !== undefined && v !== null);
          s.el.appendChild(h('small', null, s.label));
          if (v !== undefined && v !== null) {
            s.el.appendChild(h('b', { class: 'cs ' + C.colorCls(v) }, C.str(v)));
            s.el.appendChild(h('i', { class: 'rig-x', title: 'Back to random', onclick: e => { e.stopPropagation(); s.set(undefined); active = i; paint(); } }, '×'));
          } else s.el.appendChild(h('b', { class: 'muted' }, '?'));
        });
        const avail = o.counts ? o.counts() : C.STD_COUNTS;
        const u = used();
        clear(gridEl);
        const suits = []; for (let s = 0; s < C.NSUIT; s++) { for (let r = 0; r < 13; r++) if (avail[C.make(r, s)] > 0) { suits.push(s); break; } }
        suits.forEach(s => {
          const row = h('div', { class: 'rig-row' });
          for (let r = 12; r >= 0; r--) {
            const c = C.make(r, s), left = (avail[c] || 0) - u[c];
            if (!(avail[c] > 0)) { row.appendChild(h('span', { class: 'rig-card none' })); continue; }
            row.appendChild(h('button', { type: 'button', class: 'rig-card ' + C.colorCls(c), disabled: left <= 0, title: C.str(c) + (avail[c] > 1 ? ' · ' + left + ' of ' + avail[c] + ' left' : ''), onclick: () => pick(c) },
              C.str(c), avail[c] > 1 ? h('sup', null, left) : null));
          }
          gridEl.appendChild(row);
        });
      }
      function pick(c) {
        if (!slotList.length) return;
        slotList[active].set(c);
        // advance to the next random slot
        for (let k = 1; k <= slotList.length; k++) { const j = (active + k) % slotList.length; const v = slotList[j].get(); if (v === undefined || v === null) { active = j; break; } }
        paint();
      }
      function applyQuick() {
        const toks = quick.value.trim().split(/[\s,]+/).filter(Boolean);
        const avail = o.counts ? o.counts() : C.STD_COUNTS;
        const bad = [];
        toks.forEach(t => {
          if (active >= slotList.length) return;
          if (t === '?' || t === '*' || t === '-') { slotList[active].set(undefined); active++; return; }
          const c = C.parse(t);
          if (c < 0 || !(avail[c] > 0)) { bad.push(t); return; }
          const u = used(); const cur = slotList[active].get();
          if (u[c] - (cur === c ? 1 : 0) >= avail[c]) { bad.push(t + ' (used)'); return; }
          slotList[active].set(c); active++;
        });
        if (active >= slotList.length) active = slotList.length - 1;
        if (bad.length) U.toast('Not understood: ' + bad.join(', '), 'warn');
        quick.value = '';
        paint();
      }
      build();
      wrap.append(slotsEl, h('div', { class: 'rig-quickrow' }, quick, h('button', { class: 'btn ctl', type: 'button', onclick: applyQuick }, 'Fill')), gridEl);
      wrap.redraw = build;
      return wrap;
    }

    // ----- dice -----
    function diceEditor(draft) {
      const wrap = h('div', { class: 'rig-dice' });
      const [fa, fb] = o.dice();
      const uniq = f => [...new Set(f)];
      const A = uniq(fa), B = uniq(fb);
      const std = A.join() === '1,2,3,4,5,6' && B.join() === '1,2,3,4,5,6';
      const max = o.n || 12;
      function q() { return (draft.queues.rolls = draft.queues.rolls || []); }
      function build() {
        clear(wrap);
        const list = h('div', { class: 'rig-rolls' });
        q().forEach((r, i) => {
          const sa = U.selectEl([{ value: '', label: 'random' }].concat(A.map(v => ({ value: v, label: String(v) }))), r && r[0] !== null ? r[0] : '', v => { q()[i] = [v === '' ? null : +v, q()[i] ? q()[i][1] : null]; build(); });
          const sb = U.selectEl([{ value: '', label: 'random' }].concat(B.map(v => ({ value: v, label: String(v) }))), r && r[1] !== null ? r[1] : '', v => { q()[i] = [q()[i] ? q()[i][0] : null, v === '' ? null : +v]; build(); });
          const sum = r && r[0] !== null && r[1] !== null ? '= ' + (r[0] + r[1]) : '';
          list.appendChild(h('div', { class: 'rig-roll' }, h('b', null, 'Roll ' + (i + 1)), sa, h('span', null, '+'), sb, h('span', { class: 'rig-sum' }, sum),
            h('button', { class: 'icon-btn', type: 'button', title: 'Remove', onclick: () => { q().splice(i, 1); build(); } }, '✕')));
        });
        if (!q().length) list.appendChild(h('div', { class: 'muted' }, 'No rolls set — every roll is random.'));
        wrap.appendChild(list);
        const add = (a, b) => { if (q().length >= max) { U.toast('Up to ' + max + ' rolls', 'warn'); return; } q().push([a, b]); build(); };
        const quick = h('div', { class: 'rig-presets' }, h('span', { class: 'muted' }, 'Add a roll: '),
          h('button', { class: 'btn ctl', type: 'button', onclick: () => add(null, null) }, '+ Pick faces'));
        if (std) [[1, 1, '2'], [1, 2, '3'], [2, 2, 'Hard 4'], [1, 3, 'Easy 4'], [2, 3, '5'], [3, 3, 'Hard 6'], [2, 4, 'Easy 6'], [3, 4, '7'], [4, 4, 'Hard 8'], [3, 5, 'Easy 8'], [4, 5, '9'], [5, 5, 'Hard 10'], [4, 6, 'Easy 10'], [5, 6, '11'], [6, 6, '12']]
          .forEach(([a, b, l]) => quick.appendChild(h('button', { class: 'btn ctl' + (a + b === 7 ? ' red' : ''), type: 'button', onclick: () => add(a, b) }, l)));
        wrap.appendChild(quick);
      }
      build();
      wrap.redraw = build;
      return wrap;
    }

    // ----- wheel -----
    function wheelEditor(draft) {
      const wrap = h('div', { class: 'rig-wheel' });
      const max = o.n || 12;
      function q() { return (draft.queues.spins = draft.queues.spins || []); }
      function build() {
        clear(wrap);
        const pockets = o.pockets();
        const lab = v => { const p = pockets.find(x => x.v === v); return p ? p.label : String(v); };
        const cls = v => { const p = pockets.find(x => x.v === v); return p ? p.cls : ''; };
        const seq = h('div', { class: 'rig-seq' }, h('b', null, 'Next spins: '));
        q().forEach((v, i) => seq.appendChild(h('span', { class: 'rig-pk ' + cls(v) }, (i + 1) + '. ' + lab(v), h('i', { class: 'rig-x', title: 'Remove', onclick: () => { q().splice(i, 1); build(); } }, '×'))));
        if (!q().length) seq.appendChild(h('span', { class: 'muted' }, 'none — every spin is random. Click pockets below to queue them.'));
        const grid = h('div', { class: 'rig-pockets' }, pockets.map(p => h('button', { type: 'button', class: 'rig-pk ' + p.cls, onclick: () => { if (q().length >= max) { U.toast('Up to ' + max + ' spins', 'warn'); return; } q().push(p.v); build(); } }, p.label)));
        wrap.append(seq, grid);
      }
      build();
      wrap.redraw = build;
      return wrap;
    }

    render();
    return api;
  }

  GS.rig = {
    create, drawFrom, arrange,
    // wallet calls this when a round is recorded: true if a set outcome was used in it
    consumeTag(game) { const u = !!usedBy[game]; delete usedBy[game]; return u; }
  };
})();
