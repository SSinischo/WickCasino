/* Three Card Poker — Ante/Play, Pair Plus, 6-Card Bonus with exact odds, configurable pay tables, qualifier and deck */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtEV, fmtOneIn, nCr, sleep, round2 } = GS.util;
  const C = GS.cards, E = GS.eval;
  const U = GS.ui;

  // =====================================================================
  //  ENGINE
  // =====================================================================
  const PP_TABLES = { '1-3-6-30-40': [0, 1, 3, 6, 30, 40], '1-4-6-30-40': [0, 1, 4, 6, 30, 40], '1-3-6-25-40': [0, 1, 3, 6, 25, 40], '1-3-5-30-40': [0, 1, 3, 5, 30, 40] };
  const AB_TABLES = { '1-4-5': [0, 0, 0, 1, 4, 5], '1-3-5': [0, 0, 0, 1, 3, 5], '1-4-6': [0, 0, 0, 1, 4, 6], 'none': [0, 0, 0, 0, 0, 0] };
  const SIX_NAMES = ['Royal Flush', 'Straight Flush', 'Four of a Kind', 'Full House', 'Flush', 'Straight', 'Three of a Kind'];
  const SIX_TABLES = { A: [1000, 200, 50, 25, 20, 15, 10], B: [1000, 200, 100, 20, 15, 10, 5] };
  const QUALS = { Q: 10 << 8, J: 9 << 8, K: 11 << 8, A: 12 << 8, none: 0 };
  const QUAL_LABEL = { Q: 'Queen high or better', J: 'Jack high or better', K: 'King high or better', A: 'Ace high or better', none: 'always (no qualifier)' };

  // Prime: your three cards all one colour; more when all six cards (yours and the dealer's) are one colour
  const PRIME_PRESETS = [{ name: 'Prime 3 to 1 · all six cards 4 to 1', pays: { three: 3, six: 4 } }, { name: 'Prime 3 to 1 · all six 5 to 1', pays: { three: 3, six: 5 } }];
  // Progressive (fixed jackpot): pays on your three cards; a mini royal is an ace-high straight flush (A-K-Q)
  const PROG_ROWS = [['mrs', 'Mini royal in ♠ spades'], ['mr', 'Mini royal (other suit)'], ['sf', 'Straight flush'], ['trips', 'Three of a kind'], ['straight', 'Straight']];
  const PROG_KEYS = PROG_ROWS.map(r => r[0]);
  const PROG_PRESETS = [{ name: 'Jackpot 2000 · 500 · 70 · 60 · 10', pays: { mrs: 2000, mr: 500, sf: 70, trips: 60, straight: 10 } }, { name: 'Jackpot 1000 · 250 · 50 · 40 · 8', pays: { mrs: 1000, mr: 250, sf: 50, trips: 40, straight: 8 } }];
  const colorIdx = c => ['black', 'red', 'blue', 'green', 'purple', 'orange'].indexOf(C.colorOf(c));
  function progClass(e3s, a, b, c) {
    const cat = e3s >> 12;
    if (cat === 5) return ((e3s >> 8) & 15) === 12 ? ((a & 7) === 0 ? 'mrs' : 'mr') : 'sf';
    return cat === 4 ? 'trips' : cat === 3 ? 'straight' : null;
  }
  // exact odds of both bets off the top of a deck (cached per deck)
  const sideCache3 = {};
  function sideOdds3(deck) {
    const key = Array.from(deck.counts).join(',');
    if (sideCache3[key]) return sideCache3[key];
    const cards = C.cardsFromCounts(deck.counts), N = cards.length, e3 = E.make3(deck.rankMask);
    const prog = {}; PROG_KEYS.forEach(k => { prog[k] = 0; });
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) for (let c = b + 1; c < N; c++) { const k = progClass(e3(cards[a], cards[b], cards[c]), cards[a], cards[b], cards[c]); if (k) prog[k]++; }
    const T3 = nCr(N, 3), T6 = nCr(N, 6), col = [0, 0, 0, 0, 0, 0];
    cards.forEach(c => { col[colorIdx(c)]++; });
    let p3 = 0, p6 = 0; col.forEach(n => { p3 += nCr(n, 3) / T3; p6 += N >= 6 ? nCr(n, 6) / T6 : 0; });
    PROG_KEYS.forEach(k => { prog[k] /= T3; });
    return (sideCache3[key] = { prime: { three: p3 - p6, six: p6 }, prog });
  }
  const evOf3 = (pay, p) => { let ev = 0, any = 0; Object.keys(p).forEach(k => { ev += p[k] * (pay[k] || 0); any += p[k]; }); return ev - (1 - any); };

  function sixIndexCat(cat, royal) {
    if (cat === 8) return royal ? 0 : 1;
    if (cat === 7 || cat === 9 || cat === 11) return 2;
    if (cat === 6 || cat === 10) return 3;
    if (cat === 5) return 4;
    if (cat === 4) return 5;
    if (cat === 3) return 6;
    return -1;
  }

  // Three-card hand ranking. order = categories 1..5 from lowest to highest (high card is always lowest).
  // Scores are remapped so the category's power is in bits 12+; cat(s) recovers the category.
  const STD_ORDER = [1, 2, 3, 4, 5];
  const rkCache = {};
  function ranked(deck, order) {
    order = order && order.length === 5 ? order : STD_ORDER;
    const key = deck.rankMask + '|' + order.join('');
    if (rkCache[key]) return rkCache[key];
    const base = E.make3(deck.rankMask);
    const power = [0, 0, 0, 0, 0, 0], inv = [0, 0, 0, 0, 0, 0];
    order.forEach((c, i) => { power[c] = i + 1; inv[i + 1] = c; });
    const std = order.join('') === '12345';
    const e3 = std ? base : (a, b, c) => { const s = base(a, b, c); return (power[s >> 12] << 12) | (s & 0xFFF); };
    const cat = s => inv[s >> 12];
    const describe = s => E.describe3((inv[s >> 12] << 12) | (s & 0xFFF));
    return (rkCache[key] = { e3, cat, inv, power, describe, order: order.slice(), std });
  }
  // Rarest category ranks highest
  function rarityOrder(deck) {
    const c = E.catCounts3(deck).counts;
    return STD_ORDER.slice().sort((a, b) => (c[b] - c[a]) || (a - b));
  }

  // Analyze a known 3-card player hand against every possible dealer hand from the remaining cards
  function analyze(pc, opts) {
    opts = opts || {};
    const deck = opts.deck || GS.el.decks.get('std52');
    const ctx = E.context(deck, opts.rank);
    const rk = ranked(deck, opts.order);
    const e3 = rk.e3;
    const Q = QUALS[opts.qual || 'Q'];
    const ab = opts.ab || AB_TABLES['1-4-5'];
    const six = opts.six || SIX_TABLES.A;
    const ps = e3(pc[0], pc[1], pc[2]);
    const avail = Int16Array.from(deck.counts);
    pc.forEach(c => avail[c]--);
    // opts.dealerFixed: dealer cards already known (🎛 Set cards) — only the dealer hands that contain them count
    const fixedD = (opts.dealerFixed || []).slice(0, 3);
    fixedD.forEach(c => avail[c]--);
    const rest = C.cardsFromCounts(avail);
    let total = 0, nq = 0, win = 0, tie = 0, lose = 0, beatenBy = 0, six1 = 0;
    const pc0 = colorIdx(pc[0]), pMono = colorIdx(pc[1]) === pc0 && colorIdx(pc[2]) === pc0;
    const sixC = new Array(7).fill(0);
    const six6 = [pc[0], pc[1], pc[2], 0, 0, 0];
    const n = rest.length, need = 3 - fixedD.length;
    const F = fixedD;
    if (need === 3) { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) one(rest[i], rest[j], rest[k]); }
    else if (need === 2) { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) one(F[0], rest[i], rest[j]); }
    else if (need === 1) { for (let i = 0; i < n; i++) one(F[0], F[1], rest[i]); }
    else one(F[0], F[1], F[2]);
    function one(a, b, c) {
      const ds = e3(a, b, c);
      total++;
      if (ds < Q) nq++;
      else if (ps > ds) win++;
      else if (ps === ds) tie++;
      else lose++;
      if (ds > ps) beatenBy++;
      if (pMono && colorIdx(a) === pc0 && colorIdx(b) === pc0 && colorIdx(c) === pc0) six1++;
      six6[3] = a; six6[4] = b; six6[5] = c;
      const s = ctx.eval(six6, 6);
      const si = sixIndexCat(ctx.cat(s), ctx.isRoyal(s));
      if (si >= 0) sixC[si]++;
    }
    const cat = rk.cat(ps);
    const bonus = ab[cat];
    const evPlay = bonus + (nq * 1 + win * 2 + tie * 0 + lose * -2) / total;
    const sixP = sixC.map(x => x / total);
    let sixAny = 0, sixEV = 0;
    sixP.forEach((p, i) => { sixAny += p; sixEV += p * six[i]; });
    sixEV -= 1 - sixAny;
    // Prime and Progressive with your cards known
    const prime = { three: pMono ? 1 - six1 / total : 0, six: six1 / total };
    const pr = opts.prime || PRIME_PRESETS[0].pays, pk = progClass(E.make3(deck.rankMask)(pc[0], pc[1], pc[2]), pc[0], pc[1], pc[2]);
    return { ps, cat, total, nq, win, tie, lose, beatenBy, evPlay, evFold: -1, bonus, sixP, sixEV, sixAny, prime, primeEV: evOf3(pr, prime), progKey: pk, progPay: pk ? (opts.prog || PROG_PRESETS[0].pays)[pk] : 0 };
  }

  // Exact Ante/Play house edge with optimal play for any deck and qualifier.
  // For every player hand, the dealer hands that share no card are counted by inclusion–exclusion over
  // score-sorted lists: all hands − hands containing a, b or c + hands containing two of them − the hand itself.
  function* anteGen(deck, qual, out, order) {
    const cards = C.cardsFromCounts(deck.counts);
    const N = cards.length;
    const e3 = ranked(deck, order).e3;
    const H = nCr(N, 3);
    const sc = new Int32Array(H), ha = new Int16Array(H), hb = new Int16Array(H), hc = new Int16Array(H);
    let x = 0;
    for (let a = 0; a < N; a++) for (let b = a + 1; b < N; b++) for (let c = b + 1; c < N; c++) { sc[x] = e3(cards[a], cards[b], cards[c]); ha[x] = a; hb[x] = b; hc[x] = c; x++; }
    yield;
    const sortI32 = arr => { const t = Int32Array.from(arr); t.sort(); return t; };
    const all = sortI32(sc);
    const byCard = Array.from({ length: N }, () => []);
    const pairKey = (a, b) => a * N + b;
    const byPair = new Map();
    for (let i = 0; i < H; i++) {
      const a = ha[i], b = hb[i], c = hc[i], s = sc[i];
      byCard[a].push(s); byCard[b].push(s); byCard[c].push(s);
      for (const k of [pairKey(a, b), pairKey(a, c), pairKey(b, c)]) { let l = byPair.get(k); if (!l) byPair.set(k, l = []); l.push(s); }
      if ((i & 8191) === 0) yield;
    }
    const cardS = byCard.map(sortI32);
    const pairS = new Map(); byPair.forEach((v, k) => pairS.set(k, sortI32(v)));
    yield;
    const Q = QUALS[qual];
    const lb = (arr, v) => { let lo = 0, hi = arr.length; while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < v) lo = m + 1; else hi = m; } return lo; };
    const cls = (arr, s, o, sign) => {   // add sign × [nq, win, tie, lose] counts of arr relative to player score s
      const iQ = lb(arr, Q), iLo = lb(arr, s), iHi = lb(arr, s + 1), L = arr.length;
      o[0] += sign * iQ;
      o[1] += sign * Math.max(0, iLo - iQ);
      o[2] += sign * (s >= Q ? iHi - iLo : 0);
      o[3] += sign * (L - Math.max(iHi, iQ));
    };
    const res = { nq: new Int32Array(H), win: new Int32Array(H), tie: new Int32Array(H), lose: new Int32Array(H), sc, H, cards, ha, hb, hc };
    const o = [0, 0, 0, 0];
    for (let i = 0; i < H; i++) {
      const a = ha[i], b = hb[i], c = hc[i], s = sc[i];
      o[0] = o[1] = o[2] = o[3] = 0;
      cls(all, s, o, 1);
      cls(cardS[a], s, o, -1); cls(cardS[b], s, o, -1); cls(cardS[c], s, o, -1);
      cls(pairS.get(pairKey(a, b)), s, o, 1); cls(pairS.get(pairKey(a, c)), s, o, 1); cls(pairS.get(pairKey(b, c)), s, o, 1);
      // the hand itself (contains a, b and c): subtract once
      o[0] -= s < Q ? 1 : 0; o[2] -= s >= Q ? 1 : 0;
      res.nq[i] = o[0]; res.win[i] = o[1]; res.tie[i] = o[2]; res.lose[i] = o[3];
      if ((i & 2047) === 0) { out.progress = 0.3 + 0.7 * i / H; yield; }
    }
    out.res = res; out.dealer = nCr(N - 3, 3);
    out.done = true;
  }
  function summarizeAnte(res, dealerN, ab, inv) {
    inv = inv || [0, 1, 2, 3, 4, 5];
    let ev = 0, play = 0, threshold = -1;
    const H = res.H;
    for (let i = 0; i < H; i++) {
      const s = res.sc[i];
      const evPlay = ab[inv[s >> 12]] + (res.nq[i] + 2 * res.win[i] - 2 * res.lose[i]) / dealerN;
      if (evPlay > -1) { ev += evPlay; play++; if ((s >> 12) === 0 && (threshold < 0 || s < threshold)) threshold = s; }
      else ev += -1;
    }
    ev /= H;
    const pPlay = play / H;
    return { ev, houseEdge: -ev, pPlay, threshold, elementOfRisk: -ev / (1 + pPlay) };
  }
  function thresholdLabel(s) { if (s < 0) return '—'; return [(s >> 8) & 15, (s >> 4) & 15, s & 15].map(r => C.RANK_LABEL[r]).join('-'); }

  // Off-the-top 6-card bonus counts: exact enumeration when feasible (cached), otherwise Monte Carlo
  function* sixGen(deck, out, mcN, rank) {
    const ctx = E.context(deck, rank);
    const cards = C.cardsFromCounts(deck.counts);
    const N = cards.length;
    const counts = new Float64Array(7);
    const hand = [0, 0, 0, 0, 0, 0];
    const exact = nCr(N, 6) <= (ctx.fast ? 2.1e7 : 3e6);
    if (exact) {
      const T = nCr(N, 6);
      let n = 0;
      for (let a = 0; a < N; a++) {
        hand[0] = cards[a];
        for (let b = a + 1; b < N; b++) {
          hand[1] = cards[b];
          for (let c = b + 1; c < N; c++) {
            hand[2] = cards[c];
            for (let d = c + 1; d < N; d++) {
              hand[3] = cards[d];
              for (let e = d + 1; e < N; e++) {
                hand[4] = cards[e];
                for (let f = e + 1; f < N; f++) {
                  hand[5] = cards[f];
                  const s = ctx.eval(hand, 6);
                  const si = sixIndexCat(ctx.cat(s), ctx.isRoyal(s));
                  if (si >= 0) counts[si]++;
                }
                n += N - e - 1;
              }
              out.progress = n / T;
              yield;
            }
          }
        }
      }
      out.total = T; out.exact = true;
    } else {
      const R = GS.util.fastRand, deckArr = cards.slice();
      for (let it = 0; it < mcN; it++) {
        for (let k = 0; k < 6; k++) { const j = k + Math.floor(R() * (N - k)); const t = deckArr[k]; deckArr[k] = deckArr[j]; deckArr[j] = t; hand[k] = deckArr[k]; }
        const s = ctx.eval(hand, 6);
        const si = sixIndexCat(ctx.cat(s), ctx.isRoyal(s));
        if (si >= 0) counts[si]++;
        if ((it & 4095) === 0) { out.progress = it / mcN; yield; }
      }
      out.total = mcN; out.exact = false;
    }
    out.counts = Array.from(counts);
    out.done = true;
  }

  GS.tcpEngine = { analyze, PP_TABLES, AB_TABLES, SIX_TABLES, SIX_NAMES, QUALS, anteGen, summarizeAnte, sixGen, thresholdLabel, ranked, rarityOrder, sideOdds3, progClass, evOf3, PRIME_PRESETS, PROG_PRESETS };

  // =====================================================================
  //  GAME
  // =====================================================================
  // pay tables as objects keyed by category (pp/ab: c1..c5 = pair, flush, straight, trips, SF; six: s0..s6)
  const toObj = (arr, pre, from) => { const o = {}; for (let i = from; i < arr.length; i++) o[pre + i] = arr[i]; return o; };
  const PP_PRESETS = [['1-3-6-30-40', '1 · 3 · 6 · 30 · 40 (common)'], ['1-4-6-30-40', '1 · 4 · 6 · 30 · 40'], ['1-3-6-25-40', '1 · 3 · 6 · 25 · 40'], ['1-3-5-30-40', '1 · 3 · 5 · 30 · 40']]
    .map(([k, name]) => ({ name: 'Pair Plus ' + name, pays: toObj(PP_TABLES[k], 'c', 1) }));
  const AB_PRESETS = [['1-4-5', 'Straight 1 · Trips 4 · SF 5'], ['1-3-5', 'Straight 1 · Trips 3 · SF 5'], ['1-4-6', 'Straight 1 · Trips 4 · SF 6'], ['none', 'No ante bonus']]
    .map(([k, name]) => ({ name, pays: toObj(AB_TABLES[k], 'c', 3) }));
  const SIX_PRESETS = Object.keys(SIX_TABLES).map(k => ({ name: 'Table ' + k + ': ' + SIX_TABLES[k].join(' · '), pays: toObj(SIX_TABLES[k], 's', 0) }));
  const ppArr = () => [0, PAY.pp.c1, PAY.pp.c2, PAY.pp.c3, PAY.pp.c4, PAY.pp.c5];
  const abArr = () => [0, 0, 0, PAY.ab.c3, PAY.ab.c4, PAY.ab.c5];
  const sixArr = () => [0, 1, 2, 3, 4, 5, 6].map(i => PAY.six['s' + i]);
  const RKEY = 'edgelab_3cp_rules';
  const DEFAULT_R = { deckId: 'std52', rankingId: 'standard', qual: 'Q', order: STD_ORDER.slice(), autoPay: true, sides: ['pp', 'six', 'prime', 'prog'], pay: { pp: PP_PRESETS[0].pays, ab: AB_PRESETS[0].pays, six: SIX_PRESETS[0].pays, prime: PRIME_PRESETS[0].pays, prog: PROG_PRESETS[0].pays } };
  const SIDE_ITEMS = [{ k: 'pp', label: 'Pair Plus' }, { k: 'six', label: '6 Card Bonus' }, { k: 'prime', label: 'Prime' }, { k: 'prog', label: 'Progressive (fixed jackpot)' }];
  const savedR = GS.util.load(RKEY, {});
  let R = Object.assign({}, JSON.parse(JSON.stringify(DEFAULT_R)), savedR);
  if (!savedR.pay) {
    R.pay = JSON.parse(JSON.stringify(DEFAULT_R.pay));
    if (savedR.pp && PP_TABLES[savedR.pp]) R.pay.pp = toObj(PP_TABLES[savedR.pp], 'c', 1);
    if (savedR.ab && AB_TABLES[savedR.ab]) R.pay.ab = toObj(AB_TABLES[savedR.ab], 'c', 3);
    if (savedR.six && SIX_TABLES[savedR.six]) R.pay.six = toObj(SIX_TABLES[savedR.six], 's', 0);
  }
  delete R.pp; delete R.ab; delete R.six;
  if (!R.pay.prime) R.pay.prime = Object.assign({}, PRIME_PRESETS[0].pays);
  if (!R.pay.prog) R.pay.prog = Object.assign({}, PROG_PRESETS[0].pays);
  if (!Array.isArray(R.sides)) R.sides = DEFAULT_R.sides.slice();
  if (!Array.isArray(R.order) || R.order.length !== 5) R.order = STD_ORDER.slice();
  if (!GS.el.decks.exists(R.deckId)) R.deckId = 'std52';
  if (!GS.el.rankings.exists(R.rankingId)) R.rankingId = 'standard';
  let deck = GS.el.decks.get(R.deckId);
  const RK = () => ranked(deck, R.order);
  const RK5 = () => GS.el.rankings.get(R.rankingId);   // five-card ranking for the 6 Card Bonus
  const offered = id => R.sides.indexOf(id) >= 0;
  // Pay tables in play: the player's, or with a custom deck (auto pays) the same tables rescaled to its exact odds,
  // keeping each table's standard-deck house edge
  let PAY = R.pay, autoOn = false;
  const STD_SIDE = () => sideOdds3(GS.el.decks.get('std52'));
  function syncPays() {
    autoOn = R.autoPay && !(deck.standard && RK5().standard);
    PAY = Object.assign({}, R.pay);
    if (!autoOn) return;
    const sc = (keys, ref, rp, np) => GS.util.scalePays({ keys, refPays: ref, refP: rp, newP: np }).pays;
    if (!deck.standard) {
      const ref3 = E.catCounts3(GS.el.decks.get('std52')), now3 = stats3 || E.catCounts3(deck), keys = [1, 2, 3, 4, 5].map(c => 'c' + c), rp = {}, np = {};
      keys.forEach((k, i) => { rp[k] = ref3.p[i + 1]; np[k] = now3.p[i + 1]; });
      PAY.pp = sc(keys, R.pay.pp, rp, np);
      const s0 = STD_SIDE(), s1 = sideOdds3(deck);
      PAY.prime = sc(['three', 'six'], R.pay.prime, s0.prime, s1.prime);
      PAY.prog = sc(PROG_KEYS, R.pay.prog, s0.prog, s1.prog);
    }
    // the 6 Card Bonus once the deck's 6-card odds (and the standard deck's, from the cache) are known
    const std6 = GS.util.load(SIX_KEY, {})[stdSixKey()], six = sixRes && sixRes.done ? sixRes : null;
    if (std6 && six) {
      const keys = [0, 1, 2, 3, 4, 5, 6].map(i => 's' + i), rp = {}, np = {};
      keys.forEach((k, i) => { rp[k] = std6.counts[i] / std6.total; np[k] = six.counts[i] / six.total; });
      PAY.six = sc(keys, R.pay.six, rp, np);
    }
  }
  const stdSixKey = () => GS.util.hashStr(Array.from(GS.el.decks.get('std52').counts).join(','));

  let phase = 'bet', pc = [], dc = [], A = null;
  let els = {}, group, spots = {}, odds, stepper, autopilot, rig;
  let roundWager = 0, roundReturn = 0, roundTheo = 0;
  let stats3 = null;            // exact 3-card frequencies for the deck
  let anteJob = null, ante = null; // {key, res, dealer} + summary
  let sixJob = null, sixRes = null;
  const SIX_KEY = 'edgelab_3cp_six2';

  function deckKey() { return GS.util.hashStr(Array.from(deck.counts).join(',')); }
  // the 6 Card Bonus odds depend on the five-card ranking too (the standard ranking keeps the old cache keys)
  function sixKey() { const r = RK5(); return deckKey() + (r.standard ? '' : '|' + r.order.join(',') + '|' + r.enabled); }
  function prepareStats() {
    stats3 = E.catCounts3(deck);
    ensureAnte(); ensureSix(); syncPays();
  }
  function ppEV() {
    const pay = ppArr();
    let ev = 0, any = 0; stats3.p.forEach((p, i) => { ev += p * pay[i]; if (pay[i]) any += p; });
    return ev - (1 - any);
  }
  function ensureAnte() {
    const key = deckKey() + '|' + R.qual + '|' + R.order.join('');
    if (ante && ante.key === key) return;
    if (anteJob) anteJob.cancelled = true;
    const out = { key, progress: 0 };
    ante = out;
    const tok = anteJob = { cancelled: false };
    GS.util.runGen(anteGen(deck, R.qual, out, R.order), { token: tok, onTick: GS.util.throttle(() => { const b = odds && odds.el.querySelector('.tcp-ante-prog > div'); if (b) b.style.width = out.progress * 100 + '%'; }, 100) })
      .then(ok => { if (ok && ante === out && phase !== 'dealing') renderOdds(); });
  }
  function anteSummary() { return ante && ante.done ? summarizeAnte(ante.res, ante.dealer, abArr(), RK().inv) : null; }
  function ensureSix() {
    const key = sixKey();
    if (sixRes && sixRes.key === key) return;
    const cache = GS.util.load(SIX_KEY, {});
    if (cache[key]) { sixRes = Object.assign({ key, done: true }, cache[key]); return; }
    if (sixJob) sixJob.cancelled = true;
    const out = { key, progress: 0 };
    sixRes = out;
    const tok = sixJob = { cancelled: false };
    GS.util.runGen(sixGen(deck, out, 400000, RK5()), { token: tok, onTick: GS.util.throttle(() => { const b = odds && odds.el.querySelector('.tcp-six-prog > div'); if (b) b.style.width = out.progress * 100 + '%'; }, 150) }).then(ok => {
      if (!ok || sixRes !== out) return;
      if (out.exact) { const c = GS.util.load(SIX_KEY, {}); c[key] = { counts: out.counts, total: out.total, exact: true }; GS.util.store(SIX_KEY, c); }
      if (phase === 'bet' || phase === 'done') { syncPays(); syncLabels(); }
      if (phase !== 'dealing') renderOdds();
    });
  }
  function sixEV() {
    if (!sixRes || !sixRes.done) return null;
    const pay = sixArr();
    let any = 0, ev = 0;
    const p = sixRes.counts.map(c => c / sixRes.total);
    p.forEach((x, i) => { any += x; ev += x * pay[i]; });
    return { ev: ev - (1 - any), any, p, exact: sixRes.exact, total: sixRes.total };
  }

  function build(root) {
    group = new U.BetGroup();
    stepper = U.stepper('threecard');
    const canBet = () => phase === 'bet' || phase === 'done';
    const onChange = () => { if (phase === 'done') clearTable(); refresh(); };
    spots.pp = group.add(new U.BetSpot({ id: 'pp', label: 'Pair Plus', sub: '', cls: 'tcp-spot pp', canBet: () => canBet() && offered('pp'), canRemove: canBet, onChange, closedMsg: 'No more bets' }));
    spots.ante = group.add(new U.BetSpot({ id: 'ante', label: 'Ante', sub: '', cls: 'tcp-spot ante', canBet, onChange, closedMsg: 'No more bets' }));
    spots.play = group.add(new U.BetSpot({ id: 'play', label: 'Play', sub: '= Ante', cls: 'tcp-spot play', canBet: () => false, closedMsg: 'Press PLAY to match your ante' }));
    spots.six = group.add(new U.BetSpot({ id: 'six', label: '6 Card<br>Bonus', sub: '', cls: 'tcp-spot six', canBet: () => canBet() && offered('six'), canRemove: canBet, onChange, closedMsg: 'No more bets' }));
    spots.prime = group.add(new U.BetSpot({ id: 'prime', label: 'Prime', sub: '', cls: 'tcp-spot side prime', canBet: () => canBet() && offered('prime'), canRemove: canBet, onChange, closedMsg: 'No more bets', title: 'Prime — your three cards all one colour' }));
    spots.prog = group.add(new U.BetSpot({ id: 'prog', label: 'Jackpot', sub: '', cls: 'tcp-spot side prog', canBet: () => canBet() && offered('prog'), canRemove: canBet, onChange, closedMsg: 'No more bets', title: 'Progressive (fixed jackpot) — mini royal, straight flush, trips or straight' }));

    els.dCards = h('div', { class: 'cards-row' }); els.pCards = h('div', { class: 'cards-row' });
    els.dLbl = h('span', { class: 'hand-total' }); els.pLbl = h('span', { class: 'hand-total' });
    els.msg = U.msgLine();
    els.print = h('div', { class: 'tcp-print' });
    els.plLeft = h('div', { class: 'placards left' });
    els.plRight = h('div', { class: 'placards right tcp-plr' });
    els.felt = h('div', { class: 'felt purple tcp-felt' }, U.feltDecor({ title: 'The Wick Casino', sub: 'Three Card Poker', motif: '♣' }), els.plLeft, els.plRight, stepper.bar,
      h('div', { class: 'tcp-zone' }, h('div', { class: 'zone-label' }, 'Dealer ', els.dLbl), els.dCards),
      els.print,
      h('div', { class: 'tcp-zone' }, els.pCards, h('div', { class: 'zone-label' }, 'You ', els.pLbl)),
      h('div', { class: 'tcp-spots' }, spots.prime.el, spots.pp.el, h('div', { class: 'tcp-col' }, spots.ante.el, spots.play.el), spots.six.el, spots.prog.el),
      els.msg);
    els.btn = {
      deal: h('button', { class: 'btn primary xl', onclick: deal }, 'Deal ', U.kbd('Space')),
      play: h('button', { class: 'btn green xl', onclick: () => decide(true) }, 'Play ', U.kbd('P')),
      fold: h('button', { class: 'btn red xl', onclick: () => decide(false) }, 'Fold ', U.kbd('F'))
    };
    const controls = h('div', { class: 'controls' }, U.chipTray(), U.betControls(group, () => { if (phase === 'done') clearTable(); refresh(); }), h('div', { class: 'spacer' }), h('div', { class: 'action-row' }, Object.values(els.btn)));
    odds = U.oddsPanel('Live Odds · Three Card Poker');
    els.sub = h('small');
    els.deckSel = U.deckSelect(() => R.deckId, v => { if (!(phase === 'bet' || phase === 'done')) { U.toast('Finish the hand first', 'warn'); els.deckSel.sync(); return; } useElement('decks', v); U.toast('Deck: ' + deck.name, 'ok'); });
    autopilot = U.autopilot({ id: 'threecard', round: autoRound, ready: () => (spots.ante.amount > 0 || group.last ? null : 'Place an Ante first — autopilot repeats your bet') });
    rig = GS.rig.create({
      game: 'threecard', type: 'cards', title: 'Set the cards — Three Card Poker',
      hint: 'Choose any of your three cards and the dealer’s three cards for the next deal. Slots left on <b>?</b> are dealt at random.',
      groups: [{ label: 'Your hand', slots: [0, 1, 2].map(i => ({ k: 'p' + i, label: 'Card ' + (i + 1) })) }, { label: 'Dealer', slots: [0, 1, 2].map(i => ({ k: 'd' + i, label: 'Card ' + (i + 1) })) }],
      counts: () => deck.counts,
      onChange: () => { if (rig && els.btn) renderOdds(); }   // the odds panel follows the set cards
    });
    const head = h('div', { class: 'game-head' }, h('div', { class: 'game-title' }, 'Three Card Poker', els.sub), h('div', { class: 'spacer' }), autopilot.el, els.deckSel, stepper.toggle, rig.button, U.rulesButton(openRules), U.helpButton('Three Card Poker — Rules & Payouts', RULES_HTML));
    root.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, controls), odds.el));
    document.addEventListener('keydown', (e) => {
      if (!U.hotkey(e, 'threecard')) return;
      const k = e.key.toLowerCase();
      if (phase === 'decide') { if (k === 'p') decide(true); else if (k === 'f') decide(false); }
      else if ((k === ' ' || k === 'enter') && (phase === 'bet' || phase === 'done')) { e.preventDefault(); deal(); }
    });
    GS.el.on(kind => {
      if (!(phase === 'bet' || phase === 'done')) return;
      if (kind === 'decks' && GS.el.decks.get(R.deckId) !== deck) { deck = GS.el.decks.get(R.deckId); prepareStats(); syncLabels(); refresh(); }
      if (kind === 'rankings') { if (!GS.el.rankings.exists(R.rankingId)) R.rankingId = 'standard'; sixRes = null; prepareStats(); syncLabels(); refresh(); }
    });
    prepareStats();
    syncLabels();
    refresh();
  }
  function onShow() { if (!stats3) return; ensureSix(); }

  const CAT_ROWS = [[5, 'Straight flush'], [4, 'Three of a kind'], [3, 'Straight'], [2, 'Flush'], [1, 'Pair']];
  function syncLabels() {
    const pp = ppArr(), ab = abArr(), six = sixArr(), PL = U.payLabel, rk = RK();
    spots.pp.setSub('up to ' + Math.max(...pp) + ':1');
    spots.ante.setSub(Math.max(...ab) ? 'bonus up to ' + Math.max(...ab) + ':1' : 'no ante bonus');
    spots.six.setSub('up to ' + Math.max(...six) + ':1');
    spots.prime.setSub(U.payLabel(PAY.prime.three, ':') + ' · six ' + U.payLabel(PAY.prime.six, ':'));
    spots.prog.setSub('up to ' + Math.max(...PROG_KEYS.map(k => PAY.prog[k] || 0)) + ':1');
    ['pp', 'six', 'prime', 'prog'].forEach(id => { spots[id].el.hidden = !offered(id); });
    clear(els.print);
    els.print.appendChild(U.arcText([
      { text: R.qual === 'none' ? 'DEALER ALWAYS QUALIFIES' : 'DEALER QUALIFIES WITH ' + QUAL_LABEL[R.qual].toUpperCase(), size: 34, cls: 'gold' },
      { text: 'Ante & Play pay 1 to 1 · Pair Plus and 6 Card Bonus pay regardless of the dealer', size: 22, cls: 'dim', inset: 90 }], { bow: 70 }));
    els.sub.textContent = (deck.standard ? '' : deck.name + ' · ') + (rk.std ? '' : 'custom ranking · ') + (offered('pp') ? 'Pair Plus ' + pp.slice(1).join('-') : 'Ante / Play');
    const auto = autoOn && !deck.standard ? ' · scaled to ' + deck.name : '';
    // placards ordered by this table's ranking (highest first)
    const byRank = CAT_ROWS.slice().sort((a, b) => rk.power[b[0]] - rk.power[a[0]]);
    clear(els.plLeft); clear(els.plRight);
    if (offered('pp')) els.plLeft.appendChild(U.placard('Pair Plus', byRank.map(([c, n]) => [n, pp[c] ? PL(pp[c]) : '—', 'c' + c]), auto ? { sub: auto.slice(3) } : undefined));
    els.plLeft.appendChild(U.placard('Ante Bonus', byRank.filter(([c]) => ab[c] > 0).map(([c, n]) => [n, PL(ab[c]), 'c' + c]).concat(ab.some(x => x > 0) ? [] : [['No ante bonus', '—']]), { sub: 'paid on the Ante when you Play' }));
    if (offered('six')) els.plRight.appendChild(U.placard('6 Card Bonus', SIX_NAMES.map((n, i) => [n, PL(six[i])]), { sub: 'best 5 of your 3 + dealer 3' + (RK5().standard ? '' : ' · ' + RK5().name) }));
    if (offered('prime')) els.plLeft.appendChild(U.placard('Prime', [['3 cards one colour', PL(PAY.prime.three)], ['All 6 cards one colour', PL(PAY.prime.six)]], { sub: 'your cards' + auto }));
    if (offered('prog')) els.plRight.appendChild(U.placard('Jackpot', PROG_ROWS.filter(([k]) => sideOdds3(deck).prog[k] > 0).map(([k, n]) => [n, PL(PAY.prog[k]), 'g-' + k]), { sub: 'fixed progressive' + auto }));
    if (!rk.std) els.plRight.appendChild(U.placard('Hand ranking', byRank.map(([c, n], i) => [(i + 1) + '. ' + n, '']).concat([['6. High card', '']]), { sub: 'custom order for this table' }));
  }
  function highlightPlacards(cat) {
    els.plLeft.querySelectorAll('.pl-r').forEach(r => r.classList.toggle('hit', r.classList.contains('c' + cat)));
  }
  // EV helpers for the rules form (deck chosen in the form)
  const c3Cache = {};
  const formC3 = vals => c3Cache[vals.deckId] || (c3Cache[vals.deckId] = E.catCounts3(GS.el.decks.get(vals.deckId)));
  const ppFromObj = o => [0, o.c1, o.c2, o.c3, o.c4, o.c5];
  function openRules() {
    if (!(phase === 'bet' || phase === 'done')) { U.toast('Finish the hand first', 'warn'); return; }
    const ITEMS = [{ k: 1, label: 'Pair' }, { k: 2, label: 'Flush' }, { k: 3, label: 'Straight' }, { k: 4, label: 'Three of a kind' }, { k: 5, label: 'Straight flush' }];
    const fields = [
      { type: 'section', label: 'Deck & dealer' },
      { key: 'deckId', label: 'Deck', type: 'select', options: GS.el.options('decks'), hint: 'Straights use the ranks present in the deck' },
      { key: 'qual', label: 'Dealer qualifies with', type: 'select', options: Object.keys(QUALS).map(k => ({ value: k, label: QUAL_LABEL[k] })) },
      { key: 'rankingId', label: 'Five-card ranking (6 Card Bonus)', type: 'select', options: GS.el.options('rankings'), hint: 'Any Workshop hand ranking decides the best five of the six cards' },
      { key: 'autoPay', label: 'Scale pay tables to a custom deck automatically', type: 'check', hint: 'Pair Plus, Prime, Jackpot and 6 Card Bonus keep their standard-deck house edge on any deck' },
      { key: 'sides', type: 'checks', label: 'Side bets on the table', items: SIDE_ITEMS },
      { key: 'order', type: 'rankorder', label: 'Hand ranking (highest at the top)', hint: 'Custom decks change which hands are rare — rank them by rarity or set your own order. High card is always lowest.',
        items: ITEMS, presets: [{ name: 'Standard (SF › Trips › Straight › Flush › Pair)', order: STD_ORDER }, { name: 'By rarity in the selected deck', fn: vals => rarityOrder(GS.el.decks.get(vals.deckId)) }],
        note: (order, vals) => { const c = formC3(vals); return 'Combinations in ' + GS.el.decks.get(vals.deckId).name + ': ' + order.slice().reverse().map(k => E.TCP_NAMES[k] + ' ' + c.counts[k].toLocaleString()).join(' · ') + ' (of ' + c.total.toLocaleString() + ')'; } },
      { type: 'section', label: 'Pay tables' },
      { key: 'pay_pp', type: 'paytable', label: 'Pair Plus — pays on your three cards alone', rows: [5, 4, 3, 2, 1].map(c => ({ k: 'c' + c, label: E.TCP_NAMES[c] })), presets: PP_PRESETS,
        ev: (pay, vals) => { const c = formC3(vals), a = ppFromObj(pay); let ev = 0, any = 0; c.p.forEach((p, i) => { ev += p * a[i]; if (a[i]) any += p; }); return ev - (1 - any); },
        calc: vals => { const ref = formC3({ deckId: 'std52' }), now = formC3(vals); const keys = [1, 2, 3, 4, 5].map(c => 'c' + c); const rp = {}, np = {}; keys.forEach((k, i) => { rp[k] = ref.p[i + 1]; np[k] = now.p[i + 1]; }); return GS.util.scalePays({ keys, refPays: PP_PRESETS[0].pays, refP: rp, newP: np }).pays; },
        note: (pay, vals) => { const c = formC3(vals); return [5, 4, 3, 2, 1].map(k => E.TCP_NAMES[k] + ' ' + fmtPct(c.p[k], 3)).join(' · '); } },
      { key: 'pay_ab', type: 'paytable', label: 'Ante Bonus — paid when you play, win or lose', rows: [5, 4, 3].map(c => ({ k: 'c' + c, label: E.TCP_NAMES[c] })), presets: AB_PRESETS,
        note: () => 'The Ante/Play house edge and the optimal play threshold are recomputed exactly (every player hand against every dealer hand) as soon as you apply.' },
      { key: 'pay_six', type: 'paytable', label: '6 Card Bonus — best five of your 3 + the dealer’s 3', rows: SIX_NAMES.map((n, i) => ({ k: 's' + i, label: n })), presets: SIX_PRESETS,
        ev: (pay, vals) => { if (vals.deckId !== R.deckId || vals.rankingId !== R.rankingId || !sixRes || !sixRes.done) return null; let ev = 0, any = 0; sixRes.counts.forEach((c, i) => { const p = c / sixRes.total; any += p; ev += p * pay['s' + i]; }); return ev - (1 - any); },
        note: (pay, vals) => vals.deckId !== R.deckId || vals.rankingId !== R.rankingId ? 'The 6-card odds for a new deck or ranking are computed after you apply.' : (!sixRes || !sixRes.done ? 'Computing the 6-card odds for this deck…' : '') },
      { key: 'pay_prime', type: 'paytable', label: 'Prime — your three cards all one colour (more if all six cards are)', rows: [{ k: 'three', label: 'Your 3 cards one colour' }, { k: 'six', label: 'All 6 cards one colour' }], presets: PRIME_PRESETS,
        ev: (pay, vals) => evOf3(pay, sideOdds3(GS.el.decks.get(vals.deckId)).prime),
        calc: vals => GS.util.scalePays({ keys: ['three', 'six'], refPays: PRIME_PRESETS[0].pays, refP: STD_SIDE().prime, newP: sideOdds3(GS.el.decks.get(vals.deckId)).prime }).pays,
        note: (pay, vals) => { const p = sideOdds3(GS.el.decks.get(vals.deckId)).prime; return 'P(your three one colour, not all six) ' + fmtPct(p.three, 3) + ' · P(all six one colour) ' + fmtPct(p.six, 4) + (GS.el.decks.get(vals.deckId).suits.length > 4 ? ' — extra suits have colours of their own (★ blue, ✚ green, ☾ purple, ✿ orange)' : ''); } },
      { key: 'pay_prog', type: 'paytable', label: 'Progressive (fixed jackpot) — pays on your three cards', rows: PROG_ROWS.map(([k, label]) => ({ k, label })), presets: PROG_PRESETS,
        ev: (pay, vals) => evOf3(pay, sideOdds3(GS.el.decks.get(vals.deckId)).prog),
        calc: vals => GS.util.scalePays({ keys: PROG_KEYS, refPays: PROG_PRESETS[0].pays, refP: STD_SIDE().prog, newP: sideOdds3(GS.el.decks.get(vals.deckId)).prog }).pays,
        note: (pay, vals) => { const p = sideOdds3(GS.el.decks.get(vals.deckId)).prog; return PROG_ROWS.map(([k, n]) => n + ' ' + fmtPct(p[k], p[k] < 0.001 ? 4 : 3)).join(' · '); } },
      { type: 'note', label: '<b>⚙ Calculated from the deck’s odds</b> rescales the standard table to your deck while keeping its standard house edge (Pair Plus 7.28%). With <b>Scale pay tables automatically</b> on, the tables in play are rescaled from <i>your</i> tables whenever a custom deck is in use.' }];
    const values = Object.assign({}, R, { pay_pp: R.pay.pp, pay_ab: R.pay.ab, pay_six: R.pay.six, pay_prime: R.pay.prime, pay_prog: R.pay.prog });
    U.rulesModal('Three Card Poker rules', fields, values, v => {
      R.pay = { pp: v.pay_pp, ab: v.pay_ab, six: v.pay_six, prime: v.pay_prime, prog: v.pay_prog };
      delete v.pay_pp; delete v.pay_ab; delete v.pay_six; delete v.pay_prime; delete v.pay_prog;
      v.autoPay = !!v.autoPay;
      Object.assign(R, v); GS.util.store(RKEY, R);
      SIDE_ITEMS.forEach(({ k }) => { if (!offered(k)) { if (spots[k].amount) { GS.wallet.credit(spots[k].amount); spots[k].set(0); } if (group.last) delete group.last[k]; } });
      deck = GS.el.decks.get(R.deckId);
      if (els.deckSel) els.deckSel.sync();
      clearTable(); prepareStats(); syncLabels(); refresh();
    }, { xwide: true });
  }
  function useElement(kind, id) {
    if (kind === 'rankings') {
      R.rankingId = id; GS.util.store(RKEY, R); sixRes = null;
      if (els.felt && (phase === 'bet' || phase === 'done')) { clearTable(); prepareStats(); syncLabels(); refresh(); }
      return;
    }
    if (kind !== 'decks') return;
    R.deckId = id; GS.util.store(RKEY, R); deck = GS.el.decks.get(id);
    if (els.deckSel) els.deckSel.sync();
    if (els.felt && (phase === 'bet' || phase === 'done')) { clearTable(); prepareStats(); syncLabels(); refresh(); }
  }
  async function autoRound() {
    if (phase !== 'bet' && phase !== 'done') await GS.util.until(() => phase === 'bet' || phase === 'done', 60000);
    if (spots.ante.amount <= 0) {
      if (!group.last) return 'Autopilot stopped — no bet to repeat';
      const need = Object.values(group.last).reduce((a, b) => a + b, 0) + (group.last.ante || 0);
      if (!GS.wallet.canAfford(need)) return 'Autopilot stopped — not enough funds for the ante and play bets';
    }
    await deal();
    if (phase !== 'decide') return phase === 'done' ? true : 'Autopilot stopped — could not deal';
    await decide(A.evPlay > A.evFold && GS.wallet.canAfford(spots.ante.amount));
    return true;
  }

  function clearTable() {
    clear(els.dCards); clear(els.pCards);
    els.dLbl.textContent = ''; els.pLbl.textContent = '';
    pc = []; dc = []; A = null;
    if (phase === 'done') phase = 'bet';
  }

  async function deal() {
    if (phase !== 'bet' && phase !== 'done') return;
    if (phase === 'done') clearTable();
    if (spots.ante.amount <= 0 && !(group.last && group.rebet())) { U.toast('Place an Ante bet first', 'warn'); spots.ante.shake(); return; }
    if (spots.ante.amount <= 0) { U.toast('Ante is required', 'warn'); return; }
    if (!GS.wallet.canAfford(spots.ante.amount)) U.toast('Note: you cannot currently afford the Play bet', 'warn');
    group.remember();
    stepper.begin();
    roundWager = group.total(); roundReturn = 0;
    syncPays(); syncLabels();
    const sf = sixEV(), as = anteSummary(), so = sideOdds3(deck);
    roundTheo = spots.ante.amount * (as ? as.houseEdge : 0.0337) + spots.pp.amount * -ppEV() + spots.six.amount * (sf ? -sf.ev : 0.0817) +
      spots.prime.amount * -evOf3(PAY.prime, so.prime) + spots.prog.amount * -evOf3(PAY.prog, so.prog);
    phase = 'dealing'; refresh();
    const cards = GS.util.shuffle(C.cardsFromCounts(deck.counts));
    rig.begin();
    GS.rig.arrange(cards, [0, 1, 2].map(i => [i, rig.card('p' + i)]).concat([0, 1, 2].map(i => [3 + i, rig.card('d' + i)])));
    pc = cards.slice(0, 3); dc = cards.slice(3, 6);
    for (let i = 0; i < 3; i++) {
      els.pCards.appendChild(C.renderCard(pc[i], {})); GS.sound.play('card');
      await stepper.step('Your card ' + (i + 1) + ': <b>' + C.strHtml(pc[i]) + '</b>', 220);
      els.dCards.appendChild(C.renderCard(dc[i], { faceDown: true })); GS.sound.play('card'); await sleep(200);
    }
    const ctx = E.context(deck);
    const rk = RK();
    void ctx;
    const ps = rk.e3(pc[0], pc[1], pc[2]);
    els.pLbl.textContent = rk.describe(ps);
    A = analyze(pc, { deck, qual: R.qual, ab: abArr(), six: sixArr(), order: R.order, rank: RK5(), prime: PAY.prime, prog: PAY.prog });
    phase = 'decide';
    els.msg.textContent = 'Play or fold?';
    refresh();
  }

  async function decide(play) {
    if (phase !== 'decide') return;
    const ante = spots.ante.amount;
    if (play && !GS.wallet.canAfford(ante)) { U.toast('Insufficient funds for the Play bet', 'err'); return; }
    const best = A.evPlay > A.evFold;
    GS.wallet.recordDecision('threecard', play === best, play === best ? 0 : Math.abs(A.evPlay - A.evFold) * ante);
    if (play) { GS.wallet.debit(ante); spots.play.set(ante); roundWager += ante; GS.sound.play('chip'); }
    phase = 'reveal'; refresh();
    els.msg.textContent = play ? '' : 'You folded';
    const rk = RK();
    for (let i = 0; i < 3; i++) {
      C.reveal(els.dCards.children[i], dc[i]); GS.sound.play('flip');
      await stepper.step('Dealer card ' + (i + 1) + ': <b>' + C.strHtml(dc[i]) + '</b>' + (i === 2 ? ' → dealer has ' + rk.describe(rk.e3(dc[0], dc[1], dc[2])) : ''), 260);
    }
    settle(play);
  }

  function settle(played) {
    const rk = RK(), e3 = rk.e3;
    const ps = e3(pc[0], pc[1], pc[2]), ds = e3(dc[0], dc[1], dc[2]);
    const pcat = rk.cat(ps);
    const Q = QUALS[R.qual];
    const qualifies = ds >= Q;
    els.dLbl.textContent = rk.describe(ds) + (qualifies ? '' : ' — no qualify');
    highlightPlacards(pcat);
    const results = [];
    const pay = (spot, ret, label) => {
      const amt = spot.amount; if (!amt) return;
      ret = round2(ret);
      if (ret) GS.wallet.credit(ret);
      roundReturn += ret;
      spot.showResult(ret, amt);
      if (label) results.push(label);
    };
    const PP = ppArr(), AB = abArr(), SIX = sixArr();
    pay(spots.pp, PP[pcat] ? spots.pp.amount * (1 + PP[pcat]) : 0, PP[pcat] ? 'Pair Plus ' + PP[pcat] + ':1' : null);
    const ctx = E.context(deck, RK5());
    const s6 = ctx.eval(pc.concat(dc), 6);
    const si = sixIndexCat(ctx.cat(s6), ctx.isRoyal(s6));
    pay(spots.six, si >= 0 ? spots.six.amount * (1 + SIX[si]) : 0, si >= 0 ? '6-Card ' + SIX_NAMES[si] + ' ' + SIX[si] + ':1' : null);
    const mono = cs => cs.every(c => colorIdx(c) === colorIdx(cs[0]));
    const prime = mono(pc) ? (mono(pc.concat(dc)) ? PAY.prime.six : PAY.prime.three) : 0;
    pay(spots.prime, prime ? spots.prime.amount * (1 + prime) : 0, prime ? 'Prime ' + U.payLabel(prime, ':') : null);
    const gk = progClass(E.make3(deck.rankMask)(pc[0], pc[1], pc[2]), pc[0], pc[1], pc[2]), gp = gk ? PAY.prog[gk] || 0 : 0;
    pay(spots.prog, gp ? spots.prog.amount * (1 + gp) : 0, gp ? 'Jackpot ' + PROG_ROWS.find(r => r[0] === gk)[1] + ' ' + gp + ':1' : null);
    let mainTxt;
    if (!played) { pay(spots.ante, 0); mainTxt = 'Folded'; }
    else {
      const ante = spots.ante.amount, play = spots.play.amount;
      const bonus = AB[pcat] * ante;
      let anteRet, playRet;
      if (!qualifies) { anteRet = ante * 2; playRet = play; mainTxt = 'Dealer does not qualify — Ante pays, Play pushes'; }
      else if (ps > ds) { anteRet = ante * 2; playRet = play * 2; mainTxt = 'You beat the dealer'; }
      else if (ps === ds) { anteRet = ante; playRet = play; mainTxt = 'Tie'; }
      else { anteRet = 0; playRet = 0; mainTxt = 'Dealer wins'; }
      if (bonus) results.push('Ante Bonus ' + AB[pcat] + ':1');
      pay(spots.ante, anteRet + bonus); pay(spots.play, playRet);
    }
    const net = round2(roundReturn - roundWager);
    const type = net > 0 ? (net >= 20 * spots.ante.amount ? 'big' : 'win') : net < 0 ? 'lose' : 'push';
    U.banner(els.felt, (net > 0 ? 'You win ' + fmtMoney(net) : net < 0 ? 'You lose ' + fmtMoney(-net) : 'Push') + '<small>' + [mainTxt].concat(results).join(' · ') + '</small>', type);
    GS.sound.play(net > 0 ? (type === 'big' ? 'bigwin' : 'win') : net < 0 ? 'lose' : 'push');
    GS.wallet.recordRound('threecard', { wager: roundWager, returned: roundReturn, theo: roundTheo, desc: 'You ' + pc.map(C.str).join(' ') + ' vs ' + dc.map(C.str).join(' ') + (played ? '' : ' (fold)') });
    phase = 'done'; group.reset(); stepper.bar.hidden = true;
    els.msg.textContent = mainTxt;
    refresh();
  }

  function refresh() {
    const b = els.btn;
    const betting = phase === 'bet' || phase === 'done';
    b.deal.hidden = !betting; b.play.hidden = b.fold.hidden = !(phase === 'decide' || phase === 'dealing' || phase === 'reveal');
    b.play.disabled = b.fold.disabled = phase !== 'decide';
    b.deal.firstChild.textContent = phase === 'done' && group.total() <= 0 && group.last ? 'Rebet & Deal ' : 'Deal ';
    b.play.firstChild.textContent = 'Play (' + fmtMoney(spots.ante.amount) + ') ';
    b.play.classList.toggle('recommended', phase === 'decide' && A && A.evPlay > A.evFold);
    b.fold.classList.toggle('recommended', phase === 'decide' && A && A.evPlay <= A.evFold);
    renderOdds();
  }

  // =====================================================================
  //  ODDS
  // =====================================================================
  function renderOdds() {
    if (!odds) return;
    const nodes = [];
    const so = setDealOdds();
    if (so) nodes.push(setDealSection(so));
    if (A && (phase === 'decide' || phase === 'reveal' || phase === 'done')) nodes.push(...handOdds());
    nodes.push(...staticOdds());
    odds.set(nodes);
  }

  // ---------- Set cards (🎛) for the next deal ----------
  // null when nothing is set; with all three of your cards set, the exact analysis against every dealer hand that
  // contains the set dealer cards; with some of them set, the odds of your final three-card hand.
  let setCache = null;
  function setDealOdds() {
    if (!rig || !rig.armed() || !(phase === 'bet' || phase === 'done')) return null;
    const sig = rig.signature() + '|' + JSON.stringify([R, PAY, deck.id, Array.from(deck.counts).join('')]);
    if (setCache && setCache.sig === sig) return setCache.v;
    const sl = rig.slots(), avail = Int16Array.from(deck.counts), pf = [], df = [];
    [0, 1, 2].forEach(i => { const c = sl['p' + i]; if (c !== undefined && avail[c] > 0) { avail[c]--; pf.push(c); } });
    [0, 1, 2].forEach(i => { const c = sl['d' + i]; if (c !== undefined && avail[c] > 0) { avail[c]--; df.push(c); } });
    let v = null;
    if (pf.length || df.length) {
      v = { pf, df };
      if (pf.length === 3) v.A = analyze(pf, { deck, qual: R.qual, ab: abArr(), six: sixArr(), order: R.order, dealerFixed: df, rank: RK5(), prime: PAY.prime, prog: PAY.prog });
      else {
        // every completion of your hand from the cards left (the set dealer cards are out of the deck)
        const rk = RK(), rest = C.cardsFromCounts(avail), n = rest.length, need = 3 - pf.length;
        const cats = new Array(6).fill(0), base3 = E.make3(deck.rankMask), prog = {}; let tot = 0, mono = 0;
        PROG_KEYS.forEach(k => { prog[k] = 0; });
        const add = (a, b, c) => { cats[rk.cat(rk.e3(a, b, c))]++; tot++; const g = progClass(base3(a, b, c), a, b, c); if (g) prog[g]++; if (colorIdx(a) === colorIdx(b) && colorIdx(b) === colorIdx(c)) mono++; };
        if (need === 3) { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) for (let k = j + 1; k < n; k++) add(rest[i], rest[j], rest[k]); }
        else if (need === 2) { for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) add(pf[0], rest[i], rest[j]); }
        else for (let i = 0; i < n; i++) add(pf[0], pf[1], rest[i]);
        v.cats = cats.map(x => x / tot);
        v.combos = tot;
        PROG_KEYS.forEach(k => { prog[k] /= tot; });
        v.progEV = evOf3(PAY.prog, prog); v.pMono = mono / tot;
      }
    }
    setCache = { sig, v };
    return v;
  }
  function setDealSection(so) {
    const s = U.section('Next deal — set cards', { badge: '🎛 ' + (so.pf.length + so.df.length) + ' set', key: 'setdeal', hold: false });
    const txt = [so.pf.length ? 'your ' + so.pf.map(C.strHtml).join(' ') : '', so.df.length ? 'dealer ' + so.df.map(C.strHtml).join(' ') : ''].filter(Boolean).join(' · ');
    const PP = ppArr(), rk = RK();
    if (so.A) {
      const a = so.A, play = a.evPlay > a.evFold, ppPay = PP[a.cat];
      s.body.appendChild(U.note('<b class="gold">🎛 Set cards:</b> ' + txt + '. Your hand is <b>' + rk.describe(a.ps) + '</b>' + (so.df.length === 3 ? ' and the dealer’s is <b>' + rk.describe(rk.e3(so.df[0], so.df[1], so.df[2])) + '</b>' : so.df.length ? '; the dealer’s other ' + (3 - so.df.length) + ' card' + (so.df.length === 2 ? ' is' : 's are') + ' random' : '; the dealer’s cards are random') + '.'));
      s.body.appendChild(U.stackBar([
        { p: a.nq / a.total, color: 'var(--gold)', label: 'Dealer does not qualify', short: 'NQ' },
        { p: a.win / a.total, color: 'var(--green)', label: 'You win', short: 'Win' },
        { p: a.tie / a.total, color: 'var(--blue)', label: 'Tie', short: 'Tie' },
        { p: a.lose / a.total, color: 'var(--red)', label: 'You lose', short: 'Lose' }]));
      s.body.appendChild(U.statGrid([
        { label: play ? 'Play' : 'Fold', value: fmtEV(Math.max(a.evPlay, a.evFold), 3), cls: a.evPlay > 0 ? 'pos' : 'neg', hint: 'EV per ante of the better choice' },
        { label: 'Pair Plus', value: ppPay ? ppPay + ':1' : 'loses', cls: ppPay ? 'pos' : 'neg' },
        { label: '6-Card win', value: fmtPct(a.sixAny, a.sixAny > 0 && a.sixAny < 0.01 ? 3 : 1), cls: 'gold' }]));
      s.body.appendChild(U.note('EV(play) = ' + U.evSpan(a.evPlay) + ' vs EV(fold) = ' + U.evSpan(-1) + ' per ante over the ' + a.total.toLocaleString() + ' dealer hand' + (a.total > 1 ? 's' : '') + ' possible with these cards. 6 Card Bonus EV ' + U.evSpan(a.sixEV) +
        (offered('prime') ? ' · Prime EV ' + U.evSpan(a.primeEV) : '') + (offered('prog') ? ' · Jackpot ' + (a.progPay ? '<b class="pos">pays ' + a.progPay + ':1</b>' : 'loses') : '') + '.'));
    } else {
      s.body.appendChild(U.note('<b class="gold">🎛 Set cards:</b> ' + txt + '. ' + (so.pf.length ? 'Set all three of your cards to see the play/fold analysis; until then, your final hand:' : 'Your own cards are random; with the set dealer cards out of the deck your hand will be:')));
      let ev = 0, any = 0;
      const rows = [];
      for (let pw = 5; pw >= 0; pw--) { const i = rk.inv[pw]; const p = so.cats[i]; if (PP[i]) { ev += p * PP[i]; any += p; } rows.push([E.TCP_NAMES[i], fmtPct(p, p > 0 && p < 0.01 ? 3 : 2), PP[i] ? PP[i] + ':1' : '—']); }
      s.body.appendChild(U.table(['Your hand', 'Prob.', 'Pair Plus'], rows));
      s.body.appendChild(U.note('Pair Plus EV with these cards: ' + U.evSpan(ev - (1 - any)) + (offered('prog') ? ' · Jackpot EV ' + U.evSpan(so.progEV) : '') + (offered('prime') ? ' · P(your three one colour) ' + fmtPct(so.pMono, 2) : '') + ' (' + so.combos.toLocaleString() + ' equally likely completions).'));
    }
    return s.el;
  }

  function handOdds() {
    const out = [];
    const play = A.evPlay > A.evFold;
    const ante = spots.ante.amount || 1;
    const as = anteSummary();
    const thr = as ? thresholdLabel(as.threshold) : 'Q-6-4';
    if (phase === 'decide') out.push(U.recommend(play ? 'PLAY' : 'FOLD',
      'EV(play) = ' + U.evSpan(A.evPlay) + ' vs EV(fold) = ' + U.evSpan(-1) + ' per unit ante. ' + (play ? 'Playing is worth ' + fmtMoney((A.evPlay - A.evFold) * ante) + ' more than folding on average' + (A.evPlay > 0 ? ' (and is profitable outright).' : '.') : 'Folding saves ' + fmtMoney((A.evFold - A.evPlay) * ante) + ' on average.') +
      '<br>Rule of thumb for these rules: play ' + thr + ' or better.', play ? '' : 'alt'));
    const s = U.section('Against all ' + A.total.toLocaleString() + ' dealer hands', { badge: 'exact' });
    s.body.appendChild(U.stackBar([
      { p: A.nq / A.total, color: 'var(--gold)', label: 'Dealer does not qualify', short: 'NQ' },
      { p: A.win / A.total, color: 'var(--green)', label: 'You win', short: 'Win' },
      { p: A.tie / A.total, color: 'var(--blue)', label: 'Tie', short: 'Tie' },
      { p: A.lose / A.total, color: 'var(--red)', label: 'You lose', short: 'Lose' }]));
    s.body.appendChild(U.table(['Outcome', 'Hands', 'Prob.', 'Ante+Play'], [
      ['Dealer doesn’t qualify', A.nq.toLocaleString(), fmtPct(A.nq / A.total, 2), '+1'],
      ['Dealer qualifies, you win', A.win.toLocaleString(), fmtPct(A.win / A.total, 2), '+2'],
      ['Tie', A.tie.toLocaleString(), fmtPct(A.tie / A.total, 3), '0'],
      ['Dealer wins', A.lose.toLocaleString(), fmtPct(A.lose / A.total, 2), '−2']]));
    s.body.appendChild(U.formula('Play vs Fold', [
      'EV(play) = AnteBonus + [1·NQ + 2·W + 0·T − 2·L] / ' + A.total.toLocaleString(),
      '= ' + A.bonus + ' + [' + A.nq + ' + 2·' + A.win + ' − 2·' + A.lose + '] / ' + A.total,
      '= <span class="r">' + fmtEV(A.evPlay, 4) + '</span> units of ante',
      'EV(fold) = <span class="r">−1</span> (forfeit the ante)',
      'Dealer hands = C(' + (deck.N - 3) + ',3) = ' + A.total.toLocaleString() + ' (your 3 cards removed).']));
    s.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'Hand strength (dealer hands you tie or beat)'), h('span', null, fmtPct(1 - A.beatenBy / A.total, 1))));
    out.push(s.el);
    const SIX = sixArr();
    const s2 = U.section('Your bonuses', { badge: E.TCP_NAMES[A.cat] });
    const ppPay = ppArr()[A.cat];
    s2.body.appendChild(U.statGrid([
      { label: 'Pair Plus', value: ppPay ? ppPay + ':1' : 'lose', cls: ppPay ? 'pos' : 'neg' },
      { label: 'Ante Bonus', value: A.bonus ? A.bonus + ':1' : '—', cls: A.bonus ? 'pos' : '' },
      { label: '6-Card win chance', value: fmtPct(A.sixAny, 2), cls: 'gold' }]));
    if (offered('prime') || offered('prog')) s2.body.appendChild(U.table(['Bet', 'Now', 'EV now'], [
      offered('prime') ? ['Prime', A.prime.three + A.prime.six > 0 ? 'your cards are one colour · all six: ' + fmtPct(A.prime.six / (A.prime.three + A.prime.six), 2) : 'not one colour', U.evSpan(A.primeEV)] : null,
      offered('prog') ? ['Jackpot', A.progKey ? PROG_ROWS.find(r => r[0] === A.progKey)[1] : 'no qualifying hand', A.progPay ? '<span class="pos">+' + A.progPay + '</span>' : '<span class="neg">−1</span>'] : null].filter(Boolean)));
    s2.body.appendChild(U.note('6-Card Bonus — what the dealer’s 3 cards could complete with yours:'));
    s2.body.appendChild(U.table(['Hand', 'Prob.', 'Pays'], A.sixP.map((p, i) => ({ cls: p > 0 ? '' : 'na', cells: [SIX_NAMES[i], p > 0 ? fmtPct(p, p < 0.001 ? 4 : 2) : '—', SIX[i] + ':1'] })).concat([{ cls: '', cells: ['<b>EV now</b>', '', U.evSpan(A.sixEV)] }])));
    out.push(s2.el);
    return out;
  }

  function staticOdds() {
    const out = [];
    const as = anteSummary();
    const s0 = U.section('House edge for these rules', { badge: as ? fmtPct(as.houseEdge, 2) + ' / ante' : 'computing…' });
    if (as) {
      s0.body.appendChild(U.statGrid([
        { label: 'Ante + Play', value: fmtPct(as.houseEdge, 2), cls: 'neg', hint: 'Per ante, optimal play' },
        { label: 'Element of risk', value: fmtPct(as.elementOfRisk, 2), hint: 'Per unit actually wagered' },
        { label: 'Play rate', value: fmtPct(as.pPlay, 1), cls: 'gold' }]));
      s0.body.appendChild(U.note('Optimal strategy: <b>play ' + thresholdLabel(as.threshold) + ' or better</b>, fold anything worse. Dealer qualifies ' + QUAL_LABEL[R.qual] + '.'));
      s0.body.appendChild(U.formula('Exact ante/play calculation', [
        'For each of the ' + ante.res.H.toLocaleString() + ' player hands: EV(play) = bonus + (NQ + 2W − 2L) / ' + ante.dealer.toLocaleString() + ' dealer hands, and the player picks max(EV(play), −1).',
        'Dealer hands sharing no card with yours are counted by inclusion–exclusion on score-sorted lists: all − (contains a) − (b) − (c) + (a,b) + (a,c) + (b,c) − (a,b,c).',
        'House edge = −(1/H) Σ max(EV(play), −1) = <span class="r">' + fmtPct(as.houseEdge, 3) + '</span> of the ante.']));
    } else {
      s0.body.appendChild(U.note('<span class="spin-loader"></span> Evaluating every player hand against every dealer hand…'));
      s0.body.appendChild(h('div', { class: 'progress tcp-ante-prog' }, h('div', { style: { width: ((ante && ante.progress) || 0) * 100 + '%' } })));
    }
    out.push(s0.el);

    const s = U.section('Three-card hand odds', { badge: 'C(' + deck.N + ',3) = ' + stats3.total.toLocaleString(), collapsed: true });
    const PP = ppArr(), rk = RK();
    const rows = [];
    for (let pw = 5; pw >= 0; pw--) { const i = rk.inv[pw]; rows.push({ cls: A && A.cat === i ? 'best' : '', cells: [E.TCP_NAMES[i], stats3.counts[i].toLocaleString(), fmtPct(stats3.p[i], 3), PP[i] ? PP[i] + ':1' : '—'] }); }
    s.body.appendChild(U.table(['Hand (by rank)', 'Combos', 'Prob.', 'Pair Plus'], rows));
    const rare = rarityOrder(deck);
    if (rare.join('') !== R.order.join('')) s.body.appendChild(U.note('<b class="gold">Ranking vs rarity:</b> in this deck the rarest-first order would be ' + rare.slice().reverse().map(c => E.TCP_NAMES[c]).join(' › ') + '. ' + (rk.std ? 'The table uses the standard ranking — change it under ⚙ Table rules.' : 'The table uses your custom ranking.'), 'warn'));
    if (deck.standard) s.body.appendChild(U.formula('Combination counts (standard deck)', [
      'Straight flush = 12 sequences × 4 suits = <span class="r">48</span>',
      'Three of a kind = 13 × C(4,3) = <span class="r">52</span>',
      'Straight = 12 × 4³ − 48 = <span class="r">720</span>  <span class="c">(A-2-3 … A-K-Q)</span>',
      'Flush = 4 × C(13,3) − 48 = <span class="r">1,096</span>',
      'Pair = 13 × C(4,2) × 48 = <span class="r">3,744</span>',
      'High card = 22,100 − the rest = <span class="r">16,440</span>',
      '<span class="c">In 3-card poker a straight is rarer than a flush, so it ranks higher.</span>']));
    else s.body.appendChild(U.note('Counts are exact for <b>' + deck.name + '</b> (every 3-card combination enumerated). Note how the ranking order and the pay table interact when a custom deck changes which hands are rare.'));
    const ev = ppEV();
    s.body.appendChild(U.formula('Pair Plus expected value', [
      'EV = Σ P(hand)·pay − P(high card)',
      '= (' + [5, 4, 3, 2, 1].map(i => stats3.counts[i] + '·' + PP[i]).join(' + ') + ' − ' + stats3.counts[0] + ') / ' + stats3.total,
      '= <span class="r">' + fmtEV(ev, 4) + '</span> → house edge ' + fmtPct(-ev, 2)]));
    out.push(s.el);
    const s2 = U.section('Bets at a glance', { collapsed: true });
    const sf = sixEV();
    const so3 = sideOdds3(deck);
    s2.body.appendChild(U.table(['Bet', 'House edge', 'Notes'], [
      ['Ante + Play', as ? fmtPct(as.houseEdge, 2) : '<span class="spin-loader"></span>', 'per ante, optimal play'],
      offered('pp') ? ['Pair Plus ' + ppArr().slice(1).join('-'), fmtPct(-ev, 2), 'independent of the dealer'] : null,
      offered('six') ? ['6 Card Bonus', sf ? fmtPct(-sf.ev, 2) : '<span class="spin-loader"></span>', sf ? (sf.exact ? 'exact over ' + GS.util.fmtBig(sf.total) + ' hands' : 'simulated, ' + GS.util.fmtBig(sf.total) + ' hands') : 'computing…'] : null,
      offered('prime') ? ['Prime ' + U.payLabel(PAY.prime.three, ':') + ' / ' + U.payLabel(PAY.prime.six, ':'), fmtPct(-evOf3(PAY.prime, so3.prime), 2), 'P(three one colour) ' + fmtPct(so3.prime.three + so3.prime.six, 2) + ' · all six ' + fmtPct(so3.prime.six, 3)] : null,
      offered('prog') ? ['Jackpot ' + PROG_KEYS.map(k => PAY.prog[k]).join('-'), fmtPct(-evOf3(PAY.prog, so3.prog), 2), 'exact over all C(' + deck.N + ',3) hands'] : null].filter(Boolean)));
    if (autoOn && !deck.standard) s2.body.appendChild(U.note('<b class="gold">Auto pays:</b> the tables in play are your tables rescaled to ' + deck.name + '’s exact odds, each keeping its standard-deck house edge (the 6 Card Bonus once both decks’ six-card odds are known). Turn it off under ⚙ Table rules.'));
    if (!sf) s2.body.appendChild(h('div', { class: 'progress tcp-six-prog' }, h('div', { style: { width: ((sixRes && sixRes.progress) || 0) * 100 + '%' } })));
    if (sf) s2.body.appendChild(U.formula('6 Card Bonus (best 5 of your 3 + dealer 3)', SIX_NAMES.map((n, i) => n + ': ' + Math.round(sixRes.counts[i]).toLocaleString() + ' / ' + sf.total.toLocaleString() + ' = ' + fmtPct(sf.p[i], 4) + ' × ' + sixArr()[i]).concat(['EV = <span class="r">' + fmtEV(sf.ev, 4) + '</span>'])));
    out.push(s2.el);
    return out;
  }

  const RULES_HTML = `
<h4>How to play</h4><p>Place an <b>Ante</b> (and optionally <b>Pair Plus</b> and <b>6 Card Bonus</b>). You and the dealer get three cards. After looking at your hand, <b>Play</b> (bet equal to your ante) or <b>Fold</b> (lose the ante).</p>
<h4>Hand ranking (high to low)</h4><p>Straight flush · Three of a kind · Straight · Flush · Pair · High card. A-2-3 is the lowest straight, A-K-Q the highest (with a stripped deck, straights use the ranks that are present).</p>
<h4>Ante & Play</h4><ul><li>Dealer must have <b>Queen high or better</b> to qualify (configurable). If not: Ante pays 1:1, Play pushes.</li><li>If the dealer qualifies: beat the dealer → Ante and Play pay 1:1; lose → both lose; tie → push.</li><li><b>Ante Bonus</b> (paid when you play, regardless of the dealer): Straight flush 5:1, Three of a kind 4:1, Straight 1:1 by default.</li></ul>
<h4>Pair Plus</h4><p>Straight flush 40:1 · Three of a kind 30:1 · Straight 6:1 · Flush 3:1 · Pair 1:1 by default — pays on your hand alone. Other common tables are selectable under ⚙ Table rules.</p>
<h4>6 Card Bonus</h4><p>Best five-card hand from your 3 + the dealer’s 3: Royal 1000:1 · Straight flush 200:1 · Quads 50:1 · Full house 25:1 · Flush 20:1 · Straight 15:1 · Trips 10:1 (table A). Paid even if you fold.</p>
<p>Keyboard: P = play, F = fold, Space = deal.</p>`;

  GS.games = GS.games || {};
  GS.games.threecard = { id: 'threecard', name: 'Three Card Poker', build, onShow, useElement };
})();
