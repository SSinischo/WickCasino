/* Craps — casino layout, odds, place, hardways, props, Fire Bet, All/Tall/Small, crapless craps, editable pay tables,
   3D dice and live probabilities. Works with any pair of dice from the Workshop (loaded, Sicherman, d4, d8, custom).
   Totals outside 2–12 are "no roll". */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtEV, fmtOneIn, frac, sleep, round2 } = GS.util;
  const U = GS.ui;

  // =====================================================================
  //  ENGINE
  // =====================================================================
  const STD_POINTS = [4, 5, 6, 8, 9, 10];
  const CL_POINTS = [2, 3, 4, 5, 6, 8, 9, 10, 11, 12];   // crapless craps: every total but 7 is a point
  const ODDS_TABLES = {
    '1x': { 4: 1, 5: 1, 6: 1, 8: 1, 9: 1, 10: 1 }, '2x': { 4: 2, 5: 2, 6: 2, 8: 2, 9: 2, 10: 2 }, '345x': { 4: 3, 5: 4, 6: 5, 8: 5, 9: 4, 10: 3 },
    '5x': { 4: 5, 5: 5, 6: 5, 8: 5, 9: 5, 10: 5 }, '10x': { 4: 10, 5: 10, 6: 10, 8: 10, 9: 10, 10: 10 }, '100x': { 4: 100, 5: 100, 6: 100, 8: 100, 9: 100, 10: 100 }
  };
  Object.values(ODDS_TABLES).forEach(t => { t[2] = t[3] = t[11] = t[12] = t[4]; });   // crapless outside numbers take the 4/10 multiple
  const TRUE_ODDS = { 2: 6, 3: 3, 4: 2, 5: 1.5, 6: 1.2, 8: 1.2, 9: 1.5, 10: 2, 11: 3, 12: 6 };   // pays for fair dice
  const LAY_ODDS = { 4: 0.5, 5: 2 / 3, 6: 5 / 6, 8: 5 / 6, 9: 2 / 3, 10: 0.5 };
  const ATS = { small: [2, 3, 4, 5, 6], tall: [8, 9, 10, 11, 12], all: [2, 3, 4, 5, 6, 8, 9, 10, 11, 12] };
  const ATS_TABLES = { '34-34-175': { small: 34, tall: 34, all: 175 }, '30-30-150': { small: 30, tall: 30, all: 150 } };
  const DEFAULT_PAY = () => ({
    place: { p4: 9 / 5, p5: 7 / 5, p6: 7 / 6, p3: 11 / 4, p2: 11 / 2 },
    field: { other: 1, f2: 2, f12: 3 },
    hard: { h4: 7, h6: 9 },
    props: { any7: 4, anyCraps: 7, two: 30, three: 15 },
    big: { big: 1 },
    fire: { f4: 24, f5: 249, f6: 999 },
    ats: { small: 34, tall: 34, all: 175 }
  });
  const PAY_PRESETS = {
    place: [{ name: 'Standard (9:5 · 7:5 · 7:6 · crapless 11:4 · 11:2)', pays: DEFAULT_PAY().place }, { name: 'Short pays (7:5 · 7:5 · 7:6 · 2:1 · 5:1)', pays: { p4: 1.4, p5: 1.4, p6: 7 / 6, p3: 2, p2: 5 } }],
    field: [{ name: '2 pays double · 12 pays triple', pays: { other: 1, f2: 2, f12: 3 } }, { name: '2 and 12 pay double', pays: { other: 1, f2: 2, f12: 2 } }, { name: '2 and 12 pay triple', pays: { other: 1, f2: 3, f12: 3 } }],
    hard: [{ name: 'Hard 4/10 7:1 · Hard 6/8 9:1', pays: { h4: 7, h6: 9 } }, { name: 'Hard 4/10 8:1 · Hard 6/8 10:1 ("for one")', pays: { h4: 8, h6: 10 } }],
    props: [{ name: 'Any 7 4:1 · Any craps 7:1 · 2/12 30:1 · 3/11 15:1', pays: { any7: 4, anyCraps: 7, two: 30, three: 15 } }, { name: '2/12 pays 29:1 · 3/11 14:1', pays: { any7: 4, anyCraps: 7, two: 29, three: 14 } }],
    big: [{ name: 'Big 6 / Big 8 even money', pays: { big: 1 } }],
    fire: [{ name: 'Fire Bet 24 · 249 · 999', pays: { f4: 24, f5: 249, f6: 999 } }, { name: 'Fire Bet 10 · 200 · 1000', pays: { f4: 10, f5: 200, f6: 1000 } }],
    ats: [{ name: 'Small 34 · Tall 34 · All 175', pays: ATS_TABLES['34-34-175'] }, { name: 'Small 30 · Tall 30 · All 150', pays: ATS_TABLES['30-30-150'] }]
  };
  // legacy rule objects { field12, ats } are still accepted (tests and saved settings)
  function payOf(rules) {
    if (rules && rules.pay) return rules.pay;
    const p = DEFAULT_PAY();
    if (rules && rules.field12) p.field.f12 = rules.field12;
    if (rules && rules.ats && ATS_TABLES[rules.ats]) p.ats = Object.assign({}, ATS_TABLES[rules.ats]);
    return p;
  }
  const pairKey = n => n === 10 ? 4 : n === 9 ? 5 : n === 8 ? 6 : n === 11 ? 3 : n === 12 ? 2 : n;
  const placePay = (n, P) => P.place['p' + pairKey(n)];
  const hardPay = (n, P) => (n === 6 || n === 8 ? P.hard.h6 : P.hard.h4);

  // ---------- Table layout ----------
  // L: lo..hi = the totals that count (others are no-rolls); seven = the number that sevens out; craps = lo, lo+1
  // (ad) and hi; yo = hi−1 (the "eleven"); points = everything else; hard = points that can be rolled as doubles and
  // otherwise; big = the two numbers beside the seven; small / tall = below / above it; field = the field numbers.
  const range = (a, b) => { const r = []; for (let i = a; i <= b; i++) r.push(i); return r; };
  function buildLayout(lo, hi, seven, ways, hardOK, dyn) {
    const L = { lo, hi, seven, ad: lo + 1, yo: hi - 1, dyn: !!dyn, ways, fireOK: true, atsOK: true, hardOK };
    // come-out: naturals win the Pass Line (the seven and the "eleven"), craps lose it, and the bar pushes Don't Pass
    L.craps = [lo, lo + 1, hi]; L.naturals = [seven, hi - 1]; L.bar = [hi];
    L.nums = range(lo, hi).filter(n => n !== seven);
    setPoints(L);
    L.big = [seven - 1, seven + 1];
    L.small = range(lo, seven - 1); L.tall = range(seven + 1, hi); L.all = L.small.concat(L.tall);
    L.key = lo + ',' + hi + ',' + seven + (dyn ? '|' + range(lo, hi).map(s => ways[s] || 0).join(',') : '');
    return L;
  }
  function setPoints(L) {
    L.points = L.nums.filter(n => L.craps.indexOf(n) < 0 && L.naturals.indexOf(n) < 0);
    L.hard = L.points.filter(L.hardOK);
  }
  const STD_WAYS = {}; for (let s = 2; s <= 12; s++) STD_WAYS[s] = (6 - Math.abs(s - 7)) / 36;
  const STD_L = buildLayout(2, 12, 7, STD_WAYS, n => n % 2 === 0, false);
  STD_L.field = [2, 3, 4, 9, 10, 11, 12];
  // The "fair" version of a pair of dice (every face equally likely): the layout and its pays are fitted to it, so
  // loaded dice keep the table of their unloaded shape and still shift the odds.
  function fairPairs(dA, dB) { const n = dA.faces.length * dB.faces.length, out = []; dA.faces.forEach(a => dB.faces.forEach(b => out.push({ d1: a.v, d2: b.v, p: 1 / n }))); return out; }
  // A table fitted to the dice: the fair dice's most likely total is the seven. null when no sensible table exists.
  function layoutFor(dA, dB) {
    if (!dA || !dB || !dA.faces.length || !dB.faces.length) return null;
    const fp = fairPairs(dA, dB), w = {}, hw = {};
    fp.forEach(o => { const s = o.d1 + o.d2; w[s] = (w[s] || 0) + o.p; if (o.d1 === o.d2) hw[s] = (hw[s] || 0) + o.p; });
    const sums = Object.keys(w).map(Number).sort((a, b) => a - b), lo = sums[0], hi = sums[sums.length - 1];
    if (hi - lo < 6) return null;
    if (lo === 2 && hi === 12 && range(2, 12).every(s => Math.abs((w[s] || 0) - STD_WAYS[s]) < 1e-12)) return STD_L;   // the standard shape
    const mid = (lo + hi) / 2;
    let seven = null;
    sums.forEach(s => { if (seven === null || w[s] > w[seven] + 1e-12 || (Math.abs(w[s] - w[seven]) <= 1e-12 && Math.abs(s - mid) < Math.abs(seven - mid))) seven = s; });
    if (seven <= lo + 1 || seven >= hi - 1) return null;
    const ways = {}; range(lo, hi).forEach(s => { ways[s] = w[s] || 0; });
    const L = buildLayout(lo, hi, seven, ways, n => (hw[n] || 0) > 0 && (hw[n] || 0) < (w[n] || 0) - 1e-12, true);
    // The come-out: the lowest i and highest k totals are craps, the j totals below those are naturals (with the
    // seven), and the highest nb craps numbers are barred for Don't Pass. Chosen so both line bets keep a house edge
    // as close as possible to the standard 1.414% (Pass) and 1.364% (Don't Pass) on the fair dice.
    const w7 = ways[seven];
    const line = (nat, crp, bar) => {
      let pw = w7, pl = 0, np = 0;
      L.nums.forEach(s => { const x = ways[s]; if (nat.indexOf(s) >= 0) pw += x; else if (crp.indexOf(s) >= 0) pl += x; else if (x > 0) { pw += x * x / (x + w7); pl += x * w7 / (x + w7); np++; } });
      const pb = bar.reduce((a, s) => a + ways[s], 0);
      return [pw - pl, pl - pb - pw, np];
    };
    let best = null;
    for (let i = 1; i <= 6; i++) for (let k = 1; k <= 4; k++) for (let j = 0; j <= 6; j++) {
      const crp = range(lo, lo + i - 1).concat(range(hi - k + 1, hi)), nat = range(hi - k - j + 1, hi - k);
      if (lo + i - 1 >= seven || hi - k - j + 1 <= seven) continue;
      const desc = crp.slice().sort((a, b) => b - a);
      for (let nb = 1; nb <= crp.length; nb++) {
        const bar = desc.slice(0, nb), [p, d, np] = line(nat, crp, bar);
        if (np < 2 || p >= 0 || d >= 0) continue;
        const sc = Math.abs(p + 7 / 495) + Math.abs(d + 3 / 220);
        if (!best || sc < best.sc - 1e-12) best = { sc, crp, nat, bar };
      }
    }
    if (best) { L.craps = best.crp; L.naturals = [seven].concat(best.nat); L.bar = best.bar; setPoints(L); L.key += '|' + L.craps.join(',') + '/' + L.naturals.join(',') + '/' + L.bar.join(','); }
    if (!L.points.length) return null;
    // Field: drop the numbers nearest the seven (most likely first) until the field is as close as it gets to the
    // standard field's 16/36; the lowest and highest totals stay in and pay the 2 and 12 pays
    const cand = L.nums.filter(s => s !== lo && s !== hi).sort((a, b) => ways[b] - ways[a] || a - b);
    let field = L.nums.slice(), p = field.reduce((a, s) => a + ways[s], 0), bestF = field.slice(), bestD = Math.abs(p - 4 / 9);
    for (const s of cand) { if (p < 4 / 9) break; field = field.filter(x => x !== s); p -= ways[s]; const d = Math.abs(p - 4 / 9); if (d < bestD - 1e-12) { bestD = d; bestF = field.slice(); } }
    L.field = bestF;
    L.fireOK = L.points.length <= 12;                       // the Fire Bet chain has 2^points states
    L.atsOK = L.small.length <= 10 && L.tall.length <= 10;  // All/Tall/Small: 2^numbers states
    L.fair = pairModel(fp, false, L);
    return L;
  }

  // Probability model for a pair of dice (resolved Workshop dice); fit = use the table fitted to the dice
  function model(dA, dB, fit) {
    const pairs = [];
    for (const a in dA.dist) for (const b in dB.dist) pairs.push({ d1: +a, d2: +b, p: dA.dist[a] * dB.dist[b] });
    return pairModel(pairs, !!(dA.std6 && dB.std6), fit ? (layoutFor(dA, dB) || STD_L) : STD_L);
  }
  // The same model from any distribution of (die 1, die 2) outcomes — used for dice with a set face and for mixtures
  function pairModel(pairs, standard, L) {
    L = L || STD_L;
    const P = {}, Hd = {};
    let tot = 0;
    pairs.forEach(x => { tot += x.p; });
    pairs.forEach(({ d1, d2, p }) => {
      const s = d1 + d2, q = tot > 0 ? p / tot : 0;
      P[s] = (P[s] || 0) + q;
      if (d1 === d2) Hd[s] = (Hd[s] || 0) + q;
    });
    let pv = 0; for (let s = L.lo; s <= L.hi; s++) pv += P[s] || 0;
    const w = s => (s >= L.lo && s <= L.hi && pv > 0) ? (P[s] || 0) / pv : 0;
    const hd = s => (s >= L.lo && s <= L.hi && pv > 0) ? (Hd[s] || 0) / pv : 0;
    const sums = Object.keys(P).map(Number).sort((x, y) => x - y);
    return { P, Hd, w, hd, pv, noRoll: 1 - pv, standard: !!standard && L === STD_L, sums, L };
  }
  const STD = model(GS.el.dice.get('d6'), GS.el.dice.get('d6'));
  let M = STD;   // active model
  const wp = (n, m) => { m = m || M; const d = m.w(n) + m.w(m.L.seven); return d > 0 ? m.w(n) / d : 0; };

  function passWin(m, rules) {
    m = m || M; const L = m.L;
    if (rules && rules.crapless) { let p = m.w(L.seven); L.nums.forEach(n => { p += m.w(n) * wp(n, m); }); return p; }
    let p = 0; L.naturals.forEach(n => { p += m.w(n); }); L.points.forEach(n => { p += m.w(n) * wp(n, m); }); return p;
  }
  function passLose(m, rules) {
    m = m || M; const L = m.L;
    if (rules && rules.crapless) { let p = 0; L.nums.forEach(n => { p += m.w(n) * (1 - wp(n, m)); }); return p; }
    let p = 0; L.craps.forEach(n => { p += m.w(n); }); L.points.forEach(n => { p += m.w(n) * (1 - wp(n, m)); }); return p;
  }
  function dontWin(m) { m = m || M; const L = m.L; let p = 0; L.craps.forEach(n => { if (L.bar.indexOf(n) < 0) p += m.w(n); }); L.points.forEach(n => { p += m.w(n) * (1 - wp(n, m)); }); return p; }
  function dontLose(m) { m = m || M; const L = m.L; let p = 0; L.naturals.forEach(n => { p += m.w(n); }); L.points.forEach(n => { p += m.w(n) * wp(n, m); }); return p; }
  const barP = m => m.L.bar.reduce((a, s) => a + m.w(s), 0);

  // Fire bet: distribution of distinct points the shooter makes (0..K), given points already made
  function fireDist(made, m) {
    m = m || M;
    const PTS = m.L.points, K = PTS.length;
    let mask0 = 0; made.forEach(p => { const i = PTS.indexOf(p); if (i >= 0) mask0 |= 1 << i; });
    const Wp = PTS.reduce((s, p) => s + m.w(p), 0);
    const a = PTS.map(p => Wp > 0 ? (m.w(p) / Wp) * wp(p, m) : 0);
    const q = PTS.reduce((s, p) => s + (Wp > 0 ? (m.w(p) / Wp) * (1 - wp(p, m)) : 0), 0);
    const memo = {};
    function f(mask) {
      if (memo[mask]) return memo[mask];
      const cnt = popcount(mask);
      const out = new Array(K + 1).fill(0);
      if (cnt === K) { out[K] = 1; return (memo[mask] = out); }
      let self = 0;
      for (let i = 0; i < K; i++) if (mask & (1 << i)) self += a[i];
      const norm = 1 - self;
      if (norm <= 1e-15) { out[cnt] = 1; return (memo[mask] = out); }
      out[cnt] += q / norm;
      for (let i = 0; i < K; i++) if (!(mask & (1 << i)) && a[i] > 0) {
        const sub = f(mask | (1 << i));
        for (let k = 0; k <= K; k++) out[k] += (a[i] / norm) * sub[k];
      }
      return (memo[mask] = out);
    }
    return f(mask0);
  }
  function popcount(m) { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; }
  // fire pays: { f4, f5, f6 } (the standard six points) or keyed by the number of points made
  function firePk(fp, K) { fp = fp || DEFAULT_PAY().fire; return fp.f4 !== undefined ? { [K - 2]: fp.f4, [K - 1]: fp.f5, [K]: fp.f6 } : fp; }
  const fireWinP = (d, K) => d[K - 2] + d[K - 1] + d[K];
  function fireEV(made, m, fp) {
    m = m || M; const K = m.L.points.length, d = fireDist(made, m), pk = firePk(fp, K);
    let ev = 0; for (let k = 0; k <= K; k++) ev += k >= K - 2 ? d[k] * (pk[k] || 0) : -d[k];
    return ev;
  }

  // P(all numbers in target are rolled before a 7), given numbers already hit
  function atsProb(target, hit, m) {
    m = m || M;
    const s7 = m.w(m.L.seven);
    const need = target.filter(x => hit.indexOf(x) < 0);
    const memo = {};
    function f(list) {
      if (!list.length) return 1;
      const key = list.join(',');
      if (memo[key] !== undefined) return memo[key];
      const tot = s7 + list.reduce((s, x) => s + m.w(x), 0);
      if (tot <= 0) return (memo[key] = 0);
      let p = 0;
      list.forEach((x, i) => { if (m.w(x) > 0) p += m.w(x) / tot * f(list.slice(0, i).concat(list.slice(i + 1))); });
      return (memo[key] = p);
    }
    return f(need);
  }

  // The pays of every bet on a layout, by number. The standard table pays the player's tables; a fitted table
  // derives each pay from the matching standard bet so the bet keeps its standard house edge on the fair dice:
  // pay = (1 + EV_standard) / P(win) − 1, rounded down to a casino step (place bets to fractions like 7:6).
  function floorPay(x, frac) {
    if (!(x > 0)) return 0;
    if (x >= 200) return Math.floor(x / 10 + 1e-9) * 10;
    if (x >= 50) return Math.floor(x / 5 + 1e-9) * 5;
    if (x >= 10) return Math.floor(x + 1e-9);
    if (!frac) return x >= 2 ? Math.floor(x * 2 + 1e-9) / 2 : Math.max(0.05, Math.floor(x * 20 + 1e-9) / 20);
    let best = 0; [1, 2, 3, 4, 5, 6].forEach(d => { const v = Math.floor(x * d + 1e-9) / d; if (v > best + 1e-12) best = v; });
    return best;
  }
  function paysFor(L, P) {
    const ck = JSON.stringify(P);
    if (L._pc && L._pc.key === ck) return L._pc.D;
    const D = { place: {}, hard: {}, odds: {}, lay: {}, props: {}, big: P.big.big, fire: {}, ats: Object.assign({}, P.ats), field: {} };
    if (!L.dyn) {
      L.nums.forEach(n => { D.place[n] = placePay(n, P); D.odds[n] = TRUE_ODDS[n]; if (LAY_ODDS[n]) D.lay[n] = LAY_ODDS[n]; });
      L.hard.forEach(n => { D.hard[n] = hardPay(n, P); });
      D.props = { any7: P.props.any7, anyCraps: P.props.anyCraps, two: P.props.two, twelve: P.props.two, three: P.props.three, eleven: P.props.three };
      D.field = { nums: L.field, other: P.field.other, low: P.field.f2, high: P.field.f12 };
      D.fire = { 4: P.fire.f4, 5: P.fire.f5, 6: P.fire.f6 };
    } else {
      const W = L.ways, s7 = W[L.seven], S0 = STD;
      const keep = (q, ev, frac) => q > 0 ? floorPay((1 + ev) / q - 1, frac) : 0;
      const closest = (refs, q) => refs.reduce((b, r) => (Math.abs(r.q - q) < Math.abs(b.q - q) ? r : b));
      const placeRefs = [2, 3, 4, 5, 6].map(k => { const q = wp(k, S0); return { q, ev: q * (placePay(k, P) + 1) - 1 }; });
      L.nums.forEach(n => {
        const q = W[n] + s7 > 0 ? W[n] / (W[n] + s7) : 0;
        D.place[n] = keep(q, closest(placeRefs, q).ev, true);
        D.odds[n] = W[n] > 0 ? s7 / W[n] : 0;                   // odds bets pay the fair dice's true odds
        if (L.points.indexOf(n) >= 0 && W[n] > 0) D.lay[n] = W[n] / s7;
      });
      const hardRefs = [4, 6].map(k => { const q = S0.hd(k) / (S0.w(k) + S0.w(7)); return { q, ev: q * (hardPay(k, P) + 1) - 1 }; });
      L.hard.forEach(n => { const q = L.fair.hd(n) / (W[n] + s7); D.hard[n] = Math.max(1, keep(q, closest(hardRefs, q).ev)); });
      const one = (q, q0, pay0) => keep(q, q0 * (pay0 + 1) - 1);
      D.props = {
        any7: one(s7, 1 / 6, P.props.any7), anyCraps: one(L.craps.reduce((a, s) => a + W[s], 0), 4 / 36, P.props.anyCraps),
        two: one(W[L.lo], 1 / 36, P.props.two), twelve: one(W[L.hi], 1 / 36, P.props.two),
        three: one(W[L.ad], 2 / 36, P.props.three), eleven: one(W[L.yo], 2 / 36, P.props.three)
      };
      const fo = L.field.filter(s => s !== L.lo && s !== L.hi).reduce((a, s) => a + W[s], 0);
      const fs = GS.util.scalePays({ keys: ['other', 'f2', 'f12'], refPays: P.field, refP: { other: 14 / 36, f2: 1 / 36, f12: 1 / 36 }, newP: { other: fo, f2: W[L.lo], f12: W[L.hi] } }).pays;
      D.field = { nums: L.field, other: fs.other, low: fs.f2, high: fs.f12 };
      if (L.fireOK) {
        const K = L.points.length, d = fireDist([], L.fair), d0 = fireDist([], S0);
        const fp = GS.util.scalePays({ keys: ['a', 'b', 'c'], refPays: { a: P.fire.f4, b: P.fire.f5, c: P.fire.f6 }, refP: { a: d0[4], b: d0[5], c: d0[6] }, newP: { a: d[K - 2], b: d[K - 1], c: d[K] } }).pays;
        D.fire = { [K - 2]: fp.a, [K - 1]: fp.b, [K]: fp.c };
      }
      if (L.atsOK) ['small', 'tall', 'all'].forEach(id => { const q0 = atsProb(ATS[id], [], S0); D.ats[id] = floorPay((1 + q0 * (P.ats[id] + 1) - 1) / atsProb(L[id], [], L.fair) - 1); });
    }
    L._pc = { key: ck, D };
    return D;
  }
  const fieldPay = (s, D, L) => s === L.lo ? D.field.low : s === L.hi ? D.field.high : D.field.other;
  // the one-roll bet on a single total pays: lo = "two" (aces), ad = "three", yo = "eleven", hi = "twelve"
  const hopPay = (s, D, L) => s === L.lo ? D.props.two : s === L.ad ? D.props.three : s === L.yo ? D.props.eleven : s === L.hi ? D.props.twelve : 0;
  const hornNums = L => [L.lo, L.ad, L.yo, L.hi];
  const ceWin = (s, L) => L.craps.includes(s) || s === L.yo;

  // Exact EV per unit and win probability of every bet type for a dice model, rules and pay table
  function betTable(m, rules) {
    const o = {}, P = payOf(rules), L = m.L, D = paysFor(L, P), w = m.w;
    const add = (id, p, ev, f) => { o[id] = { p, ev, f }; };
    const pw = passWin(m, rules), pl = passLose(m, rules), dw = dontWin(m), dl = dontLose(m);
    add('pass', pw, pw - pl); add('come', pw, pw - pl);
    add('dontPass', dw, dw - dl); add('dontCome', dw, dw - dl);
    L.nums.forEach(n => {
      const q = wp(n, m);
      add('place' + n, q, q * D.place[n] - (1 - q));
      add('odds' + n, q, q * D.odds[n] - (1 - q));
      if (D.lay[n]) add('lay' + n, 1 - q, (1 - q) * D.lay[n] - q);
    });
    L.big.forEach((n, i) => { const q = wp(n, m); add(i ? 'big8' : 'big6', q, q * D.big - (1 - q)); });
    L.hard.forEach(n => { const d = w(n) + w(L.seven); const q = d > 0 ? m.hd(n) / d : 0; add('hard' + n, q, q * D.hard[n] - (1 - q)); });
    let fw = 0, fr = 0; D.field.nums.forEach(s => { fw += w(s); fr += w(s) * fieldPay(s, D, L); });
    add('field', fw, fr - (1 - fw));
    add('any7', w(L.seven), D.props.any7 * w(L.seven) - (1 - w(L.seven)));
    const cr = L.craps.reduce((a, s) => a + w(s), 0);
    add('anyCraps', cr, D.props.anyCraps * cr - (1 - cr));
    [['two', L.lo], ['twelve', L.hi], ['three', L.ad], ['eleven', L.yo]].forEach(([id, s]) => add(id, w(s), D.props[id] * w(s) - (1 - w(s))));
    let hornW = 0, hornR = 0; hornNums(L).forEach(s => { hornW += w(s); hornR += w(s) * (hopPay(s, D, L) - 3) / 4; });
    add('horn', hornW, hornR - (1 - hornW));
    // C & E: half on any craps, half on the yo (when the yo is itself a craps number it pays the yo part)
    const yoIn = L.craps.indexOf(L.yo) >= 0, crx = cr - (yoIn ? w(L.yo) : 0), ceW = crx + w(L.yo);
    add('ce', ceW, crx * (D.props.anyCraps - 1) / 2 + w(L.yo) * (D.props.eleven - 1) / 2 - (1 - ceW));
    if (L.fireOK) { const fd = fireDist([], m), K = L.points.length; add('fire', fireWinP(fd, K), fireEV([], m, D.fire)); }
    if (L.atsOK) ['small', 'tall', 'all'].forEach(id => { const p = atsProb(L[id], [], m); add(id, p, p * (D.ats[id] + 1) - 1); });
    return o;
  }

  GS.crapsEngine = { barP, model, pairModel, passWin, passLose, dontWin, dontLose, fireDist, fireEV, atsProb, betTable, wp, W: s => STD.w(s) * 36, STD, DEFAULT_PAY, PAY_PRESETS, CL_POINTS, STD_POINTS, layoutFor, paysFor, STD_L, fairPairs };

  // =====================================================================
  //  GAME STATE
  // =====================================================================
  const RKEY = 'edgelab_craps_rules';
  const DEFAULT_R = { dieA: 'd6', dieB: 'd6', odds: '345x', crapless: false, dynamic: false, pay: DEFAULT_PAY() };
  const savedR = GS.util.load(RKEY, {});
  let R = Object.assign({}, DEFAULT_R, savedR);
  R.pay = Object.assign(DEFAULT_PAY(), savedR.pay || {});
  if (!savedR.pay) { if (savedR.field12) R.pay.field.f12 = savedR.field12; if (savedR.ats && ATS_TABLES[savedR.ats]) R.pay.ats = Object.assign({}, ATS_TABLES[savedR.ats]); }
  delete R.field12; delete R.ats;
  if (!GS.el.dice.exists(R.dieA)) R.dieA = 'd6';
  if (!GS.el.dice.exists(R.dieB)) R.dieB = 'd6';
  let ODDS_MULT = ODDS_TABLES[R.odds] || ODDS_TABLES['345x'];
  let L = STD_L, PTS = STD_POINTS, PAY = R.pay, DP = paysFor(STD_L, R.pay);
  let BT = null;
  function applyRules() {
    M = model(GS.el.dice.get(R.dieA), GS.el.dice.get(R.dieB), !!R.dynamic);
    L = M.L;
    ODDS_MULT = ODDS_TABLES[R.odds] || ODDS_TABLES['345x'];
    PTS = R.crapless ? L.nums : L.points; PAY = R.pay;
    DP = paysFor(L, PAY);
    BT = betTable(M, R);
    syncNames();
  }
  // the most odds allowed behind a number: the table's multiple for the standard number with the nearest true odds
  function oddsMult(n) {
    if (!L.dyn) return ODDS_MULT[n];
    const t = DP.odds[n], ks = [2, 3, 4, 5, 6];
    return ODDS_MULT[ks.reduce((b, k) => (Math.abs(TRUE_ODDS[k] - t) < Math.abs(TRUE_ODDS[b] - t) ? k : b))];
  }
  function heOf(id) {
    let key = id;
    if (id === 'passOdds' || /^comeOdds/.test(id)) key = 'odds' + (id === 'passOdds' ? point : +id.slice(8));
    else if (id === 'dpOdds' || /^dcOdds/.test(id)) key = 'lay' + (id === 'dpOdds' ? point : +id.slice(6));
    else if (/^come\d/.test(id)) { const n = +id.slice(4); return -(2 * wp(n) - 1); }
    else if (/^dc\d/.test(id)) { const n = +id.slice(2); return -(1 - 2 * wp(n)); }
    const b = BT[key];
    return b ? -b.ev : 0;
  }
  const layMax = n => DP.lay[n] ? oddsMult(n) / DP.lay[n] : 0;

  let point = null, made = [], atsHit = [], shooterRolls = 0, shooterNo = 1, history = [], rolling = false;
  let els = {}, group, S = {}, odds, autopilot, autoBets = null, rig;
  const NAMES = {
    pass: 'Pass Line', dontPass: "Don't Pass", passOdds: 'Pass Odds', dpOdds: "Don't Pass Lay Odds", come: 'Come', dontCome: "Don't Come", field: 'Field',
    big6: 'Big 6', big8: 'Big 8', hard4: 'Hard 4', hard6: 'Hard 6', hard8: 'Hard 8', hard10: 'Hard 10', any7: 'Any Seven', anyCraps: 'Any Craps',
    two: 'Aces (2)', three: 'Ace-Deuce (3)', eleven: 'Yo (11)', twelve: 'Boxcars (12)', horn: 'Horn', ce: 'C & E', fire: 'Fire Bet', small: 'Small', tall: 'Tall', all: 'All'
  };
  // names follow the layout: on a fitted table the "seven", the hop bets and the big numbers are other totals
  function syncNames() {
    L.nums.forEach(n => { NAMES['place' + n] = 'Place ' + n; NAMES['come' + n] = 'Come ' + n; NAMES['comeOdds' + n] = 'Come ' + n + ' Odds'; NAMES['dc' + n] = "Don't Come " + n; NAMES['dcOdds' + n] = "Don't Come " + n + ' Lay'; });
    L.hard.forEach(n => { NAMES['hard' + n] = 'Hard ' + n; });
    Object.assign(NAMES, { any7: L.dyn ? 'Any ' + L.seven : 'Any Seven', two: 'Aces (' + L.lo + ')', three: 'Ace-Deuce (' + L.ad + ')', eleven: 'Yo (' + L.yo + ')', twelve: 'Boxcars (' + L.hi + ')', big6: 'Big ' + L.big[0], big8: 'Big ' + L.big[1] });
  }
  applyRules();

  // Evaluate a roll against current bets without side effects.
  // st (optional) replaces the live table: { point, made, atsHit, amt: id => amount } — used to look ahead through set rolls.
  function evaluateRoll(d1, d2, st) {
    return st ? evalRollIn(d1, d2, st.point, st.made, st.atsHit, st.amt) : evalRollIn(d1, d2, point, made, atsHit, id => S[id] ? S[id].amount : 0);
  }
  // (the parameters shadow the live table state of the same names)
  function evalRollIn(d1, d2, point, made, atsHit, amt) {
    const s = d1 + d2, hard = d1 === d2;
    if (s < L.lo || s > L.hi) return { s, d1, d2, hard, A: [], newPoint: point, pointMade: false, sevenOut: false, newMade: made.slice(), newAts: atsHit.slice(), noRoll: true };
    const A = [], D = DP, cl = !!R.crapless, S7 = L.seven, YO = L.yo, isCraps = L.craps.includes(s);
    const add = (id, type, win) => { if (amt(id) > 0) A.push({ id, type, amt: amt(id), win: win || 0 }); };
    if (amt('field')) { const f = amt('field'); if (D.field.nums.includes(s)) add('field', 'win', fieldPay(s, D, L) * f); else add('field', 'lose'); }
    if (amt('any7')) add('any7', s === S7 ? 'win' : 'lose', D.props.any7 * amt('any7'));
    if (amt('anyCraps')) add('anyCraps', isCraps ? 'win' : 'lose', D.props.anyCraps * amt('anyCraps'));
    [['two', L.lo], ['twelve', L.hi], ['three', L.ad], ['eleven', YO]].forEach(([id, n]) => { if (amt(id)) add(id, s === n ? 'win' : 'lose', D.props[id] * amt(id)); });
    if (amt('horn')) { const b = amt('horn'); add('horn', hornNums(L).includes(s) ? 'win' : 'lose', b * (hopPay(s, D, L) - 3) / 4); }
    if (amt('ce')) { const b = amt('ce'); add('ce', ceWin(s, L) ? 'win' : 'lose', s === YO ? b * (D.props.eleven - 1) / 2 : b * (D.props.anyCraps - 1) / 2); }
    if (point !== null) L.hard.forEach(n => {
      const id = 'hard' + n; if (!amt(id)) return;
      if (s === S7) add(id, 'lose');
      else if (s === n) add(id, hard ? 'winStay' : 'lose', D.hard[n] * amt(id));
    });
    if (point !== null) L.nums.forEach(n => {
      const id = 'place' + n; if (!amt(id)) return;
      if (s === S7) add(id, 'lose'); else if (s === n) add(id, 'winStay', amt(id) * D.place[n]);
    });
    ['big6', 'big8'].forEach((id, i) => { if (!amt(id)) return; const n = L.big[i]; if (s === S7) add(id, 'lose'); else if (s === n) add(id, 'winStay', amt(id) * D.big); });
    L.nums.forEach(n => {
      const c = 'come' + n, co = 'comeOdds' + n, dc = 'dc' + n, dco = 'dcOdds' + n;
      const oddsWorking = point !== null;
      if (amt(c)) {
        if (s === n) { add(c, 'win', amt(c)); if (amt(co)) add(co, oddsWorking ? 'win' : 'push', amt(co) * D.odds[n]); }
        else if (s === S7) { add(c, 'lose'); if (amt(co)) add(co, oddsWorking ? 'lose' : 'push'); }
      } else if (amt(co)) add(co, 'push');
      if (amt(dc)) {
        if (s === S7) { add(dc, 'win', amt(dc)); if (amt(dco)) add(dco, 'win', amt(dco) * (D.lay[n] || 0)); }
        else if (s === n) { add(dc, 'lose'); if (amt(dco)) add(dco, 'lose'); }
      } else if (amt(dco)) add(dco, 'push');
    });
    const isNat = L.naturals.includes(s), isBar = L.bar.includes(s);
    if (amt('come')) {
      if (s === S7 || (!cl && isNat)) add('come', 'win', amt('come'));
      else if (!cl && isCraps) add('come', 'lose');
      else A.push({ id: 'come', type: 'move', to: 'come' + s, amt: amt('come') });
    }
    if (amt('dontCome')) {
      if (isCraps && !isBar) add('dontCome', 'win', amt('dontCome'));
      else if (isNat) add('dontCome', 'lose');
      else if (!isBar) A.push({ id: 'dontCome', type: 'move', to: 'dc' + s, amt: amt('dontCome') });
    }
    let newPoint = point, pointMade = false, sevenOut = false;
    if (point === null) {
      if (cl) {
        if (amt('pass') && s === S7) add('pass', 'winStay', amt('pass'));
        if (s !== S7) newPoint = s;
      } else {
        if (amt('pass')) { if (isNat) add('pass', 'winStay', amt('pass')); else if (isCraps) add('pass', 'lose'); }
        if (amt('dontPass')) { if (isCraps && !isBar) add('dontPass', 'winStay', amt('dontPass')); else if (isNat) add('dontPass', 'lose'); }
        if (L.points.includes(s)) newPoint = s;
      }
    } else {
      if (s === point) {
        pointMade = true; newPoint = null;
        add('pass', 'winStay', amt('pass')); add('passOdds', 'win', amt('passOdds') * D.odds[point]);
        add('dontPass', 'lose'); add('dpOdds', 'lose');
      } else if (s === S7) {
        sevenOut = true; newPoint = null;
        add('pass', 'lose'); add('passOdds', 'lose');
        add('dontPass', 'winStay', amt('dontPass')); add('dpOdds', 'win', amt('dpOdds') * (D.lay[point] || 0));
      }
    }
    let newMade = made.slice();
    if (pointMade && L.points.includes(point) && newMade.indexOf(point) < 0) newMade.push(point);
    if (amt('fire')) {
      const K = L.points.length, fk = D.fire;
      if (pointMade && newMade.length === K) add('fire', 'win', amt('fire') * fk[K]);
      else if (sevenOut) { const k = newMade.length; add('fire', k >= K - 2 ? 'win' : 'lose', k >= K - 2 ? amt('fire') * fk[k] : 0); }
    }
    let newAts = atsHit.slice();
    if (s === S7) { ['small', 'tall', 'all'].forEach(id => add(id, 'lose')); newAts = []; }
    else {
      if (newAts.indexOf(s) < 0) newAts.push(s);
      ['small', 'tall', 'all'].forEach(id => { if (amt(id) && L[id].every(x => newAts.indexOf(x) >= 0)) add(id, 'win', amt(id) * D.ats[id]); });
    }
    return { s, d1, d2, hard, A, newPoint, pointMade, sevenOut, newMade, newAts };
  }
  function netOf(res) { return res.A.reduce((a, x) => a + (x.type === 'win' || x.type === 'winStay' ? x.win : x.type === 'lose' ? -x.amt : 0), 0); }

  // =====================================================================
  //  GRAPHICS: dice faces for the layout, 3D dice
  // =====================================================================
  const PIPXY = { 1: [[15, 15]], 2: [[8.5, 8.5], [21.5, 21.5]], 3: [[8, 8], [15, 15], [22, 22]], 4: [[8.5, 8.5], [21.5, 8.5], [8.5, 21.5], [21.5, 21.5]], 5: [[8, 8], [22, 8], [15, 15], [8, 22], [22, 22]], 6: [[9, 7.5], [21, 7.5], [9, 15], [21, 15], [9, 22.5], [21, 22.5]] };
  const dieSVG = v => '<svg class="mdie" viewBox="0 0 30 30"><rect x="1.5" y="1.5" width="27" height="27" rx="6"/>' + (PIPXY[v] || []).map(([x, y]) => '<circle cx="' + x + '" cy="' + y + '" r="3"/>').join('') + '</svg>';
  const diceSVG = (a, b) => '<span class="mdice">' + dieSVG(a) + dieSVG(b) + '</span>';
  const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
  function fillFace(el, v) {
    clear(el);
    if (PIPS[v]) { el.classList.remove('num'); for (let i = 1; i <= 9; i++) el.appendChild(h('span', { class: PIPS[v].includes(i) ? 'pip' : 'pip off' })); }
    else { el.classList.add('num'); el.appendChild(h('b', null, String(v))); }
  }
  // A cube with six faces; the rolled value is always put on the front face, which the throw animation ends on
  function makeCube(alt) {
    const faces = ['front', 'back', 'right', 'left', 'top', 'bottom'].map(k => h('div', { class: 'cf ' + k }));
    const cube = h('div', { class: 'cube' + (alt ? ' alt' : '') }, faces);
    const wrap = h('div', { class: 'die3d' }, cube, h('div', { class: 'die-shadow' }));
    wrap.faces = faces; wrap.cube = cube;
    return wrap;
  }
  function dressCube(wrap, dieId, value) {
    const fs = GS.el.dice.get(dieId).faces.map(f => f.v);
    const others = fs.length >= 6 ? fs.filter((v, i) => i !== fs.indexOf(value)) : fs.slice();
    const pick = i => others.length ? others[i % others.length] : value;
    fillFace(wrap.faces[0], value);
    // opposite faces of a standard die sum to 7
    if (fs.length === 6 && fs.every((v, i) => v === i + 1)) { const order = [7 - value].concat([1, 2, 3, 4, 5, 6].filter(v => v !== value && v !== 7 - value)); for (let i = 1; i < 6; i++) fillFace(wrap.faces[i], order[i - 1]); }
    else for (let i = 1; i < 6; i++) fillFace(wrap.faces[i], pick(i - 1));
  }

  // =====================================================================
  //  UI
  // =====================================================================
  const mk = (id, o) => { S[id] = group.add(new U.BetSpot(Object.assign({ id, onChange: () => refresh(), closedMsg: 'Not available right now' }, o))); return S[id]; };
  const always = () => !rolling;
  // A number's place / come / odds spots and its box on the layout (made the first time a layout uses the number)
  function ensureNum(n) {
    if (els.boxes[n]) return els.boxes[n];
    mk('place' + n, { label: 'Place', cls: 'cr place', canBet: () => !rolling && PTS.includes(n), canRemove: always, closedMsg: 'Place ' + n + ' is only offered in crapless craps' });
    mk('come' + n, { label: 'Come', cls: 'cr mini', canBet: () => false, canRemove: () => false, closedMsg: 'Come bets travel here automatically', lockedMsg: 'Come bets are contract bets' });
    mk('comeOdds' + n, { label: 'Odds', cls: 'cr mini', canBet: () => !rolling && S['come' + n].amount > 0, canRemove: always, closedMsg: 'Needs a Come bet on ' + n, validate: (s, v) => s.amount + v > S['come' + n].amount * oddsMult(n) + 1e-9 ? 'Max odds ' + oddsMult(n) + '×' : null });
    mk('dc' + n, { label: 'DC', cls: 'cr mini', canBet: () => false, canRemove: always, closedMsg: "Don't Come bets travel here automatically" });
    mk('dcOdds' + n, { label: 'Lay', cls: 'cr mini', canBet: () => !rolling && S['dc' + n].amount > 0, canRemove: always, closedMsg: "Needs a Don't Come bet on " + n, validate: (s, v) => s.amount + v > S['dc' + n].amount * layMax(n) + 1e-9 ? 'Max lay ' + fmtMoney(S['dc' + n].amount * layMax(n)) : null });
    const box = h('div', { class: 'cr-box' },
      h('div', { class: 'cr-puck-slot' }),
      h('div', { class: 'cr-num' }, h('span', null, String(n))),
      S['place' + n].el,
      h('div', { class: 'cr-travel' }, S['come' + n].el, S['comeOdds' + n].el, S['dc' + n].el, S['dcOdds' + n].el));
    els.boxes[n] = box;
    return box;
  }
  function ensureHard(n) { if (!S['hard' + n]) mk('hard' + n, { label: 'Hard ' + n, cls: 'cr prop hw', canBet: always, canRemove: always }); return S['hard' + n]; }
  // a pair of dice faces when they can be drawn as pips, otherwise the total in figures
  const facesOr = (a, b, n) => a >= 1 && a <= 6 && b >= 1 && b <= 6 ? diceSVG(a, b) : '<b class="cr-tot">' + n + '</b>';
  // Put the current layout on the felt (number boxes, hardways, hop bets, big numbers)
  function layoutTable() {
    if (els.layoutKey === L.key) return;
    els.layoutKey = L.key;
    L.nums.forEach(ensureNum); L.hard.forEach(ensureHard);
    clear(els.numRow); els.numRow.appendChild(S.dontCome.el);
    L.nums.forEach(n => {
      const b = els.boxes[n];
      b.classList.toggle('outside', L.points.indexOf(n) < 0);
      b.querySelector('.cr-num span').textContent = !L.dyn && n === 6 ? 'SIX' : !L.dyn && n === 9 ? 'NINE' : String(n);
      els.numRow.appendChild(b);
    });
    clear(els.hwGrid); (L.dyn ? L.hard : [6, 10, 8, 4]).forEach(n => { const sp = S['hard' + n]; sp.labelEl.innerHTML = L.dyn ? facesOr(n / 2, n / 2, 'Hard ' + n) : diceSVG(n / 2, n / 2); els.hwGrid.appendChild(sp.el); });
    const d6 = !L.dyn;
    S.two.labelEl.innerHTML = d6 ? diceSVG(1, 1) : facesOr(-1, -1, L.lo); S.three.labelEl.innerHTML = d6 ? diceSVG(1, 2) : facesOr(-1, -1, L.ad);
    S.twelve.labelEl.innerHTML = d6 ? diceSVG(6, 6) : facesOr(-1, -1, L.hi); S.eleven.labelEl.innerHTML = d6 ? diceSVG(5, 6) : facesOr(-1, -1, L.yo);
    S.any7.labelEl.innerHTML = d6 ? 'Seven' : 'Any ' + L.seven;
    S.big6.labelEl.innerHTML = String(L.big[0]); S.big8.labelEl.innerHTML = String(L.big[1]);
    const barTxt = d6 ? diceSVG(6, 6) : '<b class="cr-tot">' + L.bar.join(' · ') + '</b>';
    S.dontPass.labelEl.innerHTML = "Don't Pass Bar " + barTxt; S.dontCome.labelEl.innerHTML = "Don't<br>Come<br>Bar<br>" + barTxt;
  }
  function build(root) {
    group = new U.BetGroup();
    els.boxes = {};
    const P = PAY;
    mk('pass', { label: 'Pass Line', cls: 'cr pass', canBet: () => !rolling && point === null, canRemove: () => !rolling && point === null, closedMsg: 'Pass Line bets are made on the come-out roll', lockedMsg: 'Pass Line is a contract bet once a point is set' });
    mk('dontPass', { label: "Don't Pass Bar " + diceSVG(6, 6), cls: 'cr dp', canBet: () => !rolling && point === null && !R.crapless, canRemove: always, closedMsg: R.crapless ? "Crapless craps has no Don't Pass" : "Don't Pass bets are made on the come-out roll" });
    mk('passOdds', { label: 'Odds', cls: 'cr odds', canBet: () => !rolling && point !== null && S.pass.amount > 0, canRemove: always, closedMsg: 'Odds require a Pass Line bet and a point', validate: (s, v) => s.amount + v > S.pass.amount * oddsMult(point) + 1e-9 ? 'Max odds on ' + point + ' is ' + oddsMult(point) + '× (' + fmtMoney(S.pass.amount * oddsMult(point)) + ')' : null });
    mk('dpOdds', { label: 'Lay', sub: 'odds', cls: 'cr odds lay', canBet: () => !rolling && point !== null && S.dontPass.amount > 0, canRemove: always, closedMsg: "Lay odds require a Don't Pass bet and a point", validate: (s, v) => s.amount + v > S.dontPass.amount * layMax(point) + 1e-9 ? 'Max lay on ' + point + ' is ' + fmtMoney(S.dontPass.amount * layMax(point)) : null });
    mk('come', { label: 'Come', cls: 'cr come', canBet: () => !rolling && point !== null, canRemove: always, closedMsg: 'Come bets are made after a point is set (use Pass Line now)' });
    mk('dontCome', { label: "Don't<br>Come<br>Bar<br>" + diceSVG(6, 6), cls: 'cr dcbar', canBet: () => !rolling && point !== null && !R.crapless, canRemove: always, closedMsg: "Don't Come bets are made after a point is set" });
    mk('field', { label: 'Field', cls: 'cr field', canBet: always, canRemove: always });
    mk('big6', { label: '6', sub: 'Big', cls: 'cr big', canBet: always, canRemove: always });
    mk('big8', { label: '8', sub: 'Big', cls: 'cr big', canBet: always, canRemove: always });
    STD_L.nums.forEach(ensureNum);
    const prop = (id, label, cls) => mk(id, { label, cls: 'cr prop ' + (cls || ''), canBet: always, canRemove: always });
    prop('any7', 'Seven', 'seven');
    STD_L.hard.forEach(ensureHard);
    prop('two', diceSVG(1, 1), 'hw'); prop('three', diceSVG(1, 2), 'hw'); prop('twelve', diceSVG(6, 6), 'hw'); prop('eleven', diceSVG(5, 6), 'hw');
    prop('anyCraps', 'Any Craps', 'anyc'); prop('horn', 'Horn', 'horn'); prop('ce', 'C & E', 'ce');
    mk('fire', { label: '🔥 Fire Bet', cls: 'cr side fire', canBet: () => !rolling && shooterRolls === 0 && !R.crapless && L.fireOK, canRemove: () => !rolling && shooterRolls === 0, closedMsg: R.crapless ? 'No Fire Bet at a crapless table' : 'Fire Bet must be placed before the shooter’s first roll', lockedMsg: 'Fire Bet is locked until the shooter sevens out' });
    ['small', 'tall', 'all'].forEach(id => mk(id, { label: id[0].toUpperCase() + id.slice(1), cls: 'cr side ats', canBet: () => !rolling && atsHit.length === 0 && L.atsOK, canRemove: () => !rolling && atsHit.length === 0, closedMsg: 'All/Tall/Small can only be placed right after a 7', lockedMsg: 'Locked until a 7 or completion' }));
    void P;

    const numRow = els.numRow = h('div', { class: 'cr-numbers' });
    els.hwGrid = h('div', { class: 'cr-grid2 hw' });
    els.offPuck = h('div', { class: 'puck off' }, 'OFF');
    const main = h('div', { class: 'cr-main' },
      numRow, S.come.el, S.field.el,
      h('div', { class: 'cr-bottom' },
        h('div', { class: 'cr-bigs' }, S.big6.el, S.big8.el),
        h('div', { class: 'cr-lines' }, S.dontPass.el, h('div', { class: 'cr-passrow' }, S.pass.el, S.passOdds.el, S.dpOdds.el))));
    const props = h('div', { class: 'cr-props' },
      h('div', { class: 'cr-props-t' }, 'Proposition bets'),
      S.any7.el,
      els.hwGrid,
      h('div', { class: 'cr-grid4 hw' }, S.two.el, S.three.el, S.twelve.el, S.eleven.el),
      S.anyCraps.el,
      h('div', { class: 'cr-grid2' }, S.horn.el, S.ce.el),
      h('div', { class: 'cr-props-t' }, 'Side bets'),
      S.fire.el,
      h('div', { class: 'cr-grid3' }, S.small.el, S.tall.el, S.all.el));
    const layout = h('div', { class: 'cr-layout' }, main, props);
    // top band: big last-roll display, dice stage, game status
    els.lastNum = h('div', { class: 'cr-last-n' }, '—');
    els.lastCall = h('div', { class: 'cr-last-call' }, 'Place your bets');
    els.lastDice = h('div', { class: 'cr-last-dice' });
    els.last = h('div', { class: 'cr-last' }, h('div', { class: 'cr-last-t' }, 'Last roll'), els.lastNum, els.lastCall, els.lastDice);
    els.cubes = [makeCube(false), makeCube(R.dieA !== R.dieB)];
    els.stage = h('div', { class: 'cr-stage' }, h('div', { class: 'cr-stage-wall' }), els.cubes);
    els.status = h('div', { class: 'cr-status' });
    els.diceInfo = h('div', { class: 'cr-diceinfo' });
    els.msg = U.msgLine();
    els.felt = h('div', { class: 'felt cr-felt' }, U.feltDecor({ title: 'The Wick Casino', sub: 'Craps', motif: '⚅', cls: 'cr-decor' }),
      h('div', { class: 'cr-top' }, els.last, els.stage, els.statusWrap = h('div', { class: 'cr-statuswrap' }, h('div', { class: 'cr-pucks' }, els.offPuck, els.status), els.diceInfo)),
      layout, els.msg);
    els.roll = h('button', { class: 'btn primary xl', onclick: roll }, '🎲 Roll ', U.kbd('Space'));
    els.history = h('div', { class: 'roll-hist' });
    const controls = h('div', { class: 'controls' }, U.chipTray(),
      h('div', { class: 'bet-controls' },
        h('button', { class: 'btn ctl', onclick: () => { group.undo(); refresh(); } }, '↶', h('span', { class: 'bl' }, ' Undo')),
        h('button', { class: 'btn ctl', title: 'Take down every removable bet', onclick: () => { group.clearAll(); refresh(); } }, '✕', h('span', { class: 'bl' }, ' Take down')),
        h('button', { class: 'btn ctl', title: 'Max odds on all line/come bets', onclick: maxOdds }, '⬆', h('span', { class: 'bl' }, ' Max odds'))),
      els.history, h('div', { class: 'spacer' }), els.roll);
    odds = U.oddsPanel('Live Odds · Craps');
    els.sub = h('small');
    els.modeSel = U.selectEl([{ value: 'std', label: '⚄ Standard craps' }, { value: 'cl', label: '⚄ Crapless craps' }], R.crapless ? 'cl' : 'std', v => setCrapless(v === 'cl'), 'head-sel');
    els.modeSel.title = 'Crapless craps: 2, 3, 11 and 12 become points (and place bets) instead of craps/naturals';
    els.fitSw = U.switchEl('Fit table to dice', !!R.dynamic, v => setDynamic(v), 'Redraw the layout for the dice: the most likely total of the dice becomes the “seven” (9 with two d8), the extremes become craps, and every pay is recalculated to keep its standard house edge');
    autopilot = U.autopilot({ id: 'craps', round: autoRound, gap: 450, onStop: () => { autoBets = null; } });
    rig = GS.rig.create({
      game: 'craps', type: 'dice', title: 'Set the dice — Craps', n: 20,
      hint: 'Queue the next rolls — pick each die’s face, or tap a total to add it. Each roll is used once (or the sequence repeats); faces left on <b>random</b> are rolled normally.',
      dice: () => [GS.el.dice.get(R.dieA).faces.map(f => f.v), GS.el.dice.get(R.dieB).faces.map(f => f.v)],
      // the odds panel follows the set rolls (not while the dice are in the air: roll() refreshes when they land)
      onChange: () => { if (rig && !rolling) refresh(); }
    });
    const head = h('div', { class: 'game-head' }, h('div', { class: 'game-title' }, 'Craps', els.sub), h('div', { class: 'spacer' }), autopilot.el, els.modeSel, els.fitSw, rig.button, U.rulesButton(openRules, 'Dice & rules'), U.helpButton('Craps — Rules & Payouts', RULES_HTML));
    root.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, controls), odds.el));
    document.addEventListener('keydown', (e) => {
      if (!U.hotkey(e, 'craps')) return;
      if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); roll(); }
    });
    GS.el.on(kind => { if (kind === 'dice' && !rolling) { relayout(); syncLabels(); refresh(); } });
    els.cubes.forEach((c, i) => dressCube(c, i ? R.dieB : R.dieA, i ? 5 : 2));
    syncLabels();
    refresh();
    requestAnimationFrame(() => parkDice());
    // the stage changes shape when a phone turns sideways: bring the dice back to the middle of the free space
    if (window.ResizeObserver) { let lastW = 0; new ResizeObserver(() => { const w = els.stage.clientWidth; if (w && w !== lastW && !rolling) parkDice(lastW > 0); lastW = w; }).observe(els.stage); }
  }
  // width of the stage the dice may use: on phones the status sits inside the stage's right end, so the dice stop short of it
  function diceRoom() {
    const W = els.stage.clientWidth;
    const st = els.stage.getBoundingClientRect(), sw = els.statusWrap.getBoundingClientRect();
    return sw.width && sw.left > st.left && sw.left < st.right ? Math.max(0, sw.left - st.left) : W;
  }
  // resting position before the first throw
  function parkDice(keepFaces) {
    const W = diceRoom(), H = els.stage.clientHeight, ds = els.cubes[0].offsetWidth;
    if (!W) return;
    const gap = Math.max(0.18 * W, ds * 1.15);
    els.cubes.forEach((c, i) => { c.style.transform = 'translate(' + (W * 0.49 + (i - 0.5) * gap - ds / 2) + 'px,' + (H / 2 - ds / 2) + 'px)'; if (!keepFaces) c.cube.style.transform = 'rotateX(-18deg) rotateY(' + (i ? -24 : 22) + 'deg) rotateZ(' + (i ? 8 : -6) + 'deg)'; });
  }

  function syncLabels() {
    const custom = !M.standard, D = DP, PL = U.payLabel;
    layoutTable();
    els.sub.textContent = (R.crapless ? 'Crapless · ' : '') + R.odds + ' odds · ' + (custom ? GS.el.dice.get(R.dieA).name + ' + ' + GS.el.dice.get(R.dieB).name : 'fair dice') + (L.dyn ? ' · table fitted: ' + L.seven + ' is the seven' : '');
    const ring = (n, p) => '<i class="ring">' + n + '<small>' + (p === 2 ? 'double' : p === 3 ? 'triple' : PL(p, ':')) + '</small></i>';
    const mid = D.field.nums.filter(n => n !== L.lo && n !== L.hi);
    S.field.labelEl.innerHTML = '<span class="cr-field-nums">' + (D.field.nums.includes(L.lo) ? ring(L.lo, D.field.low) : '') + ' ' + mid.join(' · ') + (D.field.other !== 1 ? ' <small>' + PL(D.field.other, ':') + '</small>' : '') + ' ' + (D.field.nums.includes(L.hi) ? ring(L.hi, D.field.high) : '') + '</span><span class="cr-field-word">Field</span>';
    S.passOdds.setSub(R.odds);
    L.nums.forEach(n => S['place' + n].setSub(PL(D.place[n], ':')));
    S.any7.setSub(PL(D.props.any7)); S.anyCraps.setSub(PL(D.props.anyCraps));
    L.hard.forEach(n => S['hard' + n].setSub(PL(D.hard[n])));
    ['two', 'twelve', 'three', 'eleven'].forEach(id => S[id].setSub(PL(D.props[id])));
    S.horn.setSub(L.lo + '·' + L.hi + ' ' + PL((D.props.two - 3) / 4, ':') + ' · ' + L.ad + '·' + L.yo + ' ' + PL((D.props.three - 3) / 4, ':'));
    S.ce.setSub(PL((D.props.anyCraps - 1) / 2, ':') + ' · ' + PL((D.props.eleven - 1) / 2, ':'));
    S.big6.setSub('Big · ' + PL(D.big, ':')); S.big8.setSub('Big · ' + PL(D.big, ':'));
    const K = L.points.length;
    if (L.fireOK) S.fire.setSub([K - 2, K - 1, K].map(k => k + ' pts ' + D.fire[k] + ':1').join(' · '));
    ['small', 'tall', 'all'].forEach(id => S[id].setSub(L.atsOK ? D.ats[id] + ':1' : '—'));
    els.diceInfo.innerHTML = custom || L.dyn ? '<span class="tag gold">' + (L.dyn ? 'Fitted table' : 'Custom dice') + '</span> P(' + L.seven + ') ' + fmtPct(M.w(L.seven), 2) + (M.noRoll > 1e-9 ? ' · no-roll ' + fmtPct(M.noRoll, 1) : '') : '';
    els.cubes[1].cube.classList.toggle('alt', R.dieA !== R.dieB);
    els.felt.classList.toggle('crapless', !!R.crapless);
    S.dontPass.el.hidden = S.dpOdds.el.hidden = S.dontCome.el.hidden = !!R.crapless;
    S.fire.el.hidden = !!R.crapless || !L.fireOK;
    ['small', 'tall', 'all'].forEach(id => { S[id].el.hidden = !L.atsOK; });
    L.nums.forEach(n => { els.boxes[n].hidden = !PTS.includes(n); });
    els.modeSel.value = R.crapless ? 'cl' : 'std';
    const cb = els.fitSw && els.fitSw.querySelector('input'); if (cb) cb.checked = !!R.dynamic;
  }
  // after the dice or the fit setting change: a different layout takes every bet down (refunded) and starts a new shooter
  function relayout() {
    const old = L.key;
    applyRules();
    if (L.key === old || !group) return;
    let back = 0;
    group.list().forEach(s => { if (s.amount) { back += s.amount; GS.wallet.credit(s.amount); s.set(0); } });
    group.hist = []; group.last = null; autoBets = null;
    point = null; made = []; atsHit = []; shooterRolls = 0;
    if (back > 0) U.toast('New table layout — ' + fmtMoney(back) + ' in bets returned', 'warn');
  }
  const layoutChanges = (dA, dB, dyn) => model(GS.el.dice.get(dA), GS.el.dice.get(dB), dyn).L.key !== L.key;
  function setDynamic(on) {
    if (rolling || !!R.dynamic === on) { syncLabels(); return; }
    if (group.total() > 0 && layoutChanges(R.dieA, R.dieB, on)) { U.toast('Take your bets down first — the table layout changes', 'warn'); syncLabels(); return; }
    R.dynamic = on; GS.util.store(RKEY, R); relayout(); syncLabels(); refresh();
    if (on && !L.dyn) U.toast(layoutFor(GS.el.dice.get(R.dieA), GS.el.dice.get(R.dieB)) === STD_L ? 'These dice already fit the standard table' : 'These dice cannot make a fitted table — the standard layout stays', 'ok');
    else U.toast(on ? 'Table fitted to the dice: ' + L.seven + ' is the seven' : 'Standard table', 'ok');
  }
  function tableBusy() { return group.list().some(s => s.amount > 0 && !/^(field|any7|anyCraps|two|three|eleven|twelve|horn|ce|hard\d+|big\d|small|tall|all|place\d+)$/.test(s.id)) || point !== null; }
  function setCrapless(on) {
    if (rolling || !!R.crapless === on) { els.modeSel.value = R.crapless ? 'cl' : 'std'; return; }
    if (tableBusy()) { U.toast('Finish the point and take down line/come bets before switching tables', 'warn'); els.modeSel.value = R.crapless ? 'cl' : 'std'; return; }
    // place bets on 2/3/11/12 come down when leaving a crapless table
    if (!on) L.nums.filter(n => L.points.indexOf(n) < 0).forEach(n => { const s = S['place' + n]; if (s && s.amount) { GS.wallet.credit(s.amount); s.set(0); } });
    if (on && S.fire.amount) { GS.wallet.credit(S.fire.amount); S.fire.set(0); }
    R.crapless = on; GS.util.store(RKEY, R); applyRules(); syncLabels(); refresh();
    U.toast(on ? 'Crapless craps: ' + L.nums.filter(n => L.points.indexOf(n) < 0).join(', ') + ' are now points' : 'Standard craps table', 'ok');
  }
  function openRules() {
    const tableBets = group.list().some(s => s.amount > 0);
    const pf = (part, label, rows, evFn, note) => ({ key: 'pay_' + part, type: 'paytable', label, rows, presets: PAY_PRESETS[part], ev: evFn, note });
    // EV of a bet for the dice chosen in the form
    const btFor = (vals, part, pay) => { const m = model(GS.el.dice.get(vals.dieA), GS.el.dice.get(vals.dieB), !!vals.dynamic); const p = Object.assign({}, R.pay, { [part]: pay }); return betTable(m, { crapless: vals.crapless, pay: p }); };
    const fitNote = vals => vals.dynamic && model(GS.el.dice.get(vals.dieA), GS.el.dice.get(vals.dieB), true).L.dyn ? '<br><b class="gold">Fitted table:</b> these are the standard-table pays; on the fitted layout each bet’s pay is derived from them to keep its edge (shown on the felt and in the bet guide).' : '';
    const edges = (vals, part, pay, ids) => { const bt = btFor(vals, part, pay); return ids.filter(([id]) => bt[id]).map(([id, n]) => n + ' ' + U.edgeText(bt[id].ev)).join(' · ') + fitNote(vals); };
    const evOf = id => (pay, vals, part) => { const b = btFor(vals, part, pay)[id]; return b ? b.ev : null; };
    const fields = [
      { type: 'section', label: 'Dice' },
      { key: 'dieA', label: 'Die A', type: 'select', options: GS.el.options('dice'), hint: 'Design dice in the Workshop' },
      { key: 'dieB', label: 'Die B', type: 'select', options: GS.el.options('dice') },
      { key: 'dynamic', label: 'Fit the table to the dice', type: 'check', hint: 'The dice’s most likely total becomes the “seven” (9 with two d8s); craps, naturals, points, field, hardways and props move with it and every pay keeps its standard house edge' },
      { type: 'note', label: 'On the standard table, totals outside 2–12 count as <b>no roll</b>: nothing is decided and the dice are rolled again. Every probability is conditioned on a valid roll, so changing the dice changes the house edge of every bet. A fitted table gives every total of the dice a role instead.' },
      { type: 'section', label: 'Table rules' },
      { key: 'crapless', label: 'Crapless craps', type: 'check', hint: '2, 3, 11, 12 become points; no Don’t bets; Pass edge 5.38%' },
      { key: 'odds', label: 'Maximum odds', type: 'select', options: Object.keys(ODDS_TABLES).map(k => ({ value: k, label: k === '345x' ? '3-4-5×' : k })) },
      { type: 'section', label: 'Pay tables (odds bets always pay true odds)' },
      pf('place', 'Place bets', [{ k: 'p4', label: 'Place 4 or 10' }, { k: 'p5', label: 'Place 5 or 9' }, { k: 'p6', label: 'Place 6 or 8' }, { k: 'p3', label: 'Place 3 or 11 (crapless)' }, { k: 'p2', label: 'Place 2 or 12 (crapless)' }], null,
        (pay, vals) => edges(vals, 'place', pay, [['place4', '4/10'], ['place5', '5/9'], ['place6', '6/8'], ['place3', '3/11'], ['place2', '2/12']])),
      pf('field', 'Field (one roll)', [{ k: 'other', label: '3, 4, 9, 10, 11' }, { k: 'f2', label: '2' }, { k: 'f12', label: '12' }], (pay, vals) => evOf('field')(pay, vals, 'field')),
      pf('hard', 'Hardways', [{ k: 'h4', label: 'Hard 4 or 10' }, { k: 'h6', label: 'Hard 6 or 8' }], null, (pay, vals) => edges(vals, 'hard', pay, [['hard4', 'Hard 4/10'], ['hard6', 'Hard 6/8']])),
      pf('props', 'One-roll propositions', [{ k: 'any7', label: 'Any seven' }, { k: 'anyCraps', label: 'Any craps (2, 3, 12)' }, { k: 'two', label: '2 or 12' }, { k: 'three', label: '3 or 11' }], null,
        (pay, vals) => edges(vals, 'props', pay, [['any7', 'Any 7'], ['anyCraps', 'Any craps'], ['two', '2/12'], ['three', '3/11'], ['horn', 'Horn'], ['ce', 'C&E']]) + '<br>Horn and C &amp; E pay what their parts pay: Horn 2/12 = (pay − 3)/4, 3/11 = (pay − 3)/4; C &amp; E craps = (any craps − 1)/2, 11 = (3/11 pay − 1)/2.'),
      pf('big', 'Big 6 / Big 8', [{ k: 'big', label: 'Big 6 or 8' }], (pay, vals) => evOf('big6')(pay, vals, 'big')),
      pf('fire', 'Fire Bet — distinct points made by the shooter', [{ k: 'f4', label: '4 points' }, { k: 'f5', label: '5 points' }, { k: 'f6', label: 'All 6 points' }], (pay, vals) => evOf('fire')(pay, vals, 'fire')),
      pf('ats', 'All / Tall / Small', [{ k: 'small', label: 'Small (2–6)' }, { k: 'tall', label: 'Tall (8–12)' }, { k: 'all', label: 'All' }], null, (pay, vals) => edges(vals, 'ats', pay, [['small', 'Small'], ['tall', 'Tall'], ['all', 'All']])),
      { type: 'note', label: 'Edges are exact for the dice selected above. With custom dice the payouts stay as you set them, so the bet guide in the odds panel shows exactly how the dice shift every bet.' }];
    const values = Object.assign({}, R);
    Object.keys(R.pay).forEach(k => { values['pay_' + k] = R.pay[k]; });
    U.rulesModal('Craps dice & rules', fields, values, v => {
      if (tableBets && v.odds !== R.odds) return 'Take down your bets before changing the odds limit';
      if (!!v.crapless !== !!R.crapless && tableBusy()) return 'Finish the point and take down line/come bets before switching to ' + (v.crapless ? 'crapless' : 'standard') + ' craps';
      v.dynamic = !!v.dynamic;
      if (tableBets && model(GS.el.dice.get(v.dieA), GS.el.dice.get(v.dieB), v.dynamic).L.key !== L.key) return 'Take your bets down first — these dice / settings change the table layout';
      const pay = {};
      Object.keys(R.pay).forEach(k => { pay[k] = v['pay_' + k] || R.pay[k]; delete v['pay_' + k]; });
      if (!v.crapless) L.nums.filter(n => L.points.indexOf(n) < 0).forEach(n => { const s = S['place' + n]; if (s && s.amount) { GS.wallet.credit(s.amount); s.set(0); } });
      if (v.crapless && S.fire.amount) { GS.wallet.credit(S.fire.amount); S.fire.set(0); }
      Object.assign(R, v, { pay }); GS.util.store(RKEY, R); relayout(); syncLabels(); refresh();
      U.toast('Rules updated', 'ok');
    }, { xwide: true });
  }
  function useElement(kind, id, which) {
    if (kind !== 'dice') return;
    if (which === 'A') R.dieA = id; else if (which === 'B') R.dieB = id; else { R.dieA = id; R.dieB = id; }
    GS.util.store(RKEY, R);
    if (els.felt) { relayout(); syncLabels(); refresh(); } else applyRules();
  }

  function sampleDie(id) {
    const d = GS.el.dice.get(id);
    return d.faces[GS.util.weightedIndex(d.faces.map(f => f.w))].v;
  }

  function maxOdds() {
    let any = false;
    if (point !== null && S.pass.amount > 0) { const want = S.pass.amount * oddsMult(point) - S.passOdds.amount; if (want > 0 && S.passOdds.tryAdd(round2(want), true)) any = true; }
    if (point !== null && S.dontPass.amount > 0) { const want = round2(S.dontPass.amount * layMax(point) - S.dpOdds.amount); if (want > 0 && S.dpOdds.tryAdd(want, true)) any = true; }
    L.nums.forEach(n => {
      if (S['come' + n].amount > 0) { const want = S['come' + n].amount * oddsMult(n) - S['comeOdds' + n].amount; if (want > 0 && S['comeOdds' + n].tryAdd(round2(want), true)) any = true; }
      if (S['dc' + n].amount > 0 && DP.lay[n]) { const want = round2(S['dc' + n].amount * layMax(n) - S['dcOdds' + n].amount); if (want > 0 && S['dcOdds' + n].tryAdd(want, true)) any = true; }
    });
    if (any) GS.sound.play('chip'); else U.toast('No line or come bets to back with odds', 'warn');
    refresh();
  }

  // The throw: both dice fly in from the right, bounce off the back wall and tumble to a stop showing the result
  async function throwDice(d1, d2) {
    const stage = els.stage, full = stage.clientWidth || 600, W = diceRoom() || full, H = stage.clientHeight || 120;
    const ds = els.cubes[0].offsetWidth || 70;
    const gap = Math.max(0.2 * W, ds * 1.2), jit = Math.min(W * 0.08, Math.max(0, gap - ds * 1.05));   // the dice never land overlapping
    const dur = 1150 * GS.util.timeScale;
    const vals = [d1, d2];
    els.cubes.forEach((c, i) => {
      dressCube(c, i ? R.dieB : R.dieA, vals[i]);
      const endX = W * 0.46 + (i - 0.5) * gap + (Math.random() - 0.5) * jit - ds / 2;
      const endY = H / 2 - ds / 2 + (Math.random() - 0.5) * H * 0.25;
      const rz = (Math.random() - 0.5) * 40;
      const finalT = 'translate(' + endX + 'px,' + endY + 'px)';
      const finalR = 'rotateX(0deg) rotateY(0deg) rotateZ(' + rz + 'deg)';
      if (!dur) { c.getAnimations().forEach(a => a.cancel()); c.cube.getAnimations().forEach(a => a.cancel()); c.style.transform = finalT; c.cube.style.transform = finalR; return; }
      const startX = full + ds * (1.2 + i * 0.6), startY = H * (0.15 + 0.3 * i) - ds / 2;
      c.style.transform = finalT; c.cube.style.transform = finalR;
      c.animate([
        { transform: 'translate(' + startX + 'px,' + startY + 'px)', offset: 0 },
        { transform: 'translate(' + (W * 0.02 - ds * 0.2 + i * ds * 0.3) + 'px,' + (H * 0.25 - ds / 2) + 'px)', offset: 0.42 },
        { transform: 'translate(' + (endX - W * 0.1) + 'px,' + (endY - H * 0.18) + 'px)', offset: 0.68 },
        { transform: 'translate(' + (endX - W * 0.02) + 'px,' + (endY + 4) + 'px)', offset: 0.86 },
        { transform: finalT, offset: 1 }], { duration: dur, easing: 'cubic-bezier(.25,.6,.35,1)' });
      const sx = (Math.random() < 0.5 ? -1 : 1), sy = (Math.random() < 0.5 ? -1 : 1);
      c.cube.animate([
        { transform: 'rotateX(' + sx * (900 + Math.random() * 360) + 'deg) rotateY(' + sy * (720 + Math.random() * 360) + 'deg) rotateZ(' + (Math.random() * 360) + 'deg)' },
        { transform: 'rotateX(' + sx * 200 + 'deg) rotateY(' + sy * 160 + 'deg) rotateZ(' + rz + 'deg)', offset: 0.7 },
        { transform: finalR }], { duration: dur, easing: 'cubic-bezier(.2,.65,.3,1)' });
    });
    if (dur) { GS.sound.play('dice'); await sleep(1150); }
  }
  const SAY = { 2: 'Aces', 3: 'Ace-deuce', 4: 'Four', 5: 'Five', 6: 'Six', 7: 'Seven', 8: 'Eight', 9: 'Nine', 10: 'Ten', 11: 'Yo-leven', 12: 'Boxcars' };
  function callFor(res, comeOut, pt) {
    const s = res.s, hw = L.hard.includes(s) ? (res.hard ? 'hard ' : 'easy ') : '';
    const say = n => (!L.dyn && SAY[n]) || String(n), cap = t => t.charAt(0).toUpperCase() + t.slice(1);
    if (res.noRoll) return 'No roll — roll again';
    if (comeOut) {
      if (s === L.seven) return (L.dyn ? s + ' (the seven)' : 'Seven') + ' — front line winner!';
      if (!R.crapless && L.naturals.includes(s)) return (L.dyn ? String(s) : 'Yo-leven') + ' — front line winner!';
      if (!R.crapless && L.craps.includes(s)) return say(s) + ' — craps!' + (L.bar.includes(s) && L.dyn ? ' (Don’t Pass pushes)' : '');
      return 'Point is ' + s + (hw ? ' (' + hw.trim() + ')' : '');
    }
    if (s === pt) return 'Winner! ' + (hw ? cap(hw) : '') + (hw ? say(s).toLowerCase() : say(s)) + ' — point made';
    if (s === L.seven) return (L.dyn ? s + ' out' : 'Seven out') + ' — line away';
    return (hw ? cap(hw) + say(s).toLowerCase() : say(s)) + (DP.field.nums.includes(s) ? ' — field winner' : ' — no field');
  }
  function showLast(res, call) {
    els.lastNum.textContent = res.noRoll ? '×' : res.s;
    els.lastNum.className = 'cr-last-n' + (res.s === L.seven ? ' seven' : '') + (res.hard && L.hard.includes(res.s) ? ' hard' : '');
    els.lastCall.textContent = call;
    els.lastDice.innerHTML = (PIPXY[res.d1] ? dieSVG(res.d1) : '<b>' + res.d1 + '</b>') + '<span>+</span>' + (PIPXY[res.d2] ? dieSVG(res.d2) : '<b>' + res.d2 + '</b>');
    els.last.classList.remove('pop'); void els.last.offsetWidth; els.last.classList.add('pop');
  }

  async function roll() {
    if (rolling) return;
    rolling = true; els.roll.disabled = true;
    const set = rig.next('rolls');
    const faceOk = (id, v) => v !== null && v !== undefined && GS.el.dice.get(id).faces.some(f => f.v === v);
    const d1 = set && faceOk(R.dieA, set[0]) ? set[0] : sampleDie(R.dieA), d2 = set && faceOk(R.dieB, set[1]) ? set[1] : sampleDie(R.dieB);
    await throwDice(d1, d2);
    const comeOut = point === null, pt = point;
    const res = evaluateRoll(d1, d2);
    showLast(res, callFor(res, comeOut, pt));
    applyRoll(res);
    GS.rig.consumeTag('craps');   // a set roll with nothing at stake must not tag a later round
    rolling = false; els.roll.disabled = false;
    refresh();
  }

  function applyRoll(res) {
    if (res.noRoll) {
      history.unshift({ s: res.s, d1: res.d1, d2: res.d2, comeOut: point === null, noRoll: true });
      if (history.length > 60) history.pop();
      els.msg.textContent = res.d1 + ' + ' + res.d2 + ' = ' + res.s + ' — no roll (outside ' + L.lo + '–' + L.hi + '), roll again';
      GS.sound.play('push');
      return;
    }
    let wager = 0, ret = 0, theo = 0;
    const descs = [];
    res.A.forEach(a => {
      const sp = S[a.id];
      if (a.type === 'move') { S[a.to].set(S[a.to].amount + a.amt); sp.set(0); return; }
      wager += a.amt; theo += a.amt * heOf(a.id);
      if (a.type === 'win') { const r = round2(a.amt + a.win); GS.wallet.credit(r); ret += r; sp.showResult(r, a.amt); sp.set(0); descs.push(NAMES[a.id] + ' +' + fmtMoney(a.win)); }
      else if (a.type === 'winStay') { const w = round2(a.win); GS.wallet.credit(w); ret += a.amt + w; sp.showResult(a.amt + w, a.amt); descs.push(NAMES[a.id] + ' +' + fmtMoney(w)); }
      else if (a.type === 'lose') { sp.showResult(0, a.amt); sp.set(0); descs.push(NAMES[a.id] + ' −' + fmtMoney(a.amt)); }
      else if (a.type === 'push') { GS.wallet.credit(a.amt); ret += a.amt; sp.set(0); }
    });
    const s = res.s;
    const msg = callFor(res, point === null, point);
    history.unshift({ s, d1: res.d1, d2: res.d2, comeOut: point === null });
    if (history.length > 60) history.pop();
    point = res.newPoint; made = res.newMade; atsHit = res.newAts;
    if (res.sevenOut) { shooterRolls = 0; made = []; shooterNo++; } else shooterRolls++;
    els.msg.textContent = msg;
    const net = round2(ret - wager);
    if (wager > 0) {
      GS.wallet.recordRound('craps', { wager, returned: ret, theo, desc: 'Roll ' + res.d1 + '+' + res.d2 + ' = ' + s + ': ' + descs.join(', ') });
      if (Math.abs(net) > 0.004) U.banner(els.felt, (net > 0 ? '+' + fmtMoney(net) : '−' + fmtMoney(-net)) + '<small>' + msg + '</small>', net > 0 ? (net >= 15 * Math.max(1, wager) ? 'big' : 'win') : 'lose', 1500);
      GS.sound.play(net > 0 ? 'win' : net < 0 ? 'lose' : 'push');
    }
  }

  function refresh() {
    L.nums.forEach(n => {
      const box = els.boxes[n];
      box.classList.toggle('point', point === n);
      const slot = box.querySelector('.cr-puck-slot');
      clear(slot);
      if (point === n) slot.appendChild(h('div', { class: 'puck on' }, 'ON'));
      const tr = box.querySelector('.cr-travel');
      tr.classList.toggle('show', S['come' + n].amount > 0 || S['dc' + n].amount > 0 || S['comeOdds' + n].amount > 0 || S['dcOdds' + n].amount > 0);
      S['comeOdds' + n].el.hidden = !(S['come' + n].amount > 0 || S['comeOdds' + n].amount > 0);
      S['dcOdds' + n].el.hidden = !(S['dc' + n].amount > 0 || S['dcOdds' + n].amount > 0);
      S['come' + n].el.hidden = !S['come' + n].amount;
      S['dc' + n].el.hidden = !S['dc' + n].amount;
      box.classList.toggle('dead', M.w(n) <= 0);
    });
    els.offPuck.hidden = point !== null;
    S.passOdds.el.classList.toggle('disabled', !(point !== null && S.pass.amount > 0));
    S.dpOdds.el.classList.toggle('disabled', !(point !== null && S.dontPass.amount > 0));
    S.fire.el.classList.toggle('disabled', shooterRolls > 0 && !S.fire.amount);
    ['small', 'tall', 'all'].forEach(id => S[id].el.classList.toggle('disabled', atsHit.length > 0 && !S[id].amount));
    els.status.innerHTML = '<b>' + (point === null ? 'Come-out roll' : 'Point is ' + point) + '</b><br>Shooter #' + shooterNo + ' · roll ' + (shooterRolls + 1) +
      '<br>Points made: ' + (made.length ? made.slice().sort((a, b) => a - b).join(', ') : '—');
    clear(els.history);
    history.slice(0, 16).forEach(r => els.history.appendChild(h('span', { class: 'rh' + (r.s === L.seven ? ' seven' : '') + (r.comeOut ? ' co' : '') + (r.noRoll ? ' nr' : ''), title: r.d1 + ' + ' + r.d2 + (r.noRoll ? ' (no roll)' : '') }, r.s)));
    renderOdds();
  }

  // Autopilot: keep the bets that were on the table when it started (re-placing them whenever they are open) and roll
  async function autoRound() {
    await GS.util.until(() => !rolling, 30000);
    if (!autoBets) autoBets = group.snapshot(); // empty table at start => just roll until stopped
    let need = 0;
    Object.keys(autoBets).forEach(id => {
      const sp = S[id]; if (!sp || !sp.open()) return;
      const want = round2(autoBets[id] - sp.amount);
      if (want > 0) { need += want; sp.tryAdd(want, true); }
    });
    if (need > 0 && GS.wallet.balance < 0.01 && !group.total()) return 'Autopilot stopped — out of funds';
    group.remember();
    await roll();
    return true;
  }

  // =====================================================================
  //  SET DICE — how the queued rolls (🎛 Set dice) change the odds
  // =====================================================================
  // Outcomes of one queued roll: a set face is certain, a die left on "random" rolls with its own face weights
  function setRollPairs(r) {
    const dA = GS.el.dice.get(R.dieA), dB = GS.el.dice.get(R.dieB);
    const has = (d, v) => v !== null && v !== undefined && d.faces.some(f => f.v === v);
    const A = r && has(dA, r[0]) ? { [r[0]]: 1 } : dA.dist, B = r && has(dB, r[1]) ? { [r[1]]: 1 } : dB.dist;
    const out = [];
    for (const a in A) for (const b in B) if (A[a] * B[b] > 0) out.push({ d1: +a, d2: +b, p: A[a] * B[b] });
    return out;
  }
  // null when no roll is set. Otherwise: the queued rolls (as outcome lists, next first), whether they repeat, and
  // the dice model that applies once the queue is used up — the real dice, or for one repeating roll that roll itself.
  function rigView() {
    if (!rig || !rig.armed()) return null;
    const up = rig.upcoming('rolls');
    if (!up.length) return null;
    const rolls = up.map(setRollPairs), repeat = rig.repeats();
    let tailM = M, tailBT = BT;
    if (repeat) {
      // a repeating sequence: its mixture (exact when one roll repeats; used only beyond the look-ahead otherwise)
      const mix = [];
      rolls.forEach(list => list.forEach(o => mix.push({ d1: o.d1, d2: o.d2, p: o.p / rolls.length })));
      tailM = pairModel(mix, false, L);
      tailBT = betTable(tailM, R);
    }
    return { up, rolls, repeat, tailM, tailBT, stationary: repeat && rolls.length === 1 };
  }
  const faceTxt = v => (v === null || v === undefined ? 'random' : String(v));
  function setRollText(r) { return r && r[0] !== null && r[0] !== undefined && r[1] !== null && r[1] !== undefined ? r[0] + ' + ' + r[1] + ' = ' + (r[0] + r[1]) : 'Die A ' + faceTxt(r && r[0]) + ' · Die B ' + faceTxt(r && r[1]); }

  // P(win), P(push) and EV per unit of a bet from a table state, for a dice model (no set rolls involved)
  function betValue(id, st, m, bt) {
    const n = +(id.match(/\d+$/) || [0])[0], pt = st.point;
    const q = x => wp(x, m);
    if (id === 'pass') return pt === null ? { p: bt.pass.p, ev: bt.pass.ev } : { p: q(pt), ev: 2 * q(pt) - 1 };
    if (id === 'dontPass') return pt === null ? { p: bt.dontPass.p, push: barP(m), ev: bt.dontPass.ev } : { p: 1 - q(pt), ev: 1 - 2 * q(pt) };
    if (id === 'passOdds') return pt === null ? { p: 0, push: 1, ev: 0 } : { p: q(pt), ev: bt['odds' + pt].ev };
    if (id === 'dpOdds') return pt === null || !bt['lay' + pt] ? { p: 0, push: 1, ev: 0 } : { p: 1 - q(pt), ev: bt['lay' + pt].ev };
    if (id === 'come') return { p: bt.come.p, ev: bt.come.ev };
    if (id === 'dontCome') return { p: bt.dontCome.p, push: barP(m), ev: bt.dontCome.ev };
    if (/^comeOdds/.test(id)) return { p: q(n), ev: bt['odds' + n].ev };
    if (/^come\d/.test(id)) return { p: q(n), ev: 2 * q(n) - 1 };
    if (/^dcOdds/.test(id)) return { p: 1 - q(n), ev: bt['lay' + n].ev };
    if (/^dc\d/.test(id)) return { p: 1 - q(n), ev: 1 - 2 * q(n) };
    if (id === 'fire') { const d = fireDist(st.made, m); return { p: fireWinP(d, m.L.points.length), ev: fireEV(st.made, m, DP.fire) }; }
    if (ATS[id]) { const p = atsProb(m.L[id], st.atsHit, m); return { p, ev: p * (DP.ats[id] + 1) - 1 }; }
    const b = bt[id];
    return b ? { p: b.p, ev: b.ev } : { p: 0, ev: 0 };
  }

  // Exact value of one bet with set rolls queued: every outcome of each queued roll is followed (a set face is certain,
  // a random die branches over its faces) until the bet is decided; once the queue runs out the dice's own odds apply.
  // bets: the tracked bet plus what it depends on ({ comeOdds6: 10, come6: 5 }). Returns { p: P(win), push, ev per unit }.
  const outlookCache = { key: null, M: null, map: new Map() };
  function setOutlook(id, bets, v) {
    // results are per unit, so they depend on which bets are tracked, not on the amounts: cache per table state
    const ck = rig.signature() + '|' + point + '|' + made.join() + '|' + atsHit.join() + '|' + JSON.stringify(R);
    if (outlookCache.key !== ck || outlookCache.M !== M) { outlookCache.key = ck; outlookCache.M = M; outlookCache.map.clear(); }
    const ids = Object.keys(bets).sort(), bk = id + '|' + ids.join();
    if (outlookCache.map.has(bk)) return outlookCache.map.get(bk);
    // only the Fire Bet cares about the points made and only All/Tall/Small about the numbers hit: leave them out of
    // the memo key otherwise, so the look-ahead stays small
    const useMade = ids.includes('fire'), useAts = ids.some(k => ATS[k]);
    const L = v.rolls.length;
    const depthMax = v.stationary ? 0 : v.repeat ? 48 : L;
    let budget = 40000;   // safety cap on evaluated rolls; beyond it the dice's own odds take over
    const memo = new Map();
    function rec(d, st, cur, bs) {
      if (d >= depthMax || budget <= 0) { const t = betValue(cur, st, v.tailM, v.tailBT); return { w: t.p, push: t.push || 0, ev: t.ev }; }
      const key = d + '|' + st.point + '|' + (useMade ? st.made.join() : '') + '|' + (useAts ? st.atsHit.join() : '') + '|' + cur + '|' + Object.keys(bs).join();
      const hit = memo.get(key);
      if (hit) return hit;
      const amt = k => bs[k] || 0;
      let w = 0, push = 0, ev = 0;
      v.rolls[d % L].forEach(o => {
        budget--;
        const res = evaluateRoll(o.d1, o.d2, { point: st.point, made: st.made, atsHit: st.atsHit, amt });
        let nst = st, ncur = cur, nb = bs, done = null;
        if (!res.noRoll) {
          nb = Object.assign({}, bs);
          res.A.forEach(a => {
            if (a.type === 'move') { nb[a.to] = (nb[a.to] || 0) + a.amt; delete nb[a.id]; if (a.id === cur) ncur = a.to; return; }
            if (a.id === cur) done = a;
            delete nb[a.id];
          });
          nst = { point: res.newPoint, made: res.sevenOut ? [] : res.newMade, atsHit: res.newAts };
        }
        if (done) {
          if (done.type === 'win' || done.type === 'winStay') { w += o.p; ev += o.p * done.win / done.amt; }
          else if (done.type === 'lose') ev -= o.p;
          else push += o.p;
          return;
        }
        const r = rec(d + 1, nst, ncur, nb);
        w += o.p * r.w; push += o.p * r.push; ev += o.p * r.ev;
      });
      const out = { w, push, ev };
      memo.set(key, out);
      return out;
    }
    const r = rec(0, { point, made: made.slice(), atsHit: atsHit.slice() }, id, bets);
    const res = { p: r.w, push: r.push, ev: r.ev };
    outlookCache.map.set(bk, res);
    return res;
  }
  // the bets a bet's resolution depends on (Come odds travel with their Come bet)
  function trackedBets(id) {
    const o = { [id]: S[id] && S[id].amount > 0 ? S[id].amount : 1 };
    const m = id.match(/^(comeOdds|dcOdds)(\d+)$/);
    if (m) { const base = (m[1] === 'comeOdds' ? 'come' : 'dc') + m[2]; o[base] = S[base].amount || 1; }
    return o;
  }

  // =====================================================================
  //  ODDS PANEL
  // =====================================================================
  const fx =(n, d) => M.standard ? frac(Math.round(n * 36), Math.round(d * 36)) : (n / d).toFixed(4);
  function betProb(id) {
    const n = +(id.match(/\d+$/) || [0])[0];
    const B = BT;
    const W7 = M.w(L.seven), S7 = L.seven;
    switch (true) {
      case id === 'pass': return point === null ? { p: B.pass.p, ev: B.pass.ev, f: R.crapless ? 'Crapless: P = P(7) + Σ<sub>p≠7</sub> P(p)·P(p)/(P(p)+P(7)) = ' + B.pass.p.toFixed(5) : 'P = P(7)+P(11) + Σ<sub>p</sub> P(p)·P(p)/(P(p)+P(7)) = ' + B.pass.p.toFixed(5) + (M.standard ? ' = 244/495' : '') } : { p: wp(point), ev: 2 * wp(point) - 1, f: 'P(' + point + ' before 7) = ' + fx(M.w(point), M.w(point) + W7) };
      case id === 'dontPass': return point === null ? { p: B.dontPass.p, push: barP(M), ev: B.dontPass.ev, f: 'P(win) = ' + L.craps.filter(s => L.bar.indexOf(s) < 0).map(s => 'P(' + s + ')').join('+') + ' + Σ<sub>p</sub> P(p)·P(' + S7 + ')/(P(p)+P(' + S7 + ')) = ' + B.dontPass.p.toFixed(5) + '; ' + L.bar.join(', ') + ' push' + (L.bar.length > 1 ? '' : 'es') + ' (' + fmtPct(barP(M), 2) + ')' } : { p: 1 - wp(point), ev: 1 - 2 * wp(point), f: 'P(' + S7 + ' before ' + point + ') = ' + fx(W7, M.w(point) + W7) };
      case id === 'passOdds': return { p: wp(point), ev: BT['odds' + point].ev, f: 'Pays ' + U.payLabel(DP.odds[point], ':') + ' (true odds for fair dice) → EV = ' + fmtEV(BT['odds' + point].ev, 4) };
      case id === 'dpOdds': return { p: 1 - wp(point), ev: BT['lay' + point].ev, f: 'Lay pays ' + DP.lay[point].toFixed(3) + ':1 → EV = ' + fmtEV(BT['lay' + point].ev, 4) };
      case id === 'come': return { p: B.come.p, ev: B.come.ev, f: 'Same as a Pass Line come-out' };
      case id === 'dontCome': return { p: B.dontCome.p, push: barP(M), ev: B.dontCome.ev, f: "Same as Don't Pass come-out" };
      case /^come\d/.test(id): return { p: wp(n), ev: 2 * wp(n) - 1, f: n + ' before 7: ' + fx(M.w(n), M.w(n) + W7) };
      case /^comeOdds/.test(id): return { p: wp(n), ev: BT['odds' + n].ev, f: 'Pays ' + U.payLabel(DP.odds[n], ':') + ' (off on come-out)' };
      case /^dc\d/.test(id): return { p: 1 - wp(n), ev: 1 - 2 * wp(n), f: '7 before ' + n + ': ' + fx(W7, M.w(n) + W7) };
      case /^dcOdds/.test(id): return { p: 1 - wp(n), ev: BT['lay' + n].ev, f: 'Lay odds' };
      case /^place/.test(id): return { p: wp(n), ev: B[id].ev, f: fx(M.w(n), M.w(n) + W7) + ' × ' + DP.place[n].toFixed(3) + ' − ' + fx(W7, M.w(n) + W7) + (point === null ? ' (off this roll)' : '') };
      case id === 'big6' || id === 'big8': { const b = L.big[id === 'big6' ? 0 : 1]; return { p: B[id].p, ev: B[id].ev, f: 'P(' + b + ' before ' + S7 + ') × ' + DP.big + ' − P(' + S7 + ' first)' }; }
      case /^hard/.test(id): return { p: B[id].p, ev: B[id].ev, f: 'P(hard ' + n + ' before easy ' + n + ' or ' + S7 + ') = P(hard)/(P(' + n + ')+P(' + S7 + ')) = ' + B[id].p.toFixed(4) + (point === null ? ' (off this roll)' : '') };
      case B[id] !== undefined && ['field', 'any7', 'anyCraps', 'two', 'twelve', 'three', 'eleven', 'horn', 'ce'].includes(id): return { p: B[id].p, ev: B[id].ev, f: 'One roll: P(win) = ' + B[id].p.toFixed(4) + ' → EV = ' + fmtEV(B[id].ev, 4) };
      case id === 'fire': { const d = fireDist(made), K = L.points.length; return { p: fireWinP(d, K), ev: fireEV(made, M, DP.fire), f: 'Markov chain over sets of points made: ' + [K - 2, K - 1, K].map(k => 'P(' + k + ')=' + fmtPct(d[k], 4)).join(', ') }; }
      case ['small', 'tall', 'all'].includes(id): { const p = atsProb(L[id], atsHit); return { p, ev: p * (DP.ats[id] + 1) - 1, f: 'f(R) = Σ<sub>x∈R</sub> P(x)/(P(' + S7 + ')+ΣP<sub>R</sub>) · f(R∖x); need ' + L[id].filter(x => atsHit.indexOf(x) < 0).join(',') }; }
    }
    return { p: 0, ev: 0, f: '' };
  }

  function renderOdds() {
    if (!odds) return;
    const nodes = [];
    const active = group.list().filter(s => s.amount > 0);
    const V = rigView();   // set rolls queued with 🎛 Set dice (null when every roll is random)
    let rec, detail;
    const lineOddsRoom = point !== null && S.pass.amount > 0 && S.passOdds.amount < S.pass.amount * oddsMult(point) - 1e-9;
    const comeRoom = L.nums.some(n => S['come' + n].amount > 0 && S['comeOdds' + n].amount < S['come' + n].amount * oddsMult(n) - 1e-9);
    const badBets = active.filter(s => heOf(s.id) > 0.05);
    const oddsEdge = point !== null ? heOf('passOdds') : 0;
    if ((lineOddsRoom || comeRoom) && oddsEdge <= 0.0001) { rec = 'Take max odds'; detail = 'Odds bets pay true odds — ' + (M.standard ? '<b>0% house edge</b>' : 'with these dice their edge is ' + GS.util.fmtSignedPct(oddsEdge, 2)) + '. Backing your ' + (lineOddsRoom ? 'Pass Line' : 'Come') + ' bet with odds cuts the combined edge dramatically.'; }
    else if (point === null && !S.pass.amount && !S.dontPass.amount) {
      if (R.crapless) { rec = 'Pass Line + odds'; detail = 'Crapless Pass Line: ' + fmtPct(-BT.pass.ev, 2) + ' edge (no craps can lose it on the come-out, but 11 is no longer a winner). Back it with odds to dilute the edge.'; }
      else {
        const bestLine = BT.pass.ev >= BT.dontPass.ev ? 'Pass Line' : 'Don’t Pass';
        rec = M.standard ? 'Pass or Don’t Pass' : bestLine; detail = 'With these dice: Pass ' + fmtPct(-BT.pass.ev, 2) + ' edge, Don’t Pass ' + fmtPct(-BT.dontPass.ev, 2) + '. ' + (M.standard ? 'The line bets have the lowest edge on the layout and unlock odds bets once a point is set.' : 'Custom dice change which side of the line is better.');
      }
    }
    else if (badBets.length) { rec = 'Watch the props'; detail = 'You have ' + badBets.map(s => NAMES[s.id] + ' (' + fmtPct(heOf(s.id), 1) + ')').join(', ') + ' — high-edge bets. Place 6/8 or odds are far cheaper.'; }
    else { rec = point === null ? 'Roll!' : 'Solid position'; detail = 'Your bets are among the best on the layout.'; }
    const best = Object.entries(V && V.stationary ? V.tailBT : BT).filter(([k]) => !/^(odds|lay)/.test(k) && (!R.crapless || !/^(dontPass|dontCome|fire)$/.test(k)) && (!/^place\d+$/.test(k) || PTS.includes(+k.slice(5)))).sort((a, b) => b[1].ev - a[1].ev)[0];
    if (best && best[1].ev > 0) detail += '<br><b class="pos">' + (V && V.stationary ? 'The repeating set dice' : 'These dice') + ' and pays make ' + (NAMES[best[0]] || best[0]) + ' a +EV bet (' + GS.util.fmtSignedPct(best[1].ev, 2) + ')!</b>';
    if (V) detail += '<br><b class="gold">🎛 Set dice:</b> next roll ' + setRollText(V.up[0]) + (V.up.length > 1 ? ' (+' + (V.up.length - 1) + ' more queued)' : '') + (V.repeat ? ', repeating' : '') + ' — the odds below follow it.';
    nodes.push(U.recommend(rec, detail));

    // the next throw: from the set dice when a roll is queued (🎛 Set dice), otherwise from the dice themselves
    let pWin = 0, pLose = 0, evNext = 0, nextNoRoll = 0;
    const bySum = {}, pNext = {};
    const fa = GS.el.dice.get(R.dieA), fb = GS.el.dice.get(R.dieB);
    const nextOuts = V ? V.rolls[0] : setRollPairs(null);
    const nextValid = V ? 1 : M.pv;   // without set dice a no-roll is simply rolled again, so condition on a valid total
    nextOuts.forEach(o => {
      const pr = o.p / nextValid;
      const s = o.d1 + o.d2;
      if (s < L.lo || s > L.hi) { nextNoRoll += o.p; return; }
      pNext[s] = (pNext[s] || 0) + pr;
      const r = evaluateRoll(o.d1, o.d2);
      const net = netOf(r);
      if (net > 0.004) pWin += pr; else if (net < -0.004) pLose += pr;
      evNext += net * pr;
      (bySum[s] = bySum[s] || []).push([net, pr]);
    });
    const s1 = U.section('Next roll', { badge: (V ? 'set dice · ' : '') + (point === null ? 'come-out' : 'point ' + point) });
    const items = [];
    const pOf = s => pNext[s] || 0;
    const maxW = Math.max(...range(L.lo, L.hi).map(pOf), 1e-9);
    for (let s = L.lo; s <= L.hi; s++) {
      const nets = bySum[s] || [];
      const tw = nets.reduce((x, y) => x + y[1], 0);
      const avg = tw > 0 ? nets.reduce((x, y) => x + y[0] * y[1], 0) / tw : 0;
      const ps = pOf(s);
      items.push({ label: String(s), p: ps, vlabel: active.length ? (ps <= 0 ? '—' : Math.abs(avg) < 0.005 ? '·' : (avg > 0 ? '+' : '−') + '$' + Math.abs(avg).toFixed(0)) : (M.standard ? Math.round(ps * 36) + '/36' : fmtPct(ps, 1)), cls: ps <= 0 ? 'dim' : avg > 0.004 ? 'good' : avg < -0.004 ? 'bad' : point === s || (!active.length && s === L.seven) ? 'hl' : 'dim', title: 'Roll ' + s + ': ' + fmtPct(ps, 2) + (active.length && ps > 0 ? ' · avg net ' + fmtMoney(avg, { sign: true }) : '') });
    }
    s1.body.appendChild(U.columnChart(items, { max: maxW }));
    if (V) {
      const more = V.up.length - 1;
      s1.body.appendChild(U.note('<b class="gold">🎛 Set dice:</b> the next roll is <b>' + setRollText(V.up[0]) + '</b>' +
        (V.repeat ? (V.up.length > 1 ? ', then ' + V.up.slice(1).map(setRollText).join(', ') + ' — the sequence repeats' : ' on every roll (repeating)') : more ? ', then ' + more + ' more set roll' + (more > 1 ? 's' : '') + ' (' + V.up.slice(1, 4).map(setRollText).join(', ') + (more > 3 ? ', …' : '') + ')' : ', then the dice roll at random again') +
        '. A die left on random rolls with its own weights, so these bars and every figure below follow the set dice.'));
      if (nextNoRoll > 1e-9) s1.body.appendChild(U.note('This set roll ends outside ' + L.lo + '–' + L.hi + ' (no roll) ' + fmtPct(nextNoRoll, 2) + ' of the time — it is then used up without deciding anything.'));
    } else if (M.noRoll > 1e-9) s1.body.appendChild(U.note('These dice produce a total outside 2–12 on ' + fmtPct(M.noRoll, 2) + ' of throws — those are no-rolls, so the bars show probabilities among valid rolls.' + (L.dyn ? '' : ' Turn on <b>Fit table to dice</b> to give every total a place on a layout built for these dice.')));
    if (L.dyn) s1.body.appendChild(U.note('<b class="gold">Table fitted to the dice:</b> ' + L.seven + ' is the most likely total of these dice, so it plays the part of the seven. Craps: ' + L.craps.join(', ') + ' (Don’t Pass bar ' + L.bar.join(', ') + ') · naturals: ' + L.naturals.join(', ') + ' · points: ' + L.points.join(', ') + '. Every pay is set so the bet keeps its standard house edge with the unloaded version of the dice.'));
    if (active.length) {
      s1.body.appendChild(U.stackBar([
        { p: pWin, color: 'var(--green)', label: 'Win money', short: 'Win' },
        { p: 1 - pWin - pLose, color: '#52617a', label: 'No change', short: '—' },
        { p: pLose, color: 'var(--red)', label: 'Lose money', short: 'Lose' }]));
      s1.body.appendChild(U.statGrid([
        { label: 'P(win money)', value: fmtPct(pWin, 1), cls: 'pos' },
        { label: 'P(lose money)', value: fmtPct(pLose, 1), cls: 'neg' },
        { label: 'Immediate EV', value: fmtMoney(evNext, { sign: true }), cls: evNext >= 0 ? 'pos' : 'neg' }]));
      s1.body.appendChild(U.note('Green numbers make you money on the next roll, red ones cost you. “Immediate EV” counts only bets decided on this roll.'));
    } else s1.body.appendChild(U.note(V ? 'Each bar is the chance of that total on the set roll.' : M.standard ? 'Each bar is the chance of that total: W(s)/36 where W(s) = 6 − |s − 7| ways.' : 'Each bar is the chance of that total with ' + fa.name + ' + ' + fb.name + ' (convolution of the two face distributions).'));
    nodes.push(s1.el);

    if (active.length) {
      const s2 = U.section('Your bets', { badge: (V ? 'set dice · ' : '') + fmtMoney(group.total()) + ' on table' });
      let totEV = 0;
      const rows = active.map(sp => {
        const b = V ? setOutlook(sp.id, trackedBets(sp.id), V) : betProb(sp.id);
        const ev = b.ev * sp.amount; totEV += ev;
        return [NAMES[sp.id], fmtMoney(sp.amount), fmtPct(b.p, 2), '<span class="' + U.evClass(b.ev) + '">' + fmtMoney(ev, { sign: true }) + '</span>'];
      });
      s2.body.appendChild(U.table(['Bet', 'Amount', 'P(win)', 'EV'], rows));
      s2.body.appendChild(U.note('Total expected value of open bets until decided: <b class="' + U.evClass(totEV) + '">' + fmtMoney(totEV, { sign: true }) + '</b>' +
        (V ? '<br><b class="gold">With the set dice:</b> every outcome of the ' + (V.stationary ? 'repeating set roll' : V.up.length + ' queued roll' + (V.up.length > 1 ? 's' : '')) + ' is followed exactly' + (V.stationary ? '' : V.repeat ? ' (the sequence keeps repeating)' : ', then the dice roll at random') + '.' : '')));
      s2.body.appendChild(U.formula(V ? 'Formulas for your bets (the dice without the set rolls)' : 'Formulas for your bets', active.map(sp => '<b>' + NAMES[sp.id] + '</b>: ' + betProb(sp.id).f)));
      nodes.push(s2.el);
    }

    const KP = L.points.length, fireOn = !R.crapless && L.fireOK;
    const s3 = U.section('Shooter & side bets', { badge: 'Shooter #' + shooterNo + ' · ' + made.length + '/' + KP + ' pts' });
    if (fireOn) {
      const fd = fireDist(made), pf = fireWinP(fd, KP);
      s3.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'Points made (' + made.length + '/' + KP + ') · P(Fire Bet pays)'), h('span', null, fmtPct(pf, 3) + ' · ' + fmtOneIn(pf))));
      if (V) { const fo = setOutlook('fire', { fire: 1 }, V); s3.body.appendChild(h('div', { class: 'kv' }, h('span', null, '… with the set dice'), h('span', { class: 'gold' }, fmtPct(fo.p, 3) + ' · ' + fmtOneIn(fo.p)))); }
      s3.body.appendChild(U.disclosure('Fire Bet distribution (0–' + KP + ' pts)', U.columnChart(range(0, KP).map(k => ({ label: k + ' pts', p: fd[k], cls: k >= KP - 2 ? 'good' : k < made.length ? 'dim' : '' })), { d: 2, cls: 'short' }), { key: 'cr-fire-dist' }));
    }
    s3.body.appendChild(U.note('All/Tall/Small numbers hit since last 7: <b>' + (atsHit.length ? atsHit.slice().sort((a, b) => a - b).join(', ') : 'none') + '</b>' + (V ? ' · bars follow the set dice' : '')));
    if (L.atsOK) ['small', 'tall', 'all'].forEach(id => s3.body.appendChild(U.probBar(id[0].toUpperCase() + id.slice(1) + ' (' + L[id][0] + '–' + L[id][L[id].length - 1] + ') before ' + L.seven, V ? setOutlook(id, { [id]: 1 }, V).p : atsProb(L[id], atsHit), { cls: 'purple', d: 3 })));
    if (fireOn) s3.body.appendChild(U.formula('Fire Bet Markov chain', [
      'Each point cycle establishes point p with prob. P(p)/ΣP(points), which is then made with P(p)/(P(p)+P(7)).',
      'From set S: f(S) = [Σ<sub>p∉S</sub> a<sub>p</sub>·f(S∪{p}) + q·[end with |S|]] / (1 − Σ<sub>p∈S</sub> a<sub>p</sub>)',
      'Fire Bet EV (fresh shooter) = <span class="r">' + fmtEV(fireEV([], M, DP.fire), 4) + '</span>']));
    nodes.push(s3.el);

    // one repeating set roll replaces the dice for good, so the long-run edges are those of the set dice
    const GV = V && V.stationary ? V.tailBT : null;
    const s4 = U.section('Bet guide — house edge', { badge: (R.crapless ? 'crapless · ' : '') + (GV ? 'set dice, repeating' : M.standard ? 'fair dice' : 'these dice'), collapsed: true });
    const pt = point || L.big[0];
    const guide = L.dyn ? [['Odds (on ' + pt + ')', 'odds' + pt]].concat(R.crapless ? [] : [["Don't Pass / Don't Come", 'dontPass']], [['Pass / Come', 'pass']],
      PTS.map(n => ['Place ' + n, 'place' + n]), [['Field', 'field'], ['Big ' + L.big.join(' / '), 'big6']], L.hard.map(n => ['Hard ' + n, 'hard' + n]),
      [['Any craps (' + L.craps.join(', ') + ')', 'anyCraps'], [L.ad + ' (ace-deuce)', 'three'], [L.yo + ' (yo)', 'eleven'], ['C & E', 'ce'], ['Horn', 'horn'], [L.lo + ' (aces)', 'two'], [L.hi + ' (boxcars)', 'twelve'], ['Any ' + L.seven, 'any7']],
      L.atsOK ? [['Small', 'small'], ['Tall', 'tall'], ['All', 'all']] : [], L.fireOK && !R.crapless ? [['Fire Bet', 'fire']] : [])
      : R.crapless
      ? [['Odds (behind line/come, on ' + pt + ')', 'odds' + pt], ['Pass / Come (crapless)', 'pass'], ['Place 6 or 8', 'place6'], ['Field', 'field'], ['Place 5 or 9', 'place5'], ['Place 4 or 10', 'place4'], ['Place 3 or 11', 'place3'], ['Place 2 or 12', 'place2'],
        ['Big 6 / Big 8', 'big6'], ['Hard 6 / 8', 'hard6'], ['Hard 4 / 10', 'hard4'], ['Any Craps', 'anyCraps'], ['3 or 11', 'three'], ['C & E', 'ce'], ['Horn', 'horn'], ['2 or 12', 'two'], ['Any 7', 'any7'], ['Small / Tall', 'small'], ['All', 'all']]
      : [['Odds (behind line/come, on ' + pt + ')', 'odds' + pt], ["Don't Pass / Don't Come", 'dontPass'], ['Pass / Come', 'pass'], ['Place 6 or 8', 'place6'], ['Field', 'field'], ['Place 5 or 9', 'place5'], ['Place 4 or 10', 'place4'],
        ['Big 6 / Big 8', 'big6'], ['Hard 6 / 8', 'hard6'], ['Hard 4 / 10', 'hard4'], ['Any Craps', 'anyCraps'], ['3 or 11', 'three'], ['C & E', 'ce'], ['Horn', 'horn'], ['2 or 12', 'two'], ['Any 7', 'any7'], ['Small / Tall', 'small'], ['All', 'all'], ['Fire Bet', 'fire']];
    const stdBT = GV ? BT : betTable(STD, R);
    const cmpHead = GV ? 'Without set dice' : M.standard ? '' : L.dyn ? 'Standard table' : 'Fair dice';
    s4.body.appendChild(U.table(['Bet', 'House edge', cmpHead], guide.filter(([, k]) => (GV || BT)[k]).map(([n, k]) => {
      const he = -(GV || BT)[k].ev, he0 = stdBT[k] ? -stdBT[k].ev : null;
      return { cls: he <= 1e-9 ? 'hit' : '', cells: [n, '<span class="' + (he < -1e-9 ? 'pos' : he <= 1e-9 ? 'zero' : '') + '">' + GS.util.fmtSignedPct(he, 2) + '</span>', cmpHead ? '<span class="muted-s">' + (he0 === null ? '—' : GS.util.fmtSignedPct(he0, 2)) + '</span>' : ''] };
    })));
    if (L.dyn && !GV) s4.body.appendChild(U.note('The right column is the same bet on a standard table with fair d6 dice — the fitted pays keep each bet close to its standard edge (pays are rounded down to casino steps).'));
    if (GV) s4.body.appendChild(U.note('<b class="gold">🎛 Set dice repeating:</b> every roll is ' + setRollText(V.up[0]) + ', so these are the edges of the set dice. The right column is the dice without the set roll.'));
    else if (V) s4.body.appendChild(U.note('The set rolls are used ' + (V.repeat ? 'in a repeating cycle' : 'once') + '; the long-run edges below are for the dice themselves. “Next roll” and “Your bets” above include the set rolls.'));
    if (L.dyn) s4.body.appendChild(U.formula('Pass Line on the fitted table', [
      'Come-out: win on ' + L.naturals.join(' or ') + ', lose on ' + L.craps.join(', ') + ' (Don’t Pass: ' + L.bar.join(', ') + ' push' + (L.bar.length > 1 ? '' : 'es') + ')' + (R.crapless ? ' (crapless: only ' + L.seven + ' wins, every other total is a point)' : '') + '.',
      'Point p is then won with P(p)/(P(p)+P(' + L.seven + ')).',
      'P(win) = ' + BT.pass.p.toFixed(5) + ' → EV = <span class="r">' + GS.util.fmtSignedPct(BT.pass.ev, 3) + '</span> (standard table: −1.414%)']));
    else s4.body.appendChild(U.formula(R.crapless ? 'Crapless Pass Line derivation' : 'Pass Line derivation', R.crapless ? [
      'Come-out: only 7 wins; 2, 3, 11 and 12 become points instead of craps / naturals.',
      'Point p is then won with P(p)/(P(p)+P(7))' + (M.standard ? ': 1/7 for 2 and 12, 2/8 for 3 and 11, 3/9, 4/10, 5/11.' : '.'),
      'P(win) = P(7) + Σ<sub>p≠7</sub> P(p)·P(p)/(P(p)+P(7)) = ' + BT.pass.p.toFixed(5),
      'EV = P(win) − P(lose) = <span class="r">' + GS.util.fmtSignedPct(BT.pass.ev, 3) + '</span>' + (M.standard ? ' (published: −5.38%)' : '')] : [
      'Come-out: win on 7 or 11, lose on 2, 3, 12.',
      'Point p (4,5,6,8,9,10) is then won with P(p)/(P(p)+P(7))' + (M.standard ? ': 3/9, 4/10, 5/11, 5/11, 4/10, 3/9.' : '.'),
      'P(win) = P(7)+P(11) + Σ<sub>p</sub> P(p)·P(p)/(P(p)+P(7)) = ' + BT.pass.p.toFixed(5) + (M.standard ? ' = 244/495' : ''),
      'EV = P(win) − P(lose) = <span class="r">' + GS.util.fmtSignedPct(BT.pass.ev, 3) + '</span>' + (M.standard ? ' = −7/495' : '')]));
    if (!M.standard) s4.body.appendChild(U.formula('Dice model', [
      'Die A (' + fa.name + '): ' + Object.keys(fa.dist).map(v => v + '→' + fa.dist[v].toFixed(3)).join(', '),
      'Die B (' + fb.name + '): ' + Object.keys(fb.dist).map(v => v + '→' + fb.dist[v].toFixed(3)).join(', '),
      'P(total s) = Σ<sub>a+b=s</sub> P<sub>A</sub>(a)·P<sub>B</sub>(b); totals outside ' + L.lo + '–' + L.hi + ' (' + fmtPct(M.noRoll, 2) + ') are no-rolls and are removed by conditioning: P′(s) = P(s) / P(' + L.lo + ' ≤ total ≤ ' + L.hi + ').',
      'P′(' + L.seven + ') = <span class="r">' + fmtPct(M.w(L.seven), 3) + '</span>' + (L.dyn ? '' : ' (fair dice: 16.667%)')]));
    nodes.push(s4.el);
    odds.set(nodes);
  }

  const RULES_HTML = `
<h4>The flow</h4><p>The first roll of a round is the <b>come-out</b>. 7 or 11 wins the Pass Line, 2/3/12 (“craps”) loses. Any other number (4, 5, 6, 8, 9, 10) becomes the <b>point</b> — the ON puck marks it. The shooter keeps rolling: the point wins for Pass, a 7 (“seven-out”) loses and passes the dice.</p>
<h4>Crapless craps</h4><p>Switch the table to <b>Crapless</b> (header menu or ⚙ Dice & rules): 2, 3, 11 and 12 become points too, so the Pass Line can never lose on the come-out — but 11 is no longer a winner and the long-shot points are hard to make, raising the Pass Line edge to 5.38%. Place bets on 2 and 12 pay 11:2, on 3 and 11 pay 11:4; odds on them pay true odds 6:1 and 3:1. There are no Don’t bets or Fire Bet at a crapless table.</p>
<h4>Line & come bets</h4><ul><li><b>Pass / Don’t Pass</b>: made on the come-out. Don’t Pass is the reverse (2/3 win, 12 pushes, 7/11 lose; then 7 before the point wins).</li>
<li><b>Come / Don’t Come</b>: identical to Pass / Don’t Pass but made after a point; the next roll acts as its own come-out and the bet travels to its number.</li>
<li><b>Odds</b>: back line/come bets with up to the table’s maximum (3-4-5× by default). Pays true odds 2:1, 3:2, 6:5 — zero house edge with fair dice. Lay odds behind Don’t bets win up to the same multiple. Come odds are off on the come-out.</li></ul>
<h4>Other bets (default pays)</h4><table><tr><th>Bet</th><th>Wins</th><th>Pays</th></tr>
<tr><td>Place 4/10 · 5/9 · 6/8</td><td>number before 7 (off on come-out)</td><td>9:5 · 7:5 · 7:6</td></tr>
<tr><td>Place 2/12 · 3/11 (crapless)</td><td>number before 7</td><td>11:2 · 11:4</td></tr>
<tr><td>Field</td><td>2,3,4,9,10,11,12 (one roll)</td><td>1:1, 2 pays 2:1, 12 pays 3:1</td></tr>
<tr><td>Big 6 / Big 8</td><td>6 (or 8) before 7</td><td>1:1</td></tr>
<tr><td>Hard 4/10 · 6/8</td><td>the hard way before easy or 7 (off on come-out)</td><td>7:1 · 9:1</td></tr>
<tr><td>Any 7 · Any Craps · 2 · 12 · 3 · 11</td><td>next roll</td><td>4:1 · 7:1 · 30:1 · 30:1 · 15:1 · 15:1</td></tr>
<tr><td>Horn</td><td>2, 3, 11 or 12 (bet split four ways)</td><td>27:4 on 2/12, 3:1 on 3/11</td></tr><tr><td>C &amp; E</td><td>craps or 11</td><td>3:1 / 7:1</td></tr>
<tr><td>Fire Bet</td><td>shooter makes 4 / 5 / 6 different points</td><td>24:1 / 249:1 / 999:1</td></tr>
<tr><td>Small · Tall · All</td><td>roll every number 2–6 · 8–12 · all of them before a 7</td><td>34:1 · 34:1 · 175:1</td></tr></table>
<p>Every pay table can be changed under <b>⚙ Dice & rules</b>; the edge of each bet updates as you type.</p>
<h4>Custom dice</h4><p>Under <b>⚙ Dice & rules</b> you can roll any two dice from the Workshop — loaded dice, Sicherman dice, d4/d8 or your own designs. The odds panel shows exactly how the dice change every bet’s house edge. On the standard table, totals outside 2–12 are “no roll”.</p>
<h4>Fit table to dice</h4><p>Turn on <b>Fit table to dice</b> (header switch or ⚙ Dice & rules) and the layout is redrawn for the dice: the most likely total of the dice becomes the “seven” (with two d8s, <b>9 is the new 7</b>), the two lowest totals and the highest are craps, the second highest is the “eleven”, and every other total is a point with its own place, come and odds box. Field, hardways, hop bets, Horn, C &amp; E, Big, Fire Bet and All/Tall/Small move with it, and every pay is recalculated so the bet keeps its standard house edge (odds still pay true odds). The table is fitted to the unloaded version of the dice, so loaded dice still shift the odds. Changing the layout returns any bets on the table.</p>
<p>Click (tap) to add chips; right-click — or press and hold on a phone — to take a bet down. Space rolls the dice. <b>▶ Autopilot</b> keeps the bets you have on the layout (re-placing line bets on each come-out) and rolls continuously.</p>`;

  GS.games = GS.games || {};
  GS.games.craps = { id: 'craps', name: 'Craps', build, useElement, setDynamic: on => setDynamic(!!on), get layout() { return L; }, onTable: () => (group ? group.total() : 0) };
})();
