/* Poker hand evaluators.
   Score = power << 20 | five 4-bit tiebreak nibbles.  power = position of the category in the active ranking.
   - evalHand(cards, n): fast evaluator for decks with all 13 ranks, no duplicate cards, standard ranking.
   - context(deck, ranking): picks the fast path when valid, otherwise a general evaluator that handles
     stripped decks (straights use the ranks present), extra suits, duplicate cards (Flush House / Flush Five)
     and player-defined category orders. */
(function () {
  'use strict';
  const CAT_NAMES = GS.el.CAT_NAMES, CAT_SHORT = GS.el.CAT_SHORT, NCAT = GS.el.NCAT;
  const binom = GS.util.binom;

  // ---------- Straight tables (bitmask of ranks -> high rank or -1) ----------
  const stCache = {};
  function straightTable(rankMask, len) {
    const key = rankMask + ':' + len;
    if (stCache[key]) return stCache[key];
    const PR = []; for (let r = 0; r < 13; r++) if (rankMask & (1 << r)) PR.push(r);
    const list = [];
    for (let i = 0; i + len <= PR.length; i++) { let m = 0; for (let j = 0; j < len; j++) m |= 1 << PR[i + j]; list.push([m, PR[i + len - 1]]); }
    if (PR.length >= len && PR[PR.length - 1] === 12) {        // ace plays low: A + lowest (len-1) ranks
      let m = 1 << 12; for (let j = 0; j < len - 1; j++) m |= 1 << PR[j];
      if (!list.some(x => x[0] === m)) list.push([m, PR[len - 2]]);
    }
    const T = new Int8Array(8192).fill(-1);
    for (let m = 0; m < 8192; m++) for (const [sm, hi] of list) if ((m & sm) === sm && hi > T[m]) T[m] = hi;
    stCache[key] = T;
    return T;
  }

  // ---------- Fast evaluator ----------
  const STRAIGHT_HI = straightTable(0x1FFF, 5);
  function kick(m, k, pos) {
    let v = 0;
    for (let r = 12; r >= 0 && k > 0; r--) if (m & (1 << r)) { v |= r << pos; pos -= 4; k--; }
    return v;
  }
  const cnt = new Int32Array(13), sm = new Int32Array(8), sc = new Int32Array(8);
  function evalHand(cards, n) {
    if (n === undefined) n = cards.length;
    for (let i = 0; i < 13; i++) cnt[i] = 0;
    for (let i = 0; i < 8; i++) { sm[i] = 0; sc[i] = 0; }
    let rm = 0;
    for (let i = 0; i < n; i++) {
      const c = cards[i], r = c >> 3, s = c & 7;
      cnt[r]++; sm[s] |= 1 << r; sc[s]++; rm |= 1 << r;
    }
    for (let s = 0; s < 8; s++) {
      if (sc[s] >= 5) {
        const m = sm[s], sh = STRAIGHT_HI[m];
        if (sh >= 0) return (8 << 20) | (sh << 16);
        // without duplicate cards and with <= 7 cards a flush cannot coexist with quads, a full house or five of a kind
        return (5 << 20) | kick(m, 5, 16);
      }
    }
    let five = -1, quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
    for (let r = 12; r >= 0; r--) {
      const k = cnt[r];
      if (k >= 5) { if (five < 0) five = r; }
      else if (k === 4) { if (quad < 0) quad = r; }
      else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
      else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
    }
    if (five >= 0) return (9 << 20) | (five << 16);
    if (quad >= 0) return (7 << 20) | (quad << 16) | kick(rm & ~(1 << quad), 1, 12);
    if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) return (6 << 20) | (t1 << 16) | (Math.max(t2, p1) << 12);
    const sh = STRAIGHT_HI[rm];
    if (sh >= 0) return (4 << 20) | (sh << 16);
    if (t1 >= 0) return (3 << 20) | (t1 << 16) | kick(rm & ~(1 << t1), 2, 12);
    if (p2 >= 0) return (2 << 20) | (p1 << 16) | (p2 << 12) | kick(rm & ~(1 << p1) & ~(1 << p2), 1, 8);
    if (p1 >= 0) return (1 << 20) | (p1 << 16) | kick(rm & ~(1 << p1), 3, 12);
    return kick(rm, 5, 16);
  }

  // ---------- General evaluator ----------
  const SUB = { 5: [[0, 1, 2, 3, 4]], 6: [], 7: [] };
  [6, 7].forEach(n => {
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) for (let d = c + 1; d < n; d++) for (let e = d + 1; e < n; e++) SUB[n].push([a, b, c, d, e]);
  });
  function makeGeneral(rankMask, power, enabled) {
    const STR = straightTable(rankMask, 5);
    const pw = power, en = enabled;
    const S = new Int8Array(5), gr = new Int8Array(5), gc = new Int8Array(5);
    function kk(r1, n1, r2, n2, k, pos) {
      let v = 0;
      for (let i = 0; i < 5 && k > 0; i++) {
        const r = S[i];
        if (r === r1 && n1 > 0) { n1--; continue; }
        if (r === r2 && n2 > 0) { n2--; continue; }
        v |= r << pos; pos -= 4; k--;
      }
      return v;
    }
    function score5(a, b, c, d, e) {
      let x0 = a >> 3, x1 = b >> 3, x2 = c >> 3, x3 = d >> 3, x4 = e >> 3, t;
      if (x0 < x1) { t = x0; x0 = x1; x1 = t; } if (x3 < x4) { t = x3; x3 = x4; x4 = t; } if (x2 < x4) { t = x2; x2 = x4; x4 = t; }
      if (x2 < x3) { t = x2; x2 = x3; x3 = t; } if (x1 < x4) { t = x1; x1 = x4; x4 = t; } if (x0 < x3) { t = x0; x0 = x3; x3 = t; }
      if (x0 < x2) { t = x0; x0 = x2; x2 = t; } if (x1 < x3) { t = x1; x1 = x3; x3 = t; } if (x1 < x2) { t = x1; x1 = x2; x2 = t; }
      const s0 = a & 7;
      const flush = (b & 7) === s0 && (c & 7) === s0 && (d & 7) === s0 && (e & 7) === s0;
      S[0] = x0; S[1] = x1; S[2] = x2; S[3] = x3; S[4] = x4;
      let ng = 0;
      for (let i = 0; i < 5; i++) { if (i && S[i] === S[i - 1]) gc[ng - 1]++; else { gr[ng] = S[i]; gc[ng] = 1; ng++; } }
      const pack5 = (x0 << 16) | (x1 << 12) | (x2 << 8) | (x3 << 4) | x4;
      let best = -1, s;
      if (en & 1) best = (pw[0] << 20) | pack5;
      if (flush && (en & 32)) { s = (pw[5] << 20) | pack5; if (s > best) best = s; }
      if (ng === 5) {
        const sh = STR[(1 << x0) | (1 << x1) | (1 << x2) | (1 << x3) | (1 << x4)];
        if (sh >= 0) {
          if (en & 16) { s = (pw[4] << 20) | (sh << 16); if (s > best) best = s; }
          if (flush && (en & 256)) { s = (pw[8] << 20) | (sh << 16); if (s > best) best = s; }
        }
        return best;
      }
      let p1 = -1, p2 = -1, tr = -1, qd = -1, fv = -1;
      for (let i = 0; i < ng; i++) {
        const r = gr[i], k = gc[i];
        if (k >= 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
        if (k >= 3 && tr < 0) tr = r;
        if (k >= 4 && qd < 0) qd = r;
        if (k === 5) fv = r;
      }
      if (en & 2) { s = (pw[1] << 20) | (p1 << 16) | kk(p1, 2, -1, 0, 3, 12); if (s > best) best = s; }
      if (p2 >= 0 && (en & 4)) { s = (pw[2] << 20) | (p1 << 16) | (p2 << 12) | kk(p1, 2, p2, 2, 1, 8); if (s > best) best = s; }
      if (tr >= 0 && (en & 8)) { s = (pw[3] << 20) | (tr << 16) | kk(tr, 3, -1, 0, 2, 12); if (s > best) best = s; }
      if (qd >= 0 && (en & 128)) { s = (pw[7] << 20) | (qd << 16) | kk(qd, 4, -1, 0, 1, 12); if (s > best) best = s; }
      if (ng === 2 && (gc[0] === 3 || gc[1] === 3)) {
        const t3 = gc[0] === 3 ? gr[0] : gr[1], t2 = gc[0] === 3 ? gr[1] : gr[0];
        if (en & 64) { s = (pw[6] << 20) | (t3 << 16) | (t2 << 12); if (s > best) best = s; }
        if (flush && (en & 1024)) { s = (pw[10] << 20) | (t3 << 16) | (t2 << 12); if (s > best) best = s; }
      }
      if (fv >= 0) {
        if (en & 512) { s = (pw[9] << 20) | (fv << 16); if (s > best) best = s; }
        if (flush && (en & 2048)) { s = (pw[11] << 20) | (fv << 16); if (s > best) best = s; }
      }
      return best;
    }
    function evalN(cards, n) {
      if (n === undefined) n = cards.length;
      if (n === 5) return score5(cards[0], cards[1], cards[2], cards[3], cards[4]);
      const sub = SUB[n];
      let best = -1;
      for (let i = 0; i < sub.length; i++) {
        const x = sub[i];
        const s = score5(cards[x[0]], cards[x[1]], cards[x[2]], cards[x[3]], cards[x[4]]);
        if (s > best) best = s;
      }
      return best;
    }
    return { score5, evalN };
  }

  // ---------- Fast evaluator for any deck, standard ranking ----------
  // Same scores as makeGeneral(deck.rankMask, standard power).evalN, without trying every 5-card subset:
  // straights use the deck's ranks, and duplicate cards make flush fives, flush houses and flushes that hold pairs.
  const fastCache = {};
  function fastFor(deck) {
    deck = deck || GS.el.decks.get('std52');
    if (deck.rankMask === 0x1FFF && !deck.dupes) return evalHand;
    const key = deck.rankMask + '|' + (deck.dupes ? 1 : 0);
    if (fastCache[key]) return fastCache[key];
    const STR = straightTable(deck.rankMask, 5), dupes = deck.dupes;
    const cn = new Int32Array(13), sM = new Int32Array(8), sC = new Int32Array(8), rs = new Int32Array(13);
    const f = function (cards, n) {
      if (n === undefined) n = cards.length;
      for (let i = 0; i < 13; i++) cn[i] = 0;
      for (let i = 0; i < 8; i++) { sM[i] = 0; sC[i] = 0; }
      let rm = 0;
      for (let i = 0; i < n; i++) { const c = cards[i], r = c >> 3, s = c & 7; cn[r]++; sM[s] |= 1 << r; sC[s]++; rm |= 1 << r; }
      let best = -1;
      for (let s = 0; s < 8; s++) {
        if (sC[s] < 5) continue;
        const sh = STR[sM[s]];
        if (!dupes) return sh >= 0 ? (8 << 20) | (sh << 16) : (5 << 20) | kick(sM[s], 5, 16);
        for (let r = 0; r < 13; r++) rs[r] = 0;
        for (let i = 0; i < n; i++) if ((cards[i] & 7) === s) rs[cards[i] >> 3]++;
        let fv = -1, t = -1, p = -1, v;
        for (let r = 12; r >= 0; r--) { if (rs[r] >= 5 && fv < 0) fv = r; if (rs[r] >= 3 && t < 0) t = r; }
        for (let r = 12; r >= 0; r--) if (r !== t && rs[r] >= 2) { p = r; break; }
        if (fv >= 0) v = (11 << 20) | (fv << 16);
        else if (t >= 0 && p >= 0) v = (10 << 20) | (t << 16) | (p << 12);
        else if (sh >= 0) v = (8 << 20) | (sh << 16);
        else {   // flush: the five highest cards of the suit, pairs included
          v = 5 << 20; let k = 5, pos = 16;
          for (let r = 12; r >= 0 && k > 0; r--) for (let m = rs[r]; m > 0 && k > 0; m--) { v |= r << pos; pos -= 4; k--; }
        }
        if (v > best) best = v;
      }
      let five = -1, quad = -1, t1 = -1, t2 = -1, p1 = -1, p2 = -1;
      for (let r = 12; r >= 0; r--) {
        const k = cn[r];
        if (k >= 5) { if (five < 0) five = r; }
        else if (k === 4) { if (quad < 0) quad = r; }
        else if (k === 3) { if (t1 < 0) t1 = r; else if (t2 < 0) t2 = r; }
        else if (k === 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
      }
      let v;
      if (five >= 0) v = (9 << 20) | (five << 16);
      else if (quad >= 0) v = (7 << 20) | (quad << 16) | kick(rm & ~(1 << quad), 1, 12);
      else if (t1 >= 0 && (t2 >= 0 || p1 >= 0)) v = (6 << 20) | (t1 << 16) | (Math.max(t2, p1) << 12);
      else if (STR[rm] >= 0) v = (4 << 20) | (STR[rm] << 16);
      else if (t1 >= 0) v = (3 << 20) | (t1 << 16) | kick(rm & ~(1 << t1), 2, 12);
      else if (p2 >= 0) v = (2 << 20) | (p1 << 16) | (p2 << 12) | kick(rm & ~(1 << p1) & ~(1 << p2), 1, 8);
      else if (p1 >= 0) v = (1 << 20) | (p1 << 16) | kick(rm & ~(1 << p1), 3, 12);
      else v = kick(rm, 5, 16);
      return v > best ? v : best;
    };
    fastCache[key] = f;
    return f;
  }

  // ---------- Fast evaluator for any deck and any ranking ----------
  // Finds, for every category the cards satisfy, that category's best five-card tiebreak, and keeps the one the
  // ranking puts highest. Same scores as makeGeneral(deck.rankMask, ranking.power, ranking.enabled).evalN (a five-card
  // hand counts as every category it satisfies: a full house is also trips, two pair and a pair), without trying
  // every five-card subset. The standard ranking uses fastFor.
  const rankedCache = {};
  function rankedFor(deck, ranking) {
    deck = deck || GS.el.decks.get('std52');
    ranking = ranking || GS.el.rankings.get('standard');
    if (ranking.standard) return fastFor(deck);
    const key = deck.rankMask + '|' + ranking.order.join(',') + '|' + ranking.enabled;
    if (rankedCache[key]) return rankedCache[key];
    const STR = straightTable(deck.rankMask, 5), en = ranking.enabled, P = Array.from(ranking.power, p => p << 20);
    const cn = new Int32Array(13), sM = new Int32Array(8), sC = new Int32Array(8), rs = new Int32Array(13);
    // the k highest cards (a multiset of ranks), leaving out na copies of rank a and nb of rank b, packed from bit pos
    function top(c, k, a, na, b, nb, pos) {
      let v = 0;
      for (let r = 12; r >= 0 && k > 0; r--) {
        let m = c[r]; if (r === a) m -= na; if (r === b) m -= nb;
        for (; m > 0 && k > 0; m--) { v |= r << pos; pos -= 4; k--; }
      }
      return v;
    }
    const f = function (cards, n) {
      if (n === undefined) n = cards.length;
      for (let i = 0; i < 13; i++) cn[i] = 0;
      for (let i = 0; i < 8; i++) { sM[i] = 0; sC[i] = 0; }
      let rm = 0;
      for (let i = 0; i < n; i++) { const c = cards[i], r = c >> 3, s = c & 7; cn[r]++; sM[s] |= 1 << r; sC[s]++; rm |= 1 << r; }
      let best = P[0] | top(cn, 5, -1, 0, -1, 0, 16), v;
      let five = -1, quad = -1, t1 = -1, p1 = -1, p2 = -1;
      for (let r = 12; r >= 0; r--) {
        const k = cn[r];
        if (k >= 5 && five < 0) five = r;
        if (k >= 4 && quad < 0) quad = r;
        if (k >= 3 && t1 < 0) t1 = r;
        if (k >= 2) { if (p1 < 0) p1 = r; else if (p2 < 0) p2 = r; }
      }
      if (p1 >= 0 && (en & 2)) { v = P[1] | (p1 << 16) | top(cn, 3, p1, 2, -1, 0, 12); if (v > best) best = v; }
      if (p2 >= 0 && (en & 4)) { v = P[2] | (p1 << 16) | (p2 << 12) | top(cn, 1, p1, 2, p2, 2, 8); if (v > best) best = v; }
      if (t1 >= 0 && (en & 8)) { v = P[3] | (t1 << 16) | top(cn, 2, t1, 3, -1, 0, 12); if (v > best) best = v; }
      if ((en & 16) && STR[rm] >= 0) { v = P[4] | (STR[rm] << 16); if (v > best) best = v; }
      if (t1 >= 0 && (en & 64)) {
        let pr = -1; for (let r = 12; r >= 0; r--) if (r !== t1 && cn[r] >= 2) { pr = r; break; }
        if (pr >= 0) { v = P[6] | (t1 << 16) | (pr << 12); if (v > best) best = v; }
      }
      if (quad >= 0 && (en & 128)) { v = P[7] | (quad << 16) | top(cn, 1, quad, 4, -1, 0, 12); if (v > best) best = v; }
      if (five >= 0 && (en & 512)) { v = P[9] | (five << 16); if (v > best) best = v; }
      for (let s = 0; s < 8; s++) {
        if (sC[s] < 5) continue;
        for (let r = 0; r < 13; r++) rs[r] = 0;
        for (let i = 0; i < n; i++) if ((cards[i] & 7) === s) rs[cards[i] >> 3]++;
        if (en & 32) { v = P[5] | top(rs, 5, -1, 0, -1, 0, 16); if (v > best) best = v; }
        const sh = STR[sM[s]];
        if (sh >= 0 && (en & 256)) { v = P[8] | (sh << 16); if (v > best) best = v; }
        if (en & 3072) {
          let fv = -1, t = -1, pp = -1;
          for (let r = 12; r >= 0; r--) { if (rs[r] >= 5 && fv < 0) fv = r; if (rs[r] >= 3 && t < 0) t = r; }
          if (t >= 0) for (let r = 12; r >= 0; r--) if (r !== t && rs[r] >= 2) { pp = r; break; }
          if (pp >= 0 && (en & 1024)) { v = P[10] | (t << 16) | (pp << 12); if (v > best) best = v; }
          if (fv >= 0 && (en & 2048)) { v = P[11] | (fv << 16); if (v > best) best = v; }
        }
      }
      return best;
    };
    rankedCache[key] = f;
    return f;
  }

  // ---------- Description ----------
  function describeCat(cat, score) {
    const a = (score >> 16) & 15, b = (score >> 12) & 15;
    const RN = GS.cards.RANK_NAME, RP = GS.cards.RANK_PLURAL;
    switch (cat) {
      case 11: return 'Flush Five, ' + RP[a];
      case 10: return 'Flush House, ' + RP[a] + ' over ' + RP[b];
      case 9: return 'Five ' + RP[a];
      case 8: return a === 12 ? 'Royal Flush' : 'Straight Flush, ' + RN[a] + ' high';
      case 7: return 'Four ' + RP[a];
      case 6: return RP[a] + ' full of ' + RP[b];
      case 5: return 'Flush, ' + RN[a] + ' high';
      case 4: return 'Straight, ' + RN[a] + ' high';
      case 3: return 'Three ' + RP[a];
      case 2: return 'Two Pair, ' + RP[a] + ' & ' + RP[b];
      case 1: return 'Pair of ' + RP[a];
      default: return RN[a] + ' high';
    }
  }
  const catOf = score => score >> 20;
  function isRoyal(score) { return (score >> 20) === 8 && ((score >> 16) & 15) === 12; }
  function describe(score) { return describeCat(score >> 20, score); }

  function bestFiveWith(cards, ev) {
    const n = cards.length;
    if (n <= 5) return cards.slice();
    const best = ev(cards, n);
    const tmp = [0, 0, 0, 0, 0];
    for (const x of SUB[n] || []) {
      for (let i = 0; i < 5; i++) tmp[i] = cards[x[i]];
      if (ev(tmp, 5) === best) return tmp.slice();
    }
    return cards.slice(0, 5);
  }
  function bestFive(cards) { return bestFiveWith(cards, evalHand); }

  // ---------- Three Card Poker ----------
  // cats: 0 high, 1 pair, 2 flush, 3 straight, 4 trips, 5 straight flush
  const TCP_NAMES = ['High Card', 'Pair', 'Flush', 'Straight', 'Three of a Kind', 'Straight Flush'];
  const e3Cache = {};
  function make3(rankMask) {
    if (e3Cache[rankMask]) return e3Cache[rankMask];
    const ST3 = straightTable(rankMask, 3);
    const f = function (c0, c1, c2) {
      let r0 = c0 >> 3, r1 = c1 >> 3, r2 = c2 >> 3, t;
      if (r0 < r1) { t = r0; r0 = r1; r1 = t; }
      if (r1 < r2) { t = r1; r1 = r2; r2 = t; }
      if (r0 < r1) { t = r0; r0 = r1; r1 = t; }
      const flush = (c0 & 7) === (c1 & 7) && (c1 & 7) === (c2 & 7);
      const sh = (r0 !== r1 && r1 !== r2) ? ST3[(1 << r0) | (1 << r1) | (1 << r2)] : -1;
      if (sh >= 0 && flush) return (5 << 12) | (sh << 8);
      if (r0 === r2) return (4 << 12) | (r0 << 8);
      if (sh >= 0) return (3 << 12) | (sh << 8);
      if (flush) return (2 << 12) | (r0 << 8) | (r1 << 4) | r2;
      if (r0 === r1) return (1 << 12) | (r0 << 8) | (r2 << 4);
      if (r1 === r2) return (1 << 12) | (r1 << 8) | (r0 << 4);
      return (r0 << 8) | (r1 << 4) | r2;
    };
    e3Cache[rankMask] = f;
    return f;
  }
  const eval3 = make3(0x1FFF);
  function describe3(score) {
    const cat = score >> 12, a = (score >> 8) & 15;
    const RN = GS.cards.RANK_NAME, RP = GS.cards.RANK_PLURAL;
    switch (cat) {
      case 5: return a === 12 ? 'Mini Royal (A-K-Q suited)' : 'Straight Flush';
      case 4: return 'Three ' + RP[a];
      case 3: return 'Straight';
      case 2: return 'Flush, ' + RN[a] + ' high';
      case 1: return 'Pair of ' + RP[a];
      default: return RN[a] + ' high';
    }
  }

  // ---------- Context for a deck + ranking ----------
  const ctxCache = {};
  function context(deck, ranking) {
    deck = deck || GS.el.decks.get('std52');
    ranking = ranking || GS.el.rankings.get('standard');
    const key = deck.rankMask + '|' + (deck.dupes ? 1 : 0) + '|' + ranking.order.join(',') + '|' + ranking.enabled;
    if (ctxCache[key]) return Object.assign({}, ctxCache[key], { deck, ranking });
    const fast = deck.rankMask === 0x1FFF && !deck.dupes && ranking.standard;
    const g = makeGeneral(deck.rankMask, ranking.power, ranking.enabled);
    const ev = fast ? evalHand : g.evalN;
    const inv = ranking.inv;
    const ctx = {
      fast, eval: ev,
      score5: fast ? (a, b, c, d, e) => evalHand([a, b, c, d, e], 5) : g.score5,
      cat: s => inv[s >> 20],
      describe: s => describeCat(inv[s >> 20], s),
      isRoyal: s => inv[s >> 20] === 8 && ((s >> 16) & 15) === 12,
      bestFive: cards => bestFiveWith(cards, ev),
      eval3: make3(deck.rankMask)
    };
    ctxCache[key] = ctx;
    return Object.assign({}, ctx, { deck, ranking });
  }

  // ---------- Exact category frequencies ----------
  // 5-card hands from a multiset deck, by category under the ranking (combinatorial: rank multisets × suit counts)
  function catCounts5(deck, ranking) {
    ranking = ranking || GS.el.rankings.get('standard');
    const g = makeGeneral(deck.rankMask, ranking.power, ranking.enabled);
    const inv = ranking.inv;
    const make = GS.cards.make;
    const Nr = new Array(13).fill(0);
    for (let id = 0; id < GS.cards.NID; id++) Nr[id >> 3] += deck.counts[id];
    const R = deck.ranks, L = R.length;
    const counts = new Float64Array(NCAT);
    let total = 0, royal = 0;
    const rs = [0, 0, 0, 0, 0];
    const mult = new Int8Array(13);
    for (let i1 = 0; i1 < L; i1++) for (let i2 = i1; i2 < L; i2++) for (let i3 = i2; i3 < L; i3++) for (let i4 = i3; i4 < L; i4++) for (let i5 = i4; i5 < L; i5++) {
      rs[0] = R[i1]; rs[1] = R[i2]; rs[2] = R[i3]; rs[3] = R[i4]; rs[4] = R[i5];
      for (let k = 0; k < 5; k++) mult[rs[k]] = 0;
      for (let k = 0; k < 5; k++) mult[rs[k]]++;
      let ways = 1;
      for (let k = 0; k < 5; k++) { const r = rs[k]; if (k && rs[k - 1] === r) continue; ways *= binom(Nr[r], mult[r]); }
      if (!ways) continue;
      let fw = 0;
      for (const s of deck.suits) {
        let w = 1;
        for (let k = 0; k < 5 && w; k++) { const r = rs[k]; if (k && rs[k - 1] === r) continue; w *= binom(deck.counts[make(r, s)], mult[r]); }
        fw += w;
      }
      const sF = g.score5(make(rs[0], 0), make(rs[1], 0), make(rs[2], 0), make(rs[3], 0), make(rs[4], 0));
      const sN = g.score5(make(rs[0], 1), make(rs[1], 0), make(rs[2], 0), make(rs[3], 0), make(rs[4], 0));
      if (fw) { const cf = inv[sF >> 20]; counts[cf] += fw; if (cf === 8 && ((sF >> 16) & 15) === 12) royal += fw; }
      if (ways - fw) counts[inv[sN >> 20]] += ways - fw;
      total += ways;
    }
    return { counts, total, royal, p: Array.from(counts, c => c / total) };
  }
  // 3-card hands by Three Card Poker category (exact enumeration of physical cards)
  function catCounts3(deck) {
    const cards = GS.cards.cardsFromCounts(deck.counts);
    const e3 = make3(deck.rankMask);
    const counts = new Float64Array(6);
    const n = cards.length;
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (let c = b + 1; c < n; c++) counts[e3(cards[a], cards[b], cards[c]) >> 12]++;
    const total = binom(n, 3);
    return { counts, total, p: Array.from(counts, c => c / total) };
  }

  GS.eval = {
    evalHand, catOf, isRoyal, describe, describeCat, bestFive, bestFiveWith, CAT_NAMES, CAT_SHORT, NCAT,
    eval3, make3, describe3, TCP_NAMES, straightTable, makeGeneral, fastFor, rankedFor, context, catCounts5, catCounts3, SUB
  };
})();
