/* Workshop elements: decks, dice, roulette wheels and poker hand rankings.
   Built-ins are read-only; player-made elements are stored in localStorage and can be used by every game. */
(function () {
  'use strict';
  const C = GS.cards;
  const KEY = 'edgelab_workshop_v1';
  const listeners = [];

  // Canonical poker categories (power order of the standard ranking = these ids)
  const CAT_NAMES = ['High Card', 'Pair', 'Two Pair', 'Three of a Kind', 'Straight', 'Flush', 'Full House', 'Four of a Kind', 'Straight Flush', 'Five of a Kind', 'Flush House', 'Flush Five'];
  const CAT_SHORT = ['High', 'Pair', '2 Pair', 'Trips', 'Straight', 'Flush', 'Full House', 'Quads', 'Str. Flush', '5 of a Kind', 'Flush House', 'Flush Five'];
  const CAT_DESC = ['No combination', 'Two cards of one rank', 'Two different pairs', 'Three cards of one rank', 'Five consecutive ranks', 'Five cards of one suit', 'Three of a kind plus a pair',
    'Four cards of one rank', 'Straight, all one suit', 'Five cards of one rank (needs 5+ suits or duplicates)', 'Full house, all one suit (needs duplicate cards)', 'Five of a kind, all one suit (needs duplicate cards)'];
  const NCAT = 12;

  let S = GS.util.load(KEY, null);
  if (!S || typeof S !== 'object') S = {};
  ['decks', 'dice', 'wheels', 'rankings'].forEach(k => { if (!Array.isArray(S[k])) S[k] = []; });
  // names are shown inside the games' odds-panel notes (HTML): angle brackets would be read as markup
  const cleanName = s => String(s || '').replace(/[<>]/g, '').trim();
  ['decks', 'dice', 'wheels', 'rankings'].forEach(k => S[k].forEach(o => { if (o && typeof o === 'object') o.name = cleanName(o.name) || 'Untitled'; }));
  const save = () => GS.util.store(KEY, S);
  const emit = (kind, id) => listeners.forEach(fn => { try { fn(kind, id); } catch (e) { console.error(e); } });

  // =====================================================================
  //  DECKS
  // =====================================================================
  function countsWith(fn) { const a = new Array(C.NID).fill(0); for (let r = 0; r < 13; r++) for (let s = 0; s < 8; s++) a[C.make(r, s)] = fn(r, s) || 0; return a; }
  const BUILTIN_DECKS = [
    { id: 'std52', name: 'Standard 52', desc: 'Four suits, 2 through Ace.', counts: countsWith((r, s) => s < 4 ? 1 : 0) },
    { id: 'spanish48', name: 'Spanish 48 (no tens)', desc: 'The four 10s removed (J, Q, K remain) — the Spanish 21 deck.', counts: countsWith((r, s) => s < 4 && r !== 8 ? 1 : 0) },
    { id: 'short36', name: 'Short deck 36 (6–A)', desc: '2 through 5 removed. Used in Short Deck hold’em; A-6-7-8-9 is the low straight.', counts: countsWith((r, s) => s < 4 && r >= 4 ? 1 : 0) },
    { id: 'piquet32', name: 'Piquet 32 (7–A)', desc: 'The classic 32-card French deck.', counts: countsWith((r, s) => s < 4 && r >= 5 ? 1 : 0) },
    { id: 'pinochle48', name: 'Pinochle 48 (9–A ×2)', desc: 'Two copies of every 9 through Ace. Duplicates make flush houses and flush fives possible.', counts: countsWith((r, s) => s < 4 && r >= 7 ? 2 : 0) },
    { id: 'five65', name: 'Five-suit 65 (+ ★ Stars)', desc: 'A fifth suit (Stars) added — five of a kind becomes possible.', counts: countsWith((r, s) => s < 5 ? 1 : 0) },
    { id: 'six78', name: 'Six-suit 78 (+ ★ ✚)', desc: 'Stars and Crosses added.', counts: countsWith((r, s) => s < 6 ? 1 : 0) },
    { id: 'aces56', name: 'Ace-rich 56 (8 aces)', desc: 'A second ace of every suit — more blackjacks, more pairs of aces.', counts: countsWith((r, s) => s < 4 ? (r === 12 ? 2 : 1) : 0) },
    { id: 'tenpoor44', name: 'Ten-poor 44 (no J, Q)', desc: 'Jacks and Queens removed — far fewer ten-value cards.', counts: countsWith((r, s) => s < 4 && r !== 9 && r !== 10 ? 1 : 0) }
  ];

  // =====================================================================
  //  DICE
  // =====================================================================
  const f6 = (ws) => [1, 2, 3, 4, 5, 6].map((v, i) => ({ v, w: ws ? ws[i] : 1 }));
  const BUILTIN_DICE = [
    { id: 'd6', name: 'Fair d6', desc: 'A standard balanced die.', faces: f6() },
    { id: 'loaded6', name: 'Loaded d6 (6 ×2)', desc: 'The six face lands twice as often as any other face.', faces: f6([1, 1, 1, 1, 1, 2]) },
    { id: 'flat16', name: '1–6 flats (×1.25)', desc: 'Shaved so the 1 and 6 faces come up 25% more often — increases sevens.', faces: f6([1.25, 1, 1, 1, 1, 1.25]) },
    { id: 'sichA', name: 'Sicherman A (1,2,2,3,3,4)', desc: 'Paired with Sicherman B, the sum distribution is identical to two normal dice.', faces: [1, 2, 2, 3, 3, 4].map(v => ({ v, w: 1 })) },
    { id: 'sichB', name: 'Sicherman B (1,3,4,5,6,8)', desc: 'Pair with Sicherman A.', faces: [1, 3, 4, 5, 6, 8].map(v => ({ v, w: 1 })) },
    { id: 'avg', name: 'Average die (2,3,3,4,4,5)', desc: 'Same mean as a d6 (3.5) but lower variance — sevens become far more common.', faces: [2, 3, 3, 4, 4, 5].map(v => ({ v, w: 1 })) },
    { id: 'd4', name: 'Fair d4', desc: 'Four faces 1–4 (sums 2–8 only).', faces: [1, 2, 3, 4].map(v => ({ v, w: 1 })) },
    { id: 'd8', name: 'Fair d8', desc: 'Eight faces 1–8 (totals above 12 are no-rolls in craps).', faces: [1, 2, 3, 4, 5, 6, 7, 8].map(v => ({ v, w: 1 })) }
  ];

  // =====================================================================
  //  ROULETTE WHEELS   (pocket numbers: 0, 1..36, 37 = "00", 38 = "000")
  // =====================================================================
  const STD_PAYS = { straight: 35, split: 17, street: 11, trio: 11, corner: 8, basket: 8, topline: 6, line: 5, dozen: 2, column: 2, even: 1 };
  const nums = (zeros, w) => zeros.concat(Array.from({ length: 36 }, (_, i) => i + 1)).map(n => [n, w ? (w[n] || 1) : 1]);
  const BUILTIN_WHEELS = [
    { id: 'eu', name: 'European (single zero)', desc: '37 pockets — 2.70% on every bet.', pockets: nums([0]), pays: STD_PAYS, zeroRule: 'none' },
    { id: 'fr', name: 'French · La Partage', desc: 'European wheel; even-money bets lose only half when zero hits (1.35%).', pockets: nums([0]), pays: STD_PAYS, zeroRule: 'partage' },
    { id: 'frp', name: 'French · En Prison', desc: 'On zero, even-money bets are imprisoned for one spin: win frees the stake (1.39%).', pockets: nums([0]), pays: STD_PAYS, zeroRule: 'prison' },
    { id: 'us', name: 'American (0 & 00)', desc: '38 pockets — 5.26% (Top Line 7.89%).', pockets: nums([0, 37]), pays: STD_PAYS, zeroRule: 'none' },
    { id: 'tz', name: 'Triple zero (0, 00, 000)', desc: '39 pockets — 7.69% on every bet.', pockets: nums([0, 37, 38]), pays: STD_PAYS, zeroRule: 'none' },
    { id: 'nz', name: 'No-zero (fair) wheel', desc: '36 pockets — every bet is exactly break-even.', pockets: nums([]), pays: STD_PAYS, zeroRule: 'none' },
    { id: 'bias', name: 'Biased European (17 & 34 ×1.6)', desc: 'A worn wheel: pockets 17 and 34 catch the ball 60% more often.', pockets: nums([0], { 17: 1.6, 34: 1.6 }), pays: STD_PAYS, zeroRule: 'none' }
  ];

  // =====================================================================
  //  HAND RANKINGS (order: lowest → highest category id)
  // =====================================================================
  const STD_ORDER = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const BUILTIN_RANKINGS = [
    { id: 'standard', name: 'Standard poker', desc: 'Classic ranking, extended with Five of a Kind, Flush House and Flush Five.', order: STD_ORDER.slice(), off: [] },
    { id: 'short-flush', name: 'Short deck: Flush > Full House', desc: 'In a 36-card deck flushes are rarer than full houses, so they rank higher.', order: [0, 1, 2, 3, 4, 6, 5, 7, 8, 9, 10, 11], off: [] },
    { id: 'short-triton', name: 'Short deck: also Trips > Straight', desc: 'Flush beats full house and three of a kind beats a straight.', order: [0, 1, 2, 4, 3, 6, 5, 7, 8, 9, 10, 11], off: [] }
  ];

  // =====================================================================
  //  Resolution (normalized, cached objects used by engines)
  // =====================================================================
  const cache = {};
  function resolveDeck(d) {
    const counts = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) counts[i] = Math.max(0, Math.min(99, d.counts[i] | 0));
    let N = 0, rankMask = 0, suitMask = 0, dupes = false, standard = true;
    for (let i = 0; i < C.NID; i++) {
      const n = counts[i]; N += n;
      if (n > 0) { rankMask |= 1 << (i >> 3); suitMask |= 1 << (i & 7); if (n > 1) dupes = true; }
      if (n !== C.STD_COUNTS[i]) standard = false;
    }
    const ranks = [], suits = [];
    for (let r = 0; r < 13; r++) if (rankMask & (1 << r)) ranks.push(r);
    for (let s = 0; s < 8; s++) if (suitMask & (1 << s)) suits.push(s);
    return { id: d.id, name: d.name, desc: d.desc || '', builtin: !!d.builtin, counts, N, rankMask, suitMask, ranks, suits, dupes, standard };
  }
  function resolveDie(d) {
    const faces = (d.faces || []).filter(f => isFinite(f.v) && f.w > 0).map(f => ({ v: Math.round(+f.v), w: +f.w }));
    const W = faces.reduce((a, f) => a + f.w, 0) || 1;
    const dist = {};
    faces.forEach(f => { dist[f.v] = (dist[f.v] || 0) + f.w / W; });
    const std6 = faces.length === 6 && faces.every((f, i) => f.v === i + 1 && Math.abs(f.w - faces[0].w) < 1e-12);
    const mean = faces.reduce((a, f) => a + f.v * f.w, 0) / W;
    return { id: d.id, name: d.name, desc: d.desc || '', builtin: !!d.builtin, faces, dist, std6, mean };
  }
  function resolveWheel(d) {
    const weight = {};
    (d.pockets || []).forEach(([n, w]) => { if (w > 0) weight[n] = (weight[n] || 0) + +w; });
    const present = Object.keys(weight).map(Number).sort((a, b) => a - b);
    const W = present.reduce((a, n) => a + weight[n], 0) || 1;
    const zeros = present.filter(n => n === 0 || n >= 37);
    const pays = Object.assign({}, STD_PAYS, d.pays || {});
    const equal = present.every(n => Math.abs(weight[n] - weight[present[0]]) < 1e-12);
    const all36 = present.filter(n => n >= 1 && n <= 36).length === 36;
    const stdPays = Object.keys(STD_PAYS).every(k => pays[k] === STD_PAYS[k]);
    const zkey = zeros.join(',');
    return { id: d.id, name: d.name, desc: d.desc || '', builtin: !!d.builtin, weight, present, W, zeros, pays, zeroRule: d.zeroRule || 'none', equal, all36, stdPays, zkey,
      p: n => (weight[n] || 0) / W, has: n => weight[n] > 0 };
  }
  function resolveRanking(d) {
    const order = (d.order && d.order.length === NCAT) ? d.order.slice() : STD_ORDER.slice();
    const off = new Set(d.off || []);
    off.delete(0); // high card is always available
    const power = new Int8Array(NCAT), inv = new Int8Array(NCAT);
    order.forEach((cat, i) => { power[cat] = i; inv[i] = cat; });
    let enabled = 0; for (let c = 0; c < NCAT; c++) if (!off.has(c)) enabled |= 1 << c;
    const standard = order.every((c, i) => c === i) && off.size === 0;
    return { id: d.id, name: d.name, desc: d.desc || '', builtin: !!d.builtin, order, off: [...off], power, inv, enabled, standard };
  }

  function makeKind(kind, builtins, resolver) {
    builtins.forEach(b => { b.builtin = true; });
    const api = {
      list() { return builtins.concat(S[kind]); },
      raw(id) { return builtins.find(x => x.id === id) || S[kind].find(x => x.id === id) || null; },
      get(id) {
        let d = api.raw(id);
        if (!d) d = builtins[0];
        const k = kind + ':' + d.id;
        if (!cache[k] || cache[k].src !== d) cache[k] = { src: d, val: resolver(d) };
        return cache[k].val;
      },
      exists(id) { return !!api.raw(id); },
      save(def) {
        if (builtins.some(b => b.id === def.id)) throw new Error('Built-in elements cannot be changed — duplicate it first');
        const copy = JSON.parse(JSON.stringify(def)); delete copy.builtin;
        const i = S[kind].findIndex(x => x.id === copy.id);
        if (i >= 0) S[kind][i] = copy; else S[kind].push(copy);
        delete cache[kind + ':' + copy.id];
        save(); emit(kind, copy.id);
        return copy;
      },
      remove(id) {
        const i = S[kind].findIndex(x => x.id === id);
        if (i >= 0) { S[kind].splice(i, 1); delete cache[kind + ':' + id]; save(); emit(kind, id); }
      },
      duplicate(id, name) {
        const src = api.raw(id) || builtins[0];
        const copy = JSON.parse(JSON.stringify(src));
        copy.id = kind.slice(0, 2) + '_' + Date.now().toString(36) + Math.floor(Math.random() * 1e4).toString(36);
        copy.name = name || (src.name + ' (copy)');
        delete copy.builtin;
        return api.save(copy);
      },
      builtins
    };
    return api;
  }

  GS.el = {
    CAT_NAMES, CAT_SHORT, CAT_DESC, NCAT, STD_PAYS,
    decks: makeKind('decks', BUILTIN_DECKS, resolveDeck),
    dice: makeKind('dice', BUILTIN_DICE, resolveDie),
    wheels: makeKind('wheels', BUILTIN_WHEELS, resolveWheel),
    rankings: makeKind('rankings', BUILTIN_RANKINGS, resolveRanking),
    on(fn) { listeners.push(fn); },
    resolveDeck, resolveDie, resolveWheel, resolveRanking,
    // Option list for <select>s
    options(kind) { return GS.el[kind].list().map(x => ({ value: x.id, label: x.name + (x.builtin ? '' : ' ★') })); },
    wheelLabel(n) { return n === 37 ? '00' : n === 38 ? '000' : String(n); }
  };
})();
