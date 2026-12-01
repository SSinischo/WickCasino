/* Poker Odds Lab — Texas Hold'em equity simulator.
   Players can be exact / one known card / per-card filters (rank & suit sets for each hole card) / a rank-suit
   condition / a range / random. Works with any Workshop deck (extra suits, duplicates) and hand ranking.
   The engine is a resumable generator: results stream into the UI while it runs, and it can be stopped any time. */
(function () {
  'use strict';
  const { h, clear, fmtPct, fmtOneIn, nCr, binom, unrankComb, gcd } = GS.util;
  const C = GS.cards, E = GS.eval;
  const NC = GS.el.NCAT;

  // =====================================================================
  //  RANGES & FILTERS
  // =====================================================================
  const RL = C.RANKS;
  function classOf(a, b) {
    let r1 = a >> 3, r2 = b >> 3;
    if (r1 < r2) { const t = r1; r1 = r2; r2 = t; }
    if (r1 === r2) return RL[r1] + RL[r2];
    return RL[r1] + RL[r2] + ((a & 7) === (b & 7) ? 's' : 'o');
  }
  const ALL_CLASSES = [];
  for (let i = 12; i >= 0; i--) for (let j = 12; j >= 0; j--) {
    if (i === j) ALL_CLASSES.push(RL[i] + RL[j]);
    else if (j < i) ALL_CLASSES.push(RL[i] + RL[j] + 's');
    else ALL_CLASSES.push(RL[j] + RL[i] + 'o');
  }
  function combosOfClass(cls) {   // standard-deck combos (ids) of a class
    const out = [];
    for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++) { const a = C.STD52[i], b = C.STD52[j]; if (classOf(a, b) === cls) out.push([a, b]); }
    return out;
  }
  const CLASS_SIZE = cls => cls.length === 2 ? 6 : cls[2] === 's' ? 4 : 12;

  function parseRange(text) {
    const classes = new Set(); const explicit = []; const errors = [];
    const toks = String(text || '').toUpperCase().replace(/O\b/g, 'o').replace(/S\b/g, 's').split(/[\s,;]+/).filter(Boolean);
    toks.forEach(raw => {
      let t = raw;
      if (/^(ANY|RANDOM|ALL|100%)$/i.test(t)) { ALL_CLASSES.forEach(c => classes.add(c)); return; }
      const m4 = t.match(/^([2-9TJQKA])([SHDCWXMF])([2-9TJQKA])([SHDCWXMF])$/i);
      if (m4) { const a = C.parse(m4[1] + m4[2].toLowerCase()), b = C.parse(m4[3] + m4[4].toLowerCase()); if (a >= 0 && b >= 0 && a !== b) explicit.push([a, b]); else errors.push(raw); return; }
      t = t.replace(/S$/, 's').replace(/O$/, 'o');
      const m = t.match(/^([2-9TJQKA])([2-9TJQKA])([so]?)(\+?)$/);
      const mr = t.match(/^([2-9TJQKA])([2-9TJQKA])([so]?)-([2-9TJQKA])([2-9TJQKA])([so]?)$/);
      if (m) {
        let r1 = RL.indexOf(m[1]), r2 = RL.indexOf(m[2]);
        if (r1 < r2) { const x = r1; r1 = r2; r2 = x; }
        const sfx = m[3], plus = m[4] === '+';
        if (r1 === r2) { for (let r = r1; r <= (plus ? 12 : r1); r++) classes.add(RL[r] + RL[r]); return; }
        const kinds = sfx ? [sfx] : ['s', 'o'];
        for (let r = r2; r <= (plus ? r1 - 1 : r2); r++) kinds.forEach(k => classes.add(RL[r1] + RL[r] + k));
        return;
      }
      if (mr) {
        const a1 = RL.indexOf(mr[1]), a2 = RL.indexOf(mr[2]), b1 = RL.indexOf(mr[4]), b2 = RL.indexOf(mr[5]);
        if (a1 === a2 && b1 === b2) { for (let r = Math.min(a1, b1); r <= Math.max(a1, b1); r++) classes.add(RL[r] + RL[r]); return; }
        if (a1 === b1) {
          const kinds = mr[3] ? [mr[3]] : ['s', 'o'];
          for (let r = Math.min(a2, b2); r <= Math.max(a2, b2); r++) if (r !== a1) kinds.forEach(k => classes.add(RL[a1] + RL[r] + k));
          return;
        }
      }
      errors.push(raw);
    });
    return { classes, explicit, errors };
  }
  function rangePredicate(text) {
    const p = parseRange(text);
    const ex = new Set(p.explicit.map(([a, b]) => Math.min(a, b) * 128 + Math.max(a, b)));
    return { pred: (a, b) => p.classes.has(classOf(a, b)) || ex.has(Math.min(a, b) * 128 + Math.max(a, b)), errors: p.errors, classes: p.classes };
  }
  function rangeCombos(text) {
    const rp = rangePredicate(text);
    const out = [];
    for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++) { const a = C.STD52[i], b = C.STD52[j]; if (rp.pred(a, b)) out.push([a, b]); }
    return { combos: out, errors: rp.errors, classes: rp.classes };
  }
  function formatRange(classes) { return ALL_CLASSES.filter(c => classes.has(c)).join(', '); }

  // Per-card filters: f = { r: rank bitmask (0 = any), s: suit bitmask (0 = any) }
  const fMatch = (c, f) => (!f.r || (f.r >> (c >> 3)) & 1) && (!f.s || (f.s >> (c & 7)) & 1);
  const RELS = { any: 'any', suited: 'suited', offsuit: 'offsuit', pair: 'a pair', nopair: 'not a pair', connected: 'connected', gapper: 'one-gapper' };
  function relOk(a, b, rel) {
    const ra = a >> 3, rb = b >> 3, d = Math.abs(ra - rb);
    switch (rel) {
      case 'suited': return (a & 7) === (b & 7);
      case 'offsuit': return (a & 7) !== (b & 7);
      case 'pair': return ra === rb;
      case 'nopair': return ra !== rb;
      case 'connected': return d === 1 || d === 12;
      case 'gapper': return d === 2 || d === 11;
      default: return true;
    }
  }
  function predicateFor(p) {
    if (p.type === 'contains') {
      const m = c => (p.rank < 0 || (c >> 3) === p.rank) && (p.suit < 0 || (c & 7) === p.suit);
      return p.both ? (a, b) => m(a) && m(b) : (a, b) => m(a) || m(b);
    }
    if (p.type === 'range') return rangePredicate(p.range).pred;
    if (p.type === 'filter') {
      const f1 = (p.f && p.f[0]) || { r: 0, s: 0 }, f2 = (p.f && p.f[1]) || { r: 0, s: 0 }, rel = p.rel || 'any';
      return (a, b) => ((fMatch(a, f1) && fMatch(b, f2)) || (fMatch(b, f1) && fMatch(a, f2))) && relOk(a, b, rel);
    }
    return () => true;
  }

  // =====================================================================
  //  ENGINE
  // =====================================================================
  const pairCache = {};
  function allPairs(M) {
    if (pairCache[M]) return pairCache[M];
    const out = []; for (let i = 0; i < M; i++) for (let j = i + 1; j < M; j++) out.push([i, j]);
    return (pairCache[M] = out);
  }

  // Build candidate lists. Physical cards: R = remaining card ids (duplicates allowed), X = R + per-player known cards.
  function prepare(spec) {
    const deck = GS.el.decks.get(spec.deckId || 'std52');
    const ranking = GS.el.rankings.get(spec.rankingId || 'standard');
    const ctx = E.context(deck, ranking);
    const avail = Int16Array.from(deck.counts);
    const take = (c, what) => {
      if (c < 0) return;
      if (!deck.counts[c]) throw new Error(C.str(c) + ' is not in this deck (' + what + ')');
      if (avail[c] <= 0) throw new Error(C.str(c) + ' is used more times than the deck holds (' + what + ')');
      avail[c]--;
    };
    (spec.dead || []).forEach(c => take(c, 'dead cards'));
    const boardKnown = (spec.board || []).filter(c => c >= 0);
    boardKnown.forEach(c => take(c, 'board'));
    spec.players.forEach((p, i) => { if (p.type === 'exact') (p.cards || []).forEach(c => take(c, i ? 'opponent ' + i : 'hero')); });
    const R = C.cardsFromCounts(avail);
    const M = R.length;
    const X = R.slice();
    let draws = 0;
    const lists = spec.players.map((p, i) => {
      const who = i ? 'opponent ' + i : 'the hero';
      if (p.type === 'exact') {
        const cs = (p.cards || []).filter(c => c >= 0);
        if (cs.length === 2) { const a = X.length; X.push(cs[0], cs[1]); return { kind: 'fixed', combos: [[a, a + 1]] }; }
        if (cs.length === 1) { const v = X.length; X.push(cs[0]); const combos = []; for (let j = 0; j < M; j++) combos.push([v, j]); draws += 1; return { kind: 'list', combos, one: true }; }
        draws += 2; return { kind: 'random' };
      }
      if (p.type === 'random') { draws += 2; return { kind: 'random' }; }
      const pred = predicateFor(p);
      const combos = [];
      for (let a = 0; a < M; a++) for (let b = a + 1; b < M; b++) if (pred(R[a], R[b])) combos.push([a, b]);
      if (!combos.length) throw new Error('No possible hands for ' + who + ' given the known cards');
      draws += 2;
      if (combos.length === M * (M - 1) / 2) return { kind: 'random', combos };
      return { kind: 'list', combos };
    });
    const kUnknown = 5 - boardKnown.length;
    if (kUnknown < 0) throw new Error('The board has more than 5 cards');
    const remAfter = M - draws;
    if (remAfter < kUnknown) throw new Error('Not enough cards left in the deck');
    let product = 1; lists.forEach(l => { product *= l.kind === 'random' ? binom(M, 2) : l.combos.length; });
    const boards = binom(remAfter, kUnknown);
    return { deck, ranking, ctx, R, M, X, lists, boardKnown, kUnknown, n: spec.players.length, product, boards, work: product * boards * spec.players.length, remAfter };
  }
  function listSize(P, i) { const l = P.lists[i]; return l.kind === 'random' ? binom(P.M, 2) : l.combos.length; }

  function newAcc(n) {
    return { n: 0, win: new Float64Array(n), tie: new Float64Array(n), eq: new Float64Array(n), eq2: new Float64Array(n), cats: new Float64Array(n * NC), heroWin: new Float64Array(NC), heroLose: new Float64Array(NC), rejects: 0 };
  }
  function makeShowdown(P, acc) {
    const n = P.n, ev = P.ctx.eval, inv = P.ranking.inv;
    const seven = [0, 0, 0, 0, 0, 0, 0];
    const scores = new Int32Array(n);
    return function (hands, board) {
      for (let i = 0; i < 5; i++) seven[2 + i] = board[i];
      let best = -1, cnt = 0;
      for (let p = 0; p < n; p++) {
        seven[0] = hands[2 * p]; seven[1] = hands[2 * p + 1];
        const s = ev(seven, 7);
        scores[p] = s;
        acc.cats[p * NC + inv[s >> 20]]++;
        if (s > best) { best = s; cnt = 1; } else if (s === best) cnt++;
      }
      const share = 1 / cnt;
      for (let p = 0; p < n; p++) if (scores[p] === best) { if (cnt === 1) acc.win[p]++; else acc.tie[p]++; acc.eq[p] += share; acc.eq2[p] += share * share; }
      if (scores[0] === best) acc.heroWin[inv[scores[0] >> 20]]++;
      else acc.heroLose[inv[best >> 20]]++;
      acc.n++;
    };
  }

  // Exact: enumerate consistent hole-card assignments, then every board for each. Deals are visited in a strided
  // permutation of the (assignment, board) index space so that partial results are representative while running.
  function* exactGen(P, acc, st) {
    const n = P.n, M = P.M, X = P.X, R = P.R;
    const L = P.lists.map(l => l.kind === 'random' ? (l.combos || allPairs(M)) : l.combos);
    const asg = [];
    const cur = new Int32Array(n).fill(-1), mark = new Uint8Array(M);
    const collide = cb => (cb[0] < M && mark[cb[0]]) || (cb[1] < M && mark[cb[1]]);
    const setm = (cb, v) => { if (cb[0] < M) mark[cb[0]] = v; if (cb[1] < M) mark[cb[1]] = v; };
    let i = 0, steps = 0;
    st.phase = 'prep';
    for (; ;) {
      if (i === n) {
        for (let q = 0; q < n; q++) { const cb = L[q][cur[q]]; asg.push(cb[0], cb[1]); }
        if (asg.length > 4e6) throw new Error('Too many hand combinations for exact mode');
        i = n - 1;
      }
      if (cur[i] >= 0) setm(L[i][cur[i]], 0);
      let j = cur[i] + 1;
      while (j < L[i].length && collide(L[i][j])) j++;
      if (j >= L[i].length) { cur[i] = -1; if (i === 0) break; i--; continue; }
      cur[i] = j; setm(L[i][j], 1); i++;
      if ((++steps & 32767) === 0) yield;
    }
    const A = asg.length / (2 * n);
    if (!A) throw new Error('These hand constraints cannot all be true at once');
    const k = P.kUnknown, kb = P.boardKnown.length;
    const B = binom(P.remAfter, k);
    const T = A * B;
    st.total = T; st.assignments = A; st.phase = 'run';
    let stride = Math.max(1, Math.floor(T * 0.6180339887));
    while (gcd(stride, T) !== 1) stride++;
    const off = Math.floor(Math.random() * T);
    const hands = new Int32Array(2 * n), board = [0, 0, 0, 0, 0], comb = new Int32Array(5), rem = new Int32Array(M), used = new Uint8Array(M);
    P.boardKnown.forEach((c, x) => { board[x] = c; });
    const show = makeShowdown(P, acc);
    let lastA = -1, rl = 0;
    for (let t = 0; t < T; t++) {
      const idx = (t * stride + off) % T;
      const a = Math.floor(idx / B), b = idx - a * B;
      if (a !== lastA) {
        used.fill(0);
        for (let q = 0; q < 2 * n; q++) { const xi = asg[2 * n * a + q]; hands[q] = X[xi]; if (xi < M) used[xi] = 1; }
        rl = 0; for (let m = 0; m < M; m++) if (!used[m]) rem[rl++] = m;
        lastA = a;
      }
      if (k) { unrankComb(b, rl, k, comb); for (let j2 = 0; j2 < k; j2++) board[kb + j2] = R[rem[comb[j2]]]; }
      show(hands, board);
      if ((t & 1023) === 1023) yield;
    }
    st.phase = 'done';
  }

  // Monte Carlo with exact conditioning: constrained players are drawn uniformly from their lists and the whole
  // sample is rejected on any card collision; random players and the board come from what is left.
  function* mcGen(P, acc, st, iters, continuous) {
    const n = P.n, M = P.M, X = P.X, R = P.R;
    const order = [], randoms = [];
    P.lists.forEach((l, i) => { if (l.kind === 'random') randoms.push(i); else order.push(i); });
    const mark = new Uint8Array(M), buf = new Int32Array(M);
    const hands = new Int32Array(2 * n), board = [0, 0, 0, 0, 0];
    P.boardKnown.forEach((c, x) => { board[x] = c; });
    const k = P.kUnknown, kb = P.boardKnown.length;
    const rnd = GS.util.fastRand;
    const show = makeShowdown(P, acc);
    const chosen = new Int32Array(2 * n);
    st.total = continuous ? Infinity : iters; st.phase = 'run';
    for (let it = 0; continuous || it < iters; it++) {
      let tries = 0;
      for (; ;) {
        let ok = true, q = 0;
        for (; q < order.length; q++) {
          const i = order[q], l = P.lists[i];
          const cb = l.kind === 'fixed' ? l.combos[0] : l.combos[Math.floor(rnd() * l.combos.length)];
          if ((cb[0] < M && mark[cb[0]]) || (cb[1] < M && mark[cb[1]])) { ok = false; break; }
          if (cb[0] < M) mark[cb[0]] = 1; if (cb[1] < M) mark[cb[1]] = 1;
          chosen[2 * i] = cb[0]; chosen[2 * i + 1] = cb[1];
        }
        if (ok) break;
        for (let z = 0; z < q; z++) { const i = order[z]; if (chosen[2 * i] < M) mark[chosen[2 * i]] = 0; if (chosen[2 * i + 1] < M) mark[chosen[2 * i + 1]] = 0; }
        acc.rejects++;
        if (++tries > 50000) throw new Error('These hand constraints are (nearly) impossible to satisfy together');
      }
      for (let q = 0; q < order.length; q++) { const i = order[q]; hands[2 * i] = X[chosen[2 * i]]; hands[2 * i + 1] = X[chosen[2 * i + 1]]; }
      let D = 0; for (let m = 0; m < M; m++) if (!mark[m]) buf[D++] = m;
      const need = randoms.length * 2 + k;
      for (let j = 0; j < need; j++) { const r = j + Math.floor(rnd() * (D - j)); const t = buf[j]; buf[j] = buf[r]; buf[r] = t; }
      let p = 0;
      for (let q = 0; q < randoms.length; q++) { const i = randoms[q]; hands[2 * i] = R[buf[p++]]; hands[2 * i + 1] = R[buf[p++]]; }
      for (let j = 0; j < k; j++) board[kb + j] = R[buf[p++]];
      show(hands, board);
      for (let q = 0; q < order.length; q++) { const i = order[q]; if (chosen[2 * i] < M) mark[chosen[2 * i]] = 0; if (chosen[2 * i + 1] < M) mark[chosen[2 * i + 1]] = 0; }
      if ((it & 511) === 511) yield;
    }
    st.phase = 'done';
  }

  function summarize(acc, P, st) {
    const n = P.n, N = acc.n || 1;
    const win = [], tie = [], equity = [], se = [], cats = [];
    const partial = st.phase !== 'done';
    for (let i = 0; i < n; i++) {
      const e = acc.eq[i] / N;
      win.push(acc.win[i] / N); tie.push(acc.tie[i] / N); equity.push(e);
      const v = Math.max(0, acc.eq2[i] / N - e * e);
      se.push(st.mode === 'mc' || partial ? Math.sqrt(v / N) : 0);
      cats.push(Array.from(acc.cats.subarray(i * NC, (i + 1) * NC), x => x / N));
    }
    return { mode: st.mode, n: acc.n, partial, win, tie, equity, se, cats, heroWinCats: Array.from(acc.heroWin, x => x / N), heroLoseCats: Array.from(acc.heroLose, x => x / N), P, rejects: acc.rejects, total: st.total, assignments: st.assignments };
  }

  function createJob(spec) {
    const P = prepare(spec);
    const acc = newAcc(P.n);
    const limit = spec.exactLimit || 2.5e7;
    const exact = spec.exact !== false && P.work <= limit && P.product <= 2e6;
    const st = { mode: exact ? 'exact' : 'mc', total: null, phase: 'prep' };
    const gen = exact ? exactGen(P, acc, st) : mcGen(P, acc, st, spec.iterations || 100000, !!spec.continuous);
    return {
      P, acc, st, gen,
      summary: () => summarize(acc, P, st),
      progress: () => st.phase === 'prep' ? 0 : st.total === Infinity ? 0 : st.total ? acc.n / st.total : 0
    };
  }
  function runSync(spec) { const j = createJob(spec); while (!j.gen.next().done); return j.summary(); }
  function run(spec, token, onProgress) {
    let j; try { j = createJob(spec); } catch (e) { return Promise.reject(e); }
    return new Promise((res, rej) => GS.util.runGen(j.gen, { token, onTick: () => onProgress && onProgress(j.progress()), onError: rej }).then(ok => res(ok ? j.summary() : null)));
  }

  GS.pokerEngine = { runSync, run, createJob, prepare, parseRange, rangeCombos, rangePredicate, combosOfClass, classOf, ALL_CLASSES, formatRange, predicateFor };

  // Preflop ranking of the 169 classes by equity vs one random hand (computed once, cached)
  const RANK_KEY = 'edgelab_rank169_v2';
  let ranking169 = GS.util.load(RANK_KEY, null);
  let rankingJob = null;
  function getRanking(cb, onProgress) {
    if (ranking169 && ranking169.length === 169) { cb(ranking169); return; }
    if (rankingJob) { rankingJob.cbs.push(cb); return; }
    rankingJob = { cbs: [cb] };
    const res = [];
    function* g() {
      for (let i = 0; i < 169; i++) {
        const cls = ALL_CLASSES[i];
        const cb0 = combosOfClass(cls)[0];
        const j = createJob({ players: [{ type: 'exact', cards: cb0 }, { type: 'random' }], board: [], dead: [], iterations: 6000, exact: false });
        yield* j.gen;
        res.push([cls, j.summary().equity[0]]);
        if (onProgress) onProgress((i + 1) / 169);
      }
    }
    GS.util.runGen(g(), {}).then(() => {
      res.sort((a, b) => b[1] - a[1]);
      ranking169 = res.map(x => x[0]);
      GS.util.store(RANK_KEY, ranking169);
      const cbs = rankingJob.cbs; rankingJob = null;
      cbs.forEach(f => f(ranking169));
    });
  }
  function topPercent(pct, rank) {
    const target = 1326 * pct / 100; let n = 0; const out = new Set();
    for (const cls of rank) { if (n >= target) break; out.add(cls); n += CLASS_SIZE(cls); }
    return out;
  }

  // =====================================================================
  //  UI STATE
  // =====================================================================
  const TYPES = [['exact', 'Exact / partial cards'], ['filter', 'Card filters (each hole card)'], ['range', 'Hand range'], ['contains', 'Holds a rank/suit'], ['random', 'Random (unknown)']];
  const COLORS = ['#f4c25b', '#59a8ff', '#ff5f6d', '#35d07f', '#a77bff', '#2fd4c4', '#ff9f43', '#e2528f', '#9fb3c8', '#c0ff6b'];
  const SKEY = 'edgelab_pokerlab2';
  let players, board, dead, settings;
  let els = {}, token = null, last = null, live = null, nextCard = null, fieldEq = null, subTok = null;
  let slotReg = [], activeKey = null;   // card-slot registry (rebuilt on every render) and the explicitly selected slot
  const blankPlayer = type => ({ type: type || 'random', cards: [-1, -1], rank: 12, suit: -1, both: false, range: 'QQ+, AKs', f: [{ r: 0, s: 0 }, { r: 0, s: 0 }], rel: 'any' });
  function defaults() {
    players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('As'), C.parse('Kd')] }), blankPlayer('contains'), blankPlayer('random')];
    board = [C.parse('Ah'), C.parse('7c'), C.parse('2d'), -1, -1];
    dead = [-1, -1, -1, -1];
    settings = { iterations: 100000, exact: true, deckId: 'std52', rankingId: 'standard' };
  }
  function migrateOld(s) {
    const cv = c => (c === undefined || c === null || c < 0) ? -1 : C.make(c >> 2, c & 3);
    s.players.forEach(p => { p.cards = (p.cards || [-1, -1]).map(cv); });
    s.board = (s.board || []).map(cv); s.dead = (s.dead || []).map(cv);
    return s;
  }
  (function load() {
    let s = GS.util.load(SKEY, null);
    if (!s) { const o = GS.util.load('edgelab_pokerlab', null); if (o && o.players) s = migrateOld(o); }
    if (s && s.players) { players = s.players; board = s.board; dead = s.dead; settings = Object.assign({ iterations: 100000, exact: true, deckId: 'std52', rankingId: 'standard' }, s.settings); }
    else defaults();
    players.forEach(p => { const b = blankPlayer(p.type); Object.keys(b).forEach(k => { if (p[k] === undefined) p[k] = b[k]; }); });
    if (!GS.el.decks.exists(settings.deckId)) settings.deckId = 'std52';
    if (!GS.el.rankings.exists(settings.rankingId)) settings.rankingId = 'standard';
  })();
  const persist = () => GS.util.store(SKEY, { players, board, dead, settings });
  const curDeck = () => GS.el.decks.get(settings.deckId);

  function build(root) {
    els.root = root;
    els.page = h('div', { class: 'pl' });
    els.left = h('div', { class: 'pl-left' });
    els.rightPanel = GS.ui.oddsPanel('Equity details', { cls: 'pl-right', hold: false });
    els.right = els.rightPanel.el;
    els.page.appendChild(els.left); els.page.appendChild(els.right);
    root.appendChild(els.page);
    GS.ui.applyOddsWidth();
    renderInputs();
    schedule();
    GS.el.on(kind => { if ((kind === 'decks' || kind === 'rankings') && GS.app.current === 'pokerlab') { renderInputs(); schedule(); } });
  }
  function playerName(i) { return i === 0 ? 'Hero (you)' : 'Opponent ' + i; }

  // ---------- Inputs ----------
  const EXAMPLES = [
    { name: 'AK vs “holds an Ace” on A-7-2', apply() { players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('As'), C.parse('Kd')] }), blankPlayer('contains'), blankPlayer('random')]; board = [C.parse('Ah'), C.parse('7c'), C.parse('2d'), -1, -1]; settings.deckId = 'std52'; } },
    { name: 'Classic race: QQ vs AKs', apply() { players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('Qs'), C.parse('Qh')] }), Object.assign(blankPlayer('exact'), { cards: [C.parse('Ad'), C.parse('Kd')] })]; board = [-1, -1, -1, -1, -1]; settings.deckId = 'std52'; } },
    { name: 'Flush draw vs top pair on the flop', apply() { players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('Jh'), C.parse('Th')] }), Object.assign(blankPlayer('exact'), { cards: [C.parse('Ac'), C.parse('Kd')] })]; board = [C.parse('Ah'), C.parse('7h'), C.parse('2c'), -1, -1]; settings.deckId = 'std52'; } },
    { name: 'Card filters: a heart + a face card vs a pocket pair', apply() { players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('9s'), C.parse('9c')] }), Object.assign(blankPlayer('filter'), { f: [{ r: 0, s: 1 << 1 }, { r: (1 << 9) | (1 << 10) | (1 << 11), s: 0 }], rel: 'any' }), blankPlayer('random')]; board = [-1, -1, -1, -1, -1]; settings.deckId = 'std52'; } },
    { name: 'Range vs range: premium vs broadway', apply() { players = [Object.assign(blankPlayer('range'), { range: 'TT+, AQs+, AKo' }), Object.assign(blankPlayer('range'), { range: 'ATo+, KTo+, QTo+, JTo, ATs+, KTs+, QTs+, JTs' })]; board = [-1, -1, -1, -1, -1]; settings.deckId = 'std52'; } },
    { name: 'Five-suit deck: AA vs KK', apply() { players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('As'), C.parse('Ah')] }), Object.assign(blankPlayer('exact'), { cards: [C.parse('Ks'), C.parse('Kh')] })]; board = [-1, -1, -1, -1, -1]; settings.deckId = 'five65'; } },
    { name: 'Short deck (6–A): AKs vs 99, flush > full house', apply() { players = [Object.assign(blankPlayer('exact'), { cards: [C.parse('As'), C.parse('Ks')] }), Object.assign(blankPlayer('exact'), { cards: [C.parse('9h'), C.parse('9d')] })]; board = [-1, -1, -1, -1, -1]; settings.deckId = 'short36'; settings.rankingId = 'short-flush'; } }
  ];
  function renderInputs() {
    clear(els.left);
    slotReg = [];
    const deckSel = GS.ui.selectEl(GS.el.options('decks'), settings.deckId, v => { settings.deckId = v; sanitize(); persist(); renderInputs(); schedule(); }, 'head-sel');
    const rankSel = GS.ui.selectEl(GS.el.options('rankings'), settings.rankingId, v => { settings.rankingId = v; persist(); schedule(); }, 'head-sel');
    const exSel = GS.ui.selectEl([{ value: '', label: '★ Examples…' }].concat(EXAMPLES.map((x, i) => ({ value: i, label: x.name }))), '', v => { if (v === '') return; EXAMPLES[+v].apply(); dead = [-1, -1, -1, -1]; persist(); renderInputs(); schedule(0); }, 'head-sel');
    els.left.appendChild(h('div', { class: 'game-head' },
      h('div', { class: 'game-title' }, 'Poker Odds Lab', h('small', null, "Texas Hold'em equity simulator")),
      h('div', { class: 'spacer' }),
      h('label', { class: 'pl-sel' }, 'Deck', deckSel), h('label', { class: 'pl-sel' }, 'Ranking', rankSel),
      h('button', { class: 'btn head-btn', title: 'Jump to the pre-flop all-in win percentage table', onclick: () => els.preflop && els.preflop.scrollIntoView({ behavior: 'smooth', block: 'start' }) }, '▦ Pre-flop chart'),
      h('button', { class: 'btn head-btn', title: 'Create decks and hand rankings', onclick: () => GS.app.show('workshop', { tab: 'decks' }) }, '🛠 Workshop'),
      exSel,
      h('button', { class: 'btn head-btn', onclick: () => { defaults(); players[1].type = 'random'; board = [-1, -1, -1, -1, -1]; persist(); renderInputs(); schedule(); } }, 'Reset')));
    els.left.appendChild(paletteEl());
    const boardRow = h('div', { class: 'pl-card-row' });
    board.forEach((c, i) => boardRow.appendChild(slot(c, () => board, i, i < 3 ? 'Flop' : i === 3 ? 'Turn' : 'River', { key: 'b' + i, group: 'b' })));
    const deadRow = h('div', { class: 'pl-card-row' });
    dead.forEach((c, i) => deadRow.appendChild(slot(c, () => dead, i, 'Dead', { key: 'd' + i, group: 'd' })));
    const dk = curDeck();
    els.left.appendChild(h('div', { class: 'pl-panel pl-felt' },
      h('div', { class: 'pl-board' }, h('div', null, h('div', { class: 'pl-lbl' }, 'Board'), boardRow, h('div', { class: 'pl-hint' }, 'Leave slots empty for unknown cards')),
        h('div', null, h('div', { class: 'pl-lbl' }, 'Dead / folded cards'), deadRow, h('div', { class: 'pl-hint' }, 'Cards known to be out of play')),
        dk.standard ? null : h('div', { class: 'pl-deckinfo' }, h('div', { class: 'pl-lbl' }, 'Deck'), h('b', null, dk.name), h('div', { class: 'pl-hint' }, dk.N + ' cards · ' + dk.suits.length + ' suits · ' + dk.ranks.length + ' ranks' + (dk.dupes ? ' · duplicates' : ''))))));
    const list = h('div', { class: 'pl-players' });
    players.forEach((p, i) => list.appendChild(playerCard(p, i)));
    if (players.length < 10) list.appendChild(h('button', { class: 'pl-add', onclick: () => { players.push(blankPlayer('random')); persist(); renderInputs(); schedule(); } }, '+ Add opponent'));
    els.left.appendChild(list);
    // run bar
    const iterSel = GS.ui.selectEl([20000, 50000, 100000, 250000, 1000000].map(n => ({ value: n, label: n.toLocaleString() + ' samples' })).concat([{ value: -1, label: '∞ Continuous (until stopped)' }]), settings.iterations, v => { settings.iterations = +v; persist(); schedule(); });
    els.runBtn = h('button', { class: 'btn primary xl', onclick: () => schedule(0) }, '▶ Run');
    els.stopBtn = h('button', { class: 'btn red xl', onclick: stop, hidden: true }, '■ Stop');
    els.progBar = h('div', { style: { width: '0%' } });
    els.status = h('div', { class: 'pl-status' }, 'Ready');
    els.left.appendChild(h('div', { class: 'pl-panel pl-settings' },
      h('div', { class: 'pl-set-row' },
        h('span', { class: 'pl-lbl' }, 'Method'),
        GS.ui.switchEl('Exact enumeration when feasible', settings.exact, v => { settings.exact = v; persist(); schedule(); }, 'Up to 25 million hand evaluations'),
        h('span', { class: 'muted' }, 'otherwise Monte Carlo with'), iterSel,
        h('div', { class: 'spacer' }), els.runBtn, els.stopBtn),
      h('div', { class: 'progress big' }, els.progBar), els.status));
    els.dash = h('div', { class: 'pl-panel pl-dash' });
    els.left.appendChild(els.dash);
    els.preflop = h('div', { class: 'pl-panel pl-preflop' });
    els.left.appendChild(els.preflop);
    renderPreflopTable();
    refreshActive();
  }
  function sanitize() {
    // drop cards that are not in the selected deck
    const dk = curDeck();
    const fix = arr => arr.forEach((c, i) => { if (c >= 0 && !dk.counts[c]) arr[i] = -1; });
    fix(board); fix(dead); players.forEach(p => fix(p.cards));
  }

  // ---------- Card palette + drag & drop ----------
  // A sticky palette shows every card of the current deck. Drag a card onto any slot (board, dead cards, a player's
  // hole cards); drag a placed card to another slot to move/swap it, or onto the palette to remove it. A plain click
  // on a palette card fills the highlighted slot (click a slot to choose one) or else the next empty slot.
  // Pointer events are used so the same code works for mouse, pen and touch.
  const commit = () => { persist(); renderInputs(); schedule(); };
  const isSoft = t => !!(t.soft && t.soft());
  const slotCard = t => isSoft(t) ? -1 : t.getArr()[t.i];
  function fillOrder() {
    const g = k => slotReg.filter(s => s.group === k);
    return g('p').concat(g('b'), g('d'));
  }
  function autoTarget() {
    const act = activeKey && slotReg.find(s => s.key === activeKey);
    if (act) return act;
    return fillOrder().find(s => s.group !== 'd' && !isSoft(s) && slotCard(s) < 0) || null;
  }
  function refreshActive() {
    const t = autoTarget();
    slotReg.forEach(s => {
      s.el.classList.toggle('active', !!activeKey && s.key === activeKey);
      s.el.classList.toggle('next', !activeKey && s === t);
    });
  }
  function flash(msg) {
    if (!els.palHint) return;
    els.palHint.textContent = msg; els.palHint.classList.add('warn');
    clearTimeout(flash.t);
    flash.t = setTimeout(() => { if (els.palHint) { els.palHint.textContent = PAL_HINT; els.palHint.classList.remove('warn'); } }, 2200);
  }
  function usedCounts(exceptArr, exceptIdx) {
    const u = {};
    const add = (arr) => arr.forEach((c, i) => { if (c >= 0 && !(arr === exceptArr && i === exceptIdx)) u[c] = (u[c] || 0) + 1; });
    add(board); add(dead);
    players.forEach(p => { if (p.type === 'exact') add(p.cards); });
    return u;
  }
  // Put card c into slot tgt. src (optional) is the slot the card is being dragged from: the two slots swap.
  function place(c, tgt, src) {
    if (src) {
      if (src.getArr() === tgt.getArr() && src.i === tgt.i) return false;
      if (tgt.pre) tgt.pre();
      const arr = tgt.getArr(), old = arr[tgt.i];
      arr[tgt.i] = c; src.getArr()[src.i] = old;
      return true;
    }
    const arr = tgt.getArr();
    const used = usedCounts(arr, isSoft(tgt) ? -1 : tgt.i);
    if (curDeck().counts[c] - (used[c] || 0) <= 0) { flash('No more copies of ' + C.str(c) + ' are left in the deck'); return false; }
    if (tgt.pre) tgt.pre();
    tgt.getArr()[tgt.i] = c;
    return true;
  }
  function clearSlot(t) {
    if (slotCard(t) < 0) return;
    t.getArr()[t.i] = -1; commit();
  }
  function fillFromPalette(c) {
    const t = autoTarget();
    if (!t) { flash('Every slot is full — click a slot to replace its card, or drag a card out to remove it'); return; }
    const order = fillOrder(), at = order.indexOf(t);
    if (!place(c, t, null)) return;
    const nxt = order.slice(at + 1).find(s => s !== t && !isSoft(s) && (t.group === 'd' || s.group !== 'd') && slotCard(s) < 0);
    activeKey = activeKey && nxt ? nxt.key : null;
    commit();
  }
  function palFace(c, cls) {
    return h('div', { class: 'pal-card ' + C.colorCls(c) + (cls ? ' ' + cls : '') }, h('b', null, C.RANK_LABEL[C.rankOf(c)]), h('i', null, C.SUIT_SYM[C.suitOf(c)]));
  }
  // Generic pointer-drag. src = { card, slot? } or null (click only); onClick runs when the pointer never moved.
  function startPointer(e, src, onClick) {
    if (e.button > 0) return;
    e.preventDefault();
    const el = e.currentTarget, x0 = e.clientX, y0 = e.clientY;
    let started = false, ghost = null, over = null, lx = x0, ly = y0, raf = 0;
    try { el.setPointerCapture(e.pointerId); } catch (_) { }
    const setOver = t => { if (over === t) return; if (over) over.classList.remove('over'); over = t; if (over) over.classList.add('over'); };
    const targetAt = (x, y) => {
      const n = document.elementFromPoint(x, y);
      if (!n || !n.closest) return null;
      const s = n.closest('.pl-slot');
      if (s && s._slot) return s;
      return src && src.slot ? n.closest('.pl-palette') : null;
    };
    const auto = () => {   // edge auto-scroll while dragging
      const sc = els.left, scrolls = sc.scrollHeight > sc.clientHeight + 1;
      const r = scrolls ? sc.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
      const pal = els.pal ? els.pal.getBoundingClientRect() : null;
      const topEdge = Math.max(r.top, pal ? pal.bottom : 0);
      let dy = 0;
      if (ly > r.bottom - 60 && ly <= r.bottom) dy = 16;
      else if (ly >= topEdge && ly < topEdge + 50) dy = -16;
      if (dy) { if (scrolls) sc.scrollTop += dy; else window.scrollBy(0, dy); setOver(targetAt(lx, ly)); }
      raf = requestAnimationFrame(auto);
    };
    const begin = () => {
      started = true;
      ghost = palFace(src.card, 'ghost');
      document.body.appendChild(ghost);
      el.classList.add('dragging'); document.body.classList.add('pl-dragging');
      raf = requestAnimationFrame(auto);
    };
    const move = ev => {
      lx = ev.clientX; ly = ev.clientY;
      if (!started && src && Math.hypot(lx - x0, ly - y0) > 5) begin();
      if (!started) return;
      ghost.style.transform = 'translate(' + (lx - 25) + 'px,' + (ly - 40) + 'px) rotate(-5deg)';
      setOver(targetAt(lx, ly));
    };
    const end = (ev, cancelled) => {
      el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', cancel);
      try { el.releasePointerCapture(e.pointerId); } catch (_) { }
      cancelAnimationFrame(raf);
      if (!started) { if (!cancelled && onClick) onClick(); return; }
      const t = cancelled ? null : targetAt(ev.clientX, ev.clientY);
      ghost.remove(); setOver(null);
      el.classList.remove('dragging'); document.body.classList.remove('pl-dragging');
      if (!t) return;
      if (t.classList.contains('pl-palette')) { clearSlot(src.slot); return; }
      if (place(src.card, t._slot, src.slot)) { activeKey = null; commit(); }
    };
    const up = ev => end(ev, false), cancel = ev => end(ev, true);
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', cancel);
  }

  // o: { key, group: 'p'|'b'|'d', soft: () => bool (slot shows empty & converts a "random" player on drop), pre }
  function slot(c, getArr, i, label, o) {
    o = o || {};
    const tgt = { key: o.key, group: o.group || 'p', getArr, i, soft: o.soft, pre: o.pre };
    const shown = isSoft(tgt) ? -1 : c;
    const el = h('div', { class: 'pl-slot' + (shown >= 0 ? ' filled' : '') + (tgt.soft ? ' soft' : ''), title: (label || 'Card') + ' — drag a card here · click to select · right-click to clear' });
    tgt.el = el; el._slot = tgt; slotReg.push(tgt);
    if (shown >= 0) {
      el.appendChild(C.renderCard(shown, { small: true, noAnim: true }));
      el.appendChild(h('button', { class: 'pl-x', title: 'Remove this card', onpointerdown: e => e.stopPropagation(), onclick: e => { e.stopPropagation(); clearSlot(tgt); } }, '✕'));
    } else el.appendChild(h('span', { class: 'pl-q' }, label ? label[0] : '?'));
    el.addEventListener('pointerdown', e => startPointer(e, shown >= 0 ? { card: shown, slot: tgt } : null, () => { activeKey = activeKey === tgt.key ? null : tgt.key; refreshActive(); }));
    el.addEventListener('contextmenu', e => { e.preventDefault(); clearSlot(tgt); });
    return el;
  }

  const PAL_HINT = 'Drag a card into a slot — or click a card to drop it in the highlighted slot. Drag placed cards to move/swap them, or back here to remove.';
  function paletteEl() {
    const dk = curDeck(), used = usedCounts(null, -1), open = settings.palOpen !== false;
    const pal = h('div', { class: 'pl-palette' + (open ? '' : ' closed') });
    els.pal = pal;
    els.palHint = h('div', { class: 'pl-hint pal-hint' }, PAL_HINT);
    const nUsed = Object.keys(used).reduce((a, k) => a + used[k], 0);
    pal.appendChild(h('div', { class: 'pal-head' },
      h('span', { class: 'pl-lbl dark' }, 'Cards'),
      h('span', { class: 'muted-s' }, dk.name + ' · ' + nUsed + ' in play'),
      h('div', { class: 'spacer' }),
      h('button', { class: 'btn ctl', title: 'Remove every card from the board, dead cards and known hands', onclick: () => { board.fill(-1); dead.fill(-1); players.forEach(p => p.cards.fill(-1)); activeKey = null; commit(); } }, 'Clear all'),
      h('button', { class: 'btn ctl', onclick: () => { settings.palOpen = !open; persist(); renderInputs(); } }, open ? '▾ Hide' : '▸ Show')));
    if (!open) return pal;
    const grid = h('div', { class: 'pal-grid' });
    dk.suits.forEach(s => {
      const row = h('div', { class: 'pal-row' });
      dk.ranks.slice().reverse().forEach(r => {
        const c = C.make(r, s), left = dk.counts[c] - (used[c] || 0);
        const card = palFace(c, left <= 0 ? 'used' : '');
        card.title = C.str(c) + (left <= 0 ? ' — all copies are in play' : '');
        if (dk.counts[c] > 1) card.appendChild(h('small', null, '×' + left));
        if (left > 0) {
          card.tabIndex = 0;
          card.addEventListener('pointerdown', e => startPointer(e, { card: c }, () => fillFromPalette(c)));
          card.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fillFromPalette(c); } });
        }
        row.appendChild(card);
      });
      grid.appendChild(row);
    });
    pal.appendChild(grid);
    pal.appendChild(els.palHint);
    return pal;
  }

  function chipRow(items, isOn, onToggle, cls) {
    return h('div', { class: 'fchips ' + (cls || '') }, items.map(it => h('button', { class: 'fchip ' + (it.cls || '') + (isOn(it.v) ? ' on' : ''), title: it.title || '', onclick: () => onToggle(it.v) }, it.label)));
  }
  function filterEditor(p, k, update) {
    const f = p.f[k];
    const dk = curDeck();
    const ranks = dk.ranks.slice().reverse().map(r => ({ v: r, label: C.RANK_LABEL[r] }));
    const suits = dk.suits.map(s => ({ v: s, label: C.SUIT_SYM[s], cls: C.SUIT_COLOR[s] === 'black' ? 'blk' : C.SUIT_COLOR[s], title: C.SUIT_NAME[s] }));
    const quick = [['Any', 0], ['A', 1 << 12], ['T–A', 0x1F00], ['J–K', 0xE00], ['7–9', 0xE0], ['2–6', 0x1F]];
    return h('div', { class: 'pl-filter' },
      h('div', { class: 'pl-f-head' }, h('b', null, 'Card ' + (k + 1)), h('span', { class: 'muted-s' }, describeFilter(f))),
      chipRow(ranks, v => (f.r >> v) & 1, v => { f.r ^= 1 << v; update(); }),
      h('div', { class: 'pl-f-row' },
        chipRow(suits, v => (f.s >> v) & 1, v => { f.s ^= 1 << v; update(); }, 'suits'),
        h('div', { class: 'fquick' }, quick.map(([l, mask]) => h('button', { class: 'fq', onclick: () => { f.r = mask; update(); } }, l)))));
  }
  function describeFilter(f) {
    if (!f.r && !f.s) return 'any card';
    let rt = 'any rank';
    if (f.r) {
      const rs = []; for (let r = 12; r >= 0; r--) if ((f.r >> r) & 1) rs.push(r);
      const contiguous = rs.length >= 3 && rs.every((r, i) => !i || rs[i - 1] - r === 1);
      rt = contiguous ? C.RANK_LABEL[rs[rs.length - 1]] + '–' + C.RANK_LABEL[rs[0]] : rs.map(r => C.RANK_LABEL[r]).join('/');
    }
    let st = '';
    if (f.s) { const ss = []; for (let s = 0; s < 8; s++) if ((f.s >> s) & 1) ss.push(C.SUIT_SYM[s]); st = ' ' + ss.join(''); }
    return rt + st;
  }

  function playerCard(p, i) {
    const typeSel = GS.ui.selectEl(TYPES.map(t => ({ value: t[0], label: t[1] })), p.type, v => { p.type = v; persist(); renderInputs(); schedule(); });
    const body = h('div', { class: 'pl-pbody' });
    const cnt = h('span', { class: 'pl-count' });
    function updateCount() {
      try {
        const P = prepare(toSpec());
        const n = listSize(P, i);
        cnt.textContent = n.toLocaleString() + ' possible hand' + (n === 1 ? '' : 's') + ' (' + fmtPct(n / binom(P.M + (P.lists[i].kind === 'fixed' ? 2 : P.lists[i].one ? 1 : 0), 2), 1) + ' of all)';
        cnt.classList.remove('err');
      } catch (e) { cnt.textContent = e.message; cnt.classList.add('err'); }
    }
    if (p.type === 'exact') {
      const row = h('div', { class: 'pl-card-row' });
      p.cards.forEach((c, k) => row.appendChild(slot(c, () => p.cards, k, k ? '2nd' : '1st', { key: 'p' + i + '_' + k, group: 'p' })));
      body.appendChild(row);
      const known = p.cards.filter(c => c >= 0).length;
      body.appendChild(h('div', { class: 'pl-hint' }, known === 2 ? classOf(p.cards[0], p.cards[1]) + ' — fully known' : known === 1 ? 'One card known, the other is random' : 'Drag cards here (empty = random)'));
    } else if (p.type === 'contains') {
      const dk = curDeck();
      const rs = GS.ui.selectEl([{ value: -1, label: 'any rank' }].concat(dk.ranks.slice().reverse().map(r => ({ value: r, label: C.RANK_NAME[r] }))), p.rank, v => { p.rank = +v; persist(); schedule(); updateCount(); });
      const ss = GS.ui.selectEl([{ value: -1, label: 'any suit' }].concat(dk.suits.map(s => ({ value: s, label: C.SUIT_SYM[s] + ' ' + C.SUIT_NAME[s] }))), p.suit, v => { p.suit = +v; persist(); schedule(); updateCount(); });
      const both = GS.ui.switchEl('both cards', p.both, v => { p.both = v; persist(); schedule(); updateCount(); });
      body.appendChild(h('div', { class: 'pl-contains' }, 'Holds at least one', rs, 'of', ss, both));
    } else if (p.type === 'filter') {
      const wrap = h('div');
      const draw = () => {
        clear(wrap);
        const update = () => { persist(); schedule(); draw(); updateCount(); };
        wrap.appendChild(filterEditor(p, 0, update));
        wrap.appendChild(filterEditor(p, 1, update));
        wrap.appendChild(h('div', { class: 'pl-f-rel' }, h('span', null, 'The two cards are'),
          GS.ui.selectEl(Object.keys(RELS).map(k => ({ value: k, label: RELS[k] === 'any' ? 'anything' : RELS[k] })), p.rel || 'any', v => { p.rel = v; update(); }),
          h('span', { class: 'muted-s' }, 'Order does not matter: the hand matches if either card fits filter 1 and the other fits filter 2.')));
      };
      draw();
      body.appendChild(wrap);
    } else if (p.type === 'range') {
      const inp = h('input', { type: 'text', value: p.range, placeholder: 'e.g. QQ+, AKs, AQo+, 76s', oninput: GS.util.debounce(e => { p.range = e.target.value; persist(); schedule(); updateCount(); }, 400) });
      const presets = GS.ui.selectEl([{ value: '', label: 'Presets…' }].concat([['top5', 'Top 5%'], ['top10', 'Top 10%'], ['top20', 'Top 20%'], ['top35', 'Top 35%'], ['top50', 'Top 50%'], ['22+', 'Any pocket pair'], ['A2s+, A2o+', 'Any ace'], ['T9s, 98s, 87s, 76s, 65s, 54s', 'Suited connectors'], ['TT+, AQs+, AKo', 'Premium (TT+, AQs+, AK)'], ['ATo+, KTo+, QTo+, JTo, ATs+, KTs+, QTs+, JTs', 'Broadway'], ['any', 'Any two cards']].map(x => ({ value: x[0], label: x[1] }))), '', v => {
        if (!v) return;
        if (v.startsWith('top')) { cnt.textContent = 'Computing the preflop ranking…'; getRanking(rank => { p.range = formatRange(topPercent(+v.slice(3), rank)); persist(); renderInputs(); schedule(); }, pr => { cnt.textContent = 'Ranking all 169 starting hands… ' + Math.round(pr * 100) + '%'; }); }
        else { p.range = v; persist(); renderInputs(); schedule(); }
      });
      body.appendChild(h('div', { class: 'pl-range' }, inp, presets, h('button', { class: 'btn ctl', onclick: () => rangeGrid(p) }, '▦ Grid')));
    } else if (p.type === 'random') {
      // Empty "soft" slots: dropping a card here turns this opponent into a known / partly-known hand.
      const row = h('div', { class: 'pl-card-row' });
      p.cards.forEach((c, k) => row.appendChild(slot(-1, () => p.cards, k, k ? '2nd' : '1st', { key: 'p' + i + '_' + k, group: 'p', soft: () => p.type === 'random', pre: () => { if (p.type === 'random') { p.type = 'exact'; p.cards.fill(-1); } } })));
      body.appendChild(row);
      body.appendChild(h('div', { class: 'pl-hint' }, 'Any two cards from the remaining deck — or drag cards here to set a known hand'));
    } else body.appendChild(h('div', { class: 'pl-hint' }, 'Any two cards from the remaining deck'));
    updateCount();
    return h('div', { class: 'pl-panel pl-player' + (i === 0 ? ' is-hero' : '') + (p.type === 'filter' ? ' wide' : '') },
      h('div', { class: 'pl-phead' }, h('span', { class: 'pl-dot', style: { background: COLORS[i % COLORS.length] } }), h('b', null, playerName(i)), typeSel, h('div', { class: 'spacer' }),
        i > 0 && players.length > 2 ? h('button', { class: 'icon-btn', title: 'Remove player', onclick: () => { players.splice(i, 1); persist(); renderInputs(); schedule(); } }, '✕') : null, cnt),
      body);
  }

  function rangeGrid(p) {
    const sel = new Set(parseRange(p.range).classes);
    const grid = h('div', { class: 'rg' });
    let painting = null;
    const cells = {};
    const count = h('div', { class: 'rg-count' });
    function upd() {
      let n = 0; sel.forEach(c => { n += CLASS_SIZE(c); });
      count.textContent = sel.size + ' hand classes · ' + n + ' combos · ' + fmtPct(n / 1326, 1) + ' of all hands (standard deck)';
    }
    ALL_CLASSES.forEach(cls => {
      const c = h('div', { class: 'rg-c ' + (cls.length === 2 ? 'pair' : cls[2] === 's' ? 'suited' : 'off') + (sel.has(cls) ? ' on' : '') }, cls);
      c.addEventListener('mousedown', e => { e.preventDefault(); painting = !sel.has(cls); toggle(cls, painting); });
      c.addEventListener('mouseenter', () => { if (painting !== null) toggle(cls, painting); });
      cells[cls] = c; grid.appendChild(c);
    });
    function toggle(cls, on) { if (on) sel.add(cls); else sel.delete(cls); cells[cls].classList.toggle('on', on); upd(); }
    const stop = () => { painting = null; };
    document.addEventListener('mouseup', stop);
    upd();
    const presetBtns = h('div', { class: 'rg-presets' }, [5, 10, 15, 20, 30, 50].map(pc => h('button', { class: 'btn ctl', onclick: () => getRanking(rank => { sel.clear(); topPercent(pc, rank).forEach(c => sel.add(c)); ALL_CLASSES.forEach(c => cells[c].classList.toggle('on', sel.has(c))); upd(); }, pr => { count.textContent = 'Ranking starting hands… ' + Math.round(pr * 100) + '%'; }) }, 'Top ' + pc + '%')),
      h('button', { class: 'btn ctl', onclick: () => { sel.clear(); ALL_CLASSES.forEach(c => cells[c].classList.remove('on')); upd(); } }, 'Clear'),
      h('button', { class: 'btn ctl', onclick: () => { ALL_CLASSES.forEach(c => { sel.add(c); cells[c].classList.add('on'); }); upd(); } }, 'All'));
    const m = GS.ui.modal('Range for ' + playerName(players.indexOf(p)), h('div', null, presetBtns, grid, count,
      h('div', { class: 'picker-foot' }, h('span', { class: 'muted' }, 'Click or drag to paint. Pairs on the diagonal, suited above, offsuit below.'), h('div', { class: 'spacer' }),
        h('button', { class: 'btn primary', onclick: () => { p.range = formatRange(sel) || ''; persist(); m.close(); renderInputs(); schedule(); } }, 'Apply'))), { wide: true, onClose: () => document.removeEventListener('mouseup', stop) });
  }

  function toSpec() {
    return {
      players: players.map(p => ({ type: p.type, cards: p.cards.slice(), rank: p.rank, suit: p.suit, both: p.both, range: p.range, f: p.f, rel: p.rel })),
      board: board.slice(), dead: dead.filter(c => c >= 0), iterations: settings.iterations > 0 ? settings.iterations : 100000, continuous: settings.iterations < 0, exact: settings.exact,
      deckId: settings.deckId, rankingId: settings.rankingId
    };
  }

  // ---------- Running (live) ----------
  let timer = null;
  function schedule(delay) {
    clearTimeout(timer);
    timer = setTimeout(runNow, delay === undefined ? 300 : delay);
  }
  function stop() {
    if (token) token.cancelled = true;
    if (live) { live.stopped = true; finish(true); }
  }
  function runNow() {
    if (token) token.cancelled = true;
    if (subTok) subTok.cancelled = true;
    nextCard = null; fieldEq = null;
    const spec = toSpec();
    let job;
    try { job = createJob(spec); } catch (e) { renderError(e); return; }
    const my = token = { cancelled: false };
    live = { job, spec, t0: performance.now(), hist: [], stopped: false };
    els.runBtn.hidden = true; els.stopBtn.hidden = false;
    buildDash();
    const tick = GS.util.throttle(() => { if (my === token) updateLive(); }, 140);
    GS.util.runGen(job.gen, { token: my, onTick: done => { if (!done) tick(); }, onError: e => { if (my === token) renderError(e); }, breathe: 0 }).then(ok => { if (ok && my === token) finish(false); });
  }
  function finish(stopped) {
    if (!live) return;
    const res = live.job.summary();
    res.ms = performance.now() - live.t0;
    res.stopped = stopped;
    last = { res, spec: live.spec };
    updateLive(true);
    renderResults();
    els.runBtn.hidden = false; els.stopBtn.hidden = true;
  }
  function renderError(err) {
    if (els.dash) { clear(els.dash); els.dash.appendChild(GS.ui.note('⚠ ' + err.message, 'warn')); }
    els.rightPanel.setTitle('Equity results');
    els.rightPanel.set([h('div', { class: 'op-section', dataset: { key: 'err' } }, GS.ui.note('⚠ ' + err.message, 'warn'))]);
    if (els.status) els.status.textContent = 'Error';
    if (els.runBtn) { els.runBtn.hidden = false; els.stopBtn.hidden = true; }
    last = null; live = null;
  }

  function describePlayer(p) {
    if (p.type === 'exact') {
      const k = p.cards.filter(c => c >= 0);
      if (k.length === 2) return C.str(p.cards[0]) + C.str(p.cards[1]);
      if (k.length === 1) return C.str(k[0]) + ' + unknown';
      return 'a random hand';
    }
    if (p.type === 'random') return 'a random hand';
    if (p.type === 'contains') {
      const what = (p.rank >= 0 ? (p.suit >= 0 ? C.RANK_LABEL[p.rank] + C.SUIT_SYM[p.suit] : 'an ' + C.RANK_NAME[p.rank]) : (p.suit >= 0 ? 'a ' + C.SUIT_NAME[p.suit].slice(0, -1).toLowerCase() : 'any card'));
      return (p.both ? 'two cards matching ' : 'at least ') + what.replace(/^an (?=[^AEIOU8])/i, 'a ');
    }
    if (p.type === 'filter') return '[' + describeFilter(p.f[0]) + '] + [' + describeFilter(p.f[1]) + ']' + (p.rel && p.rel !== 'any' ? ', ' + RELS[p.rel] : '');
    return 'a hand in the range ' + (p.range.length > 40 ? p.range.slice(0, 40) + '…' : p.range);
  }
  function boardText(spec) {
    const k = spec.board.filter(c => c >= 0);
    if (!k.length) return 'preflop';
    const names = { 3: 'the flop', 4: 'the turn', 5: 'the river' };
    return (names[k.length] || 'a board of') + ' ' + k.map(C.str).join(' ');
  }

  // Live dashboard (left column): built once per run, updated in place
  function buildDash() {
    const { spec } = live;
    clear(els.dash);
    live.answer = h('div', { class: 'rec-detail' });
    els.dash.appendChild(h('div', { class: 'recommend pl-answer' }, h('div', { class: 'rec-label' }, 'Answer'), live.answer));
    live.rows = spec.players.map((p, i) => {
      const val = h('b', { class: 'pl-big-v' }, '—'), ci = h('span', { class: 'muted-s' }), w = h('div', { class: 'w', style: { background: COLORS[i % COLORS.length] } }), t = h('div', { class: 't' }), sub = h('div', { class: 'pl-eq-sub' });
      els.dash.appendChild(h('div', { class: 'pl-eq big' },
        h('div', { class: 'pl-eq-top' }, h('span', null, h('span', { class: 'pl-dot', style: { background: COLORS[i % COLORS.length] } }), ' ', playerName(i), h('span', { class: 'muted-s' }, ' · ' + describePlayer(p))), h('span', null, val, ' ', ci)),
        h('div', { class: 'pl-eq-bar' }, w, t), sub));
      return { val, ci, w, t, sub };
    });
    live.canvas = h('canvas', { class: 'pl-conv' });
    els.dash.appendChild(h('div', { class: 'pl-conv-wrap' }, h('div', { class: 'pl-lbl dark' }, 'Hero equity as the simulation runs (shaded = 95% confidence band)'), live.canvas));
  }
  function updateLive(final) {
    if (!live) return;
    const j = live.job, res = j.summary(), st = j.st;
    const el = (performance.now() - live.t0) / 1000;
    const prog = j.progress();
    els.progBar.style.width = (st.total === Infinity ? 100 : prog * 100) + '%';
    els.progBar.parentNode.classList.toggle('inf', st.total === Infinity && !final);
    const rate = res.n / Math.max(el, 0.001);
    const modeTxt = st.mode === 'exact' ? 'Exact enumeration' : 'Monte Carlo';
    if (st.phase === 'prep') els.status.innerHTML = '<span class="spin-loader"></span> Enumerating consistent hole-card combinations…';
    else els.status.innerHTML = (final ? (live.stopped ? '■ Stopped · ' : '✓ Done · ') : '<span class="spin-loader"></span> ') + '<b>' + modeTxt + '</b> · ' + res.n.toLocaleString() + (st.total && st.total !== Infinity ? ' / ' + st.total.toLocaleString() : '') + ' deals' +
      (st.total && st.total !== Infinity ? ' (' + (prog * 100).toFixed(1) + '%)' : '') + ' · ' + GS.util.fmtBig(rate) + ' deals/s · ' + el.toFixed(1) + ' s' +
      (res.n && res.se[0] > 0 ? ' · hero ±' + (1.96 * res.se[0] * 100).toFixed(2) + ' pts' : '');
    if (!res.n) return;
    res.equity.forEach((e, i) => {
      const r = live.rows[i];
      r.val.textContent = fmtPct(e, 2);
      r.ci.textContent = res.se[i] > 0 ? '±' + (1.96 * res.se[i] * 100).toFixed(2) : '';
      r.w.style.width = (res.win[i] * 100) + '%'; r.t.style.width = (res.tie[i] * 100) + '%';
      r.sub.textContent = 'Win ' + fmtPct(res.win[i], 2) + ' · Tie ' + fmtPct(res.tie[i], 2) + ' · Lose ' + fmtPct(1 - res.win[i] - res.tie[i], 2);
    });
    const spec = live.spec, n = spec.players.length;
    const opp = spec.players.slice(1).map(p => describePlayer(p)).filter(d => d !== 'a random hand');
    live.answer.innerHTML = '<b>' + describePlayer(spec.players[0]) + '</b> wins <b class="gold">' + fmtPct(res.win[0], 2) + '</b> of the time' + (res.tie[0] > 0.0005 ? ' and ties ' + fmtPct(res.tie[0], 2) : '') +
      ' against ' + (n - 1) + ' other player' + (n > 2 ? 's' : '') + (opp.length ? ', where ' + spec.players.slice(1).map((p, i) => describePlayer(p) !== 'a random hand' ? (n > 2 ? 'opponent ' + (i + 1) : 'the opponent') + ' holds ' + describePlayer(p) : null).filter(Boolean).join(' and ') : '') +
      ', on ' + boardText(spec) + (curDeck().standard ? '' : ' (' + curDeck().name + ')') + '. Total equity: <b>' + fmtPct(res.equity[0], 2) + '</b>' + (final && !live.stopped && st.mode === 'exact' ? ' — exact.' : (final ? '.' : ' — <i>updating…</i>'));
    live.hist.push([res.n, res.equity[0], res.se[0]]);
    if (live.hist.length > 400) live.hist = live.hist.filter((_, i) => i % 2 === 0 || i === live.hist.length - 1);
    drawConv();
    if (!final && performance.now() - (live.lastDetail || 0) > 900) { live.lastDetail = performance.now(); last = { res, spec }; renderResults(true); }
  }
  function drawConv() {
    const cv = live.canvas, hist = live.hist;
    const dpr = window.devicePixelRatio || 1;
    const w = cv.clientWidth || 600, hh = 120;
    cv.width = w * dpr; cv.height = hh * dpr; cv.style.height = hh + 'px';
    const g = cv.getContext('2d'); g.scale(dpr, dpr);
    g.clearRect(0, 0, w, hh);
    if (hist.length < 2) return;
    const ys = hist.map(x => x[1]);
    let lo = Math.min(...hist.map(x => x[1] - 1.96 * x[2])), hi = Math.max(...hist.map(x => x[1] + 1.96 * x[2]));
    const fin = ys[ys.length - 1];
    lo = Math.min(lo, fin - 0.01); hi = Math.max(hi, fin + 0.01);
    const L = 46, Rr = 8, T = 8, B = 18;
    const maxN = hist[hist.length - 1][0];
    const X = n => L + (n / maxN) * (w - L - Rr);
    const Y = v => T + (1 - (v - lo) / (hi - lo)) * (hh - T - B);
    g.font = '10px Segoe UI, sans-serif'; g.fillStyle = '#8d9bb0'; g.strokeStyle = 'rgba(255,255,255,.07)';
    for (let i = 0; i <= 3; i++) { const v = lo + (hi - lo) * i / 3, y = Y(v); g.beginPath(); g.moveTo(L, y); g.lineTo(w - Rr, y); g.stroke(); g.fillText((v * 100).toFixed(1) + '%', 2, y + 3); }
    g.beginPath();
    hist.forEach((x, i) => { const px = X(x[0]), py = Y(x[1] + 1.96 * x[2]); i ? g.lineTo(px, py) : g.moveTo(px, py); });
    for (let i = hist.length - 1; i >= 0; i--) { const x = hist[i]; g.lineTo(X(x[0]), Y(x[1] - 1.96 * x[2])); }
    g.closePath(); g.fillStyle = 'rgba(244,194,91,.16)'; g.fill();
    g.beginPath(); hist.forEach((x, i) => { const px = X(x[0]), py = Y(x[1]); i ? g.lineTo(px, py) : g.moveTo(px, py); });
    g.strokeStyle = '#f4c25b'; g.lineWidth = 2; g.stroke();
    g.fillStyle = '#8d9bb0'; g.fillText(GS.util.fmtBig(maxN) + ' deals', w - Rr - 70, hh - 4);
  }

  // Detailed results (right column)
  function catOrder() { const R = GS.el.rankings.get(last.spec.rankingId); return R.order.slice().reverse(); }
  function renderResults(partial) {
    if (!last) return;
    const { res, spec } = last;
    const U2 = GS.ui;
    els.rightPanel.setTitle('Equity details' + (partial ? ' · live' : ''));
    const nodes = [];
    const n = spec.players.length;
    const order = catOrder();
    const s2 = U2.section('Hero’s final hand', { badge: 'by the river', key: 'hero-hand' });
    const rows = [];
    order.forEach(c => {
      const p = res.cats[0][c];
      if (p <= 0) return;
      const w = res.heroWinCats[c];
      rows.push([E.CAT_NAMES[c], fmtPct(p, 2), fmtPct(w, 2), fmtPct(w / p, 1)]);
    });
    s2.body.appendChild(U2.table(['Hand', 'Makes', 'Wins with', 'Win rate'], rows));
    const lc = order.map(c => [c, res.heroLoseCats[c]]).filter(x => x[1] > 0.0005);
    if (lc.length) s2.body.appendChild(U2.note('When hero loses, the winning hand is: ' + lc.map(x => E.CAT_NAMES[x[0]] + ' ' + fmtPct(x[1], 1)).join(' · ')));
    if (!GS.el.rankings.get(spec.rankingId).standard) s2.body.appendChild(U2.note('Ranked with <b>' + GS.el.rankings.get(spec.rankingId).name + '</b> (highest first): ' + order.filter(c => res.cats.some(x => x[c] > 0)).map(c => E.CAT_SHORT[c]).join(' › ')));
    nodes.push(s2.el);
    if (n > 1) {
      const s3 = U2.section('Everyone’s final hand', { key: 'all-hands' });
      const head = ['Hand'].concat(spec.players.map((_, i) => i === 0 ? 'Hero' : 'Opp ' + i));
      const rws = [];
      order.forEach(c => { if (res.cats.every(x => x[c] < 0.00005)) return; rws.push([E.CAT_SHORT[c]].concat(res.cats.map(x => fmtPct(x[c], 1)))); });
      s3.body.appendChild(U2.table(head, rws, { cls: 'compact' }));
      nodes.push(s3.el);
    }
    const s4 = U2.section('Deeper analysis', { key: 'deeper' });
    const hero = spec.players[0];
    const heroKnown = hero.type === 'exact' && hero.cards.every(c => c >= 0);
    const kb = spec.board.filter(c => c >= 0).length;
    const ncBtn = h('button', { class: 'btn ctl', disabled: partial || !(kb === 3 || kb === 4 || kb === 0) || !heroKnown, onclick: () => runNextCard() }, kb === 0 ? '▶ Equity by flop texture' : '▶ Next-card breakdown & outs');
    const fsBtn = h('button', { class: 'btn ctl', disabled: partial || !heroKnown, onclick: () => runField() }, '▶ Equity vs 1–9 random opponents');
    s4.body.appendChild(h('div', { class: 'action-row' }, ncBtn, fsBtn));
    if (!heroKnown) s4.body.appendChild(U2.note('Give the hero two known cards to enable these tools.'));
    else if (partial) s4.body.appendChild(U2.note('Available when the main simulation finishes or is stopped.'));
    els.nc = h('div'); els.fs = h('div');
    s4.body.appendChild(els.nc); s4.body.appendChild(els.fs);
    nodes.push(s4.el);
    if (nextCard) renderNextCard(); if (fieldEq) renderField();
    const s5 = U2.section('Method & formulas', { key: 'method' });
    const P = res.P;
    const lines = [];
    spec.players.forEach((p, i) => lines.push(playerName(i) + ': ' + listSize(P, i).toLocaleString() + ' candidate hole-card combos' + (P.lists[i].kind === 'fixed' ? ' (known)' : P.lists[i].kind === 'random' ? ' (any)' : '')));
    lines.push('Deck: ' + P.deck.name + ' — ' + P.M + ' cards left after the known cards; unknown board cards: ' + P.kUnknown + ' → C(' + P.remAfter + ', ' + P.kUnknown + ') = ' + P.boards.toLocaleString() + ' boards per hand assignment');
    if (res.mode === 'exact') {
      lines.push('<b>Exact enumeration</b>: ' + (res.assignments || 0).toLocaleString() + ' consistent hole-card assignments × ' + P.boards.toLocaleString() + ' boards = ' + (res.total || 0).toLocaleString() + ' equally weighted deals.');
      lines.push('Deals are visited in a strided permutation (index × ' + '0.618·T mod T), so the running estimate is representative before the enumeration completes; the final value has no sampling error.');
      lines.push('Equity<sub>i</sub> = (wins<sub>i</sub> + Σ<sub>ties</sub> 1/k) / N');
    } else {
      lines.push('<b>Monte Carlo</b>: n = ' + res.n.toLocaleString() + ' random deals drawn from the exact conditional distribution.');
      lines.push('Constrained hands are drawn uniformly from their candidate lists; if two collide the whole sample is rejected and redrawn (' + res.rejects.toLocaleString() + ' rejections), so “holds an Ace” is weighted correctly — e.g. AA is not double-counted.');
      lines.push('Standard error from the sample variance of the equity share: SE = √(Var/n) = ' + fmtPct(res.se[0], 3) + ' → 95% CI ±' + fmtPct(1.96 * res.se[0], 2));
    }
    if (res.ms) lines.push('<span class="c">Computed in ' + Math.round(res.ms) + ' ms' + (res.stopped ? ' (stopped early)' : '') + '.</span>');
    s5.body.appendChild(U2.formula('How these numbers were computed', lines));
    spec.players.forEach((p, i) => {
      if (p.type !== 'contains' && p.type !== 'filter') return;
      const l = P.lists[i].combos || [];
      if (!l.length) return;
      const pairs = l.filter(cb => (P.X[cb[0]] >> 3) === (P.X[cb[1]] >> 3)).length;
      const suited = l.filter(cb => (P.X[cb[0]] & 7) === (P.X[cb[1]] & 7)).length;
      s5.body.appendChild(U2.formula('Bayesian view of “' + playerName(i) + ' holds ' + describePlayer(p) + '”', [
        'Of the ' + l.length + ' hands consistent with that information, ' + pairs + ' are pocket pairs (' + fmtPct(pairs / l.length, 1) + ') and ' + suited + ' are suited (' + fmtPct(suited / l.length, 1) + ').',
        'P(hand | info) = 1/' + l.length + ' for each consistent hand, 0 otherwise (Bayes with a uniform prior over deals).']));
    });
    nodes.push(s5.el);
    els.rightPanel.set(nodes);
  }

  // ---------- Deeper analysis (generators, never block the UI) ----------
  function remainingIds(spec) {
    const dk = GS.el.decks.get(spec.deckId);
    const avail = Int16Array.from(dk.counts);
    spec.dead.concat(spec.board.filter(c => c >= 0)).forEach(c => { if (c >= 0) avail[c]--; });
    spec.players.forEach(p => { if (p.type === 'exact') p.cards.forEach(c => { if (c >= 0) avail[c]--; }); });
    return avail;
  }
  function runSub(gen, target, label) {
    if (subTok) subTok.cancelled = true;
    const tok = subTok = { cancelled: false };
    const pg = GS.ui.progress(label);
    clear(target); target.appendChild(pg.el);
    const st = { p: 0 };
    return { tok, st, promise: GS.util.runGen(gen(st), { token: tok, onTick: GS.util.throttle(() => pg.set(st.p, label + ' ' + Math.round(st.p * 100) + '%'), 120) }) };
  }
  function runNextCard() {
    const { spec } = last;
    const kb = spec.board.filter(c => c >= 0).length;
    if (kb === 0) return runFlopTexture();
    const avail = remainingIds(spec);
    const ids = []; for (let c = 0; c < C.NID; c++) if (avail[c] > 0) ids.push(c);
    const out = {}, copies = {};
    const job = runSub(function* (st) {
      for (let i = 0; i < ids.length; i++) {
        const sp = JSON.parse(JSON.stringify(spec));
        sp.board[sp.board.findIndex(x => x < 0)] = ids[i];
        sp.iterations = 3000; sp.exactLimit = 400000; sp.continuous = false;
        try { const j = createJob(sp); yield* j.gen; out[ids[i]] = j.summary().equity[0]; } catch (err) { out[ids[i]] = null; }
        copies[ids[i]] = avail[ids[i]];
        st.p = (i + 1) / ids.length;
        yield;
      }
    }, els.nc, 'Hero equity after each possible ' + (kb === 3 ? 'turn' : 'river') + ' card…');
    job.promise.then(ok => { if (!ok) return; nextCard = { out, copies, base: last.res.equity[0], street: kb === 3 ? 'turn' : 'river', deckId: spec.deckId }; renderNextCard(); });
  }
  function renderNextCard() {
    if (!els.nc) return;
    clear(els.nc);
    if (nextCard.flop) return renderFlopTexture();
    const { out, copies, base, street } = nextCard;
    const dk = GS.el.decks.get(nextCard.deckId);
    const grid = h('div', { class: 'nc-grid', style: { gridTemplateColumns: 'repeat(' + dk.ranks.length + ', 1fr)' } });
    let outs = 0, improve = 0, tot = 0, sum = 0, keep = 0;
    dk.suits.forEach(s => dk.ranks.slice().reverse().forEach(r => {
      const c = C.make(r, s);
      const v = out[c];
      if (v === undefined || v === null) { grid.appendChild(h('div', { class: 'nc used' }, '')); return; }
      const w = copies[c] || 1;
      const d = v - base;
      tot += w; sum += v * w;
      if (v >= 0.5 && base < 0.5) outs += w;
      if (v >= 0.5) keep += w;
      if (d > 0.02) improve += w;
      const col = d > 0 ? 'rgba(53,208,127,' + Math.min(0.9, 0.15 + d * 2.5) + ')' : 'rgba(255,95,109,' + Math.min(0.9, 0.15 - d * 2.5) + ')';
      grid.appendChild(h('div', { class: 'nc ' + C.colorCls(c), style: { background: col }, title: C.str(c) + (w > 1 ? ' (×' + w + ')' : '') + ' on the ' + street + ': hero equity ' + fmtPct(v, 1) + ' (' + (d >= 0 ? '+' : '') + (d * 100).toFixed(1) + ' pts)' }, h('b', null, C.RANK_LABEL[r] + C.SUIT_SYM[s]), h('small', null, Math.round(v * 100))));
    }));
    els.nc.appendChild(GS.ui.note('Hero equity after each possible ' + street + ' card (green = better than now ' + fmtPct(base, 1) + ', red = worse):'));
    els.nc.appendChild(grid);
    els.nc.appendChild(GS.ui.statGrid([
      { label: base < 0.5 ? 'Outs (→ favourite)' : 'Cards keeping you ahead', value: base < 0.5 ? outs : keep, cls: 'gold' },
      { label: 'Cards that help', value: improve, cls: 'pos' },
      { label: 'Avg after card', value: fmtPct(sum / tot, 1) }]));
    els.nc.appendChild(GS.ui.formula('Outs & the rule of 2 and 4', [
      'An out is a card that turns you from underdog into favourite. Exact equities per card come from enumerating/simulating the remaining deal with that card fixed.',
      'Rule of thumb: P(hit by river) ≈ outs × 4% on the flop, × 2% on the turn. Exact for ' + outs + ' outs from ' + tot + ' cards: ' +
      (street === 'turn' ? '1 − C(' + (tot - outs) + ',2)/C(' + tot + ',2) = ' + fmtPct(1 - nCr(tot - outs, 2) / nCr(tot, 2), 1) : outs + '/' + tot + ' = ' + fmtPct(outs / tot, 1)),
      'Average of the per-card equities = ' + fmtPct(sum / tot, 2) + ' (equals the current equity up to sampling error — a useful self-check).']));
  }
  function runFlopTexture() {
    const { spec } = last;
    const hero = spec.players[0].cards;
    const avail = remainingIds(spec);
    const deck = C.cardsFromCounts(avail);
    const buckets = {};
    const ctx = E.context(GS.el.decks.get(spec.deckId), GS.el.rankings.get(spec.rankingId));
    const job = runSub(function* (st) {
      for (let i = 0; i < 300; i++) {
        GS.util.shuffle(deck, GS.util.fastRand);
        const flop = deck.slice(0, 3);
        const sp = JSON.parse(JSON.stringify(spec)); sp.board = flop.concat([-1, -1]); sp.iterations = 1500; sp.exact = false; sp.continuous = false;
        let eq;
        try { const j = createJob(sp); yield* j.gen; eq = j.summary().equity[0]; } catch (err) { continue; }
        const cat = ctx.cat(ctx.eval(hero.concat(flop), 5));
        const key = E.CAT_NAMES[cat];
        const b = buckets[key] = buckets[key] || { n: 0, eq: 0, cat, power: GS.el.rankings.get(spec.rankingId).power[cat] };
        b.n++; b.eq += eq;
        st.p = (i + 1) / 300;
      }
    }, els.nc, 'Sampling 300 flops…');
    job.promise.then(ok => { if (!ok) return; nextCard = { flop: true, buckets }; renderFlopTexture(); });
  }
  function renderFlopTexture() {
    clear(els.nc);
    const b = Object.entries(nextCard.buckets).sort((x, y) => y[1].power - x[1].power);
    const tot = b.reduce((a, x) => a + x[1].n, 0);
    els.nc.appendChild(GS.ui.table(['Hero flops', 'How often', 'Equity then'], b.map(([k, v]) => [k, fmtPct(v.n / tot, 1), fmtPct(v.eq / v.n, 1)])));
    els.nc.appendChild(GS.ui.note('Based on 300 sampled flops (1,500 deals each). Shows how your equity depends on what the flop gives you.'));
  }
  function runField() {
    const { spec } = last;
    const out = [];
    const job = runSub(function* (st) {
      for (let k = 0; k < 9; k++) {
        const sp = { players: [spec.players[0]].concat(Array.from({ length: k + 1 }, () => ({ type: 'random' }))), board: spec.board, dead: spec.dead, iterations: 15000, exact: true, exactLimit: 1500000, deckId: spec.deckId, rankingId: spec.rankingId };
        try { const j = createJob(sp); yield* j.gen; const r = j.summary(); out.push({ k: k + 1, eq: r.equity[0], win: r.win[0] }); } catch (err) { out.push({ k: k + 1, eq: 0, win: 0 }); }
        st.p = (k + 1) / 9;
      }
    }, els.fs, 'Simulating against 1–9 random opponents…');
    job.promise.then(ok => { if (!ok) return; fieldEq = out; renderField(); });
  }
  function renderField() {
    if (!els.fs) return;
    clear(els.fs);
    els.fs.appendChild(GS.ui.note('Hero equity vs N random opponents (fair share = 1/(N+1)):'));
    els.fs.appendChild(GS.ui.columnChart(fieldEq.map(x => ({ label: x.k, p: x.eq, cls: x.eq > 1 / (x.k + 1) ? 'good' : 'bad', title: x.k + ' opponents: equity ' + fmtPct(x.eq, 1) + ' vs fair share ' + fmtPct(1 / (x.k + 1), 1) })), { max: 1, d: 0 }));
    els.fs.appendChild(GS.ui.table(['Opponents', 'Equity', 'Fair share', 'Edge'], fieldEq.map(x => [x.k, fmtPct(x.eq, 1), fmtPct(1 / (x.k + 1), 1), '<span class="' + (x.eq > 1 / (x.k + 1) ? 'pos' : 'neg') + '">' + (x.eq * (x.k + 1)).toFixed(2) + '×</span>'])));
  }

  function renderPreflopTable() {
    if (!els.preflop) return;
    clear(els.preflop);
    const data = GS.preflopOdds;
    if (!data || !data.players) {
      els.preflop.appendChild(GS.ui.note('Pre-flop all-in odds table data is not loaded.', 'warn'));
      return;
    }
    const nPlayers = (settings.preflopPlayers >= 2 && settings.preflopPlayers <= 6) ? settings.preflopPlayers : 2;
    const metric = settings.preflopMetric === 'eq' ? 'eq' : 'win';
    const ranks = data.ranks;
    const pData = data.players[nPlayers];
    const vals = pData[metric];
    const fair = 100 / nPlayers;
    const fmtDeals = n => n >= 1e9 ? (n / 1e9).toFixed(2) + ' billion' : (n / 1e6).toFixed(0) + ' million';
    const dealsText = idx => nPlayers === 2 ? 'Exact: all ' + data.exactDeals.toLocaleString() + ' deals' : data.mcDeals[idx].toLocaleString() + ' deals simulated';
    let minV = Infinity, maxV = -Infinity;
    for (let i = 0; i < 169; i++) {
      if (vals[i] < minV) minV = vals[i];
      if (vals[i] > maxV) maxV = vals[i];
    }

    const playerBtns = h('div', { class: 'pf-seg', role: 'group', 'aria-label': 'Number of players' },
      [2, 3, 4, 5, 6].map(n => h('button', {
        class: 'pf-seg-btn' + (n === nPlayers ? ' on' : ''),
        onclick: () => { settings.preflopPlayers = n; persist(); renderPreflopTable(); }
      }, n + ' Players')));

    const metricBtns = h('div', { class: 'pf-seg', role: 'group', 'aria-label': 'Displayed statistic' }, [
      h('button', {
        class: 'pf-seg-btn' + (metric === 'win' ? ' on' : ''),
        title: 'Outright win percentage (excluding ties)',
        onclick: () => { settings.preflopMetric = 'win'; persist(); renderPreflopTable(); }
      }, 'Win %'),
      h('button', {
        class: 'pf-seg-btn' + (metric === 'eq' ? ' on' : ''),
        title: 'Total equity (wins plus split-pot share of ties)',
        onclick: () => { settings.preflopMetric = 'eq'; persist(); renderPreflopTable(); }
      }, 'Equity %')
    ]);

    els.preflop.appendChild(h('div', { class: 'pf-head' },
      h('div', { class: 'pf-title-wrap' },
        h('div', { class: 'pf-title' }, 'Pre-Flop All-In Win Table'),
        h('div', { class: 'pl-hint' }, 'All 169 hole-card combinations · everyone all-in pre-flop · ' + (nPlayers === 2
          ? 'exact: every one of the ' + data.exactDeals.toLocaleString() + ' possible deals enumerated per combination (no sampling error)'
          : 'Monte Carlo: ' + fmtDeals(Math.min.apply(null, data.mcDeals)) + '–' + fmtDeals(Math.max.apply(null, data.mcDeals)) + ' deals per combination, run until every value is within ±' + data.ciHalfWidth.toFixed(3) + ' pts at ' + data.ciLevel + '% confidence'))),
      h('div', { class: 'pf-controls' }, playerBtns, metricBtns)));

    const detail = h('div', { class: 'pf-detail' },
      'Hover a cell for full Win / Tie / Equity breakdown · Click any hand to load it into the simulator above (' + nPlayers + ' players, fair share ' + fair.toFixed(2) + '%).');

    const colHdrs = [];
    const rowHdrs = [];
    const theadRow = h('tr', null, h('th', { class: 'pf-corner', title: 'Row = 1st hole card, Column = 2nd hole card. Diagonal = pairs, upper-right = suited, lower-left = offsuit.' },
      h('span', { class: 'pf-ax-c' }, 'Card 2'), h('span', { class: 'pf-ax-r' }, 'Card 1')));
    ranks.forEach((r, j) => {
      const th = h('th', { scope: 'col', class: 'pf-col-h' }, r);
      colHdrs.push(th);
      theadRow.appendChild(th);
    });

    const tbody = h('tbody');
    function cellBg(v) {
      if (v >= fair) {
        const t = Math.min(1, Math.max(0, (v - fair) / Math.max(0.01, maxV - fair)));
        if (t > 0.72) {
          const g = (t - 0.72) / 0.28;
          return 'rgba(' + Math.round(53 + g * 191) + ',' + Math.round(208 - g * 14) + ',' + Math.round(127 - g * 36) + ',' + (0.28 + t * 0.24).toFixed(3) + ')';
        }
        return 'rgba(53,208,127,' + (0.10 + t * 0.32).toFixed(3) + ')';
      }
      const t = Math.min(1, Math.max(0, (fair - v) / Math.max(0.01, fair - minV)));
      return 'rgba(255,95,109,' + (0.06 + t * 0.24).toFixed(3) + ')';
    }

    function loadHand(row, col) {
      const r1 = 12 - row, r2 = 12 - col;
      let c0, c1;
      if (row === col) { c0 = C.make(r1, 0); c1 = C.make(r1, 1); }
      else if (row < col) { c0 = C.make(r1, 0); c1 = C.make(r2, 0); }
      else { c0 = C.make(r2, 0); c1 = C.make(r1, 1); }
      settings.deckId = 'std52';
      settings.rankingId = 'standard';
      players = [Object.assign(blankPlayer('exact'), { cards: [c0, c1] })];
      for (let k = 1; k < nPlayers; k++) players.push(blankPlayer('random'));
      board = [-1, -1, -1, -1, -1];
      dead = [-1, -1, -1, -1];
      persist();
      renderInputs();
      schedule(0);
      if (els.left) els.left.scrollTo({ top: 0, behavior: 'smooth' });
    }

    for (let row = 0; row < 13; row++) {
      const tr = h('tr');
      const rth = h('th', { scope: 'row', class: 'pf-row-h' }, ranks[row]);
      rowHdrs.push(rth);
      tr.appendChild(rth);
      for (let col = 0; col < 13; col++) {
        const idx = row * 13 + col;
        const kind = row === col ? 'pair' : row < col ? 'suited' : 'off';
        const kindLabel = row === col ? 'Pocket pair' : row < col ? 'Suited' : 'Offsuit';
        const label = row === col ? ranks[row] + ranks[col] : row < col ? ranks[row] + ranks[col] + 's' : ranks[col] + ranks[row] + 'o';
        const w = pData.win[idx], t = pData.tie[idx], eq = pData.eq[idx];
        const shown = vals[idx];
        const td = h('td', {
          class: 'pf-cell ' + kind + (shown >= fair ? ' above' : ' below'),
          style: { background: cellBg(shown) },
          title: label + ' (' + kindLabel + ') · ' + nPlayers + ' players\nWin: ' + w.toFixed(2) + '% · Tie: ' + t.toFixed(2) + '% · Equity: ' + eq.toFixed(2) + '%\n' + dealsText(idx) + '\nClick to load into simulator',
          onmouseenter: () => {
            rowHdrs[row].classList.add('hi');
            colHdrs[col].classList.add('hi');
            detail.innerHTML = '<b>' + label + '</b> (' + kindLabel + ') · ' + nPlayers + ' players — Win: <b class="gold">' + w.toFixed(2) + '%</b> · Tie: <b>' + t.toFixed(2) + '%</b> · Equity: <b>' + eq.toFixed(2) + '%</b> · Lose: <b>' + Math.max(0, 100 - w - t).toFixed(2) + '%</b> <span class="muted-s">(' + dealsText(idx) + ' · click to load)</span>';
          },
          onmouseleave: () => {
            rowHdrs[row].classList.remove('hi');
            colHdrs[col].classList.remove('hi');
          },
          onclick: () => loadHand(row, col)
        },
          h('span', { class: 'pf-h' }, label),
          h('b', { class: 'pf-v' }, shown.toFixed(2) + '%'));
        tr.appendChild(td);
      }
      tbody.appendChild(tr);
    }

    const tbl = h('table', { class: 'pf-table' }, h('thead', null, theadRow), tbody);
    els.preflop.appendChild(h('div', { class: 'pf-wrap' }, tbl));
    els.preflop.appendChild(h('div', { class: 'pf-foot' },
      detail,
      h('div', { class: 'pf-legend' },
        h('span', { class: 'pf-leg-item' }, h('i', { class: 'pf-sw pair' }), 'Diagonal = Pairs'),
        h('span', { class: 'pf-leg-item' }, h('i', { class: 'pf-sw suited' }), 'Upper-right = Suited (s)'),
        h('span', { class: 'pf-leg-item' }, h('i', { class: 'pf-sw off' }), 'Lower-left = Offsuit (o)'),
        h('span', { class: 'pf-leg-item muted-s' }, 'Fair share (' + nPlayers + 'P): ' + fair.toFixed(2) + '%'))));
  }

  function useElement(kind, id) {
    if (kind === 'decks') { settings.deckId = id; sanitize(); }
    else if (kind === 'rankings') settings.rankingId = id;
    else return;
    persist();
    if (els.left) { renderInputs(); schedule(); }
  }

  GS.pokerlab = { build, onShow() { }, useElement };
})();
