/* Blackjack — shoe game with a composition-dependent EV engine, exact house-edge calculator for any rules/deck,
   computed strategy charts, Hi-Lo count, live side-bet odds and step-by-step dealing */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtEV, fmtOneIn, nCr, sleep, round2 } = GS.util;
  const C = GS.cards;
  const U = GS.ui;

  // =====================================================================
  //  ENGINE (pure functions)
  // =====================================================================
  // comp: index 1..10 -> count of unseen cards with that blackjack value (1 = ace, 10 = ten-value)
  function compFromCounts(cnt) {
    const comp = new Array(11).fill(0);
    for (let c = 0; c < cnt.length; c++) if (cnt[c]) comp[C.bjVal(c)] += cnt[c];
    return comp;
  }
  function compTotal(comp) { let n = 0; for (let v = 1; v <= 10; v++) n += comp[v]; return n; }

  // Exact dealer final-total distribution, drawing WITHOUT replacement from comp.
  // Returns [P17, P18, P19, P20, P21, Pbust, Pblackjack]
  // peeked: dealer checked the hole card and has no blackjack (conditions the hole card)
  function dealerDist(up, compIn, h17, peeked) {
    const c = compIn.slice();
    let n = compTotal(c);
    const out = [0, 0, 0, 0, 0, 0, 0];
    function rec(hard, ace, ncards, p) {
      if (hard > 21) { out[5] += p; return; }
      const soft = ace && hard + 10 <= 21;
      const tot = soft ? hard + 10 : hard;
      if (ncards === 2 && tot === 21) { out[6] += p; return; }
      if (tot >= 17 && !(h17 && soft && tot === 17)) { out[tot - 17] += p; return; }
      let excl = -1, denom = n;
      if (ncards === 1 && peeked) { if (up === 1) excl = 10; else if (up === 10) excl = 1; }
      if (excl > 0) denom -= c[excl];
      if (denom <= 0) { out[tot >= 17 ? tot - 17 : 0] += p; return; }
      for (let v = 1; v <= 10; v++) {
        if (v === excl || c[v] <= 0) continue;
        const q = c[v] / denom;
        c[v]--; n--;
        rec(hard + v, ace || v === 1, ncards + 1, p * q);
        c[v]++; n++;
      }
    }
    rec(up, up === 1, 1, 1);
    return out;
  }
  // Distribution continuing from a dealer hand already holding several cards (no peek conditioning)
  function dealerFrom(hard0, ace0, compIn, h17) {
    const c = compIn.slice(); let n = compTotal(c);
    const out = [0, 0, 0, 0, 0, 0, 0];
    (function rec(hard, ace, p) {
      if (hard > 21) { out[5] += p; return; }
      const soft = ace && hard + 10 <= 21; const tot = soft ? hard + 10 : hard;
      if (tot >= 17 && !(h17 && soft && tot === 17)) { out[tot - 17] += p; return; }
      if (n <= 0) { out[0] += p; return; }
      for (let v = 1; v <= 10; v++) { if (!c[v]) continue; const q = c[v] / n; c[v]--; n--; rec(hard + v, ace || v === 1, p * q); c[v]++; n++; }
    })(hard0, ace0, 1);
    return out;
  }

  function standEVfromDist(total, D) {
    if (total > 21) return -1;
    let ev = D[5] - D[6]; // dealer bust wins; an unpeeked dealer natural beats every non-natural hand
    for (let t = 17; t <= 21; t++) {
      const p = D[t - 17];
      if (total > t) ev += p; else if (total < t) ev -= p;
    }
    return ev;
  }

  // Player decision evaluator. Card probabilities are fixed at the current composition (standard CA approximation)
  // except that a peeked hole card is accounted for exactly: P(next = v) = (n_v − P(hole = v)) / (N − 1).
  // o: { hole: value excluded from the hole card (10 when the dealer shows an ace and peeked, 1 when a ten), das, dbl(hard, soft) -> allowed, hsa }
  function makeEval(comp, D, o) {
    o = o || {};
    const N = compTotal(comp);
    const q = new Array(11).fill(0);
    if (o.hole && N > 1) {
      const denomH = N - comp[o.hole];
      for (let v = 1; v <= 10; v++) {
        const ph = (v === o.hole || denomH <= 0) ? 0 : comp[v] / denomH;
        q[v] = Math.max(0, (comp[v] - ph) / (N - 1));
      }
    } else for (let v = 1; v <= 10; v++) q[v] = N ? comp[v] / N : 0;
    const tot = (hd, a) => (a && hd + 10 <= 21 ? hd + 10 : hd);
    const canDbl = (hd, a) => o.dbl ? o.dbl(hd, a && hd + 10 <= 21) : true;
    const memo = new Map();
    function stand(hd, a) { return standEVfromDist(tot(hd, a), D); }
    function best(hd, a) {
      if (hd > 21) return -1;
      const s = stand(hd, a);
      if (tot(hd, a) === 21) return s;
      return Math.max(s, hit(hd, a));
    }
    function hit(hd, a) {
      const key = hd * 2 + (a ? 1 : 0);
      if (memo.has(key)) return memo.get(key);
      let ev = 0;
      for (let v = 1; v <= 10; v++) if (q[v] > 0) ev += q[v] * best(hd + v, a || v === 1);
      memo.set(key, ev);
      return ev;
    }
    function dbl(hd, a) {
      let ev = 0;
      for (let v = 1; v <= 10; v++) {
        if (q[v] <= 0) continue;
        const nh = hd + v, na = a || v === 1;
        ev += q[v] * (nh > 21 ? -1 : standEVfromDist(tot(nh, na), D));
      }
      return 2 * ev;
    }
    // Split EV: each hand starts with v and one new card, then is played optimally (resplits not modelled)
    function split(v) {
      let e = 0;
      for (let c = 1; c <= 10; c++) {
        if (q[c] <= 0) continue;
        const hd = v + c, a = v === 1 || c === 1;
        if (v === 1 && !o.hsa) { e += q[c] * stand(hd, a); continue; }
        let b = Math.max(stand(hd, a), hit(hd, a));
        if (o.das && canDbl(hd, a)) b = Math.max(b, dbl(hd, a));
        e += q[c] * b;
      }
      return 2 * e;
    }
    return { q, N, stand, hit, dbl, split, best, tot, canDbl };
  }

  function handInfo(cards) {
    let hard = 0, ace = false;
    for (const c of cards) { const v = C.bjVal(c); hard += v; if (v === 1) ace = true; }
    const soft = ace && hard + 10 <= 21;
    return { hard, ace, soft, total: soft ? hard + 10 : hard, bust: hard > 21 };
  }

  function canDoubleTotal(R, hard, soft) {
    if (R.dbl === '9-11') return !soft && hard >= 9 && hard <= 11;
    if (R.dbl === '10-11') return !soft && hard >= 10 && hard <= 11;
    return true;
  }

  // Published basic strategy for 4–8 decks (kept as a cross-check of the computed strategy)
  function basicStrategy(cards, up, o) {
    const u = up === 1 ? 11 : up;
    const inf = handInfo(cards);
    const D = x => (o.canDouble ? 'D' : x);
    if (o.canSplit && cards.length === 2 && C.bjVal(cards[0]) === C.bjVal(cards[1])) {
      const v = C.bjVal(cards[0]);
      let P = false;
      switch (v) {
        case 1: P = true; break;
        case 10: P = false; break;
        case 9: P = u <= 9 && u !== 7; break;
        case 8: P = true; break;
        case 7: P = u <= 7; break;
        case 6: P = o.das ? u <= 6 : u >= 3 && u <= 6; break;
        case 5: P = false; break;
        case 4: P = o.das && (u === 5 || u === 6); break;
        case 3: case 2: P = o.das ? u <= 7 : u >= 4 && u <= 7; break;
      }
      if (P) return 'P';
    }
    if (o.canSurrender && !inf.soft) {
      if (inf.hard === 16 && u >= 9) return 'R';
      if (inf.hard === 15 && (u === 10 || (o.h17 && u === 11))) return 'R';
      if (inf.hard === 17 && o.h17 && u === 11) return 'R';
    }
    if (inf.soft) {
      const t = inf.total;
      if (t >= 20) return 'S';
      if (t === 19) return o.h17 && u === 6 ? D('S') : 'S';
      if (t === 18) {
        if (u >= 2 && u <= 6) return (o.h17 || u >= 3) ? D('S') : 'S';
        if (u === 7 || u === 8) return 'S';
        return 'H';
      }
      if (t === 17) return u >= 3 && u <= 6 ? D('H') : 'H';
      if (t === 15 || t === 16) return u >= 4 && u <= 6 ? D('H') : 'H';
      if (t === 13 || t === 14) return u >= 5 && u <= 6 ? D('H') : 'H';
      return 'H';
    }
    const hd = inf.hard;
    if (hd >= 17) return 'S';
    if (hd >= 13) return u <= 6 ? 'S' : 'H';
    if (hd === 12) return u >= 4 && u <= 6 ? 'S' : 'H';
    if (hd === 11) return (u <= 10 || o.h17) ? D('H') : 'H';
    if (hd === 10) return u <= 9 ? D('H') : 'H';
    if (hd === 9) return u >= 3 && u <= 6 ? D('H') : 'H';
    return 'H';
  }
  const ACTION_NAME = { H: 'Hit', S: 'Stand', D: 'Double', P: 'Split', R: 'Surrender' };

  // ---------- Side bets (exact from the unseen composition by card id) ----------
  function presentIds(cnt) { const ids = []; for (let i = 0; i < cnt.length; i++) if (cnt[i] > 0) ids.push(i); return ids; }

  function perfectPairs(cnt, pay) {
    pay = pay || PP_TABLES['25-12-6'];
    let N = 0; for (let i = 0; i < cnt.length; i++) N += cnt[i];
    const tot = nCr(N, 2);
    let perfect = 0, colored = 0, mixed = 0;
    for (let r = 0; r < 13; r++) {
      for (let s = 0; s < 8; s++) {
        const a = cnt[C.make(r, s)] || 0; if (!a) continue;
        perfect += nCr(a, 2);
        for (let t = s + 1; t < 8; t++) {
          const b = cnt[C.make(r, t)] || 0; if (!b) continue;
          if (C.SUIT_COLOR[s] === C.SUIT_COLOR[t]) colored += a * b; else mixed += a * b;
        }
      }
    }
    const p = { perfect: perfect / tot, colored: colored / tot, mixed: mixed / tot };
    const pAny = p.perfect + p.colored + p.mixed;
    const ev = p.perfect * pay.perfect + p.colored * pay.colored + p.mixed * pay.mixed - (1 - pAny);
    return { p, pAny, ev, N, pay };
  }

  function classify213(a, b, c, st3) {
    const ra = a >> 3, rb = b >> 3, rc = c >> 3;
    const flush = (a & 7) === (b & 7) && (b & 7) === (c & 7);
    if (ra === rb && rb === rc) return flush ? 'suitedTrips' : 'trips';
    const straight = ra !== rb && rb !== rc && ra !== rc && st3[(1 << ra) | (1 << rb) | (1 << rc)] >= 0;
    if (straight && flush) return 'straightFlush';
    if (straight) return 'straight';
    if (flush) return 'flush';
    return null;
  }
  function twentyOnePlus3(cnt, pay, rankMask) {
    pay = pay || T213_TABLES['100-40-30-10-5'];
    const st3 = GS.eval.straightTable(rankMask || 0x1FFF, 3);
    const ids = presentIds(cnt);
    let N = 0; ids.forEach(i => { N += cnt[i]; });
    const tot = nCr(N, 3);
    const w = { suitedTrips: 0, straightFlush: 0, trips: 0, straight: 0, flush: 0 };
    for (let x = 0; x < ids.length; x++) {
      const i = ids[x], ni = cnt[i];
      for (let y = x; y < ids.length; y++) {
        const j = ids[y], nj = cnt[j];
        for (let z = y; z < ids.length; z++) {
          const k = ids[z], nk = cnt[k];
          let wt;
          if (x === y && y === z) wt = nCr(ni, 3);
          else if (x === y) wt = nCr(ni, 2) * nk;
          else if (y === z) wt = ni * nCr(nj, 2);
          else wt = ni * nj * nk;
          if (!wt) continue;
          const cl = classify213(i, j, k, st3);
          if (cl) w[cl] += wt;
        }
      }
    }
    const p = {}; let pAny = 0, ev = 0;
    for (const k in w) { p[k] = w[k] / tot; pAny += p[k]; ev += p[k] * pay[k]; }
    ev -= (1 - pAny);
    return { p, pAny, ev, N, pay };
  }

  const QH = C.make(10, 1);
  function llVal(c) { const r = c >> 3; return r === 12 ? 11 : r >= 8 ? 10 : r + 2; }
  function classifyLL(a, b) {
    if (llVal(a) + llVal(b) !== 20) return null;
    if (a === QH && b === QH) return 'qhPair';
    if (a === b) return 'matched';
    if ((a & 7) === (b & 7)) return 'suited';
    return 'any';
  }
  function luckyLadies(cnt, pay) {
    pay = pay || LL_TABLES['1000-200-25-10-4'];
    const ids = presentIds(cnt);
    let N = 0, nA = 0, nT = 0;
    ids.forEach(i => { N += cnt[i]; const r = i >> 3; if (r === 12) nA += cnt[i]; else if (r >= 8) nT += cnt[i]; });
    const tot = nCr(N, 2);
    const w = { qhPair: 0, matched: 0, suited: 0, any: 0 };
    for (let x = 0; x < ids.length; x++) for (let y = x; y < ids.length; y++) {
      const i = ids[x], j = ids[y];
      const wt = x === y ? nCr(cnt[i], 2) : cnt[i] * cnt[j];
      if (!wt) continue;
      const cl = classifyLL(i, j);
      if (cl) w[cl] += wt;
    }
    const pQH = w.qhPair / tot;
    // dealer blackjack after two Q♥ (ten-values) removed: 2 · nA · (nT − 2) / ((N − 2)(N − 3))
    const pDBJ = N > 3 ? 2 * nA * Math.max(0, nT - 2) / ((N - 2) * (N - 3)) : 0;
    const p = { qhDealerBJ: pQH * pDBJ, qhPair: pQH * (1 - pDBJ), matched: w.matched / tot, suited: w.suited / tot, any: w.any / tot };
    let pAny = 0, ev = 0;
    for (const k in p) { pAny += p[k]; ev += p[k] * pay[k]; }
    ev -= (1 - pAny);
    return { p, pAny, ev, N, pDBJ, pay };
  }

  // Buster Blackjack: pays when the dealer busts, by the number of cards in the busted hand.
  // Exact over every dealer draw sequence from the unseen cards (the dealer's cards are exchangeable with the
  // player's, so this is the distribution off the top; the player's own hits are not modelled). A dealer natural loses.
  const BUSTER_KEYS = ['c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
  // init (optional): values of dealer cards already known (set with 🎛 Set cards and taken out of comp)
  function busterDist(comp, h17, init) {
    const c = comp.slice(); let n = compTotal(c);
    const out = new Array(9).fill(0);
    const iv = init || [];
    (function rec(hard, ace, k, p) {
      if (hard > 21) { out[Math.min(k, 8)] += p; return; }
      const soft = ace && hard + 10 <= 21; const tot = soft ? hard + 10 : hard;
      if (k === 2 && tot === 21) return;
      if (k >= 2 && tot >= 17 && !(h17 && soft && tot === 17)) return;
      if (n <= 0) return;
      for (let v = 1; v <= 10; v++) { if (!c[v]) continue; const q = c[v] / n; c[v]--; n--; rec(hard + v, ace || v === 1, k + 1, p * q); c[v]++; n++; }
    })(iv.reduce((a, v) => a + v, 0), iv.indexOf(1) >= 0, iv.length, 1);
    return out;
  }
  function buster(cnt, pay, h17) {
    pay = pay || BUSTER_PRESETS[0].pays;
    const d = busterDist(compFromCounts(cnt), h17);
    const p = {}; let pAny = 0, ev = 0;
    BUSTER_KEYS.forEach((k, i) => { p[k] = d[i + 3]; pAny += p[k]; ev += p[k] * pay[k]; });
    return { p, pAny, ev: ev - (1 - pAny), pay };
  }
  // Royal Match: first two cards suited; K-Q suited is a Royal Match
  function royalMatch(cnt, pay) {
    pay = pay || RM_PRESETS[0].pays;
    let N = 0; for (let i = 0; i < cnt.length; i++) N += cnt[i];
    const tot = nCr(N, 2);
    let suited = 0, royal = 0;
    for (let s = 0; s < 8; s++) {
      let ns = 0; for (let r = 0; r < 13; r++) ns += cnt[C.make(r, s)] || 0;
      suited += nCr(ns, 2);
      royal += (cnt[C.make(11, s)] || 0) * (cnt[C.make(10, s)] || 0);
    }
    const p = { royal: tot ? royal / tot : 0, suited: tot ? (suited - royal) / tot : 0 };
    const pAny = p.royal + p.suited;
    return { p, pAny, ev: p.royal * pay.royal + p.suited * pay.suited - (1 - pAny), pay, N };
  }
  // Over / Under 13: total of the first two cards (aces count 1); exactly 13 loses both
  function overUnder(cnt, pay) {
    pay = pay || OU_PRESETS[0].pays;
    const comp = compFromCounts(cnt), N = compTotal(comp), tot = nCr(N, 2);
    let over = 0, under = 0, thirteen = 0;
    for (let v = 1; v <= 10; v++) for (let w = v; w <= 10; w++) {
      const ways = v === w ? nCr(comp[v], 2) : comp[v] * comp[w];
      if (!ways) continue;
      if (v + w > 13) over += ways; else if (v + w < 13) under += ways; else thirteen += ways;
    }
    const pO = tot ? over / tot : 0, pU = tot ? under / tot : 0;
    return { pOver: pO, pUnder: pU, p13: tot ? thirteen / tot : 0, evOver: pO * pay.over - (1 - pO), evUnder: pU * pay.under - (1 - pU), pay };
  }

  // Lucky Lucky: your two cards + the dealer's up card (an ace counts 1 or 11, whichever is better)
  function classifyLucky(a, b, u) {
    const r = [a >> 3, b >> 3, u >> 3].sort((x, y) => x - y), suited = (a & 7) === (b & 7) && (b & 7) === (u & 7);
    if (r[0] === 5 && r[2] === 5) return suited ? 's777' : 'n777';
    if (r[0] === 4 && r[1] === 5 && r[2] === 6) return suited ? 's678' : 'n678';
    let t = C.bjVal(a) + C.bjVal(b) + C.bjVal(u);
    if ((C.bjVal(a) === 1 || C.bjVal(b) === 1 || C.bjVal(u) === 1) && t + 10 <= 21) t += 10;
    return t === 21 ? (suited ? 's21' : 'n21') : t === 20 ? 't20' : t === 19 ? 't19' : null;
  }
  function luckyLucky(cnt, pay) {
    pay = pay || LUCKY_PRESETS[0].pays;
    const ids = presentIds(cnt);
    let N = 0; ids.forEach(i => { N += cnt[i]; });
    const tot = nCr(N, 3), w = {};
    LUCKY_KEYS.forEach(k => { w[k] = 0; });
    for (let x = 0; x < ids.length; x++) for (let y = x; y < ids.length; y++) for (let z = y; z < ids.length; z++) {
      const i = ids[x], j = ids[y], k = ids[z], ni = cnt[i], nj = cnt[j], nk = cnt[k];
      const wt = x === y && y === z ? nCr(ni, 3) : x === y ? nCr(ni, 2) * nk : y === z ? ni * nCr(nj, 2) : ni * nj * nk;
      if (!wt) continue;
      const cl = classifyLucky(i, j, k);
      if (cl) w[cl] += wt;
    }
    const p = {}; let pAny = 0, ev = 0;
    LUCKY_KEYS.forEach(k => { p[k] = w[k] / tot; pAny += p[k]; ev += p[k] * pay[k]; });
    return { p, pAny, ev: ev - (1 - pAny), N, pay };
  }
  // Match the Dealer: each of your first two cards that matches the dealer's up card in rank pays — more when the suit
  // matches too (identical cards, multi-deck shoes). Outcomes by (suited matches, unsuited matches).
  const MATCH_OUT = { S1: [1, 0], U1: [0, 1], S2: [2, 0], SU: [1, 1], U2: [0, 2] };
  function matchDealer(cnt, pay) {
    pay = pay || MATCH_PRESETS[0].pays;
    let N = 0; const nr = new Array(13).fill(0);
    for (let i = 0; i < cnt.length; i++) { N += cnt[i]; nr[i >> 3] += cnt[i]; }
    const p = { S1: 0, U1: 0, S2: 0, SU: 0, U2: 0 };
    const T = nCr(N - 1, 2);
    if (N >= 3) for (let u = 0; u < cnt.length; u++) {
      if (!cnt[u]) continue;
      const wu = cnt[u] / N, S = cnt[u] - 1, Un = nr[u >> 3] - cnt[u], O = N - 1 - S - Un;
      Object.keys(MATCH_OUT).forEach(k => { const [i, j] = MATCH_OUT[k]; p[k] += wu * nCr(S, i) * nCr(Un, j) * nCr(O, 2 - i - j) / T; });
    }
    return matchFin(p, pay, N);
  }
  function matchFin(p, pay, N) {
    let pAny = 0, ret = 0;
    Object.keys(MATCH_OUT).forEach(k => { const [i, j] = MATCH_OUT[k]; pAny += p[k]; ret += p[k] * (i * pay.suited + j * pay.unsuited); });
    return { p, pAny, ev: ret - (1 - pAny), ret, N, pay, pSuited: p.S1 + p.S2 + p.SU, pUnsuited: p.U1 + p.U2 + p.SU };
  }
  // King's Bounty: first two cards total 20 — the top awards need identical kings (K♠K♠ most of all, with a dealer blackjack)
  const KS = C.make(11, 0);
  function classifyKB(a, b) {
    if (llVal(a) + llVal(b) !== 20) return null;
    if (a === b) return a === KS ? 'ksPair' : (a >> 3) === 11 ? 'kPair' : 'qjtPair';
    return (a & 7) === (b & 7) ? 'suited' : 'any';
  }
  function kingsBounty(cnt, pay) {
    pay = pay || KB_PRESETS[0].pays;
    const ids = presentIds(cnt);
    let N = 0, nA = 0, nT = 0;
    ids.forEach(i => { N += cnt[i]; const r = i >> 3; if (r === 12) nA += cnt[i]; else if (r >= 8) nT += cnt[i]; });
    const tot = nCr(N, 2), w = { ksPair: 0, kPair: 0, qjtPair: 0, suited: 0, any: 0 };
    for (let x = 0; x < ids.length; x++) for (let y = x; y < ids.length; y++) {
      const i = ids[x], j = ids[y], wt = x === y ? nCr(cnt[i], 2) : cnt[i] * cnt[j];
      const cl = wt && classifyKB(i, j);
      if (cl) w[cl] += wt;
    }
    const pKS = w.ksPair / tot, pDBJ = N > 3 ? 2 * nA * Math.max(0, nT - 2) / ((N - 2) * (N - 3)) : 0;
    const p = { ksDealerBJ: pKS * pDBJ, ksPair: pKS * (1 - pDBJ), kPair: w.kPair / tot, qjtPair: w.qjtPair / tot, suited: w.suited / tot, any: w.any / tot };
    let pAny = 0, ev = 0;
    for (const k in p) { pAny += p[k]; ev += p[k] * pay[k]; }
    return { p, pAny, ev: ev - (1 - pAny), N, pDBJ, pay };
  }

  // Every side bet when some opening cards are set (🎛 Set cards). pool: the unseen cards by id with the set ones
  // taken out; fx: { p1, p2, d1, d2 } card ids (undefined = random). Your two cards and the up card are enumerated
  // card by card without replacement; the hole card matters only for Lucky Ladies' dealer blackjack and Buster.
  function sideOddsSet(pool, fx, dk, rules) {
    const c = Array.from(pool);
    let N = 0; for (let i = 0; i < c.length; i++) N += c[i];
    const st3 = GS.eval.straightTable(dk.rankMask || 0x1FFF, 3);
    const pp = { perfect: 0, colored: 0, mixed: 0 }, rm = { royal: 0, suited: 0 }, ou = { over: 0, under: 0, t13: 0 };
    const ll = { qhDealerBJ: 0, qhPair: 0, matched: 0, suited: 0, any: 0 }, t3 = { suitedTrips: 0, straightFlush: 0, trips: 0, straight: 0, flush: 0 };
    const lk = {}; LUCKY_KEYS.forEach(k => { lk[k] = 0; });
    const md = { S1: 0, U1: 0, S2: 0, SU: 0, U2: 0 }, kb = { ksDealerBJ: 0, ksPair: 0, kPair: 0, qjtPair: 0, suited: 0, any: 0 };
    const order = ['p1', 'p2', 'd1'], cards = {};
    // P(dealer blackjack | up card u) with the hole card set or drawn from what is left
    function holeBJ(u) {
      const uv = C.bjVal(u);
      if (uv !== 1 && uv !== 10) return 0;
      if (fx.d2 !== undefined) return C.bjVal(fx.d2) === (uv === 1 ? 10 : 1) ? 1 : 0;
      let k = 0; for (let i = 0; i < c.length; i++) if (c[i] && C.bjVal(i) === (uv === 1 ? 10 : 1)) k += c[i];
      return N > 0 ? k / N : 0;
    }
    function leaf(w) {
      const a = cards.p1, b = cards.p2, u = cards.d1;
      if ((a >> 3) === (b >> 3)) { if ((a & 7) === (b & 7)) pp.perfect += w; else if (C.colorOf(a) === C.colorOf(b)) pp.colored += w; else pp.mixed += w; }
      if ((a & 7) === (b & 7)) { const r1 = a >> 3, r2 = b >> 3; if ((r1 === 10 && r2 === 11) || (r1 === 11 && r2 === 10)) rm.royal += w; else rm.suited += w; }
      const t = C.bjVal(a) + C.bjVal(b);
      if (t > 13) ou.over += w; else if (t < 13) ou.under += w; else ou.t13 += w;
      const cl = classifyLL(a, b);
      if (cl === 'qhPair') { const pd = holeBJ(u); ll.qhDealerBJ += w * pd; ll.qhPair += w * (1 - pd); }
      else if (cl) ll[cl] += w;
      const c3 = classify213(a, b, u, st3);
      if (c3) t3[c3] += w;
      const cl2 = classifyLucky(a, b, u);
      if (cl2) lk[cl2] += w;
      const nS = (a === u ? 1 : 0) + (b === u ? 1 : 0), nU = ((a >> 3) === (u >> 3) && a !== u ? 1 : 0) + ((b >> 3) === (u >> 3) && b !== u ? 1 : 0);
      if (nS + nU) md[nS === 2 ? 'S2' : nU === 2 ? 'U2' : nS && nU ? 'SU' : nS ? 'S1' : 'U1'] += w;
      const ck = classifyKB(a, b);
      if (ck === 'ksPair') { const pd = holeBJ(u); kb.ksDealerBJ += w * pd; kb.ksPair += w * (1 - pd); }
      else if (ck) kb[ck] += w;
    }
    (function rec(i, w) {
      if (i === order.length) { leaf(w); return; }
      const k = order[i];
      if (fx[k] !== undefined) { cards[k] = fx[k]; rec(i + 1, w); return; }
      if (N <= 0) return;
      for (let id = 0; id < c.length; id++) {
        if (!c[id]) continue;
        const q = c[id] / N;
        c[id]--; N--; cards[k] = id;
        rec(i + 1, w * q);
        c[id]++; N++;
      }
    })(0, 1);
    const P = rules.pay;
    const fin = (p, pay) => { let pAny = 0, ev = 0; for (const k in p) { pAny += p[k]; ev += p[k] * pay[k]; } return { p, pAny, ev: ev - (1 - pAny), pay, N }; };
    const bd = busterDist(compFromCounts(pool), rules.h17, ['d1', 'd2'].filter(k => fx[k] !== undefined).map(k => C.bjVal(fx[k])));
    const bp = {}; let bAny = 0, bev = 0;
    BUSTER_KEYS.forEach((k, i) => { bp[k] = bd[i + 3]; bAny += bp[k]; bev += bp[k] * P.buster[k]; });
    const llr = fin(ll, P.ll);
    llr.pDBJ = ll.qhDealerBJ + ll.qhPair > 0 ? ll.qhDealerBJ / (ll.qhDealerBJ + ll.qhPair) : 0;
    const ouR = { pOver: ou.over, pUnder: ou.under, p13: ou.t13, evOver: ou.over * P.ou.over - (1 - ou.over), evUnder: ou.under * P.ou.under - (1 - ou.under), pay: P.ou };
    return {
      set: true, pp: fin(pp, P.pp), t213: fin(t3, P.t213), ll: llr, rm: fin(rm, P.rm), ou: ouR, lucky: fin(lk, P.lucky), match: matchFin(md, P.match, N), kb: fin(kb, P.kb),
      buster: { p: bp, pAny: bAny, ev: bev - (1 - bAny), pay: P.buster },
      over: { ev: ouR.evOver, pAny: ouR.pOver }, under: { ev: ouR.evUnder, pAny: ouR.pUnder }
    };
  }

  // Pay-table presets (first entry = default). Values are "x to 1".
  const PP_PRESETS = [
    { name: '25 · 12 · 6 (most common)', pays: { perfect: 25, colored: 12, mixed: 6 } },
    { name: '30 · 10 · 5', pays: { perfect: 30, colored: 10, mixed: 5 } },
    { name: '25 · 10 · 5', pays: { perfect: 25, colored: 10, mixed: 5 } },
    { name: '30 · 15 · 5', pays: { perfect: 30, colored: 15, mixed: 5 } }];
  const T213_PRESETS = [
    { name: '100 · 40 · 30 · 10 · 5 (suited trips)', pays: { suitedTrips: 100, straightFlush: 40, trips: 30, straight: 10, flush: 5 } },
    { name: 'Classic — any winner 9 to 1', pays: { suitedTrips: 9, straightFlush: 9, trips: 9, straight: 9, flush: 9 } },
    { name: '100 · 35 · 33 · 10 · 5', pays: { suitedTrips: 100, straightFlush: 35, trips: 33, straight: 10, flush: 5 } },
    { name: '30 · 30 · 20 · 10 · 5', pays: { suitedTrips: 30, straightFlush: 30, trips: 20, straight: 10, flush: 5 } }];
  const LL_PRESETS = [
    { name: '1000 · 200 · 25 · 10 · 4', pays: { qhDealerBJ: 1000, qhPair: 200, matched: 25, suited: 10, any: 4 } },
    { name: '1000 · 125 · 19 · 9 · 4', pays: { qhDealerBJ: 1000, qhPair: 125, matched: 19, suited: 9, any: 4 } },
    { name: '200 · 125 · 19 · 9 · 4', pays: { qhDealerBJ: 200, qhPair: 125, matched: 19, suited: 9, any: 4 } }];
  const BUSTER_PRESETS = [
    { name: '3–4 cards 2 · 5: 4 · 6: 12 · 7: 50 · 8+: 250 (common)', pays: { c3: 2, c4: 2, c5: 4, c6: 12, c7: 50, c8: 250 } },
    { name: '3–4 cards 2 · 5: 4 · 6: 15 · 7: 50 · 8+: 250', pays: { c3: 2, c4: 2, c5: 4, c6: 15, c7: 50, c8: 250 } },
    { name: '3–4 cards 2 · 5: 4 · 6: 10 · 7: 40 · 8+: 200', pays: { c3: 2, c4: 2, c5: 4, c6: 10, c7: 40, c8: 200 } }];
  const RM_PRESETS = [
    { name: 'Suited 5 to 2 · Royal Match 25 to 1', pays: { suited: 2.5, royal: 25 } },
    { name: 'Suited 3 to 1 · Royal Match 10 to 1', pays: { suited: 3, royal: 10 } },
    { name: 'Suited 5 to 2 · Royal Match 10 to 1', pays: { suited: 2.5, royal: 10 } }];
  const OU_PRESETS = [{ name: 'Over 1 to 1 · Under 1 to 1', pays: { over: 1, under: 1 } }];
  const LUCKY_KEYS = ['s777', 's678', 'n777', 'n678', 's21', 'n21', 't20', 't19'];
  const LUCKY_PRESETS = [
    { name: '200 · 100 · 50 · 30 · 10 · 3 · 2 · 2', pays: { s777: 200, s678: 100, n777: 50, n678: 30, s21: 10, n21: 3, t20: 2, t19: 2 } },
    { name: '100 · 50 · 30 · 25 · 15 · 3 · 2 · 1', pays: { s777: 100, s678: 50, n777: 30, n678: 25, s21: 15, n21: 3, t20: 2, t19: 1 } }];
  const MATCH_PRESETS = [{ name: 'Suited match 11 · unsuited match 4 (per card)', pays: { suited: 11, unsuited: 4 } }, { name: 'Suited match 12 · unsuited match 3', pays: { suited: 12, unsuited: 3 } }];
  const KB_PRESETS = [
    { name: '1000 · 200 · 50 · 25 · 10 · 5', pays: { ksDealerBJ: 1000, ksPair: 200, kPair: 50, qjtPair: 25, suited: 10, any: 5 } },
    { name: '1000 · 100 · 30 · 20 · 9 · 4 (tight)', pays: { ksDealerBJ: 1000, ksPair: 100, kPair: 30, qjtPair: 20, suited: 9, any: 4 } }];
  const BJPAY_PRESETS = [2, 1.5, 1.4, 1.2, 1].map(x => ({ name: 'Blackjack pays ' + bjLabel(x).replace(':', ' to '), pays: { bj: x } }));
  // legacy keyed tables (kept for saved settings and the tests)
  const PP_TABLES = { '25-12-6': PP_PRESETS[0].pays, '30-10-5': PP_PRESETS[1].pays };
  const T213_TABLES = { '100-40-30-10-5': T213_PRESETS[0].pays, '9-flat': T213_PRESETS[1].pays };
  const LL_TABLES = { '1000-200-25-10-4': LL_PRESETS[0].pays, '1000-125-19-9-4': LL_PRESETS[1].pays };

  // Rule-by-rule approximation (published rule effects, standard 52-card decks only) — shown as a cross-check
  function rulesEdge(R) {
    const deckEff = { 1: 0, 2: -0.0032, 4: -0.0048, 6: -0.0054, 8: -0.0057 };
    const parts = [
      ['Base game (1 deck, S17, double any two, no DAS, no surrender, 3:2)', 0.0],
      [R.decks + ' deck' + (R.decks > 1 ? 's' : ''), deckEff[R.decks] !== undefined ? deckEff[R.decks] : -0.0054]];
    if (R.h17) parts.push(['Dealer hits soft 17', -0.0022]);
    if (R.das) parts.push(['Double after split allowed', +0.0014]);
    if (R.dbl === '9-11') parts.push(['Double on 9–11 only', -0.0009]);
    if (R.dbl === '10-11') parts.push(['Double on 10–11 only', -0.0018]);
    if (R.surrender === 'late') parts.push(['Late surrender', R.decks === 1 ? +0.0002 : +0.0008]);
    if (R.surrender === 'early') parts.push(['Early surrender (vs ten and ace)', +0.0063]);
    if (!R.peek) parts.push(['No hole card (lose doubles/splits to a natural)', -0.0011]);
    if (R.bjPays !== 1.5) parts.push(['Blackjack pays ' + bjLabel(R.bjPays), -(1.5 - R.bjPays) * 0.0453]);
    if (R.rsa) parts.push(['Resplit aces', +0.0008]);
    if (R.hsa) parts.push(['Hit split aces', +0.0019]);
    if (R.maxHands === 2) parts.push(['No resplitting', -0.0010]);
    else if (R.maxHands === 3) parts.push(['Split to 3 hands only', -0.0001]);
    const playerEdge = parts.reduce((a, p) => a + p[1], 0);
    return { houseEdge: -playerEdge, parts };
  }
  function bjLabel(x) { return x === 1.5 ? '3:2' : x === 1.2 ? '6:5' : x === 1.4 ? '7:5' : x === 1 ? '1:1' : x === 2 ? '2:1' : x + ':1'; }

  // ---------- Exact combinatorial analysis (house edge for any rules and deck) ----------
  function evalOpts(R, holeExcl) {
    return { hole: holeExcl || 0, das: R.das, hsa: R.hsa, dbl: (hd, soft) => canDoubleTotal(R, hd, soft) };
  }
  // Best EV of a two-card hand given the dealer distribution
  function bestTwoCard(E, p1, p2, R, allowSur) {
    const hard = p1 + p2, ace = p1 === 1 || p2 === 1;
    const soft = ace && hard + 10 <= 21;
    const opts = { S: E.stand(hard, ace), H: E.hit(hard, ace) };
    if (canDoubleTotal(R, hard, soft)) opts.D = E.dbl(hard, ace);
    if (p1 === p2 && R.maxHands >= 2) opts.P = E.split(p1);
    if (allowSur) opts.R = -0.5;
    let best = 'S'; for (const k in opts) if (opts[k] > opts[best] + 1e-12) best = k;
    return { ev: opts[best], best, opts };
  }
  // EV (units of the initial bet) of the initial deal p1,p2 vs up, from composition c (those three cards already removed)
  function initialEV(p1, p2, up, c, R) {
    const N = compTotal(c);
    const pd = up === 1 ? c[10] / N : up === 10 ? c[1] / N : 0;
    if ((p1 === 1 && p2 === 10) || (p1 === 10 && p2 === 1)) return { ev: (1 - pd) * R.bjPays, best: 'BJ' };
    if (R.peek) {
      const D = dealerDist(up, c, R.h17, true);
      const E = makeEval(c, D, evalOpts(R, up === 1 ? 10 : up === 10 ? 1 : 0));
      const late = R.surrender === 'late' || (R.surrender === 'early' && pd === 0);
      const b = bestTwoCard(E, p1, p2, R, late);
      if (pd > 0) {
        const cont = -pd + (1 - pd) * b.ev;
        if (R.surrender === 'early' && -0.5 > cont) return { ev: -0.5, best: 'R', early: true };
        return { ev: cont, best: b.best };
      }
      return b;
    }
    const D = dealerDist(up, c, R.h17, false);
    const E = makeEval(c, D, evalOpts(R, 0));
    return bestTwoCard(E, p1, p2, R, R.surrender !== 'none');
  }
  function* edgeGen(R, deckCounts, out) {
    const cnt = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) cnt[i] = (deckCounts[i] || 0) * R.decks;
    const comp0 = compFromCounts(cnt), N0 = compTotal(comp0);
    let ev = 0, pt = 0, pBJ = 0, done = 0;
    const byUp = new Array(11).fill(0), pUp = new Array(11).fill(0);
    for (let up = 1; up <= 10; up++) {
      for (let p1 = 1; p1 <= 10; p1++) for (let p2 = p1; p2 <= 10; p2++) {
        done++;
        const c = comp0.slice();
        if (!c[p1]) continue; let P = c[p1] / N0; c[p1]--;
        if (!c[p2]) continue; P *= c[p2] / (N0 - 1); c[p2]--;
        if (p1 !== p2) P *= 2;
        if (!c[up]) continue; P *= c[up] / (N0 - 2); c[up]--;
        const r = initialEV(p1, p2, up, c, R);
        ev += P * r.ev; pt += P; byUp[up] += P * r.ev; pUp[up] += P;
        if (r.best === 'BJ') pBJ += P;
        out.progress = done / 550;
        yield;
      }
    }
    out.ev = ev / pt; out.pt = pt; out.pBJ = pBJ; out.houseEdge = -ev / pt;
    out.byUp = byUp.map((x, i) => pUp[i] ? x / pUp[i] : 0); out.pUp = pUp;
    out.done = true;
  }
  function computeEdgeSync(R, deckCounts) { const out = {}; const g = edgeGen(R, deckCounts, out); while (!g.next().done); return out; }

  // ---------- Strategy chart computed from the full shoe ----------
  function repHard(total, comp) {
    const cands = [];
    if (total >= 12) for (let a = 10; a >= 2; a--) { const b = total - a; if (b >= 2 && b <= 10 && b <= a) cands.push([a, b]); }
    else for (let a = 2; a <= 10; a++) { const b = total - a; if (b >= a && b <= 10) cands.push([a, b]); }
    cands.sort((x, y) => (x[0] === x[1]) - (y[0] === y[1]));
    return cands.find(([a, b]) => comp[a] > (a === b ? 1 : 0) && comp[b] > 0) || null;
  }
  function chartCell(p1, p2, up, comp0, R, noSplit) {
    const c = comp0.slice();
    if (c[p1] <= 0) return null; c[p1]--; if (c[p2] <= 0) return null; c[p2]--; if (c[up] <= 0) return null; c[up]--;
    const holeEx = R.peek ? (up === 1 ? 10 : up === 10 ? 1 : 0) : 0;
    const D = dealerDist(up, c, R.h17, R.peek);
    const E = makeEval(c, D, evalOpts(R, holeEx));
    const sur = R.surrender !== 'none';
    const R2 = noSplit ? Object.assign({}, R, { maxHands: 1 }) : R;
    const b = bestTwoCard(E, p1, p2, R2, sur);
    let code = b.best;
    if (code === 'D') { const o = Object.assign({}, b.opts); delete o.D; delete o.R; code = (o.S >= o.H ? 'Ds' : 'Dh'); }
    else if (code === 'R') { const o = Object.assign({}, b.opts); delete o.R; let k = 'S'; for (const x in o) if (o[x] > o[k]) k = x; code = 'R' + k.toLowerCase(); }
    else if (code === 'P' && !R.das) { /* plain split */ }
    return { code, opts: b.opts };
  }
  function* chartGen(R, deckCounts, out) {
    const cnt = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) cnt[i] = (deckCounts[i] || 0) * R.decks;
    const comp0 = compFromCounts(cnt);
    const ups = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1];
    out.hard = {}; out.soft = {}; out.pair = {};
    const jobs = [];
    for (let t = 5; t <= 20; t++) jobs.push(['hard', t]);
    for (let x = 2; x <= 9; x++) jobs.push(['soft', x]);
    for (let v = 2; v <= 10; v++) jobs.push(['pair', v]);
    jobs.push(['pair', 1]);
    let done = 0;
    for (const [kind, x] of jobs) {
      const row = out[kind][x] = {};
      for (const up of ups) {
        let cell = null;
        if (kind === 'hard') { const rp = repHard(x, comp0); if (rp) cell = chartCell(rp[0], rp[1], up, comp0, R, true); }
        else if (kind === 'soft') cell = chartCell(1, x, up, comp0, R, true);
        else cell = chartCell(x, x, up, comp0, R, false);
        row[up] = cell;
        done++; out.progress = done / (jobs.length * 10);
        yield;
      }
    }
    out.done = true;
  }

  const HILO = c => { const r = c >> 3; return r <= 4 ? 1 : r <= 7 ? 0 : -1; };

  GS.bjEngine = { dealerDist, dealerFrom, makeEval, handInfo, basicStrategy, perfectPairs, twentyOnePlus3, luckyLadies, buster, busterDist, royalMatch, overUnder, compFromCounts, compTotal, rulesEdge, standEVfromDist, initialEV, edgeGen, computeEdgeSync, chartGen, canDoubleTotal,
    PP_TABLES, T213_TABLES, LL_TABLES, PP_PRESETS, T213_PRESETS, LL_PRESETS, BUSTER_PRESETS, RM_PRESETS, OU_PRESETS,
    luckyLucky, matchDealer, kingsBounty, classifyLucky, classifyKB, LUCKY_PRESETS, MATCH_PRESETS, KB_PRESETS };

  // =====================================================================
  //  GAME
  // =====================================================================
  const RKEY = 'edgelab_bj_rules2';
  const SIDE_DEFS = {
    pp: { name: 'Perfect Pairs', label: 'Perfect<br>Pairs' },
    t213: { name: '21+3', label: '21+3' },
    rm: { name: 'Royal Match', label: 'Royal<br>Match' },
    over: { name: 'Over 13', label: 'Over<br>13' },
    under: { name: 'Under 13', label: 'Under<br>13' },
    ll: { name: 'Lucky Ladies', label: 'Lucky<br>Ladies' },
    buster: { name: 'Buster', label: 'Buster<br>Bet' },
    lucky: { name: 'Lucky Lucky', label: 'Lucky<br>Lucky' },
    match: { name: 'Match the Dealer', label: 'Match<br>Dealer' },
    kb: { name: 'King’s Bounty', label: 'King’s<br>Bounty' }
  };
  const SIDE_ORDER = ['pp', 't213', 'rm', 'over', 'lucky', 'under', 'll', 'buster', 'match', 'kb'];
  const SIDE_L = ['pp', 't213', 'rm', 'over', 'lucky'], SIDE_R = ['under', 'll', 'buster', 'match', 'kb'];
  const clone = o => JSON.parse(JSON.stringify(o));
  const DEFAULT_PAY = () => ({ pp: clone(PP_PRESETS[0].pays), t213: clone(T213_PRESETS[0].pays), ll: clone(LL_PRESETS[0].pays), buster: clone(BUSTER_PRESETS[0].pays), rm: clone(RM_PRESETS[0].pays), ou: clone(OU_PRESETS[0].pays),
    lucky: clone(LUCKY_PRESETS[0].pays), match: clone(MATCH_PRESETS[0].pays), kb: clone(KB_PRESETS[0].pays) });
  const DEFAULT_R = { deckId: 'std52', decks: 6, h17: true, das: true, surrender: 'late', bjPays: 1.5, maxHands: 4, rsa: false, hsa: false, dbl: 'any', peek: true, shuffle: 'shoe', pen: 0.75, insurance: true,
    sides: ['pp', 't213', 'll', 'buster', 'lucky', 'match', 'kb'], sidesV: 2, autoPay: true, pay: DEFAULT_PAY() };
  const saved = GS.util.load(RKEY, {});
  let R = Object.assign({}, clone(DEFAULT_R), saved);
  // migrate the old keyed pay tables
  R.pay = Object.assign(DEFAULT_PAY(), saved.pay || {});
  if (!saved.pay) {
    if (saved.ppTable && PP_TABLES[saved.ppTable]) R.pay.pp = clone(PP_TABLES[saved.ppTable]);
    if (saved.t3Table && T213_TABLES[saved.t3Table]) R.pay.t213 = clone(T213_TABLES[saved.t3Table]);
    if (saved.llTable && LL_TABLES[saved.llTable]) R.pay.ll = clone(LL_TABLES[saved.llTable]);
  }
  delete R.ppTable; delete R.t3Table; delete R.llTable;
  if (!Array.isArray(R.sides)) R.sides = DEFAULT_R.sides.slice();
  if (!R.sidesV) { ['lucky', 'match', 'kb'].forEach(k => { if (R.sides.indexOf(k) < 0) R.sides.push(k); }); R.sidesV = 2; }   // the new bets start on the table once
  if (R.autoPay === undefined) R.autoPay = true;
  if (!GS.el.decks.exists(R.deckId)) R.deckId = 'std52';
  const offered = id => id === 'over' || id === 'under' ? R.sides.includes('ou') || R.sides.includes(id) : R.sides.includes(id);

  let shoe, deck, rc = 0, phase = 'bet';
  let hands = [], active = 0, dealerCards = [], holeRevealed = false, insurance = 0, earlyDone = false;
  let roundWager = 0, roundReturn = 0, roundTheo = 0, roundDesc = [];
  let els = {}, group, spots = {}, odds, stepper, autopilot, rig;
  let freshSide = null, edge = null, edgeJob = null;
  const basicCache = new Map();

  const ruleKey = () => JSON.stringify([R.deckId, deck ? Array.from(deck.counts).join('') : '', R.decks, R.h17, R.das, R.surrender, R.bjPays, R.maxHands, R.rsa, R.hsa, R.dbl, R.peek]);

  function newShoe() {
    deck = GS.el.decks.get(R.deckId);
    shoe = new C.Shoe({ counts: deck.counts, decks: R.decks, pen: R.shuffle === 'every' ? 0.999 : R.pen });
    rc = 0;
    sideCache = null;
    syncPays();
    freshSide = sideOddsFor(shoe.unseenCounts(), deck, RX());
  }
  // Exact EV of every side bet for a composition (by card id)
  function sideOddsFor(cnt, dk, rules) {
    const ou = overUnder(cnt, rules.pay.ou);
    return {
      pp: perfectPairs(cnt, rules.pay.pp), t213: twentyOnePlus3(cnt, rules.pay.t213, dk.rankMask), ll: luckyLadies(cnt, rules.pay.ll),
      buster: buster(cnt, rules.pay.buster, rules.h17), rm: royalMatch(cnt, rules.pay.rm), ou,
      over: { ev: ou.evOver, pAny: ou.pOver }, under: { ev: ou.evUnder, pAny: ou.pUnder },
      lucky: luckyLucky(cnt, rules.pay.lucky), match: matchDealer(cnt, rules.pay.match), kb: kingsBounty(cnt, rules.pay.kb)
    };
  }
  // Pay tables in play: the player's, or with a custom deck (auto pays) the same tables rescaled to the shoe's exact
  // odds, each keeping the house edge it has with the same number of standard decks. RX() = the rules with those pays.
  let PAYX = R.pay, autoOn = false;
  const RX = () => Object.assign({}, R, { pay: PAYX });
  function syncPays() {
    autoOn = R.autoPay && !GS.el.decks.get(R.deckId).standard;
    PAYX = R.pay;
    if (!autoOn) return;
    const s0 = sideOddsFor(fullCounts('std52', R.decks).cnt, GS.el.decks.get('std52'), R), s1 = sideOddsFor(fullCounts(R.deckId, R.decks).cnt, GS.el.decks.get(R.deckId), R);
    const out = clone(R.pay), sc = (keys, ref, rp, np) => GS.util.scalePays({ keys, refPays: ref, refP: rp, newP: np }).pays;
    ['pp', 't213', 'll', 'buster', 'rm', 'lucky', 'kb'].forEach(id => { out[id] = Object.assign({}, R.pay[id], sc(Object.keys(s0[id].p), R.pay[id], s0[id].p, s1[id].p)); });
    out.ou = { over: sc(['over'], R.pay.ou, { over: s0.ou.pOver }, { over: s1.ou.pOver }).over, under: sc(['under'], R.pay.ou, { under: s0.ou.pUnder }, { under: s1.ou.pUnder }).under };
    // Match the Dealer pays per matching card: both pays are scaled by one factor that restores the edge
    const m0 = s0.match, m1 = s1.match, f = m1.ret > 0 ? (m0.ev + 1 - m1.pAny) / m1.ret : 1;
    out.match = { suited: GS.util.roundPay(R.pay.match.suited * f), unsuited: GS.util.roundPay(R.pay.match.unsuited * f) };
    PAYX = out;
  }
  // The opening cards set for the next deal (🎛 Set cards) that are still in the shoe, and the shoe without them.
  // null when none is set. (A set card that is no longer in the shoe is dealt at random.)
  let openCache = null;
  function setOpening() {
    if (!rig || !rig.armed() || !(phase === 'bet' || phase === 'done')) return null;
    const sig = rig.signature() + '|' + shoe.pos + '|' + shoe.shuffles;
    if (openCache && openCache.sig === sig) return openCache.v;
    const sl = rig.slots(), pool = Int16Array.from(shoe.unseenCounts()), fx = {};
    ['p1', 'd1', 'p2', 'd2'].forEach(k => { const c = sl[k]; if (c !== undefined && pool[c] > 0) { pool[c]--; fx[k] = c; } });
    let v = null;
    if (Object.keys(fx).length) v = { fx, pool, side: sideOddsSet(pool, fx, deck, RX()) };
    openCache = { sig, v };
    return v;
  }
  function openingText(fx) {
    const nm = { p1: 'your 1st', p2: 'your 2nd', d1: 'dealer up', d2: 'dealer hole' };
    return ['p1', 'p2', 'd1', 'd2'].filter(k => fx[k] !== undefined).map(k => nm[k] + ' ' + C.strHtml(fx[k])).join(' · ');
  }
  // P(you are dealt a natural) with the set cards
  function pNaturalSet(o) {
    const comp = compFromCounts(o.pool), N = compTotal(comp);
    const a = o.fx.p1, b = o.fx.p2;
    const v = x => C.bjVal(x);
    if (a !== undefined && b !== undefined) return (v(a) + v(b) === 11 && (v(a) === 1 || v(b) === 1)) ? 1 : 0;
    const one = a !== undefined ? a : b;
    if (one !== undefined) return v(one) === 1 ? comp[10] / N : v(one) === 10 ? comp[1] / N : 0;
    return N > 1 ? 2 * (comp[1] / N) * (comp[10] / (N - 1)) : 0;
  }
  let sideCache = null;
  function liveSide() {
    const key = shoe.pos + '|' + shoe.shuffles + '|' + (dealerCards.length > 1 && !holeRevealed ? 1 : 0);
    if (!sideCache || sideCache.key !== key) sideCache = { key, s: sideOddsFor(unseenCounts(), deck, RX()) };
    return sideCache.s;
  }
  function fullCounts(deckId, decks) {
    const d = GS.el.decks.get(deckId), cnt = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) cnt[i] = d.counts[i] * decks;
    return { d, cnt };
  }

  // House edge (exact CA), computed in the background and cached per rule set
  const EDGE_KEY = 'edgelab_bj_edges';
  function ensureEdge() {
    const key = GS.util.hashStr(ruleKey());
    if (edge && edge.key === key) return;
    const cached = GS.util.load(EDGE_KEY, {});
    if (cached[key]) { edge = Object.assign({ key, done: true }, cached[key]); return; }
    if (edgeJob) edgeJob.cancelled = true;
    const out = { key, progress: 0 };
    edge = out;
    const tok = edgeJob = { cancelled: false };
    GS.util.runGen(edgeGen(R, deck.counts, out), { token: tok, onTick: GS.util.throttle(() => { const b = odds && odds.el.querySelector('.bj-edge-prog > div'); if (b) b.style.width = (out.progress * 100) + '%'; }, 100) }).then(ok => {
      if (!ok || edge !== out) return;
      const c = GS.util.load(EDGE_KEY, {});
      const keys = Object.keys(c); if (keys.length > 40) delete c[keys[0]];
      c[key] = { houseEdge: out.houseEdge, pBJ: out.pBJ, byUp: out.byUp, pUp: out.pUp };
      GS.util.store(EDGE_KEY, c);
      if (phase === 'bet' || phase === 'done') renderOdds();
    });
  }
  function houseEdge() { return edge && edge.done ? edge.houseEdge : rulesEdge(R).houseEdge; }

  function unseenCounts() {
    const extra = [];
    if (dealerCards.length > 1 && !holeRevealed) extra.push(dealerCards[1]);
    return shoe.unseenCounts(extra);
  }
  function see(c) { rc += HILO(c); }

  // ---------- UI build ----------
  function build(root) {
    newShoe();
    group = new U.BetGroup();
    stepper = U.stepper('blackjack');
    const canBet = () => phase === 'bet' || phase === 'done';
    const onChange = () => { if (phase === 'done') clearTable(); refreshButtons(); renderOdds(); };
    spots.main = group.add(new U.BetSpot({ id: 'main', label: 'Bet', sub: 'Blackjack ' + bjLabel(R.bjPays), cls: 'bj-main', canBet, onChange, closedMsg: 'Bets are closed during a hand' }));
    SIDE_ORDER.forEach(id => { spots[id] = group.add(new U.BetSpot({ id, label: SIDE_DEFS[id].label, sub: '', cls: 'bj-side s-' + id, canBet: () => canBet() && offered(id), canRemove: canBet, onChange, closedMsg: 'Bets are closed during a hand', title: SIDE_DEFS[id].name })); });

    els.dealerCards = h('div', { class: 'bj-cards' });
    els.dealerTotal = h('span', { class: 'hand-total' });
    els.hands = h('div', { class: 'bj-hands' });
    els.msg = U.msgLine();
    els.shoe = h('div', { class: 'shoe-ind' });
    els.print = h('div', { class: 'bj-print' });
    els.plLeft = h('div', { class: 'placards left' });
    els.plRight = h('div', { class: 'placards right' });
    els.sideL = h('div', { class: 'bj-sidegrp' }, SIDE_L.map(k => spots[k].el));
    els.sideR = h('div', { class: 'bj-sidegrp' }, SIDE_R.map(k => spots[k].el));
    els.felt = h('div', { class: 'felt bj-felt' },
      U.feltDecor({ title: 'The Wick Casino', sub: 'Blackjack', motif: '♠' }),
      els.print, els.plLeft, els.plRight,
      els.shoe, stepper.bar,
      h('div', { class: 'bj-dealer' }, h('div', { class: 'zone-label' }, 'Dealer ', els.dealerTotal), els.dealerCards),
      els.hands,
      h('div', { class: 'bj-spots' }, els.sideL, spots.main.el, els.sideR),
      els.msg);

    const K = U.kbd;
    els.btn = {
      deal: h('button', { class: 'btn primary xl', onclick: deal }, 'Deal ', K('Space')),
      hit: h('button', { class: 'btn green xl', onclick: () => act('H') }, 'Hit ', K('H')),
      stand: h('button', { class: 'btn red xl', onclick: () => act('S') }, 'Stand ', K('S')),
      dbl: h('button', { class: 'btn blue xl', onclick: () => act('D') }, 'Double ', K('D')),
      split: h('button', { class: 'btn purple xl', onclick: () => act('P') }, 'Split ', K('P')),
      surr: h('button', { class: 'btn xl', onclick: () => act('R') }, h('span', { class: 'lbl-l' }, 'Surrender '), h('span', { class: 'lbl-s' }, 'Surr.'), K('R')),
      ins: h('button', { class: 'btn primary xl', onclick: () => insuranceDecision(true) }, 'Insurance'),
      noins: h('button', { class: 'btn xl', onclick: () => insuranceDecision(false) }, 'No Insurance'),
      esur: h('button', { class: 'btn xl', onclick: () => earlyDecision(true) }, h('span', { class: 'lbl-l' }, 'Early Surrender '), h('span', { class: 'lbl-s' }, 'Surrender'), K('R')),
      econt: h('button', { class: 'btn green xl', onclick: () => earlyDecision(false) }, 'Continue ', K('C'))
    };
    const controls = h('div', { class: 'controls' },
      U.chipTray(), U.betControls(group, () => { if (phase === 'done') clearTable(); refreshButtons(); renderOdds(); }),
      h('div', { class: 'spacer' }),
      h('div', { class: 'action-row' }, Object.values(els.btn)));

    odds = U.oddsPanel('Live Odds · Blackjack');
    els.ruleChips = h('div', { class: 'rule-chips' });
    els.deckSel = U.deckSelect(() => R.deckId, v => {
      if (phase !== 'bet' && phase !== 'done') { U.toast('Finish the hand before changing decks', 'warn'); els.deckSel.sync(); return; }
      useElement('decks', v); U.toast('New shoe: ' + deck.name + ' × ' + R.decks, 'ok');
    });
    autopilot = U.autopilot({ id: 'blackjack', round: autoRound, ready: () => (spots.main.amount > 0 || group.last ? null : 'Place a main bet first — autopilot repeats your bet') });
    rig = GS.rig.create({
      game: 'blackjack', type: 'cards', title: 'Set the cards — Blackjack',
      hint: 'Choose your two cards and the dealer’s up and hole cards, then the cards that follow in the order they are dealt — your hits, doubles and split cards, then the dealer’s draws. The cards come out of the current shoe, so the count and every probability stay consistent; slots left on <b>?</b> are random.',
      groups: [
        { label: 'Opening deal', slots: [{ k: 'p1', label: 'Your 1st' }, { k: 'd1', label: 'Dealer up' }, { k: 'p2', label: 'Your 2nd' }, { k: 'd2', label: 'Dealer hole' }] },
        { label: 'Next cards, in order', queue: 'next', n: 8, item: i => 'Next ' + (i + 1) }],
      counts: () => shoe.unseenCounts(),
      // the odds panel follows the set cards (while cards are being dealt it is refreshed card by card anyway)
      onChange: () => { if (rig && els.btn && phase !== 'dealing' && phase !== 'dealer') renderOdds(); }
    });
    const head = h('div', { class: 'game-head' },
      h('div', { class: 'game-title' }, 'Blackjack'),
      els.ruleChips, h('div', { class: 'spacer' }), autopilot.el, els.deckSel, stepper.toggle, rig.button,
      h('button', { class: 'btn head-btn', onclick: showChart }, '▦ Strategy chart'),
      U.rulesButton(openRules),
      U.helpButton('Blackjack — Rules & Payouts', RULES_HTML));

    root.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, controls), odds.el));
    renderPrint(); renderShoe(); refreshButtons(); ensureEdge(); renderOdds();

    document.addEventListener('keydown', (e) => {
      if (!U.hotkey(e, 'blackjack')) return;
      const k = e.key.toLowerCase();
      if (phase === 'play') {
        if (k === 'h') act('H'); else if (k === 's') act('S'); else if (k === 'd') act('D'); else if (k === 'p') act('P'); else if (k === 'r') act('R');
      } else if (phase === 'early') { if (k === 'r') earlyDecision(true); else if (k === 'c') earlyDecision(false); }
      else if ((phase === 'bet' || phase === 'done') && (k === ' ' || k === 'enter')) { e.preventDefault(); deal(); }
    });
    GS.el.on(kind => { if (kind === 'decks' && phase !== 'play' && phase !== 'dealing' && phase !== 'dealer') { const d = GS.el.decks.get(R.deckId); if (d !== deck) { newShoe(); renderShoe(); ensureEdge(); renderOdds(); } } });
  }

  const PAYROWS = {
    pp: [['perfect', 'Perfect pair'], ['colored', 'Coloured pair'], ['mixed', 'Mixed pair']],
    t213: [['suitedTrips', 'Suited trips'], ['straightFlush', 'Straight flush'], ['trips', 'Three of a kind'], ['straight', 'Straight'], ['flush', 'Flush']],
    ll: [['qhDealerBJ', 'Q♥ pair + dealer BJ'], ['qhPair', 'Q♥ pair'], ['matched', 'Matched 20'], ['suited', 'Suited 20'], ['any', 'Any 20']],
    buster: [['c8', '8+ card bust'], ['c7', '7 card bust'], ['c6', '6 card bust'], ['c5', '5 card bust'], ['c4', '4 card bust'], ['c3', '3 card bust']],
    rm: [['royal', 'Royal Match (K-Q suited)'], ['suited', 'Suited']],
    ou: [['over', 'Over 13'], ['under', 'Under 13']],
    lucky: [['s777', 'Suited 7-7-7'], ['s678', 'Suited 6-7-8'], ['n777', '7-7-7'], ['n678', '6-7-8'], ['s21', 'Suited 21'], ['n21', 'Any 21'], ['t20', 'Any 20'], ['t19', 'Any 19']],
    match: [['suited', 'Suited match (each card)'], ['unsuited', 'Unsuited match (each card)']],
    kb: [['ksDealerBJ', 'K♠ K♠ + dealer BJ'], ['ksPair', 'K♠ K♠'], ['kPair', 'Suited kings'], ['qjtPair', 'Suited Q, J or 10 pair'], ['suited', 'Suited 20'], ['any', 'Any 20']]
  };
  function renderPrint() {
    const PL = U.payLabel;
    clear(els.print);
    els.print.appendChild(U.arcText([
      { text: 'BLACKJACK PAYS ' + PL(R.bjPays).toUpperCase(), size: 50, cls: 'gold' },
      { text: R.h17 ? 'Dealer must hit soft 17 · draws to 16' : 'Dealer must draw to 16 and stand on all 17s', size: 25, cls: 'dim', inset: 120 },
      R.insurance ? { text: 'INSURANCE PAYS 2 TO 1', size: 31, band: true, inset: 70 } : null].filter(Boolean), { bow: 120 }));
    // pay-table placards for every side bet on offer
    clear(els.plLeft); clear(els.plRight);
    const autoTxt = autoOn ? ' · scaled to ' + deck.name : '';
    const card = (id, title, sub) => U.placard(title, PAYROWS[id].map(([k, l]) => [l, PL(PAYX[id][k])]), { sub: (sub || '') + autoTxt });
    const left = [], right = [];
    if (offered('pp')) left.push(card('pp', 'Perfect Pairs'));
    if (offered('t213')) left.push(card('t213', '21 + 3', 'your 2 cards + dealer up card'));
    if (offered('rm')) left.push(card('rm', 'Royal Match', 'your first two cards'));
    if (offered('ll')) right.push(card('ll', 'Lucky Ladies', 'first two cards total 20'));
    if (offered('buster')) right.push(card('buster', 'Buster Bet', 'dealer busts · dealer BJ loses'));
    if (offered('over') || offered('under')) right.push(card('ou', 'Over / Under 13', 'aces count 1 · 13 loses'));
    if (offered('lucky')) left.push(card('lucky', 'Lucky Lucky', 'your 2 cards + dealer up card'));
    if (offered('match')) right.push(card('match', 'Match the Dealer', 'your cards vs the up card'));
    if (offered('kb')) right.push(card('kb', 'King’s Bounty', 'first two cards total 20'));
    left.forEach(x => els.plLeft.appendChild(x)); right.forEach(x => els.plRight.appendChild(x));
    SIDE_ORDER.forEach(id => { spots[id].el.hidden = !offered(id); });
    els.sideL.dataset.n = SIDE_L.filter(offered).length;
    els.sideR.dataset.n = SIDE_R.filter(offered).length;
    clear(els.ruleChips);
    [deck.standard ? null : deck.name, R.decks + ' deck' + (R.decks > 1 ? 's' : ''), R.h17 ? 'H17' : 'S17', R.das ? 'DAS' : 'No DAS', R.dbl === 'any' ? null : 'Dbl ' + R.dbl,
      R.surrender === 'none' ? 'No surrender' : R.surrender === 'late' ? 'Late surr.' : 'Early surr.', 'BJ ' + bjLabel(R.bjPays), R.peek ? 'Peek' : 'ENHC', R.rsa ? 'RSA' : null, R.hsa ? 'HSA' : null,
      R.shuffle === 'every' ? 'Shuffle every hand' : 'Pen ' + Math.round(R.pen * 100) + '%'].filter(Boolean).forEach(t =>
      els.ruleChips.appendChild(h('span', { class: 'rule-chip' }, t)));
    spots.main.setSub('Blackjack ' + bjLabel(R.bjPays));
    const P = PAYX, mx = o => Math.max(...Object.values(o));
    spots.pp.setSub(P.pp.perfect + ' · ' + P.pp.colored + ' · ' + P.pp.mixed);
    spots.t213.setSub('up to ' + mx(P.t213) + ':1');
    spots.ll.setSub('up to ' + mx(P.ll) + ':1');
    spots.buster.setSub('up to ' + mx(P.buster) + ':1');
    spots.rm.setSub(P.rm.suited + ' · ' + P.rm.royal);
    spots.over.setSub(P.ou.over + ':1');
    spots.under.setSub(P.ou.under + ':1');
    spots.lucky.setSub('up to ' + mx(P.lucky) + ':1');
    spots.match.setSub(P.match.suited + ' · ' + P.match.unsuited + ' each');
    spots.kb.setSub('up to ' + mx(P.kb) + ':1');
  }
  function renderShoe() {
    const rem = shoe.remaining, tot = shoe.cards.length;
    const used = (tot - rem) / tot;
    els.shoe.innerHTML = '<div class="shoe-box"><div class="shoe-fill" style="height:' + ((1 - used) * 100) + '%"></div>' + (R.shuffle === 'every' ? '' : '<div class="shoe-cut" style="bottom:' + ((1 - R.pen) * 100) + '%"></div>') + '</div>' +
      '<div class="shoe-txt"><b>' + rem + '</b> cards<br>' + (rem / shoe.deckSize).toFixed(1) + ' decks' + (R.shuffle === 'every' ? '<br><small>CSM</small>' : '') + '</div>';
  }

  function openRules() {
    if (phase !== 'bet' && phase !== 'done') { U.toast('Finish the hand before changing rules', 'warn'); return; }
    const pctFmt = v => Math.round(v * 100) + '%';
    const fields = [
      { type: 'section', label: 'Cards & shuffling' },
      { key: 'deckId', label: 'Deck', type: 'select', options: GS.el.options('decks'), hint: 'Build custom decks in the Workshop' },
      { key: 'decks', label: 'Number of decks', type: 'select', options: [1, 2, 4, 6, 8].map(d => ({ value: d, label: d + (d > 1 ? ' decks' : ' deck') })) },
      { key: 'shuffle', label: 'Shuffle', type: 'select', options: [{ value: 'shoe', label: 'At the cut card' }, { value: 'every', label: 'Every hand (continuous shuffler)' }] },
      { key: 'pen', label: 'Penetration', type: 'range', min: 0.5, max: 0.95, step: 0.05, fmt: pctFmt, hint: 'How deep the cut card is placed' },
      { type: 'section', label: 'Dealer' },
      { key: 'h17', label: 'Soft 17', type: 'select', options: [{ value: true, label: 'Dealer hits soft 17 (H17)' }, { value: false, label: 'Dealer stands on soft 17 (S17)' }] },
      { key: 'peek', label: 'Hole card', type: 'select', options: [{ value: true, label: 'Dealer peeks for blackjack (US)' }, { value: false, label: 'No hole card — European (ENHC)' }] },
      { type: 'section', label: 'Player options' },
      { key: 'bjPays', label: 'Blackjack pays', type: 'select', options: [2, 1.5, 1.4, 1.2, 1].map(x => ({ value: x, label: bjLabel(x) })) },
      { key: 'dbl', label: 'Double down on', type: 'select', options: [{ value: 'any', label: 'Any first two cards' }, { value: '9-11', label: 'Hard 9, 10, 11 only' }, { value: '10-11', label: 'Hard 10, 11 only' }] },
      { key: 'das', label: 'Double after split', type: 'check' },
      { key: 'maxHands', label: 'Split up to', type: 'select', options: [2, 3, 4].map(n => ({ value: n, label: n + ' hands' })) },
      { key: 'rsa', label: 'Resplit aces', type: 'check' },
      { key: 'hsa', label: 'Hit split aces', type: 'check' },
      { key: 'surrender', label: 'Surrender', type: 'select', options: [{ value: 'none', label: 'Not allowed' }, { value: 'late', label: 'Late (after the dealer peeks)' }, { value: 'early', label: 'Early (before the peek)' }] },
      { key: 'insurance', label: 'Offer insurance / even money', type: 'check' },
      { type: 'section', label: 'Payouts' },
      { key: 'bjPay', type: 'paytable', label: 'Main bet', hint: 'Each 0.1 of blackjack payout is worth ≈0.23% of house edge; the exact edge is recomputed after you apply',
        rows: [{ k: 'bj', label: 'Blackjack (natural) pays' }], presets: BJPAY_PRESETS,
        note: p => 'P(natural) ≈ 4.75% with a standard shoe — every natural pays <b>' + U.payLabel(p.bj) + '</b>.' },
      { type: 'section', label: 'Side bets' },
      { key: 'sides', type: 'checks', label: 'Side bets on the table', hint: 'Each offered side bet gets a betting circle and a pay-table placard on the felt',
        items: [{ k: 'pp', label: 'Perfect Pairs' }, { k: 't213', label: '21+3' }, { k: 'rm', label: 'Royal Match' }, { k: 'ou', label: 'Over / Under 13' }, { k: 'll', label: 'Lucky Ladies' }, { k: 'buster', label: 'Buster Blackjack' }, { k: 'lucky', label: 'Lucky Lucky' }, { k: 'match', label: 'Match the Dealer' }, { k: 'kb', label: 'King’s Bounty' }] },
      { key: 'autoPay', label: 'Scale side-bet pay tables to a custom deck automatically', type: 'check', hint: 'Each table keeps the house edge it has with the same number of standard decks' },
      sideField('pp', 'Perfect Pairs', PP_PRESETS, (cnt, pay) => perfectPairs(cnt, pay)),
      sideField('t213', '21+3 — your two cards + dealer up card', T213_PRESETS, (cnt, pay, d) => twentyOnePlus3(cnt, pay, d.rankMask)),
      sideField('rm', 'Royal Match', RM_PRESETS, (cnt, pay) => royalMatch(cnt, pay)),
      sideField('ll', 'Lucky Ladies', LL_PRESETS, (cnt, pay) => luckyLadies(cnt, pay)),
      sideField('buster', 'Buster Blackjack — pays when the dealer busts, by cards in the busted hand', BUSTER_PRESETS, (cnt, pay, d, vals) => buster(cnt, pay, vals.h17)),
      sideField('lucky', 'Lucky Lucky — your two cards + the dealer’s up card (aces 1 or 11)', LUCKY_PRESETS, (cnt, pay) => luckyLucky(cnt, pay)),
      sideField('kb', 'King’s Bounty — your first two cards total 20', KB_PRESETS, (cnt, pay) => kingsBounty(cnt, pay)),
      { key: 'pay_match', type: 'paytable', label: 'Match the Dealer — each of your first two cards matching the dealer’s up card in rank', rows: PAYROWS.match.map(([k, label]) => ({ k, label })), presets: MATCH_PRESETS,
        ev: (pay, vals) => matchDealer(fullCounts(vals.deckId, vals.decks).cnt, pay).ev,
        calc: vals => { const m0 = matchDealer(fullCounts('std52', 6).cnt, MATCH_PRESETS[0].pays), m1 = matchDealer(fullCounts(vals.deckId, vals.decks).cnt, MATCH_PRESETS[0].pays), f = m1.ret > 0 ? (m0.ev + 1 - m1.pAny) / m1.ret : 1; return { suited: GS.util.roundPay(MATCH_PRESETS[0].pays.suited * f), unsuited: GS.util.roundPay(MATCH_PRESETS[0].pays.unsuited * f) }; },
        note: (pay, vals) => { const o = matchDealer(fullCounts(vals.deckId, vals.decks).cnt, pay); return 'P(any match) ' + fmtPct(o.pAny, 2) + ' · P(a suited match) ' + fmtPct(o.pSuited, 3) + ' · both cards match ' + fmtPct(o.p.S2 + o.p.SU + o.p.U2, 3) + ' (each matching card is paid). Suited matches need identical cards, so a single deck has none.'; } },
      { key: 'pay_ou', type: 'paytable', label: 'Over / Under 13', rows: PAYROWS.ou.map(([k, label]) => ({ k, label })), presets: OU_PRESETS,
        note: (pay, vals) => { const { cnt } = fullCounts(vals.deckId, vals.decks); const o = overUnder(cnt, pay); return 'Over: P ' + fmtPct(o.pOver, 2) + ' → ' + U.edgeText(o.evOver) + ' · Under: P ' + fmtPct(o.pUnder, 2) + ' → ' + U.edgeText(o.evUnder) + ' · exactly 13: ' + fmtPct(o.p13, 2); } },
      { type: 'note', label: 'Every edge shown here is exact for the deck and number of decks selected above. <b>⚙ Calculated from the deck’s odds</b> rescales the standard table to the probabilities of your deck, keeping the standard house edge — useful for custom decks where the usual pays would be far too generous or too stingy. Changing rules shuffles a fresh shoe.' }];
    const values = Object.assign({}, R, { bjPay: { bj: R.bjPays }, sides: R.sides.map(s => (s === 'over' || s === 'under' ? 'ou' : s)) });
    Object.keys(R.pay).forEach(k => { values['pay_' + k] = R.pay[k]; });
    U.rulesModal('Blackjack table rules', fields, values, v => {
      if (!(v.bjPay.bj > 0)) return 'Blackjack must pay more than 0';
      const pay = {};
      Object.keys(R.pay).forEach(k => { pay[k] = v['pay_' + k] || R.pay[k]; delete v['pay_' + k]; });
      R.bjPays = v.bjPay.bj; delete v.bjPay;
      v.autoPay = !!v.autoPay;
      Object.assign(R, v, { pay });
      SIDE_ORDER.forEach(id => { if (!offered(id) && spots[id].amount) { GS.wallet.credit(spots[id].amount); spots[id].set(0); } if (!offered(id) && group.last) delete group.last[id]; });
      GS.util.store(RKEY, R);
      basicCache.clear();
      newShoe(); clearTable(); renderPrint(); renderShoe(); ensureEdge(); renderOdds(); refreshButtons();
      U.toast('New shoe with updated rules', 'ok');
    }, { xwide: true, extra: h('button', { class: 'btn ctl', onclick: () => { R = Object.assign(R, clone(DEFAULT_R)); GS.util.store(RKEY, R); document.querySelector('.modal-overlay').remove(); openRules(); } }, 'Reset to defaults') });
  }
  // A side-bet pay-table field: live edge for the form's deck, and a table calculated from that deck's odds
  const refSide = {};
  function sideField(id, label, presets, fn) {
    const rows = PAYROWS[id];
    const ref = vals => {   // the default table on six standard decks is the reference shape and edge
      const key = id + '|' + vals.h17;
      if (!refSide[key]) { const { d, cnt } = fullCounts('std52', 6); refSide[key] = fn(cnt, presets[0].pays, d, vals); }
      return refSide[key];
    };
    return {
      key: 'pay_' + id, type: 'paytable', label, rows: rows.map(([k, l]) => ({ k, label: l })), presets,
      ev: (pay, vals) => { const { d, cnt } = fullCounts(vals.deckId, vals.decks); return fn(cnt, pay, d, vals).ev; },
      calc: vals => {
        const { d, cnt } = fullCounts(vals.deckId, vals.decks);
        const r = ref(vals), now = fn(cnt, presets[0].pays, d, vals);
        return GS.util.scalePays({ keys: rows.map(x => x[0]), refPays: presets[0].pays, refP: r.p, newP: now.p, targetEdge: -r.ev }).pays;
      },
      note: (pay, vals) => {
        const { d, cnt } = fullCounts(vals.deckId, vals.decks);
        const o = fn(cnt, pay, d, vals);
        return 'P(win) ' + fmtPct(o.pAny, 2) + ' — ' + rows.map(([k, l]) => l + ' ' + (o.p[k] > 0 ? fmtPct(o.p[k], o.p[k] < 0.001 ? 4 : 2) : '<span class="muted">impossible</span>')).join(' · ') +
          (d.standard ? '' : ' <span class="muted">(' + d.name + ' × ' + vals.decks + ')</span>');
      }
    };
  }
  function useElement(kind, id) {
    if (kind !== 'decks') return;
    R.deckId = id; GS.util.store(RKEY, R); basicCache.clear();
    if (els.deckSel) els.deckSel.sync();
    if (shoe) { if (phase !== 'bet' && phase !== 'done') return; newShoe(); clearTable(); renderPrint(); renderShoe(); ensureEdge(); renderOdds(); }
  }

  function showChart() {
    const body = h('div', { class: 'bj-chart-wrap' });
    const prog = U.progress('Computing the optimal strategy for these rules…');
    body.appendChild(prog.el);
    const out = {};
    const tok = { cancelled: false };
    U.modal('Strategy chart — ' + (deck.standard ? '' : deck.name + ', ') + R.decks + ' deck' + (R.decks > 1 ? 's' : '') + ', ' + (R.h17 ? 'H17' : 'S17') + ', ' + (R.peek ? 'peek' : 'ENHC'), body, { xwide: true, onClose: () => { tok.cancelled = true; } });
    GS.util.runGen(chartGen(R, deck.counts, out), { token: tok, onTick: () => prog.set(out.progress || 0) }).then(ok => {
      if (!ok) return;
      clear(body);
      const ups = [2, 3, 4, 5, 6, 7, 8, 9, 10, 1];
      const mk = (title, rows, label) => {
        const t = h('table', { class: 'bj-chart' }, h('thead', null, h('tr', null, h('th', null, title), ups.map(u => h('th', null, u === 1 ? 'A' : u === 10 ? 'T' : u)))));
        const tb = h('tbody');
        rows.forEach(([k, row]) => tb.appendChild(h('tr', null, h('th', null, label(k)), ups.map(u => {
          const c = row[u];
          if (!c) return h('td', { class: 'na' }, '—');
          const ttl = Object.keys(c.opts).map(a => ACTION_NAME[a] + ' ' + fmtEV(c.opts[a], 3)).join(' · ');
          return h('td', { class: 'sc-' + c.code, title: ttl }, c.code);
        }))));
        t.appendChild(tb); return t;
      };
      body.appendChild(h('div', { class: 'bj-chart-grid' },
        mk('Hard', Object.entries(out.hard), k => k),
        h('div', null, mk('Soft', Object.entries(out.soft), k => 'A,' + k), mk('Pairs', Object.entries(out.pair).sort((a, b) => (+b[0] === 1) - (+a[0] === 1) || +a[0] - +b[0]), k => +k === 1 ? 'A,A' : +k === 10 ? 'T,T' : k + ',' + k))));
      body.appendChild(h('div', { class: 'bj-legend' }, [['H', 'Hit'], ['S', 'Stand'], ['Dh', 'Double, else hit'], ['Ds', 'Double, else stand'], ['P', 'Split'], ['Rh', 'Surrender, else hit'], ['Rs', 'Surrender, else stand'], ['Rp', 'Surrender, else split']].map(([c, t]) => h('span', null, h('b', { class: 'sc-' + c }, c), ' ' + t))));
      body.appendChild(U.note('Every cell is computed by the same engine the odds panel uses: the exact dealer distribution and the best EV of each action, from a full shoe of these decks with your two cards and the dealer’s up card removed. Hover a cell to see the EVs. ' +
        'Hard totals use a representative two-card hand (e.g. 16 = T+6). Because it is computed rather than memorised, the chart adapts to custom decks and every rule you set.'));
    });
  }

  function clearTable() {
    clear(els.dealerCards); clear(els.hands);
    els.dealerTotal.textContent = ''; els.dealerTotal.className = 'hand-total';
    hands = []; dealerCards = []; holeRevealed = false; insurance = 0;
    if (phase === 'done') phase = 'bet';
    els.msg.textContent = '';
  }

  // ---------- Hand rendering ----------
  function makeHandEl(hand) {
    hand.cardsEl = h('div', { class: 'bj-cards' });
    hand.totalEl = h('span', { class: 'hand-total' });
    hand.betEl = h('span', { class: 'hand-bet' });
    hand.resEl = h('span', { class: 'hand-res' });
    hand.el = h('div', { class: 'bj-hand' }, hand.cardsEl, h('div', { class: 'hand-meta' }, hand.totalEl, hand.betEl, hand.resEl));
    return hand.el;
  }
  function renderHand(hand) {
    const inf = handInfo(hand.cards);
    hand.totalEl.textContent = hand.cards.length ? (inf.soft && inf.total < 21 ? (inf.total - 10) + '/' + inf.total : inf.total) : '';
    hand.totalEl.className = 'hand-total' + (inf.bust ? ' bust' : isBJ(hand) ? ' bj' : '');
    if (isBJ(hand)) hand.totalEl.textContent = 'BJ';
    hand.betEl.textContent = fmtMoney(hand.bet) + (hand.doubled ? ' (2×)' : '');
    hand.el.classList.toggle('active', phase === 'play' && hands[active] === hand);
  }
  function renderAllHands() { els.hands.dataset.n = hands.length; hands.forEach(renderHand); }
  function renderDealerTotal() {
    if (!dealerCards.length) { els.dealerTotal.textContent = ''; return; }
    const vis = holeRevealed || dealerCards.length === 1 || !R.peek ? dealerCards : [dealerCards[0]];
    const inf = handInfo(vis);
    let t = inf.soft && inf.total < 21 && vis.length === 1 ? (inf.total - 10) + '/' + inf.total : String(inf.total);
    if (vis.length === 2 && inf.total === 21) t = 'BJ';
    els.dealerTotal.textContent = t;
    els.dealerTotal.className = 'hand-total' + (inf.bust ? ' bust' : t === 'BJ' ? ' bj' : '');
  }
  function isBJ(hand) { return hand.cards.length === 2 && !hand.fromSplit && handInfo(hand.cards).total === 21; }
  function dealerHasBJ() { return dealerCards.length === 2 && handInfo(dealerCards).total === 21; }

  const dealerHandObj = { cards: null, cardsEl: null };
  async function dealTo(hand, faceDown, caption, ms) {
    // set cards: the opening four by name, every later card (hits, doubles, splits, dealer draws) from the queue
    let want;
    if (hand === dealerHandObj && dealerCards.length < 2) want = rig.card('d' + (dealerCards.length + 1));
    else if (hand !== dealerHandObj && phase === 'dealing' && hands.length === 1 && hand.cards.length < 2) want = rig.card('p' + (hand.cards.length + 1));
    if (want === undefined) want = rig.next('next');
    const c = GS.rig.drawFrom(shoe, want);
    hand.cards.push(c);
    const el = C.renderCard(c, { faceDown });
    hand.cardsEl.appendChild(el);
    if (hand === dealerHandObj) { if (!faceDown) see(c); }
    else see(c);
    GS.sound.play('card');
    renderShoe();
    if (hand !== dealerHandObj) renderHand(hand); else renderDealerTotal();
    if (caption) { renderOdds(); await stepper.step(typeof caption === 'function' ? caption(c) : caption, ms || (faceDown ? 260 : 300)); }
    else await sleep(ms || (faceDown ? 260 : 300));
    return c;
  }
  function upBustText(c) {
    try {
      const comp = compFromCounts(shoe.unseenCounts());
      const D = dealerDist(C.bjVal(c), comp, R.h17, false);
      return ' — from this up card the dealer busts <b>' + fmtPct(D[5], 1) + '</b> of the time';
    } catch (e) { return ''; }
  }

  // ---------- Round flow ----------
  async function deal() {
    if (phase !== 'bet' && phase !== 'done') return;
    if (phase === 'done') clearTable();
    if (spots.main.amount <= 0) {
      if (!(group.last && group.rebet())) { U.toast('Place a bet on the main circle first', 'warn'); spots.main.shake(); return; }
    }
    if (spots.main.amount <= 0) { U.toast('Main bet required', 'warn'); spots.main.shake(); return; }
    if (R.shuffle === 'every') { newShoe(); }
    else if (shoe.needsShuffle) { newShoe(); U.toast('Cut card reached — shuffling a new shoe', 'ok'); }
    group.remember();
    stepper.begin();
    roundWager = group.total(); roundReturn = 0; roundDesc = []; earlyDone = false;
    roundTheo = spots.main.amount * houseEdge() + SIDE_ORDER.reduce((a, id) => a + spots[id].amount * -freshSide[id].ev, 0);
    busterBet = spots.buster.amount;
    rig.begin();
    phase = 'dealing';
    refreshButtons();
    clear(els.hands); clear(els.dealerCards);
    const hand = { cards: [], bet: spots.main.amount, doubled: false, done: false, fromSplit: false };
    hands = [hand]; active = 0;
    els.hands.appendChild(makeHandEl(hand));
    dealerCards = []; holeRevealed = false;
    dealerHandObj.cards = dealerCards; dealerHandObj.cardsEl = els.dealerCards;
    renderAllHands();
    await dealTo(hand, false, c => 'Your first card: <b>' + C.strHtml(c) + '</b>');
    await dealTo(dealerHandObj, false, c => 'Dealer’s up card: <b>' + C.strHtml(c) + '</b>' + upBustText(c));
    await dealTo(hand, false, c => 'Your second card: <b>' + C.strHtml(c) + '</b> — you have ' + (isBJ(hand) ? '<b>Blackjack!</b>' : (handInfo(hand.cards).soft ? 'soft ' : 'hard ') + handInfo(hand.cards).total));
    if (R.peek) await dealTo(dealerHandObj, true, 'Dealer’s hole card is dealt face down. It stays in the “unseen” composition used by every probability.');

    settleSidePP(hand.cards);
    settleSide213(hand.cards, dealerCards[0]);
    settleSideRM(hand.cards);
    settleSideOU(hand.cards);
    settleSideLucky(hand.cards, dealerCards[0]);
    settleSideMatch(hand.cards, dealerCards[0]);

    const up = C.bjVal(dealerCards[0]);
    if (up === 1 && R.insurance) {
      phase = 'insurance';
      els.msg.textContent = isBJ(hand) ? 'Dealer shows an Ace — Even money?' : 'Dealer shows an Ace — Insurance?';
      refreshButtons(); renderOdds();
      return;
    }
    await afterInsurance();
  }

  function settleSideLucky(cards, up) {
    const s = spots.lucky; if (!s.amount) return;
    const cl = classifyLucky(cards[0], cards[1], up), names = { s777: 'Suited 7-7-7', s678: 'Suited 6-7-8', n777: '7-7-7', n678: '6-7-8', s21: 'Suited 21', n21: '21', t20: '20', t19: '19' };
    payout(s, cl ? PAYX.lucky[cl] : 0, cl ? 'Lucky Lucky ' + names[cl] + '! ' + PAYX.lucky[cl] + ':1' : 'Lucky Lucky lost');
  }
  function settleSideMatch(cards, up) {
    const s = spots.match; if (!s.amount) return;
    let mult = 0, n = 0;
    cards.slice(0, 2).forEach(c => { if (c === up) { mult += PAYX.match.suited; n++; } else if ((c >> 3) === (up >> 3)) { mult += PAYX.match.unsuited; n++; } });
    payout(s, mult, mult ? 'Match the Dealer — ' + n + ' match' + (n > 1 ? 'es' : '') + '! ' + U.payLabel(mult, ':') : 'Match the Dealer lost');
  }
  function settleSideRM(cards) {
    const s = spots.rm; if (!s.amount) return;
    const [a, b] = cards, pay = PAYX.rm;
    let mult = 0, label = 'Royal Match lost';
    if ((a & 7) === (b & 7)) {
      const rs = [a >> 3, b >> 3].sort();
      if (rs[0] === 10 && rs[1] === 11) { mult = pay.royal; label = 'Royal Match! ' + mult + ':1'; }
      else { mult = pay.suited; label = 'Suited match ' + U.payLabel(mult, ':'); }
    }
    payout(s, mult, label);
  }
  function settleSideOU(cards) {
    const t = C.bjVal(cards[0]) + C.bjVal(cards[1]);
    if (spots.over.amount) payout(spots.over, t > 13 ? PAYX.ou.over : 0, t > 13 ? 'Over 13 wins (' + t + ')' : 'Over 13 lost (' + t + ')');
    if (spots.under.amount) payout(spots.under, t < 13 ? PAYX.ou.under : 0, t < 13 ? 'Under 13 wins (' + t + ')' : 'Under 13 lost (' + t + ')');
  }
  // Buster: the dealer's hand is always completed when it is in action
  let busterBet = 0;
  async function finishBuster() {
    if (!busterBet || !spots.buster.amount) return;
    const prev = phase;
    phase = 'dealer'; refreshButtons();
    if (dealerCards.length === 1) { holeRevealed = true; await dealTo(dealerHandObj, false, c => 'Buster bet: the dealer completes the hand — second card <b>' + C.strHtml(c) + '</b>', 420); }
    revealHole();
    const bj = dealerHasBJ();
    if (!bj) for (; ;) {
      const inf = handInfo(dealerCards);
      if (inf.total > 21 || inf.total > 17 || (inf.total === 17 && !(R.h17 && inf.soft))) break;
      await dealTo(dealerHandObj, false, c => 'Buster bet in action — the dealer draws <b>' + C.strHtml(c) + '</b>', 460);
      renderDealerTotal();
    }
    const inf = handInfo(dealerCards), n = dealerCards.length;
    const key = 'c' + Math.min(8, Math.max(3, n));
    const mult = !bj && inf.bust ? PAYX.buster[key] : 0;
    payout(spots.buster, mult, mult ? 'Buster: dealer busts with ' + n + ' cards! ' + U.payLabel(mult, ':') : 'Buster lost (dealer ' + (bj ? 'blackjack' : inf.total) + ')');
    busterBet = 0;
    phase = prev;
  }
  function settleSidePP(cards) {
    const s = spots.pp; if (!s.amount) return;
    const pay = PAYX.pp;
    const [a, b] = cards; let mult = 0, label = 'Perfect Pairs lost';
    if ((a >> 3) === (b >> 3)) {
      if ((a & 7) === (b & 7)) { mult = pay.perfect; label = 'Perfect Pair! ' + mult + ':1'; }
      else if (C.colorOf(a) === C.colorOf(b)) { mult = pay.colored; label = 'Colored Pair ' + mult + ':1'; }
      else { mult = pay.mixed; label = 'Mixed Pair ' + mult + ':1'; }
    }
    payout(s, mult, label);
  }
  function settleSide213(cards, up) {
    const s = spots.t213; if (!s.amount) return;
    const pay = PAYX.t213;
    const cl = classify213(cards[0], cards[1], up, GS.eval.straightTable(deck.rankMask, 3));
    const names = { suitedTrips: 'Suited Trips', straightFlush: 'Straight Flush', trips: 'Three of a Kind', straight: 'Straight', flush: 'Flush' };
    payout(s, cl ? pay[cl] : 0, cl ? '21+3 ' + names[cl] + '! ' + pay[cl] + ':1' : '21+3 lost');
  }
  function settleSideLL(cards, dealerBJ) {
    settleSideKB(cards, dealerBJ);
    const s = spots.ll; if (!s.amount) return;
    const pay = PAYX.ll;
    let cl = classifyLL(cards[0], cards[1]);
    if (cl === 'qhPair' && dealerBJ) cl = 'qhDealerBJ';
    const names = { qhDealerBJ: 'Q♥ pair + dealer BJ', qhPair: 'Q♥ pair', matched: 'Matched 20', suited: 'Suited 20', any: 'Any 20' };
    payout(s, cl ? pay[cl] : 0, cl ? 'Lucky Ladies ' + names[cl] + '! ' + pay[cl] + ':1' : 'Lucky Ladies lost');
  }
  function settleSideKB(cards, dealerBJ) {
    const s = spots.kb; if (!s.amount) return;
    let cl = classifyKB(cards[0], cards[1]);
    if (cl === 'ksPair' && dealerBJ) cl = 'ksDealerBJ';
    const names = { ksDealerBJ: 'K♠ K♠ + dealer BJ', ksPair: 'K♠ K♠', kPair: 'Suited kings', qjtPair: 'Suited pair', suited: 'Suited 20', any: 'Any 20' };
    payout(s, cl ? PAYX.kb[cl] : 0, cl ? 'King’s Bounty ' + names[cl] + '! ' + PAYX.kb[cl] + ':1' : 'King’s Bounty lost');
  }
  function payout(spot, mult, label) {
    const amt = spot.amount;
    const ret = mult > 0 ? round2(amt * (1 + mult)) : 0;
    if (ret > 0) { GS.wallet.credit(ret); roundReturn += ret; if (!U.apActive || mult >= 25) U.toast(label, 'ok'); GS.sound.play(mult >= 25 ? 'bigwin' : 'win'); }
    spot.showResult(ret, amt);
    roundDesc.push(label);
    spot.set(0);
  }

  async function insuranceDecision(take) {
    if (phase !== 'insurance') return;
    const hand = hands[0];
    const odds0 = currentInsurance();
    if (take) {
      const amt = round2(hand.bet / 2);
      if (!GS.wallet.debit(amt)) { U.toast('Insufficient funds for insurance', 'err'); return; }
      insurance = amt; roundWager += amt; roundTheo += amt * -odds0.ev;
    }
    GS.wallet.recordDecision('blackjack', (odds0.ev > 0) === take, take ? Math.max(0, -odds0.ev) * hand.bet / 2 : Math.max(0, odds0.ev) * hand.bet / 2);
    phase = 'dealing'; refreshButtons();
    await afterInsurance();
  }

  // Early surrender (peek game, dealer shows A or T): decide before the peek
  function earlyEVs() {
    const hand = hands[0];
    const cnt = unseenCounts(), comp = compFromCounts(cnt);
    const up = C.bjVal(dealerCards[0]);
    const N = compTotal(comp);
    const pd = up === 1 ? comp[10] / N : comp[1] / N;
    const D = dealerDist(up, comp, R.h17, true);
    const E = makeEval(comp, D, evalOpts(R, up === 1 ? 10 : 1));
    const inf = handInfo(hand.cards);
    const opts = { S: E.stand(inf.hard, inf.ace), H: E.hit(inf.hard, inf.ace) };
    if (canDoubleTotal(R, inf.hard, inf.soft) && GS.wallet.canAfford(hand.bet)) opts.D = E.dbl(inf.hard, inf.ace);
    if (C.bjVal(hand.cards[0]) === C.bjVal(hand.cards[1]) && R.maxHands >= 2 && GS.wallet.canAfford(hand.bet)) opts.P = E.split(C.bjVal(hand.cards[0]));
    let bk = 'S'; for (const k in opts) if (opts[k] > opts[bk]) bk = k;
    const cont = -pd + (1 - pd) * opts[bk];
    return { pd, cont, sur: -0.5, best: -0.5 > cont ? 'R' : 'C', play: bk, opts };
  }
  async function earlyDecision(surrender) {
    if (phase !== 'early') return;
    const e = earlyEVs();
    const hand = hands[0];
    const loss = Math.max(0, (e.best === 'R' ? e.sur : e.cont) - (surrender ? e.sur : e.cont)) * hand.bet;
    GS.wallet.recordDecision('blackjack', loss < 1e-9, loss);
    earlyDone = true;
    if (surrender) {
      hand.done = true; hand.surrendered = true;
      hand.resEl.textContent = 'SURRENDER'; hand.resEl.className = 'hand-res push';
      revealHole();
      settleSideLL(hand.cards, dealerHasBJ());
      const ret = round2(hand.bet / 2); GS.wallet.credit(ret); roundReturn += ret;
      if (insurance && dealerHasBJ()) { const r = insurance * 3; GS.wallet.credit(r); roundReturn += r; roundDesc.push('Insurance paid 2:1'); }
      else if (insurance) roundDesc.push('Insurance lost');
      spots.main.showResult(ret, hand.bet);
      endRound('Surrendered<small>Half your bet returned' + (dealerHasBJ() ? ' — the dealer had blackjack' : '') + '</small>', 'push');
      return;
    }
    phase = 'dealing'; refreshButtons();
    await afterInsurance();
  }

  async function afterInsurance() {
    const hand = hands[0];
    const up = C.bjVal(dealerCards[0]);
    if (R.peek) {
      if ((up === 1 || up === 10) && R.surrender === 'early' && !earlyDone && !isBJ(hand)) {
        phase = 'early';
        els.msg.textContent = 'Early surrender is offered before the dealer checks for blackjack';
        refreshButtons(); renderOdds();
        return;
      }
      const dealerBJ = dealerHasBJ();
      if (up === 1 || up === 10) {
        els.msg.textContent = 'Dealer peeks for blackjack…';
        await stepper.step('The dealer peeks under the ' + (up === 1 ? 'ace' : 'ten') + ' for blackjack. P(dealer blackjack) right now: <b>' + fmtPct(currentInsurance(up).p, 2) + '</b>', 650);
      }
      if (dealerBJ) {
        revealHole();
        els.msg.textContent = 'Dealer has Blackjack';
        if (insurance) { const r = insurance * 3; GS.wallet.credit(r); roundReturn += r; roundDesc.push('Insurance paid 2:1'); U.toast('Insurance pays 2:1', 'ok'); }
        settleSideLL(hand.cards, true);
        const ret = isBJ(hand) ? hand.bet : 0;
        if (ret) GS.wallet.credit(ret);
        roundReturn += ret;
        hand.resEl.textContent = isBJ(hand) ? 'PUSH' : 'LOSE'; hand.resEl.className = 'hand-res ' + (isBJ(hand) ? 'push' : 'lose');
        spots.main.showResult(ret, hand.bet);
        endRound(isBJ(hand) ? 'Push — both have Blackjack' : 'Dealer Blackjack', isBJ(hand) ? 'push' : 'lose');
        return;
      }
      if (insurance) { roundDesc.push('Insurance lost'); insurance = 0; }
      if (up === 1 || up === 10) els.msg.textContent = 'No dealer blackjack';
      settleSideLL(hand.cards, false);
      if (isBJ(hand)) {
        revealHole();
        const ret = round2(hand.bet * (1 + R.bjPays));
        GS.wallet.credit(ret); roundReturn += ret;
        hand.resEl.textContent = 'BLACKJACK'; hand.resEl.className = 'hand-res win';
        spots.main.showResult(ret, hand.bet);
        GS.sound.play('bigwin');
        endRound('Blackjack! +' + fmtMoney(ret - hand.bet), 'big');
        return;
      }
    } else {
      // European no-hole-card: a player natural is paid at once unless the dealer could still make blackjack
      if (isBJ(hand)) {
        hand.done = true;
        if (up !== 1 && up !== 10) {
          settleSideLL(hand.cards, false);
          const ret = round2(hand.bet * (1 + R.bjPays));
          GS.wallet.credit(ret); roundReturn += ret;
          hand.resEl.textContent = 'BLACKJACK'; hand.resEl.className = 'hand-res win';
          spots.main.showResult(ret, hand.bet);
          GS.sound.play('bigwin');
          endRound('Blackjack! +' + fmtMoney(ret - hand.bet), 'big');
          return;
        }
        els.msg.textContent = 'Blackjack — waiting for the dealer’s second card';
        await dealerPlay();
        return;
      }
    }
    phase = 'play'; active = 0;
    els.msg.textContent = '';
    renderAllHands(); refreshButtons(); renderOdds();
  }

  function revealHole() {
    if (holeRevealed || dealerCards.length < 2) return;
    holeRevealed = true;
    see(dealerCards[1]);
    const el = els.dealerCards.children[1];
    if (el) C.reveal(el, dealerCards[1]);
    GS.sound.play('flip');
    renderDealerTotal();
  }

  function surrenderOpenNow(hand) {
    if (hands.length !== 1 || hand.fromSplit || hand.cards.length !== 2) return false;
    if (!R.peek) return R.surrender !== 'none';
    if (R.surrender === 'late') return true;
    if (R.surrender === 'early') { const up = C.bjVal(dealerCards[0]); return up !== 1 && up !== 10; }
    return false;
  }
  function availableActions(hand) {
    const inf = handInfo(hand.cards);
    const two = hand.cards.length === 2;
    const acesLocked = hand.splitAces && !R.hsa;
    const a = { H: !hand.done && inf.total < 21 && !acesLocked, S: !hand.done };
    a.D = !hand.done && two && !acesLocked && (!hand.fromSplit || R.das) && canDoubleTotal(R, inf.hard, inf.soft) && GS.wallet.canAfford(hand.bet);
    a.P = !hand.done && two && C.bjVal(hand.cards[0]) === C.bjVal(hand.cards[1]) && hands.length < R.maxHands && (!hand.splitAces || R.rsa) && GS.wallet.canAfford(hand.bet);
    a.R = !hand.done && surrenderOpenNow(hand);
    return a;
  }

  // Fresh-shoe ("basic strategy") best action for these exact cards — computed, so it adapts to any rules/deck
  function basicFor(hand, upCard, av) {
    const key = hand.cards.map(C.bjVal).sort((a, b) => a - b).join(',') + '|' + C.bjVal(upCard) + '|' + ['H', 'D', 'P', 'R'].map(k => av[k] ? 1 : 0).join('');
    if (basicCache.has(key)) return basicCache.get(key);
    const full = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) full[i] = deck.counts[i] * R.decks;
    const comp = compFromCounts(full);
    hand.cards.forEach(c => { comp[C.bjVal(c)] = Math.max(0, comp[C.bjVal(c)] - 1); });
    const up = C.bjVal(upCard); comp[up] = Math.max(0, comp[up] - 1);
    const r = evsFor(hand, up, comp, av);
    basicCache.set(key, r.best);
    return r.best;
  }
  function evsFor(hand, up, comp, av) {
    const holeEx = R.peek ? (up === 1 ? 10 : up === 10 ? 1 : 0) : 0;
    const D = dealerDist(up, comp, R.h17, R.peek);
    const E = makeEval(comp, D, evalOpts(R, holeEx));
    const inf = handInfo(hand.cards);
    const ev = {};
    ev.S = E.stand(inf.hard, inf.ace);
    if (av.H) ev.H = E.hit(inf.hard, inf.ace);
    if (av.D) ev.D = E.dbl(inf.hard, inf.ace);
    if (av.P) ev.P = E.split(C.bjVal(hand.cards[0]));
    if (av.R) ev.R = -0.5;
    let best = 'S';
    for (const k in ev) if (ev[k] > ev[best] + 1e-12) best = k;
    return { ev, best, D, E, inf };
  }

  function currentEVs() {
    const hand = hands[active];
    if (!hand || phase !== 'play') return null;
    const comp = compFromCounts(unseenCounts());
    const up = C.bjVal(dealerCards[0]);
    const av = availableActions(hand);
    const r = evsFor(hand, up, comp, av);
    return Object.assign(r, { comp, up, av, hand });
  }

  async function act(a) {
    if (phase !== 'play') return;
    const hand = hands[active];
    const av = availableActions(hand);
    if (!av[a]) return;
    const cur = currentEVs();
    if (cur && cur.ev[a] !== undefined) {
      const loss = (cur.ev[cur.best] - cur.ev[a]) * hand.bet;
      GS.wallet.recordDecision('blackjack', loss < 1e-9, loss);
      if (loss > 1e-9) els.msg.textContent = 'Engine preferred ' + ACTION_NAME[cur.best] + ' (EV ' + fmtEV(cur.ev[cur.best]) + ' vs ' + fmtEV(cur.ev[a]) + ')';
      else els.msg.textContent = '';
    }
    phase = 'dealing'; refreshButtons();
    if (a === 'H') {
      await dealTo(hand, false, c => 'You hit and draw <b>' + C.strHtml(c) + '</b> — total ' + handInfo(hand.cards).total + (handInfo(hand.cards).bust ? ' (bust)' : ''));
      const inf = handInfo(hand.cards);
      if (inf.bust) { hand.done = true; hand.resEl.textContent = 'BUST'; hand.resEl.className = 'hand-res lose'; GS.sound.play('lose'); }
      else if (inf.total === 21) hand.done = true;
    } else if (a === 'S') {
      hand.done = true;
    } else if (a === 'D') {
      if (!GS.wallet.debit(hand.bet)) { U.toast('Insufficient funds', 'err'); phase = 'play'; refreshButtons(); return; }
      roundWager += hand.bet; roundTheo += hand.bet * houseEdge();
      hand.bet *= 2; hand.doubled = true;
      await dealTo(hand, false, c => 'Doubled: one card only — <b>' + C.strHtml(c) + '</b>, total ' + handInfo(hand.cards).total);
      hand.cardsEl.lastChild.classList.add('doubled');
      hand.done = true; renderHand(hand);
      if (handInfo(hand.cards).bust) { hand.resEl.textContent = 'BUST'; hand.resEl.className = 'hand-res lose'; }
    } else if (a === 'P') {
      if (!GS.wallet.debit(hand.bet)) { U.toast('Insufficient funds', 'err'); phase = 'play'; refreshButtons(); return; }
      roundWager += hand.bet; roundTheo += hand.bet * houseEdge();
      const c2 = hand.cards.pop();
      hand.cardsEl.removeChild(hand.cardsEl.lastChild);
      const aces = C.bjVal(c2) === 1;
      const nh = { cards: [c2], bet: hand.bet, doubled: false, done: false, fromSplit: true, splitAces: aces };
      hand.fromSplit = true; hand.splitAces = aces;
      hands.splice(active + 1, 0, nh);
      hand.el.after(makeHandEl(nh));
      nh.cardsEl.appendChild(C.renderCard(c2, { noAnim: true }));
      renderAllHands();
      await dealTo(hand, false, c => 'Split — your first hand receives <b>' + C.strHtml(c) + '</b>');
      afterSplitCard(hand);
    } else if (a === 'R') {
      hand.done = true; hand.surrendered = true;
      hand.resEl.textContent = 'SURRENDER'; hand.resEl.className = 'hand-res push';
    }
    await advance();
  }
  function afterSplitCard(hand) {
    const inf = handInfo(hand.cards);
    if (inf.total === 21) { hand.done = true; return; }
    if (hand.splitAces && !R.hsa) {
      const canRe = R.rsa && C.bjVal(hand.cards[1]) === 1 && hands.length < R.maxHands;
      if (!canRe) hand.done = true;
    }
  }

  async function advance() {
    while (active < hands.length && hands[active].done) {
      active++;
      if (active < hands.length && hands[active].cards.length === 1) {
        renderAllHands();
        await dealTo(hands[active], false, c => 'Next split hand receives <b>' + C.strHtml(c) + '</b>');
        afterSplitCard(hands[active]);
      }
    }
    if (active < hands.length) {
      phase = 'play'; renderAllHands(); refreshButtons(); renderOdds();
      return;
    }
    await dealerPlay();
  }

  async function dealerPlay() {
    phase = 'dealer'; renderAllHands(); refreshButtons();
    await sleep(200);
    if (R.peek) {
      revealHole(); renderOdds();
      await stepper.step('Dealer turns over the hole card: <b>' + C.strHtml(dealerCards[1]) + '</b> — dealer has ' + handInfo(dealerCards).total, 500);
    } else {
      holeRevealed = true;   // the second card is dealt face up — it never goes back into the unseen composition
      await dealTo(dealerHandObj, false, c => 'Dealer’s second card (no hole card): <b>' + C.strHtml(c) + '</b> — dealer has ' + (dealerHasBJ() ? '<b>Blackjack</b>' : handInfo(dealerCards).total), 500);
      renderDealerTotal();
    }
    if (!R.peek && dealerHasBJ()) { await settle(); return; }
    const live = hands.some(hd => !hd.surrendered && !handInfo(hd.cards).bust && !isBJ(hd));
    if (live) {
      for (; ;) {
        const inf = handInfo(dealerCards);
        if (inf.total > 21) break;
        if (inf.total > 17 || (inf.total === 17 && !(R.h17 && inf.soft))) break;
        await dealTo(dealerHandObj, false, c => {
          const i2 = handInfo(dealerCards);
          return 'Dealer draws <b>' + C.strHtml(c) + '</b> — ' + (i2.bust ? 'busts with ' + i2.total : (i2.soft ? 'soft ' : '') + i2.total + (i2.total >= 17 && !(R.h17 && i2.soft && i2.total === 17) ? ', stands' : ', must hit'));
        }, 520);
        renderDealerTotal();
      }
    }
    await settle();
  }

  function settle() {
    const d = handInfo(dealerCards);
    const dBJ = dealerHasBJ();
    let net = 0;
    if (!R.peek) {
      settleSideLL(hands[0].cards, dBJ);
      if (insurance) { if (dBJ) { const r = insurance * 3; GS.wallet.credit(r); roundReturn += r; roundDesc.push('Insurance paid 2:1'); } else roundDesc.push('Insurance lost'); }
    }
    hands.forEach(hd => {
      const p = handInfo(hd.cards);
      let ret = 0, res;
      if (hd.surrendered) { ret = hd.bet / 2; res = 'SURRENDER'; }
      else if (isBJ(hd)) { if (dBJ) { ret = hd.bet; res = 'PUSH'; } else { ret = round2(hd.bet * (1 + R.bjPays)); res = 'BLACKJACK'; } }
      else if (dBJ) { ret = 0; res = 'LOSE'; }
      else if (p.bust) { ret = 0; res = 'BUST'; }
      else if (d.bust || p.total > d.total) { ret = hd.bet * 2; res = 'WIN'; }
      else if (p.total === d.total) { ret = hd.bet; res = 'PUSH'; }
      else { ret = 0; res = 'LOSE'; }
      ret = round2(ret);
      if (ret) GS.wallet.credit(ret);
      roundReturn += ret;
      net += ret - hd.bet;
      hd.resEl.textContent = res;
      hd.resEl.className = 'hand-res ' + (ret > hd.bet ? 'win' : ret === hd.bet || hd.surrendered ? 'push' : 'lose');
      U.floatText(hd.el, ret > hd.bet ? '+' + fmtMoney(ret - hd.bet) : ret === hd.bet ? 'Push' : '−' + fmtMoney(hd.bet - ret), ret > hd.bet ? 'win' : ret === hd.bet ? 'push' : 'lose');
    });
    const dtxt = dBJ ? 'Dealer has Blackjack' : d.bust ? 'Dealer busts with ' + d.total : 'Dealer has ' + d.total;
    const type = net > 0 ? 'win' : net < 0 ? 'lose' : 'push';
    GS.sound.play(type === 'win' ? 'win' : type === 'lose' ? 'lose' : 'push');
    return endRound((net > 0 ? 'You win ' + fmtMoney(net) : net < 0 ? 'You lose ' + fmtMoney(-net) : 'Push') + '<small>' + dtxt + '</small>', type);
  }

  async function endRound(bannerHtml, type) {
    if (busterBet && spots.buster.amount) { phase = 'dealer'; U.banner(els.felt, bannerHtml, type); await finishBuster(); }
    else U.banner(els.felt, bannerHtml, type);
    phase = 'done';
    group.reset();
    stepper.bar.hidden = true;
    roundDesc.unshift(hands.map(hd => hd.cards.map(C.str).join(' ')).join(' | ') + ' vs ' + dealerCards.map(C.str).join(' '));
    GS.wallet.recordRound('blackjack', { wager: roundWager, returned: roundReturn, theo: roundTheo, desc: roundDesc.join(' · ') });
    if (!holeRevealed && dealerCards.length > 1) revealHole();
    renderAllHands(); refreshButtons(); renderOdds();
  }

  function refreshButtons() {
    const b = els.btn;
    const betting = phase === 'bet' || phase === 'done';
    Object.values(b).forEach(x => { x.hidden = true; x.classList.remove('recommended'); });
    if (betting) { b.deal.hidden = false; b.deal.firstChild.textContent = phase === 'done' && spots.main.amount <= 0 && group.last ? 'Rebet & Deal ' : 'Deal '; }
    const inPlay = phase === 'play' || phase === 'dealing' || (phase === 'dealer' && hands.length > 0);
    if (inPlay) {
      const hand = hands[active];
      const av = phase === 'play' && hand ? availableActions(hand) : {};
      [b.hit, b.stand, b.dbl, b.split].forEach(x => { x.hidden = false; });
      b.surr.hidden = !(R.surrender !== 'none' && (!R.peek || R.surrender === 'late' || (R.surrender === 'early' && C.bjVal(dealerCards[0] || 0) !== 1 && C.bjVal(dealerCards[0] || 0) !== 10)));
      b.hit.disabled = !av.H; b.stand.disabled = !av.S; b.dbl.disabled = !av.D; b.split.disabled = !av.P; b.surr.disabled = !av.R;
      if (phase === 'play') { const cur = currentEVs(); if (cur) ({ H: b.hit, S: b.stand, D: b.dbl, P: b.split, R: b.surr })[cur.best].classList.add('recommended'); }
    }
    if (phase === 'insurance') {
      b.ins.hidden = b.noins.hidden = false;
      b.ins.textContent = (isBJ(hands[0]) ? 'Even Money' : 'Insurance') + ' (' + fmtMoney(hands[0].bet / 2) + ')';
      b.noins.textContent = isBJ(hands[0]) ? 'No Even Money' : 'No Insurance';
      (currentInsurance().ev > 0 ? b.ins : b.noins).classList.add('recommended');
    }
    if (phase === 'early') {
      b.esur.hidden = b.econt.hidden = false;
      (earlyEVs().best === 'R' ? b.esur : b.econt).classList.add('recommended');
    }
  }

  function currentInsurance(upVal) {
    const comp = compFromCounts(unseenCounts());
    const N = compTotal(comp);
    const need = (upVal || 1) === 10 ? 1 : 10;
    const p = comp[need] / N;
    return { p, ev: 3 * p - 1, tens: comp[10], N };
  }

  // =====================================================================
  //  ODDS PANEL
  // =====================================================================
  function renderOdds() {
    if (!odds) return;
    const nodes = [];
    try {
      if (phase === 'play') nodes.push(...playOdds());
      else if (phase === 'insurance') nodes.push(...insuranceOdds());
      else if (phase === 'early') nodes.push(...earlyOdds());
      else if ((phase === 'dealer' || phase === 'dealing') && dealerCards.length >= 1) nodes.push(...dealerOdds());
      nodes.push(...shoeOdds());
      nodes.push(...sideBetOdds());
      nodes.push(edgeSection());
    } catch (e) { console.error(e); nodes.push(U.note('Odds engine error: ' + e.message, 'warn')); }
    odds.set(nodes);
  }

  function dealerChart(D, upLabel, title) {
    const s = U.section(title || 'Dealer final hand', { badge: upLabel, key: 'dealer' });
    const items = [17, 18, 19, 20, 21].map((t, i) => ({ label: String(t), p: D[i] }));
    if (D[6] > 0) items.push({ label: 'BJ', p: D[6], cls: 'bad' });
    items.push({ label: 'Bust', p: D[5], cls: 'good' });
    s.body.appendChild(U.columnChart(items, { d: 1 }));
    return s;
  }
  function sumD(D, pred) { let s = 0; for (let t = 17; t <= 21; t++) if (pred(t)) s += D[t - 17]; return s; }

  function playOdds() {
    const cur = currentEVs();
    if (!cur) return [];
    const { ev, best, D, inf, comp, up, av, hand } = cur;
    const out = [];
    const N = compTotal(comp);
    const bs = basicFor(hand, dealerCards[0], av);
    const evStr = x => U.evSpan(x) + ' <span class="muted-s">(' + (x * hand.bet >= 0 ? '+' : '−') + fmtMoney(Math.abs(x * hand.bet)) + ')</span>';
    let detail = 'Expected value ' + evStr(ev[best]) + ' per hand.';
    if (bs !== best && ev[bs] !== undefined) detail += '<br><b class="gold">Shoe-based deviation:</b> from a full shoe the best play is <b>' + ACTION_NAME[bs] + '</b>, but the cards already dealt make <b>' + ACTION_NAME[best] + '</b> better by ' + fmtEV(ev[best] - ev[bs]) + ' units.';
    else detail += '<br>Agrees with basic strategy for these rules.';
    out.push(U.recommend(ACTION_NAME[best], detail));
    const sn = setNextSection(cur);
    if (sn) out.push(sn);

    const s = U.section('Expected value of each action', { badge: 'units of bet', key: 'decision' });
    const rows = ['S', 'H', 'D', 'P', 'R'].map(k => {
      const has = ev[k] !== undefined;
      const regret = has ? ev[best] - ev[k] : 0;
      return { cls: !has ? 'na' : k === best ? 'best' : '', cells: [ACTION_NAME[k] + (k === bs ? ' <span class="tag">basic</span>' : ''), has ? U.evSpan(ev[k]) : '—', has ? fmtMoney(ev[k] * hand.bet) : '', has ? (regret < 1e-9 ? '<span class="gold">best</span>' : '−' + regret.toFixed(3)) : ''] };
    });
    s.body.appendChild(U.table(['Action', 'EV', '$ EV', 'Cost'], rows));
    const peekTxt = R.peek ? (up === 1 || up === 10 ? ' and known not to give the dealer blackjack' : '') : ' — no hole card yet, so a dealer natural still beats you (including doubles and splits)';
    s.body.appendChild(U.note('“Cost” = EV given up versus the best play. EVs use the exact remaining shoe (' + N + ' unseen cards' + (R.peek ? ', dealer hole card treated as unknown' : '') + peekTxt + ').'));
    const totalNow = inf.total;
    s.body.appendChild(U.formula('Stand EV', [
      'EV(stand, ' + totalNow + ') = P(dealer bust) + Σ<sub>d&lt;' + totalNow + '</sub> P(D=d) − Σ<sub>d&gt;' + totalNow + '</sub> P(D=d)' + (D[6] > 0 ? ' − P(dealer BJ)' : ''),
      '= ' + D[5].toFixed(4) + ' + ' + sumD(D, t => t < totalNow).toFixed(4) + ' − ' + sumD(D, t => t > totalNow).toFixed(4) + (D[6] > 0 ? ' − ' + D[6].toFixed(4) : '') + ' = <span class="r">' + fmtEV(ev.S, 4) + '</span>']));
    if (ev.H !== undefined) s.body.appendChild(U.formula('Hit EV (recursive)', [
      'EV(hit, h) = Σ<sub>c∈{A..10}</sub> P(c) · max[ EV(stand, h+c), EV(hit, h+c) ]',
      R.peek && (up === 1 || up === 10) ? 'P(c) = (n<sub>c</sub> − P(hole = c)) / (N − 1): the peek tells us the hole card is not a ' + (up === 1 ? 'ten' : 'ace') + ', so the cards you draw are slightly richer in them.' : 'P(c) = n<sub>c</sub> / N, e.g. P(10) = ' + comp[10] + '/' + N + ' = ' + (comp[10] / N).toFixed(4),
      'Recursion ends at 21 or bust (EV = −1). Result: <span class="r">' + fmtEV(ev.H, 4) + '</span>']));
    if (ev.D !== undefined) s.body.appendChild(U.formula('Double EV', ['EV(double) = 2 · Σ<sub>c</sub> P(c) · EV(stand, h+c)  <span class="c">(exactly one card, twice the bet)</span>', '= <span class="r">' + fmtEV(ev.D, 4) + '</span>']));
    if (ev.P !== undefined) s.body.appendChild(U.formula('Split EV', ['EV(split) ≈ 2 · Σ<sub>c</sub> P(c) · max[stand, hit' + (R.das ? ', double' : '') + '](' + C.bjVal(hand.cards[0]) + '+c)', C.bjVal(hand.cards[0]) === 1 && !R.hsa ? '<span class="c">Split aces receive one card each.</span>' : '<span class="c">Resplits are not modelled (slightly conservative).</span>', '= <span class="r">' + fmtEV(ev.P, 4) + '</span>']));
    if (ev.R !== undefined) s.body.appendChild(U.formula('Surrender EV', ['EV(surrender) = −½ (forfeit half the bet) = <span class="r">−0.5000</span>', 'Surrender beats the best other play when that play is worse than −0.5, i.e. you would win less than 25% of the time.']));
    out.push(s.el);

    const s2 = U.section('Your hand', { badge: (inf.soft ? 'Soft ' : 'Hard ') + inf.total });
    let pBust = 0, p21 = 0;
    for (let v = 1; v <= 10; v++) {
      const q = comp[v] / N;
      const nh = inf.hard + v, na = inf.ace || v === 1;
      const t = na && nh + 10 <= 21 ? nh + 10 : nh;
      if (nh > 21) pBust += q; else if (t === 21) p21 += q;
    }
    const pStandWin = D[5] + sumD(D, t => t < inf.total);
    const pStandPush = sumD(D, t => t === inf.total);
    s2.body.appendChild(U.statGrid([
      { label: 'Bust if hit', value: fmtPct(pBust, 1), cls: pBust > 0.5 ? 'neg' : '' },
      { label: 'Make 21 next card', value: fmtPct(p21, 1), cls: 'gold' },
      { label: 'Dealer busts', value: fmtPct(D[5], 1), cls: 'pos' }]));
    s2.body.appendChild(U.note('If you stand on ' + inf.total + ':'));
    s2.body.appendChild(U.stackBar([
      { p: pStandWin, color: 'var(--green)', label: 'Win', short: 'W' },
      { p: pStandPush, color: 'var(--blue)', label: 'Push', short: 'P' },
      { p: 1 - pStandWin - pStandPush, color: 'var(--red)', label: 'Lose', short: 'L' }]));
    s2.body.appendChild(U.formula('Bust probability', [
      'P(bust | hit) = Σ<sub>c : hard+c &gt; 21</sub> n<sub>c</sub> / N' + (inf.soft ? '  <span class="c">(soft hand: the ace re-counts as 1, so one card cannot bust)</span>' : ''),
      '= ' + Math.round(pBust * N) + ' / ' + N + ' = <span class="r">' + fmtPct(pBust, 2) + '</span>']));
    out.push(s2.el);
    const dc = dealerChart(D, 'Up card ' + C.RANK_LABEL[dealerCards[0] >> 3]);
    dc.body.appendChild(U.formula('Dealer outcome probabilities', [
      'Exhaustive recursion over every draw sequence the dealer can make from the current shoe, without replacement:',
      'P(seq) = Π<sub>i</sub> (n<sub>c<sub>i</sub></sub> − used) / (N − i)',
      'Dealer ' + (R.h17 ? 'hits' : 'stands on') + ' soft 17; ' + (R.peek ? 'hole card conditioned on no blackjack after the peek.' : 'no peek, so dealer blackjack is included.'),
      'P(dealer bust | up ' + C.RANK_LABEL[dealerCards[0] >> 3] + ') = <span class="r">' + fmtPct(D[5], 2) + '</span>']));
    out.push(dc.el);
    return out;
  }

  // The next card is set (🎛 Set cards, "Next cards" queue): what hitting or doubling now gives for certain.
  // The EV table below stays the honest decision (the card unknown); this shows the rigged outcome next to it.
  function setNextSection(cur) {
    if (!rig || !rig.armed()) return null;
    const up = rig.upcoming('next');
    const c = up[0];
    if (c === undefined || c === null || !(shoe.unseenCounts()[c] > 0)) return null;
    const { ev, D, hand } = cur;
    const standOn = t => t > 21 ? -1 : D[5] + sumD(D, x => x < t) - sumD(D, x => x > t) - D[6];
    const after = handInfo(hand.cards.concat([c]));
    const tot = after.bust ? 'bust (' + after.total + ')' : (after.soft ? 'soft ' : 'hard ') + after.total;
    const s = U.section('Set next card', { badge: '🎛 ' + C.str(c), key: 'setnext', hold: false });
    const rows = [];
    rows.push(['Hit', 'you draw ' + C.strHtml(c) + ' → ' + tot, after.bust ? U.evSpan(-1) : U.evSpan(standOn(after.total)) + ' <span class="muted-s">if you then stand</span>']);
    if (ev.D !== undefined) rows.push(['Double', C.strHtml(c) + ' → ' + tot, U.evSpan(after.bust ? -2 : 2 * standOn(after.total))]);
    rows.push(['Stand', 'the set card goes to the next hand or the dealer', U.evSpan(ev.S)]);
    s.body.appendChild(U.table(['Action', 'With the set card', 'EV'], rows));
    const more = up.slice(1).filter(x => x !== null && x !== undefined);
    s.body.appendChild(U.note('The next card out of the shoe is set to <b>' + C.strHtml(c) + '</b>' + (more.length ? ', then ' + more.slice(0, 5).map(C.strHtml).join(' ') : '') + '. EVs here use the dealer’s odds from the cards left; the table below is the decision without knowing the card.'));
    return s.el;
  }

  function insuranceOdds() {
    const ins = currentInsurance();
    const hand = hands[0];
    const take = ins.ev > 0;
    const out = [];
    out.push(U.recommend(take ? (isBJ(hand) ? 'Take Even Money' : 'Take Insurance') : (isBJ(hand) ? 'Decline Even Money' : 'Decline Insurance'),
      'P(dealer has a ten underneath) = ' + fmtPct(ins.p, 2) + (take ? ' — above the 33.33% break-even, so insurance is +EV right now!' : ' — below the 33.33% break-even. Insurance EV ' + U.evSpan(ins.ev) + ' per unit.'), take ? '' : 'alt'));
    const s = U.section('Insurance math', { key: 'decision' });
    s.body.appendChild(U.statGrid([
      { label: 'Tens unseen', value: ins.tens + ' / ' + ins.N },
      { label: 'P(dealer BJ)', value: fmtPct(ins.p, 2), cls: 'gold' },
      { label: 'Insurance EV', value: fmtEV(ins.ev, 4), cls: ins.ev > 0 ? 'pos' : 'neg' }]));
    s.body.appendChild(U.probBar('Break-even (1/3)', 1 / 3, { cls: 'purple' }));
    s.body.appendChild(U.probBar('Current P(ten)', ins.p, { cls: ins.p > 1 / 3 ? 'green' : 'red' }));
    s.body.appendChild(U.formula('Insurance expected value', [
      'Insurance pays 2:1 when the hole card is a ten-value card.',
      'EV = 2·P(T) − 1·(1 − P(T)) = 3·P(T) − 1',
      'P(T) = tens unseen / cards unseen = ' + ins.tens + '/' + ins.N + ' = ' + ins.p.toFixed(4),
      'EV = 3 × ' + ins.p.toFixed(4) + ' − 1 = <span class="r">' + fmtEV(ins.ev, 4) + '</span> per unit insured',
      isBJ(hand) ? '<span class="c">Even money is identical to insuring a blackjack: it locks +1 unit regardless.</span>' : '']));
    out.push(s.el);
    const comp = compFromCounts(unseenCounts());
    out.push(dealerChart(dealerDist(1, comp, R.h17, false), 'Up card A', 'Dealer outcome (before peek)').el);
    return out;
  }

  function earlyOdds() {
    const e = earlyEVs();
    const hand = hands[0];
    const out = [];
    out.push(U.recommend(e.best === 'R' ? 'Surrender early' : 'Continue', 'EV(surrender) = −0.5000 vs EV(continue) = ' + U.evSpan(e.cont) + ' units. ' +
      (e.best === 'R' ? 'Surrendering now saves ' + fmtMoney((e.sur - e.cont) * hand.bet) + ' on average.' : 'Playing on is worth ' + fmtMoney((e.cont - e.sur) * hand.bet) + ' more on average.'), e.best === 'R' ? '' : 'alt'));
    const s = U.section('Early surrender math', { badge: 'before the peek', key: 'decision' });
    s.body.appendChild(U.statGrid([
      { label: 'P(dealer BJ)', value: fmtPct(e.pd, 2), cls: 'neg' },
      { label: 'Best play after', value: ACTION_NAME[e.play] },
      { label: 'EV continue', value: fmtEV(e.cont, 4), cls: e.cont > -0.5 ? 'pos' : 'neg' }]));
    s.body.appendChild(U.formula('Continue vs surrender', [
      'EV(continue) = −P(BJ) + (1 − P(BJ)) · EV<sub>best</sub>(peeked)',
      '= −' + e.pd.toFixed(4) + ' + ' + (1 - e.pd).toFixed(4) + ' × ' + fmtEV(e.opts[e.play], 4) + ' = <span class="r">' + fmtEV(e.cont, 4) + '</span>',
      'EV(early surrender) = −0.5 regardless of the hole card — that is why early surrender is so valuable against an ace.']));
    out.push(s.el);
    return out;
  }

  function dealerOdds() {
    if (!dealerCards.length) return [];
    const vis = holeRevealed ? dealerCards : [dealerCards[0]];
    const inf = handInfo(vis);
    if (inf.total >= 17 || inf.bust || vis.length < 2) {
      if (vis.length === 1 && phase === 'dealing') {
        const comp = compFromCounts(unseenCounts());
        return [dealerChart(dealerDist(C.bjVal(dealerCards[0]), comp, R.h17, false), 'Up card ' + C.RANK_LABEL[dealerCards[0] >> 3], 'Dealer outcome from this up card').el];
      }
      return [];
    }
    const comp = compFromCounts(shoe.unseenCounts());
    const D = dealerFrom(inf.hard, inf.ace, comp, R.h17);
    return [dealerChart(D, dealerCards.map(C.str).join(' '), 'Dealer drawing — live').el];
  }

  function shoeOdds() {
    const comp = compFromCounts(unseenCounts());
    const N = compTotal(comp);
    const decksLeft = N / shoe.deckSize;
    const tc = rc / Math.max(decksLeft, 0.25);
    const he = houseEdge();
    const edgeNow = -he + 0.005 * tc;
    const s = U.section('Shoe & count', { badge: 'Hi-Lo' });
    if (R.shuffle === 'every') s.body.appendChild(U.note('<b>Shuffled every hand:</b> each round starts from a full shoe, so the count always resets — counting is useless against a continuous shuffler.'));
    s.body.appendChild(U.statGrid([
      { label: 'Running count', value: (rc > 0 ? '+' : '') + rc, cls: rc > 0 ? 'pos' : rc < 0 ? 'neg' : '' },
      { label: 'True count', value: (tc > 0 ? '+' : '') + tc.toFixed(1), cls: tc > 0 ? 'pos' : tc < 0 ? 'neg' : '' },
      { label: 'Player edge ≈', value: GS.util.fmtSignedPct(edgeNow, 2), cls: edgeNow > 0 ? 'pos' : 'neg' }]));
    s.body.appendChild(U.gauge(edgeNow * 100, -3, 3, 'Your edge ' + GS.util.fmtSignedPct(edgeNow, 2), x => x + '%'));
    const units = edgeNow > 0 ? Math.max(1, Math.round(tc - 0.5)) : 1;
    s.body.appendChild(U.note(edgeNow > 0
      ? '<b class="pos">Favourable shoe.</b> A counter would raise their bet to about <b>' + units + '×</b> their minimum (true count − 1).'
      : 'Unfavourable or neutral shoe — a counter would bet the table minimum.'));
    // composition vs the full shoe of this deck
    const full = compFromCounts(deck.counts), fullN = compTotal(full);
    const items = [];
    for (let v = 2; v <= 11; v++) {
      const key = v === 11 ? 1 : v;
      if (!full[key]) { items.push({ label: v === 11 ? 'A' : v === 10 ? 'T' : String(v), p: 0, vlabel: '—', cls: 'dim', title: 'Not in this deck' }); continue; }
      const p = comp[key] / N, pn = full[key] / fullN;
      items.push({ label: v === 11 ? 'A' : v === 10 ? 'T' : String(v), p: p / pn, vlabel: (p / pn >= 1 ? '+' : '') + ((p / pn - 1) * 100).toFixed(0) + '%', cls: p / pn > 1.02 ? 'good' : p / pn < 0.98 ? 'bad' : 'dim', title: (v === 11 ? 'Aces' : v === 10 ? 'Ten-values' : v + 's') + ': ' + comp[key] + ' left (' + fmtPct(p, 2) + ' vs ' + fmtPct(pn, 2) + ' in a full shoe)' });
    }
    s.body.appendChild(U.disclosure('Card density vs full shoe', U.columnChart(items, { max: Math.max(1.3, ...items.map(i => i.p)), cls: 'short' }), { key: 'bj-comp', badge: N + ' left' }));
    const pBJ = 2 * (comp[1] / N) * (comp[10] / (N - 1));
    const so = setOpening();
    if (so) {
      const pS = pNaturalSet(so);
      s.body.appendChild(h('div', { class: 'kv' }, h('span', { html: 'P(blackjack next hand) — <b class="gold">set cards</b>' }), h('span', null, fmtPct(pS, 3) + (pS > 0 && pS < 1 ? ' · ' + fmtOneIn(pS) : ''))));
      s.body.appendChild(U.note('<b class="gold">🎛 Set cards for the next deal:</b> ' + openingText(so.fx) + '. The count and composition above are the shoe as it is now.'));
    } else
    s.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'P(blackjack next hand)'), h('span', null, fmtPct(pBJ, 3) + ' · ' + fmtOneIn(pBJ))));
    if (R.shuffle !== 'every') s.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'Cards to cut card'), h('span', null, String(Math.max(0, shoe.cutPos - shoe.pos)))));
    s.body.appendChild(U.formula('Count & edge formulas', [
      'Hi-Lo tags: 2–6 = +1, 7–9 = 0, T–A = −1',
      'True count = running count ÷ decks remaining = ' + rc + ' ÷ ' + decksLeft.toFixed(2) + ' = <span class="r">' + tc.toFixed(2) + '</span>',
      'Edge ≈ −house edge + 0.5% × TC = ' + GS.util.fmtSignedPct(-he, 2) + ' + 0.5% × ' + tc.toFixed(2) + ' = <span class="r">' + GS.util.fmtSignedPct(edgeNow, 2) + '</span>',
      'P(natural) = 2 · (n<sub>A</sub>/N) · (n<sub>T</sub>/(N−1)) = 2 · (' + comp[1] + '/' + N + ') · (' + comp[10] + '/' + (N - 1) + ') = ' + fmtPct(pBJ, 3),
      deck.standard ? '' : '<span class="c">Hi-Lo’s 0.5%-per-true-count rule was derived for standard decks; with a custom deck treat the edge estimate as rough.</span>']));
    return [s.el];
  }

  function sideBetOdds() {
    if (!(phase === 'bet' || phase === 'done')) return [];
    const so = setOpening();
    const all = so ? so.side : liveSide();
    const { pp, t213: t3, ll } = all;
    const s = U.section(so ? 'Side bets · with the set cards' : 'Side bets · live shoe EV', { badge: so ? 'set cards · exact' : 'exact', key: 'side bets live shoe ev' });
    const row = (id, r, fresh) => ({ cls: r.ev > 0 ? 'hit' : '', cells: [SIDE_DEFS[id].name, fmtPct(r.pAny, 2), U.evSpan(r.ev), '<span class="muted-s">' + GS.util.fmtSignedPct(r.ev - fresh.ev, 2) + '</span>'] });
    const ids = SIDE_ORDER.filter(offered);
    if (!ids.length) { s.body.appendChild(U.note('No side bets are offered — choose them under ⚙ Table rules.')); return [s.el]; }
    if (so) s.body.appendChild(U.note('<b class="gold">🎛 Set cards:</b> ' + openingText(so.fx) + '. Every other card comes from the ' + compTotal(compFromCounts(so.pool)) + ' left in the shoe; the table follows the set cards.'));
    s.body.appendChild(U.table(['Bet', 'P(win)', 'EV / unit', 'vs fresh'], ids.map(id => row(id, all[id], freshSide[id]))));
    const pos = ids.filter(id => all[id].ev > 0).map(id => SIDE_DEFS[id].name);
    s.body.appendChild(U.note(pos.length ? '<b class="pos">+EV side bet available: ' + pos.join(', ') + '!</b> ' + (so ? 'The set cards make it a winner.' : 'The shoe composition has shifted in your favour.') : 'All side bets are −EV ' + (so ? 'with these set cards.' : 'with this shoe. Side bets are where casinos make the most money in blackjack.'), pos.length ? 'good' : ''));
    if (so) {
      s.body.appendChild(U.formula('How the set cards are used', [
        'Your two cards and the dealer’s up card are enumerated card by card from the shoe without the set cards; a set card is certain.',
        'Lucky Ladies’ and King’s Bounty’s dealer-blackjack top awards use the set hole card when there is one, otherwise the cards left.',
        'Buster: the dealer’s hand starts from the set up / hole cards and draws from the cards left (your own hits are not modelled).']));
      return [s.el];
    }
    const P1 = pp.pay, T = t3.pay, L = ll.pay;
    const fList = [];
    if (offered('buster')) {
      const b = all.buster, B = b.pay;
      fList.push(U.formula('Buster Blackjack (dealer busts)', [
        'Every dealer draw sequence from the unseen cards, standing on ' + (R.h17 ? 'hard 17 / soft 18 (H17)' : 'all 17s (S17)') + '; a dealer natural loses the bet:',
        BUSTER_KEYS.map(k => (k === 'c8' ? '8+' : k.slice(1)) + ' cards ' + fmtPct(b.p[k], b.p[k] < 0.001 ? 4 : 2) + ' ×' + B[k]).join(' · '),
        'P(dealer busts) = ' + fmtPct(b.pAny, 2),
        'EV = Σ P(k)·pay(k) − (1 − P(bust)) = <span class="r">' + fmtEV(b.ev, 4) + '</span>',
        '<span class="c">The dealer’s cards are exchangeable with yours, so this is the exact off-the-top distribution; the cards you hit before the dealer draws are not modelled.</span>']));
    }
    if (offered('rm')) fList.push(U.formula('Royal Match (first two cards suited)', [
      'P(suited) = Σ<sub>suits</sub> C(n<sub>s</sub>, 2) / C(N, 2); P(K-Q suited) = Σ<sub>s</sub> n<sub>K,s</sub>·n<sub>Q,s</sub> / C(N, 2)',
      'Royal Match ' + fmtPct(all.rm.p.royal, 3) + ' ×' + all.rm.pay.royal + ' · other suited ' + fmtPct(all.rm.p.suited, 2) + ' ×' + all.rm.pay.suited,
      'EV = <span class="r">' + fmtEV(all.rm.ev, 4) + '</span>']));
    if (offered('over')) fList.push(U.formula('Over / Under 13 (aces count 1)', [
      'P(two-card total &gt; 13) = ' + fmtPct(all.ou.pOver, 2) + ' · P(&lt; 13) = ' + fmtPct(all.ou.pUnder, 2) + ' · P(= 13) = ' + fmtPct(all.ou.p13, 2) + ' (both lose)',
      'EV(over) = <span class="r">' + fmtEV(all.ou.evOver, 4) + '</span> · EV(under) = <span class="r">' + fmtEV(all.ou.evUnder, 4) + '</span>']));
    fList.push(U.formula('Perfect Pairs', [
      'P(perfect) = Σ<sub>rank,suit</sub> C(n<sub>r,s</sub>, 2) / C(N, 2) = ' + fmtPct(pp.p.perfect, 3) + '  → ' + P1.perfect + ':1',
      'P(colored) = Σ<sub>r</sub> Σ<sub>same colour s≠t</sub> n<sub>r,s</sub>n<sub>r,t</sub> / C(N,2) = ' + fmtPct(pp.p.colored, 3) + '  → ' + P1.colored + ':1',
      'P(mixed) = Σ<sub>r</sub> Σ<sub>different colour</sub> n<sub>r,s</sub>n<sub>r,t</sub> / C(N,2) = ' + fmtPct(pp.p.mixed, 3) + '  → ' + P1.mixed + ':1',
      'EV = Σ P·pay − (1 − P<sub>any</sub>) = <span class="r">' + fmtEV(pp.ev, 4) + '</span>']));
    fList.push(U.formula('21+3 (your 2 cards + dealer up card)', [
      'Exact enumeration of all ' + nCr(pp.N, 3).toLocaleString() + ' three-card combinations from the shoe:',
      'Suited trips ' + fmtPct(t3.p.suitedTrips, 4) + ' ×' + T.suitedTrips + ' · Str. flush ' + fmtPct(t3.p.straightFlush, 3) + ' ×' + T.straightFlush + ' · Trips ' + fmtPct(t3.p.trips, 3) + ' ×' + T.trips,
      'Straight ' + fmtPct(t3.p.straight, 2) + ' ×' + T.straight + ' · Flush ' + fmtPct(t3.p.flush, 2) + ' ×' + T.flush,
      'EV = Σ P<sub>i</sub>·pay<sub>i</sub> − (1 − P<sub>any</sub>) = <span class="r">' + fmtEV(t3.ev, 4) + '</span>']));
    fList.push(U.formula('Lucky Ladies (first two cards total 20)', [
      'Q♥ pair + dealer BJ ' + fmtPct(ll.p.qhDealerBJ, 5) + ' ×' + L.qhDealerBJ + ' · Q♥ pair ' + fmtPct(ll.p.qhPair, 4) + ' ×' + L.qhPair,
      'Matched 20 ' + fmtPct(ll.p.matched, 3) + ' ×' + L.matched + ' · Suited 20 ' + fmtPct(ll.p.suited, 2) + ' ×' + L.suited + ' · Any 20 ' + fmtPct(ll.p.any, 2) + ' ×' + L.any,
      'P(dealer BJ | Q♥Q♥ out) = 2·n<sub>A</sub>·(n<sub>T</sub>−2) / ((N−2)(N−3)) = ' + fmtPct(ll.pDBJ, 3),
      'EV = <span class="r">' + fmtEV(ll.ev, 4) + '</span>']));
    if (offered('lucky')) { const o = all.lucky, Lp = o.pay; fList.push(U.formula('Lucky Lucky (your 2 cards + dealer up card)', [
      'Exact enumeration of all ' + nCr(o.N, 3).toLocaleString() + ' three-card combinations; an ace counts 11 unless that busts.',
      PAYROWS.lucky.map(([k, n]) => n + ' ' + fmtPct(o.p[k], o.p[k] < 0.001 ? 4 : 2) + ' ×' + Lp[k]).join(' · '),
      'EV = Σ P·pay − (1 − P<sub>any</sub>) = <span class="r">' + fmtEV(o.ev, 4) + '</span>'])); }
    if (offered('match')) { const o = all.match, M = o.pay; fList.push(U.formula('Match the Dealer', [
      'For each up card u: suited matches come from the n<sub>u</sub> − 1 identical cards left, unsuited from the other cards of its rank — two draws, hypergeometric.',
      'One unsuited ' + fmtPct(o.p.U1, 2) + ' · one suited ' + fmtPct(o.p.S1, 3) + ' · two unsuited ' + fmtPct(o.p.U2, 3) + ' · suited + unsuited ' + fmtPct(o.p.SU, 4) + ' · two suited ' + fmtPct(o.p.S2, 5),
      'EV = Σ P(outcome) × (suited·' + M.suited + ' + unsuited·' + M.unsuited + ') − P(no match) = <span class="r">' + fmtEV(o.ev, 4) + '</span>'])); }
    if (offered('kb')) { const o = all.kb, Kp = o.pay; fList.push(U.formula('King’s Bounty (first two cards total 20)', [
      PAYROWS.kb.map(([k, n]) => n + ' ' + fmtPct(o.p[k], o.p[k] < 0.001 ? 5 : 2) + ' ×' + Kp[k]).join(' · '),
      'P(dealer BJ | K♠K♠ out) = 2·n<sub>A</sub>·(n<sub>T</sub>−2) / ((N−2)(N−3)) = ' + fmtPct(o.pDBJ, 3),
      'EV = <span class="r">' + fmtEV(o.ev, 4) + '</span>'])); }
    if (autoOn) fList.unshift(U.note('<b class="gold">Auto pays:</b> every side bet pays your table rescaled to the exact odds of ' + deck.name + ' × ' + R.decks + ', keeping the edge it has with ' + R.decks + ' standard deck' + (R.decks > 1 ? 's' : '') + '. Turn it off under ⚙ Table rules.'));
    s.body.appendChild(U.disclosure('Side bet formulas', fList, { key: 'bj-side-formulas', badge: fList.length + ' bets' }));
    return [s.el];
  }

  function edgeSection() {
    const ap = rulesEdge(R);
    const ok = edge && edge.done;
    const s = U.section('House edge for these rules', { badge: ok ? fmtPct(edge.houseEdge, 3) : 'computing…', collapsed: true });
    if (!ok) {
      s.body.appendChild(U.note('<span class="spin-loader"></span> Exact analysis of every initial deal (10 up cards × 55 player hands) for this deck and these rules…'));
      s.body.appendChild(h('div', { class: 'progress bj-edge-prog' }, h('div', { style: { width: ((edge && edge.progress) || 0) * 100 + '%' } })));
    } else {
      s.body.appendChild(U.statGrid([
        { label: 'House edge (exact)', value: fmtPct(edge.houseEdge, 3), cls: edge.houseEdge > 0 ? 'neg' : 'pos' },
        { label: 'P(player natural)', value: fmtPct(edge.pBJ, 2), cls: 'gold' },
        { label: 'Rule-table estimate', value: deck.standard ? fmtPct(ap.houseEdge, 2) : 'n/a', hint: 'Published rule-effect approximation (standard decks only)' }]));
      if (edge.byUp) s.body.appendChild(U.columnChart([2, 3, 4, 5, 6, 7, 8, 9, 10, 1].map(u => ({ label: u === 1 ? 'A' : u === 10 ? 'T' : u, p: Math.abs(edge.byUp[u]), vlabel: (edge.byUp[u] >= 0 ? '+' : '') + (edge.byUp[u] * 100).toFixed(0), cls: edge.byUp[u] >= 0 ? 'good' : 'bad', title: 'Player EV when the dealer shows ' + (u === 1 ? 'an ace' : u) + ': ' + fmtEV(edge.byUp[u], 4) })), { cls: 'short' }));
      s.body.appendChild(U.note('Bars: your expected result (% of the bet) by dealer up card, playing perfectly.'));
    }
    s.body.appendChild(U.formula('How the exact house edge is computed', [
      'House edge = −Σ<sub>p1,p2,up</sub> P(p1,p2,up) · EV*(p1,p2 | up)',
      'P(p1,p2,up) = n<sub>p1</sub>/N · n<sub>p2</sub>/(N−1) · n<sub>up</sub>/(N−2) (×2 for unordered pairs), from this deck × ' + R.decks + '.',
      'EV* = best of stand / hit / double / split / surrender, each from the exact dealer distribution with those three cards removed (combinatorial analysis).',
      R.peek ? 'Peek: EV = −P(BJ) + (1 − P(BJ))·EV*<sub>peeked</sub>; a player natural pays ' + bjLabel(R.bjPays) + ' unless the dealer also has one.' : 'No hole card: a dealer natural beats every non-natural hand, including doubles and splits.',
      '<span class="c">Resplits are not modelled (worth ≈0.03% to the player), insurance is never taken.</span>']));
    if (deck.standard) s.body.appendChild(U.formula('Rule-by-rule estimate (published rule effects)', ap.parts.map(p => p[0] + ': <span class="' + (p[1] >= 0 ? 'k' : 'r') + '">' + GS.util.fmtSignedPct(p[1], 2) + '</span>').concat(['House edge ≈ −Σ effects = <span class="r">' + fmtPct(ap.houseEdge, 2) + '</span>'])));
    const st = GS.wallet.stats('blackjack');
    if (st.decisions) s.body.appendChild(U.note('Your decision accuracy vs the engine: <b>' + fmtPct(st.correct / st.decisions, 1) + '</b> of ' + st.decisions + ' decisions (EV given up: ' + fmtMoney(st.evLost) + ').'));
    return s.el;
  }

  // One autopilot round: rebet, deal, and play every decision the engine recommends
  async function autoRound() {
    if (phase !== 'bet' && phase !== 'done') await GS.util.until(() => phase === 'bet' || phase === 'done', 120000);
    if (spots.main.amount <= 0) {
      if (!group.last) return 'Autopilot stopped — no bet to repeat';
      const need = Object.values(group.last).reduce((a, b) => a + b, 0);
      if (!GS.wallet.canAfford(need)) return 'Autopilot stopped — not enough funds to rebet ' + fmtMoney(need);
    }
    await deal();
    if ((phase === 'bet' || phase === 'done') && !hands.length) return 'Autopilot stopped — could not deal';
    for (let guard = 0; guard < 400; guard++) {
      if (phase === 'done' || phase === 'bet') return true;
      if (phase === 'insurance') { await insuranceDecision(currentInsurance().ev > 0 && GS.wallet.canAfford(hands[0].bet / 2)); continue; }
      if (phase === 'early') { await earlyDecision(earlyEVs().best === 'R'); continue; }
      if (phase === 'play') { const cur = currentEVs(); await act(cur ? cur.best : 'S'); continue; }
      await GS.util.sleep(40);
    }
    return phase === 'done' ? true : 'Autopilot stopped — the hand did not finish';
  }

  const RULES_HTML = `
<h4>Objective</h4><p>Beat the dealer by finishing closer to 21 without going over. Cards 2–10 count face value, J/Q/K count 10, aces count 1 or 11.</p>
<h4>Play</h4><ul><li><b>Hit</b> (H) take a card · <b>Stand</b> (S) keep your total · <b>Double</b> (D) double the bet and take exactly one card · <b>Split</b> (P) split a pair into two hands · <b>Surrender</b> (R) forfeit half your bet.</li>
<li>With the US <i>peek</i> rule the dealer checks for blackjack with an Ace or ten showing. With the European <i>no hole card</i> rule the dealer’s second card is dealt after you act, and a dealer natural takes doubles and splits too.</li>
<li>All of these can be changed under <b>⚙ Table rules</b>: decks and deck type, H17/S17, doubling restrictions, DAS, resplits, hitting split aces, late/early surrender, blackjack payout, penetration and shuffling every hand.</li></ul>
<h4>Payouts</h4><table><tr><th>Bet</th><th>Outcome</th><th>Pays</th></tr>
<tr><td>Main</td><td>Blackjack</td><td>3:2 by default (configurable)</td></tr><tr><td>Main</td><td>Win</td><td>1:1</td></tr>
<tr><td>Perfect Pairs</td><td>Perfect / Colored / Mixed pair</td><td>25:1 / 12:1 / 6:1 (or 30 / 10 / 5)</td></tr>
<tr><td>21+3</td><td>Suited trips / Str. flush / Trips / Straight / Flush</td><td>100 / 40 / 30 / 10 / 5 : 1 (or 9:1 flat)</td></tr>
<tr><td>Lucky Ladies</td><td>Q♥ pair + dealer BJ / Q♥ pair / Matched 20 / Suited 20 / Any 20</td><td>1000 / 200 / 25 / 10 / 4 : 1</td></tr>
<tr><td>Lucky Lucky</td><td>Your 2 cards + dealer up card: suited 7-7-7 / suited 6-7-8 / 7-7-7 / 6-7-8 / suited 21 / 21 / 20 / 19</td><td>200 / 100 / 50 / 30 / 10 / 3 / 2 / 2 : 1</td></tr>
<tr><td>Match the Dealer</td><td>Each of your first two cards matching the dealer’s up card in rank (suited = identical card)</td><td>Suited 11:1 · unsuited 4:1 per card</td></tr>
<tr><td>King’s Bounty</td><td>K♠ pair + dealer BJ / K♠ pair / suited kings / suited Q, J or 10 pair / suited 20 / any 20</td><td>1000 / 200 / 50 / 25 / 10 / 5 : 1</td></tr>
<tr><td>Buster</td><td>Dealer busts — paid by the number of cards in the busted hand (the dealer always completes the hand while this bet is in action; a dealer blackjack loses)</td><td>3–4 cards 2:1 · 5: 4 · 6: 12 · 7: 50 · 8+: 250 by default</td></tr>
<tr><td>Royal Match</td><td>Your first two cards suited / K-Q suited</td><td>5:2 / 25:1</td></tr>
<tr><td>Over / Under 13</td><td>Total of your first two cards (aces = 1) above / below 13; exactly 13 loses both</td><td>1:1</td></tr></table>
<p>Every pay table can be edited under <b>⚙ Table rules</b>: pick a preset, type your own values, or use <b>Calculated from the deck’s odds</b> to rescale a table to a custom deck. The edge of each bet updates live for the selected deck.</p>
<h4>About the odds engine</h4><p>Every decision is evaluated against the <i>actual remaining shoe</i>. The dealer’s final-total distribution is computed exactly by recursing through every possible draw sequence without replacement. The house edge is computed exactly for your rules and deck by analysing every initial deal, and the <b>▦ Strategy chart</b> is generated the same way — it adapts to custom decks and rules. Turn on <b>Step-by-step</b> to pause after every card.</p>
<p>Keyboard: H / S / D / P / R, Space or Enter to deal, → for the next step.</p>`;

  GS.games = GS.games || {};
  GS.games.blackjack = { id: 'blackjack', name: 'Blackjack', icon: '🂡', build, useElement, he: houseEdge };
})();
