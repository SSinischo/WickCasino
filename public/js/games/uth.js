/* Ultimate Texas Hold'em — any deck: exact flop/river EV, Monte Carlo preflop, Blind and Trips pay tables.
   For custom decks the preflop raise chart, the Blind/Trips odds and the house edge are simulated for the deck
   (once per deck, cached), and pay tables can be calculated from those odds. */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtEV, sleep, round2, binom } = GS.util;
  const C = GS.cards, E = GS.eval;
  const U = GS.ui;

  // =====================================================================
  //  ENGINE
  // =====================================================================
  // Pay keys are hand categories (score >> 20) with 'royal' for an ace-high straight flush. 9–11 (Five of a Kind,
  // Flush House, Flush Five) only occur with 5+ suits or duplicate cards.
  const EXTRA_BLIND = { 11: 500, 10: 50, 9: 50 }, EXTRA_TRIPS = { 11: 50, 10: 40, 9: 40 };
  const withExtra = (pays, extra) => Object.assign({}, extra, pays);
  const BLIND_PAY = withExtra({ royal: 500, 8: 50, 7: 10, 6: 3, 5: 1.5, 4: 1 }, EXTRA_BLIND);
  const TRIPS_TABLES = {
    '50-40-30-8-7-4-3': withExtra({ royal: 50, 8: 40, 7: 30, 6: 8, 5: 7, 4: 4, 3: 3 }, EXTRA_TRIPS),
    '50-40-30-9-7-4-3': withExtra({ royal: 50, 8: 40, 7: 30, 6: 9, 5: 7, 4: 4, 3: 3 }, EXTRA_TRIPS),
    '50-40-30-8-6-5-3': withExtra({ royal: 50, 8: 40, 7: 30, 6: 8, 5: 6, 4: 5, 3: 3 }, EXTRA_TRIPS),
    '50-40-20-7-6-5-3': withExtra({ royal: 50, 8: 40, 7: 20, 6: 7, 5: 6, 4: 5, 3: 3 }, EXTRA_TRIPS)
  };
  const PAY_ROWS = [[11, 'Flush five'], [10, 'Flush house'], [9, 'Five of a kind'], ['royal', 'Royal flush'], [8, 'Straight flush'], [7, 'Four of a kind'], [6, 'Full house'], [5, 'Flush'], [4, 'Straight'], [3, 'Three of a kind']];
  const TRIPS_KEYS = PAY_ROWS.map(r => String(r[0])), BLIND_KEYS = TRIPS_KEYS.filter(k => k !== '3');
  const STD_BLIND_KEYS = ['royal', '8', '7', '6', '5', '4'];
  // 7-card category counts over C(52,7) = 133,784,560
  const SEVEN = { 11: 0, 10: 0, 9: 0, royal: 4324, 8: 37260, 7: 224848, 6: 3473184, 5: 4047644, 4: 6180020, 3: 6461620 };
  const SEVEN_TOTAL = 133784560;
  const STD_P7 = {}; TRIPS_KEYS.forEach(k => { STD_P7[k] = SEVEN[k] / SEVEN_TOTAL; });

  const STD_BLIND = Object.assign({}, BLIND_PAY);
  const BLIND_PRESETS = [
    { name: 'Standard (500 · 50 · 10 · 3 · 3:2 · 1)', pays: STD_BLIND },
    { name: 'Royal 500 · SF 50 · Quads 10 · FH 3 · Flush 2 · Straight 1', pays: withExtra({ royal: 500, 8: 50, 7: 10, 6: 3, 5: 2, 4: 1 }, EXTRA_BLIND) },
    { name: 'Royal 200 · SF 50 · Quads 10 · FH 3 · Flush 3:2 · Straight 1', pays: withExtra({ royal: 200, 8: 50, 7: 10, 6: 3, 5: 1.5, 4: 1 }, EXTRA_BLIND) }];
  const TRIPS_PRESETS = Object.keys(TRIPS_TABLES).map(k => ({ name: 'Trips ' + k.replace(/-/g, ' · '), pays: TRIPS_TABLES[k] }));
  // Pocket Bonus: pays on your two hole cards (the top award needs the dealer's hole cards to be aces too)
  const POCKET_ROWS = [['aaaa', 'A-A + dealer A-A'], ['aa', 'A-A'], ['aks', 'A-K suited'], ['aqjs', 'A-Q or A-J suited'], ['ako', 'A-K offsuit'], ['kqj', 'K-K, Q-Q or J-J'], ['aqjo', 'A-Q or A-J offsuit'], ['pair', '2-2 through 10-10']];
  const POCKET_KEYS = POCKET_ROWS.map(r => r[0]);
  const POCKET_PRESETS = [
    { name: 'Pocket Bonus 1000 · 30 · 25 · 20 · 15 · 10 · 5 · 3', pays: { aaaa: 1000, aa: 30, aks: 25, aqjs: 20, ako: 15, kqj: 10, aqjo: 5, pair: 3 } },
    { name: 'Pocket Bonus 500 · 25 · 20 · 15 · 10 · 8 · 5 · 2', pays: { aaaa: 500, aa: 25, aks: 20, aqjs: 15, ako: 10, kqj: 8, aqjo: 5, pair: 2 } }];
  // Flop Bonus: pays on the five-card hand made by your hole cards and the flop (three of a kind or better)
  const EXTRA_FLOP = { 11: 2000, 10: 1000, 9: 1000 };
  const FLOP_PRESETS = [
    { name: 'Flop Bonus 1000 · 500 · 100 · 60 · 50 · 40 · 25', pays: withExtra({ royal: 1000, 8: 500, 7: 100, 6: 60, 5: 50, 4: 40, 3: 25 }, EXTRA_FLOP) },
    { name: 'Flop Bonus 500 · 200 · 100 · 50 · 40 · 30 · 20', pays: withExtra({ royal: 500, 8: 200, 7: 100, 6: 50, 5: 40, 4: 30, 3: 20 }, EXTRA_FLOP) }];
  const SIDE_ITEMS = [{ k: 'trips', label: 'Trips' }, { k: 'pocket', label: 'Pocket Bonus' }, { k: 'flop', label: 'Flop Bonus' }];
  const RKEY = 'edgelab_uth_rules';
  const savedR = GS.util.load(RKEY, {});
  let R = {
    deckId: savedR.deckId || 'std52',
    rankingId: savedR.rankingId || 'standard',
    autoPay: savedR.autoPay !== false,
    sides: Array.isArray(savedR.sides) ? savedR.sides : ['trips', 'pocket', 'flop'],
    blind: Object.assign({}, STD_BLIND, savedR.blind || {}),
    tripsPay: Object.assign({}, EXTRA_TRIPS, savedR.tripsPay || TRIPS_TABLES[savedR.trips] || TRIPS_TABLES['50-40-30-8-7-4-3']),
    pocket: Object.assign({}, POCKET_PRESETS[0].pays, savedR.pocket || {}),
    flop: Object.assign({}, FLOP_PRESETS[0].pays, savedR.flop || {})
  };
  if (!GS.el.decks.exists(R.deckId)) R.deckId = 'std52';
  if (!GS.el.rankings.exists(R.rankingId)) R.rankingId = 'standard';
  // Pay tables in play: the player's tables, or (custom deck / ranking with auto pays) those tables rescaled to its odds
  let TRIPS_PAY = R.tripsPay, POCKET_PAY = R.pocket, FLOP_PAY = R.flop;
  Object.assign(BLIND_PAY, R.blind);
  let deck = GS.el.decks.get(R.deckId), rank = GS.el.rankings.get(R.rankingId), EV = E.rankedFor(deck, rank);
  // scores carry the ranking's power in bits 20+: INV maps it back to the hand category; QUAL = a pair or better
  let INV = rank.inv, QUAL = rank.power[1] << 20;
  function setEval() { EV = E.rankedFor(deck, rank); INV = rank.inv; QUAL = rank.power[1] << 20; }
  function setDeck(id) { R.deckId = id; deck = GS.el.decks.get(id); setEval(); }
  function setRank(id) { R.rankingId = GS.el.rankings.exists(id) ? id : 'standard'; rank = GS.el.rankings.get(R.rankingId); setEval(); }
  // the standard deck with the standard ranking: exact tables and the proven chart apply
  const isStd = () => deck.standard && rank.standard;
  const catOf = s => INV[s >> 20];
  const describeS = s => E.describeCat(INV[s >> 20], s);
  const offered = id => R.sides.indexOf(id) >= 0;

  const keyIn = (score, inv) => { const cat = inv[score >> 20]; return cat === 8 && ((score >> 16) & 15) === 12 ? 'royal' : cat; };
  function payKey(score) { return keyIn(score, INV); }
  function blindPay(score) { return BLIND_PAY[payKey(score)] || 0; }
  function tripsPay(score) { return TRIPS_PAY[payKey(score)] || 0; }
  function flopPay(score5) { return FLOP_PAY[payKey(score5)] || 0; }
  // Pocket Bonus class of two hole cards (identical cards from a duplicate deck count as suited)
  function pocketClass(a, b) {
    const ra = a >> 3, rb = b >> 3, s = (a & 7) === (b & 7);
    if (ra === rb) return ra === 12 ? 'aa' : ra >= 9 ? 'kqj' : 'pair';
    const hi = ra > rb ? ra : rb, lo = ra > rb ? rb : ra;
    if (hi === 12 && lo === 11) return s ? 'aks' : 'ako';
    if (hi === 12 && (lo === 10 || lo === 9)) return s ? 'aqjs' : 'aqjo';
    return null;
  }
  function pocketPay(hole, dealerHole) {
    const c = pocketClass(hole[0], hole[1]);
    if (c === 'aa' && dealerHole && (dealerHole[0] >> 3) === 12 && (dealerHole[1] >> 3) === 12) return POCKET_PAY.aaaa || 0;
    return c ? POCKET_PAY[c] || 0 : 0;
  }
  // Exact Pocket Bonus probabilities for a deck (known: card ids already out — your hole cards for the dealer's A-A)
  function pocketOdds(dk) {
    const cnt = dk.counts, p = {}; POCKET_KEYS.forEach(k => { p[k] = 0; });
    let N = 0, nA = 0; for (let i = 0; i < C.NID; i++) { N += cnt[i]; if ((i >> 3) === 12) nA += cnt[i]; }
    const tot = binom(N, 2);
    for (let a = 0; a < C.NID; a++) { if (!cnt[a]) continue; for (let b = a; b < C.NID; b++) { if (!cnt[b]) continue; const w = a === b ? binom(cnt[a], 2) : cnt[a] * cnt[b]; const c = w && pocketClass(a, b); if (c) p[c] += w / tot; } }
    const q = N > 3 ? binom(nA - 2, 2) / binom(N - 2, 2) : 0;   // dealer A-A after your two aces
    p.aaaa = p.aa * q; p.aa -= p.aaaa;
    return p;
  }
  const evOfP = (pay, p, keys) => { let ev = 0, any = 0; keys.forEach(k => { ev += (p[k] || 0) * (pay[k] || 0); any += p[k] || 0; }); return ev - (1 - any); };
  // Flop Bonus probabilities (five random cards under the ranking — exact combinatorial counts)
  const flopCache = {};
  function flopOdds(dk, rk) {
    const key = Array.from(dk.counts).join(',') + '|' + rk.order.join(',') + '|' + rk.enabled;
    if (flopCache[key]) return flopCache[key];
    const cc = E.catCounts5(dk, rk), p = {};
    TRIPS_KEYS.forEach(k => { p[k] = k === 'royal' ? cc.royal / cc.total : +k === 8 ? (cc.counts[8] - cc.royal) / cc.total : cc.counts[+k] / cc.total; });
    return (flopCache[key] = p);
  }
  // Trips EV per unit from the deck's 7-card category probabilities (st = deck stats; standard deck by default)
  function tripsEVfor(pay, st) {
    if (st === undefined) st = stdStats();
    if (!st || !st.p7) return null;
    let ev = 0, any = 0;
    TRIPS_KEYS.forEach(k => { const p = st.p7[k] || 0; ev += p * (pay[k] || 0); any += p; });
    return ev - (1 - any);
  }

  // Cards left after removing one copy of each known card
  function restOf(known, dk) {
    const a = Int16Array.from((dk || deck).counts);
    known.forEach(c => { if (c >= 0) a[c]--; });
    return C.cardsFromCounts(a);
  }
  // Starting-hand class: ranks (high, low) and suited; a "suited pair" is two identical cards (duplicate decks)
  function classKey(a, b) {
    const ra = a >> 3, rb = b >> 3, hi = ra > rb ? ra : rb, lo = ra > rb ? rb : ra;
    return (hi * 13 + lo) * 2 + ((a & 7) === (b & 7) ? 1 : 0);
  }
  function className(key) {
    const s = key & 1, x = key >> 1, hi = Math.floor(x / 13), lo = x % 13, RC = C.RANKS;
    return RC[hi] + RC[lo] + (hi === lo ? (s ? ' (identical)' : '') : s ? 's' : 'o');
  }
  // Exact P(seven cards contain a royal flush): inclusion–exclusion over the five cards of each suit's royal.
  // Within seven cards a royal is always the best hand (five of a kind, flush houses and flush fives need more cards).
  function royalP(dk) {
    const rk = dk.ranks;
    if (rk.length < 5 || rk[rk.length - 1] !== 12) return 0;
    const top = rk.slice(-5), N = dk.N;
    const ratio = m => { let r = 1; for (let i = 0; i < 7; i++) r *= Math.max(0, N - m - i) / (N - i); return r; };
    let p = 0;
    for (let s = 0; s < 8; s++) {
      const c = top.map(r => dk.counts[C.make(r, s)]);
      if (c.some(x => !x)) continue;
      for (let m = 0; m < 32; m++) { let sub = 0, bits = 0; for (let i = 0; i < 5; i++) if (m & (1 << i)) { sub += c[i]; bits++; } p += (bits & 1 ? -1 : 1) * ratio(sub); }
    }
    return Math.max(0, p);
  }
  // Can this deck make the hand at all — and does the ranking use it? (to hide impossible rows from the felt)
  function canMake(k, dk, rk) {
    k = String(k);
    if (rk && rk.off.indexOf(k === 'royal' ? 8 : +k) >= 0) return false;
    if (k === 'royal') return royalP(dk) > 0;
    const cnt = dk.counts;
    if (k === '11') { for (let i = 0; i < C.NID; i++) if (cnt[i] >= 5) return true; return false; }
    if (k === '10') {
      for (let s = 0; s < 8; s++) for (let a = 0; a < 13; a++) if (cnt[C.make(a, s)] >= 3) for (let b = 0; b < 13; b++) if (b !== a && cnt[C.make(b, s)] >= 2) return true;
      return false;
    }
    if (k === '9') { for (let r = 0; r < 13; r++) { let n = 0; for (let s = 0; s < 8; s++) n += cnt[C.make(r, s)]; if (n >= 5) return true; } return false; }
    return true;
  }

  // Net result in units of the ante (ante = blind = 1, play = m)
  function result(ps, ds, m) {
    const qual = ds >= QUAL;
    if (ps > ds) return m + (qual ? 1 : 0) + blindPay(ps);
    if (ps < ds) return -m - (qual ? 1 : 0) - 1;
    return 0;
  }

  // Standard deck: raise 4x per the proven optimal strategy chart
  function stdRaise(hole) {
    const r1 = hole[0] >> 3, r2 = hole[1] >> 3;
    const hi = Math.max(r1, r2), lo = Math.min(r1, r2);
    const suited = (hole[0] & 7) === (hole[1] & 7);
    if (r1 === r2) return lo >= 1;                       // 33+
    if (hi === 12) return true;                          // any ace
    if (hi === 11) return suited || lo >= 3;             // K-x suited, K5o+
    if (hi === 10) return suited ? lo >= 4 : lo >= 6;    // Q6s+, Q8o+
    if (hi === 9) return suited ? lo >= 6 : lo >= 8;     // J8s+, JTo
    return false;
  }
  // The table's deck: the standard chart, or the chart simulated for a custom deck (standard chart until it is ready)
  function preflopRaise(hole) {
    if (isStd()) return stdRaise(hole);
    const st = statsFor(deck, rank), c = st && st.chart ? st.chart[classKey(hole[0], hole[1])] : null;
    return c ? c[0] < 0 : stdRaise(hole);
  }

  // Standard basic-strategy flop rule, used only to estimate the value of checking preflop (standard deck):
  // bet 2x with two pair+, a pair that uses a hole card, or four to a flush with a hole card T+.
  function flopRule(hole, flop) {
    const cat = catOf(EV([hole[0], hole[1], flop[0], flop[1], flop[2]], 5));
    if (cat >= 2) return true;
    const r1 = hole[0] >> 3, r2 = hole[1] >> 3;
    if (cat === 1 && (r1 === r2 || flop.some(c => (c >> 3) === r1 || (c >> 3) === r2))) return true;
    const all = [hole[0], hole[1], flop[0], flop[1], flop[2]];
    for (let s = 0; s < 8; s++) {
      let n = 0, hi = false;
      for (let i = 0; i < 5; i++) if ((all[i] & 7) === s) { n++; if (i < 2 && (all[i] >> 3) >= 8) hi = true; }
      if (n >= 4 && hi) return true;
    }
    return false;
  }

  // ---------- Deal simulator for any deck ----------
  // Plays sampled deals with both lines: a 4× preflop raise, and "check" followed by a simulated flop decision
  // (bet 2× if that beats checking over sampled turn/river runouts × FD dealer hands) and river decision (bet 1×
  // unless sampled dealer hands say folding loses less). Every deal is scored against M dealer hands to cut the noise.
  // Values exclude the Blind bonus (it does not depend on the line: hands that collect it are never folded).
  function makeSim(dk, so, rk) {
    so = so || {};
    rk = rk || GS.el.rankings.get('standard');
    const ev = E.rankedFor(dk, rk), P = C.cardsFromCounts(dk.counts), N = P.length, Rn = GS.util.fastRand, QL = rk.power[1] << 20;
    const first = new Int32Array(C.NID).fill(-1);
    for (let i = N - 1; i >= 0; i--) first[P[i]] = i;
    const used = new Int32Array(64);
    let nu = 0;
    function pick() {
      for (; ;) {
        const j = (Rn() * N) | 0;
        let k = 0;
        while (k < nu && used[k] !== j) k++;
        if (k === nu) { used[nu++] = j; return P[j]; }
      }
    }
    const res = (ps, ds, m) => { const q = ds >= QL ? 1 : 0; return ps > ds ? m + q : ps < ds ? -m - q - 1 : 0; };
    const p7 = [0, 0, 0, 0, 0, 0, 0], d7 = [0, 0, 0, 0, 0, 0, 0], q7 = [0, 0, 0, 0, 0, 0, 0], e7 = [0, 0, 0, 0, 0, 0, 0];
    const FR = so.FR || 64, FD = so.FD || 8, RD = so.RD || 400, M = so.M || 6;
    // Decisions use sequential sampling: draw until the better option is clear (|mean| > Z standard errors) or a cap
    // is reached, so obvious spots are cheap and close ones get many samples (and cost little if still wrong).
    // Inside a flop runout the river fold choice is made on half of its dealer hands and scored on the other
    // half: max(noisy estimate, −2) on the same samples would overrate checking.
    const Z = so.Z || 2.5;
    function flopBet() {        // used = hole + flop
      if (so.rule) return flopRule([p7[0], p7[1]], [p7[2], p7[3], p7[4]]);
      for (let k = 0; k < 5; k++) q7[k] = p7[k];
      for (let k = 2; k < 5; k++) e7[k] = p7[k];
      const base = nu, half = FD >> 1;
      let n = 0, sd = 0, sdd = 0;
      for (let r = 0; r < FR; r++) {
        q7[5] = e7[5] = pick(); q7[6] = e7[6] = pick();
        const ps = ev(q7, 7), b2 = nu;
        let s2 = 0, sA = 0, sB = 0;
        for (let d = 0; d < FD; d++) {
          e7[0] = pick(); e7[1] = pick(); nu = b2;
          const ds = ev(e7, 7), r1 = res(ps, ds, 1);
          s2 += res(ps, ds, 2);
          if (d < half) sA += r1; else sB += r1;
        }
        const dr = s2 / FD - (sA / half > -2 ? sB / (FD - half) : -2);
        n++; sd += dr; sdd += dr * dr;
        nu = base;
        if (n >= 8 && (n & 3) === 0) { const m = sd / n, se = Math.sqrt(Math.max(1e-12, sdd / n - m * m) / n); if (Math.abs(m) > Z * se) break; }
      }
      return sd > 0;
    }
    function riverBet(ps) {     // used = hole + board
      for (let k = 2; k < 7; k++) e7[k] = p7[k];
      const base = nu;
      let n = 0, s = 0, ss = 0;
      while (n < RD) {
        for (let d = 0; d < 16; d++) { e7[0] = pick(); e7[1] = pick(); nu = base; const v = res(ps, ev(e7, 7), 1) + 2; s += v; ss += v * v; }
        n += 16;
        const m = s / n, se = Math.sqrt(Math.max(1e-12, ss / n - m * m) / n);
        if (Math.abs(m) > Z * se) break;
      }
      return s > 0;
    }
    const o = { ps: 0, v4: 0, v3: 0, vC: 0, mC: 0, win: 0, tie: 0, nq: 0, risk: 0, cards: p7 };
    // mode: 1 = 4× line only, 2 = check line only, 3 = both (paired on the same cards)
    function play(mode) {
      nu = 2;
      for (let k = 2; k < 5; k++) p7[k] = pick();
      const fb = (mode & 2) ? flopBet() : false;
      p7[5] = pick(); p7[6] = pick();
      for (let k = 2; k < 7; k++) d7[k] = p7[k];
      const ps = ev(p7, 7);
      const mC = (mode & 2) ? (fb ? 2 : riverBet(ps) ? 1 : 0) : 0;
      const base = nu;
      let s4 = 0, s3 = 0, sC = 0, w = 0, t = 0, q = 0;
      for (let d = 0; d < M; d++) {
        d7[0] = pick(); d7[1] = pick(); nu = base;
        const ds = ev(d7, 7);
        if (ps > ds) w++; else if (ps === ds) t++;
        if (ds < QL) q++;
        s4 += res(ps, ds, 4); s3 += res(ps, ds, 3);
        if (mC) sC += res(ps, ds, mC);
      }
      o.ps = ps; o.mC = mC; o.v4 = s4 / M; o.v3 = s3 / M; o.vC = mC ? sC / M : -2;
      o.win = w / M; o.tie = t / M; o.nq = q / M; o.risk = mC === 2 ? 4 : mC === 1 ? 3 : 2;
      return o;
    }
    return {
      N, play,
      setHole(a, b) { p7[0] = a; p7[1] = b; nu = 2; used[0] = first[a]; used[1] = a === b ? first[a] + 1 : first[b]; },
      randomHole() { nu = 0; p7[0] = pick(); p7[1] = pick(); },
      hole: () => [p7[0], p7[1]],
      rand7() { nu = 0; for (let k = 0; k < 7; k++) q7[k] = pick(); return ev(q7, 7); },
      // a random deal of both hands (no decisions): sym.deal() sets sym.ps / sym.ds
      sym: {
        ps: 0, ds: 0, res,
        deal() { nu = 0; for (let k = 0; k < 7; k++) q7[k] = pick(); e7[0] = pick(); e7[1] = pick(); for (let k = 2; k < 7; k++) e7[k] = q7[k]; this.ps = ev(q7, 7); this.ds = ev(e7, 7); }
      }
    };
  }

  // ---------- Deck study (custom decks) ----------
  // A. Preflop chart: for every starting-hand class c, ?c = EV(check line) ? EV(raise 4?) on paired deals; extra
  //    deals go to classes that are too close to call, then to the classes that weigh most in the house edge.
  // B. Symmetric deals (player and dealer swapped give two equally likely deals, so the ?play terms cancel):
  //    EV(always raise 4?) with very little noise, seven-card hand frequencies (both hands) and P(win | hand).
  // E0 (EV without Blind bonuses) = EV(always raise) + ?_checked P(c)??c.  Blind: P(k & win) = P(k)?P(win | k)
  // (a straight or better is never folded).  House edge(Blind pays) = ?(E0 + ? P(k & win)?pay(k)).
  function* studyGen(dk, out, opts, rk) {
    opts = Object.assign({ nA: 800, nAmax: 6000, nExtra: 120000, nB: 1500000 }, opts || {});
    rk = rk || GS.el.rankings.get('standard');
    const sim = makeSim(dk, opts.sim, rk), Rn = GS.util.fastRand, pairs = binom(dk.N, 2), inv = rk.inv;
    const payKey = s => keyIn(s, inv);
    const groups = new Map();
    for (let a = 0; a < C.NID; a++) {
      const ca = dk.counts[a]; if (!ca) continue;
      for (let b = a; b < C.NID; b++) {
        const cb = dk.counts[b]; if (!cb) continue;
        const w = a === b ? binom(ca, 2) : ca * cb;
        if (!w) continue;
        const k = classKey(a, b);
        let g = groups.get(k);
        if (!g) groups.set(k, g = { a: [], b: [], cum: [], W: 0, n: 0, s: 0, ss: 0, s4: 0 });
        g.a.push(a); g.b.push(b); g.W += w; g.cum.push(g.W);
      }
    }
    const keys = [...groups.keys()];
    const stat = g => { const m = g.s / g.n, se = Math.sqrt(Math.max(1e-12, g.ss / g.n - m * m) / g.n); return [m, se]; };
    const unitsA = keys.length * opts.nA * 1.5 + opts.nExtra;
    let doneA = 0;
    const setProg = (ph, f) => { out.phase = ph; out.progress = ph === 'chart' ? 0.85 * Math.min(1, f) : 0.85 + 0.15 * f; };
    function* sampleClass(g, n) {
      for (let i = 0; i < n; i++) {
        const x = Rn() * g.W;
        let j = 0;
        while (g.cum[j] <= x) j++;
        sim.setHole(g.a[j], g.b[j]);
        const o = sim.play(3), d = o.vC - o.v4;
        g.n++; g.s += d; g.ss += d * d; g.s4 += o.v4;
        if ((++doneA & 31) === 0) { setProg('chart', doneA / unitsA); yield; }
      }
    }
    if (!opts.raiseFn) {
      for (const k of keys) yield* sampleClass(groups.get(k), opts.nA);
      for (let round = 0; round < 4; round++) {
        const close = keys.filter(k => { const g = groups.get(k), [m, se] = stat(g); return g.n < opts.nAmax && Math.abs(m) < 2.5 * se; });
        if (!close.length) break;
        for (const k of close) yield* sampleClass(groups.get(k), opts.nA);
      }
      // Neyman allocation of the remaining deals: n_c ? P(c)??_c minimises the error of ? P(c)??c
      let tot = 0;
      const want = keys.map(k => { const g = groups.get(k), sd = stat(g)[1] * Math.sqrt(g.n), w = g.W / pairs * sd; tot += w; return w; });
      const budget = opts.nExtra + keys.reduce((a, k) => a + groups.get(k).n, 0);
      for (let i = 0; i < keys.length; i++) { const g = groups.get(keys[i]), extra = Math.round(budget * want[i] / tot) - g.n; if (extra > 0) yield* sampleClass(g, extra); }
    }
    const chart = {}, raise = {};
    let dSum = 0, dVar = 0, raiseShare = 0;
    groups.forEach((g, k) => {
      const P = g.W / pairs;
      if (opts.raiseFn) { raise[k] = opts.raiseFn(g.a[0], g.b[0]); chart[k] = [raise[k] ? -1 : 1, 0, 0, 0]; }
      else {
        const [m, se] = stat(g);
        chart[k] = [+m.toFixed(4), +se.toFixed(4), +(g.s4 / g.n).toFixed(4), g.n];
        raise[k] = m < 0;
        if (!raise[k]) { dSum += P * m; dVar += P * P * se * se; }
      }
      if (raise[k]) raiseShare += P;
    });
    // B: symmetric deals
    const sym = sim.sym, cW = {}, cN = {};
    let v4 = 0, v4s = 0;
    for (let i = 0; i < opts.nB; i++) {
      sym.deal();
      const ps = sym.ps, ds = sym.ds, kp = payKey(ps), kd = payKey(ds);
      const v = (sym.res(ps, ds, 4) + sym.res(ds, ps, 4)) / 2;
      v4 += v; v4s += v * v;
      cN[kp] = (cN[kp] || 0) + 1; cN[kd] = (cN[kd] || 0) + 1;
      if (ps > ds) cW[kp] = (cW[kp] || 0) + 1; else if (ds > ps) cW[kd] = (cW[kd] || 0) + 1;
      if ((i & 4095) === 4095) { setProg('hands', i / opts.nB); yield; }
    }
    const nH = 2 * opts.nB, Ev4 = v4 / opts.nB, seV4 = Math.sqrt(Math.max(0, v4s / opts.nB - Ev4 * Ev4) / opts.nB);
    const p7 = {}, pw = {};
    TRIPS_KEYS.forEach(k => { p7[k] = (cN[k] || 0) / nH; });
    if (rk.standard) p7.royal = royalP(dk);   // exact (with a custom ranking a royal may not be the hand that counts)
    BLIND_KEYS.forEach(k => { const rate = (cN[k] || 0) >= 30 ? (cW[k] || 0) / cN[k] : 1; pw[k] = p7[k] * rate; });
    // the check line's sampled flop decisions are slightly imperfect: on the standard deck this method gives
    // ≈2.60% (5 runs, ±0.10%) against the exact 2.185%, so E0 is corrected by that measured 0.42%
    const E0raw = Ev4 + dSum, E0 = E0raw + SIM_BIAS;
    Object.assign(out, {
      done: true, progress: 1, chart, E0, E0raw, se: Math.sqrt(seV4 * seV4 + dVar), Ev4, pw, p7,
      raiseShare, nA: doneA, nB: opts.nB, nC: nH, N: dk.N
    });
  }
  const SIM_BIAS = 0.0042;

  const STUDY_KEY = 'edgelab_uth_study', STUDY_V = 2;
  // one study per deck and ranking (the standard ranking keeps the old keys, so finished studies stay valid)
  const deckHash = (dk, rk) => GS.util.hashStr(STUDY_V + '|' + Array.from(dk.counts).join(',') + (rk && !rk.standard ? '|' + rk.order.join(',') + '|' + rk.enabled : ''));
  const studies = {};          // deck hash -> { out, tok }
  let onStudyDone = null, onStudyTick = null;   // set by the game: refresh the table / an open rules dialog, move progress bars
  // Odds for the deck: standard deck from the exact tables, custom decks from a finished study (else null)
  function statsFor(dk, rk) {
    rk = rk || GS.el.rankings.get('standard');
    if (dk.standard && rk.standard) return stdStats();
    const key = deckHash(dk, rk), j = studies[key];
    if (j && j.out.done) return j.out;
    const c = GS.util.load(STUDY_KEY, {})[key];
    if (c && c.done) { studies[key] = { out: c }; return c; }
    return null;
  }
  // Start (or join) the study of a custom deck; returns its live progress object
  function ensureStudy(dk, rk) {
    rk = rk || GS.el.rankings.get('standard');
    if (dk.standard && rk.standard) return null;
    const st = statsFor(dk, rk);
    if (st) return st;
    const key = deckHash(dk, rk);
    if (studies[key]) return studies[key].out;
    const out = { progress: 0, phase: 'chart', done: false }, tok = { cancelled: false };
    studies[key] = { out, tok };
    GS.util.runGen(studyGen(dk, out, null, rk), { token: tok, onTick: GS.util.throttle(() => { if (onStudyTick) onStudyTick(key, out); }, 150) }).then(ok => {
      if (!ok || !out.done) { if (studies[key] && studies[key].tok === tok) delete studies[key]; return; }
      const c = GS.util.load(STUDY_KEY, {}), ks = Object.keys(c);
      if (ks.length >= 12) delete c[ks[0]];
      c[key] = out; GS.util.store(STUDY_KEY, c);
      if (onStudyDone) onStudyDone(key);
    });
    return out;
  }
  function cancelStudy(dk, rk) { const k = deckHash(dk, rk), j = studies[k]; if (j && j.tok && !j.out.done) { j.tok.cancelled = true; delete studies[k]; } }

  // P(final hand is k AND it beats the dealer) for the hands the Blind pays on — a straight or better is always
  // played, so a change of Blind pays changes the house edge by Σ P(k & win)·Δpay (first-order: strategy shifts ignored).
  const BW_KEY = 'edgelab_uth_blindwin';
  const BASE_EDGE = 0.021850;   // optimal strategy, standard deck and blind table (per ante)
  let blindWin = GS.util.load(BW_KEY, null);
  const STD_INV = GS.el.rankings.get('standard').inv;
  function* blindWinGen(n, out) {
    const deck = C.freshDeck(), Rn = GS.util.fastRand, L = deck.length;
    const p7 = new Array(7), d7 = new Array(7), cnt = { royal: 0, 8: 0, 7: 0, 6: 0, 5: 0, 4: 0 };
    for (let it = 0; it < n; it++) {
      for (let k = 0; k < 9; k++) { const j = k + Math.floor(Rn() * (L - k)); const t = deck[k]; deck[k] = deck[j]; deck[j] = t; }
      for (let k = 0; k < 5; k++) { p7[2 + k] = deck[k]; d7[2 + k] = deck[k]; }
      p7[0] = deck[5]; p7[1] = deck[6]; d7[0] = deck[7]; d7[1] = deck[8];
      const ps = E.evalHand(p7, 7);
      if ((ps >> 20) >= 4) { const ds = E.evalHand(d7, 7); if (ps > ds) cnt[keyIn(ps, STD_INV)]++; }
      if ((it & 8191) === 8191) { out.progress = it / n; yield; }
    }
    const p = {}; Object.keys(cnt).forEach(k => { p[k] = cnt[k] / n; });
    out.p = p; out.n = n; out.done = true;
  }
  function ensureBlindWin(cb) {
    if (blindWin) return;
    const out = {};
    GS.util.runGen(blindWinGen(400000, out), {}).then(ok => { if (ok) { blindWin = { p: out.p, n: out.n }; GS.util.store(BW_KEY, blindWin); if (cb) cb(); } });
  }
  // Standard deck: exact 7-card frequencies, simulated P(k & win) (royal exact — a royal essentially always wins)
  function stdStats() {
    let pw = null, E0 = null;
    if (blindWin) {
      pw = { 11: 0, 10: 0, 9: 0, royal: STD_P7.royal };
      STD_BLIND_KEYS.forEach(k => { if (k !== 'royal') pw[k] = blindWin.p[k] || 0; });
      E0 = -BASE_EDGE;
      STD_BLIND_KEYS.forEach(k => { E0 -= pw[k] * STD_BLIND[k]; });
    }
    return { std: true, done: true, p7: STD_P7, pw, E0 };
  }
  // House edge of Ante + Blind + Play per ante for a Blind table, or null while the odds are not known
  function edgeFor(pays, st) {
    if (!st) return null;
    if (st.std) {
      if (STD_BLIND_KEYS.every(k => (pays[k] || 0) === STD_BLIND[k])) return BASE_EDGE;
      if (!st.pw) return null;
      let d = 0;
      STD_BLIND_KEYS.forEach(k => { d += st.pw[k] * ((pays[k] || 0) - STD_BLIND[k]); });
      return BASE_EDGE - d;
    }
    let ev = st.E0;
    BLIND_KEYS.forEach(k => { ev += (st.pw[k] || 0) * (pays[k] || 0); });
    return -ev;
  }
  // Pay tables rescaled to a deck's odds (each hand keeps its share of the standard table's return). Hands the
  // standard deck cannot make (five of a kind, flush house, flush five) get the straight flush's share.
  function refShares(keys, ref, refP, newP) {
    const rp = Object.assign({}, refP);
    keys.forEach(k => { if (!(rp[k] > 0) && newP[k] > 0) rp[k] = refP['8'] * (ref['8'] + 1) / (ref[k] + 1); });
    return rp;
  }
  // ref: the table to rescale (the standard preset by default); the result keeps that table's standard-deck edge
  function calcTrips(st, ref) {
    if (!st || !st.p7) return null;
    ref = ref || TRIPS_PRESETS[0].pays;
    return GS.util.scalePays({ keys: TRIPS_KEYS, refPays: ref, refP: refShares(TRIPS_KEYS, ref, STD_P7, st.p7), newP: st.p7, targetEdge: -tripsEVfor(ref) }).pays;
  }
  function calcBlind(st, ref) {
    const rs = stdStats();
    ref = ref || STD_BLIND;
    if (!st || st.E0 === null || st.E0 === undefined || !rs.pw) return null;
    // keep the table's standard edge (2.185% for the standard table): Σ P(k & win)·pay(k) must equal −E0 − edge
    const e0 = edgeFor(ref, rs), want = -st.E0 - (e0 === null ? BASE_EDGE : e0);
    let sp = 0; BLIND_KEYS.forEach(k => { sp += st.pw[k] || 0; });
    return GS.util.scalePays({ keys: BLIND_KEYS, refPays: ref, refP: refShares(BLIND_KEYS, ref, rs.pw, st.pw), newP: st.pw, targetEdge: 1 - sp - want }).pays;
  }
  // Pocket / Flop Bonus tables rescaled from the standard deck's exact odds to a deck's (and ranking's)
  const STD_POCKET = pocketOdds(GS.el.decks.get('std52'));
  function calcPocket(dk, ref) { return GS.util.scalePays({ keys: POCKET_KEYS, refPays: ref || POCKET_PRESETS[0].pays, refP: STD_POCKET, newP: pocketOdds(dk) }).pays; }
  function calcFlop(dk, rk, ref) {
    ref = ref || FLOP_PRESETS[0].pays;
    const std = flopOdds(GS.el.decks.get('std52'), GS.el.rankings.get('standard')), np = flopOdds(dk, rk);
    return GS.util.scalePays({ keys: TRIPS_KEYS, refPays: ref, refP: refShares(TRIPS_KEYS, ref, std, np), newP: np, targetEdge: -evOfP(ref, std, TRIPS_KEYS) }).pays;
  }

  // Monte Carlo preflop (generator so it never blocks the UI): equity and EV of a 4x raise
  function* preflopGen(hole, n, out) {
    if (!isStd()) { yield* simPreflopGen(hole, Math.round(n / 2), out); return; }
    const rest = restOf(hole);
    const p7 = [hole[0], hole[1], 0, 0, 0, 0, 0], d7 = [0, 0, 0, 0, 0, 0, 0];
    let win = 0, tie = 0, lose = 0, ev4 = 0, nq = 0, tripsAny = 0;
    let ev3 = 0, evC = 0, ev4c = 0, riskC = 0, nC = 0;
    const rd7 = [0, 0, 0, 0, 0, 0, 0];
    const cats = new Array(12).fill(0);
    const Rn = GS.util.fastRand, L = rest.length;
    for (let it = 0; it < n; it++) {
      for (let k = 0; k < 7; k++) { const j = k + Math.floor(Rn() * (L - k)); const t = rest[k]; rest[k] = rest[j]; rest[j] = t; }
      for (let k = 0; k < 5; k++) { p7[2 + k] = rest[k]; d7[2 + k] = rest[k]; }
      d7[0] = rest[5]; d7[1] = rest[6];
      const ps = EV(p7, 7), ds = EV(d7, 7);
      if (ps > ds) win++; else if (ps < ds) lose++; else tie++;
      if (ds < QUAL) nq++;
      ev4 += result(ps, ds, 4);
      ev3 += result(ps, ds, 3);
      if (it % 3 === 0) {   // estimate "check, then basic strategy" on every 3rd deal (paired with 4x on the same deals)
        nC++; ev4c += result(ps, ds, 4);
        if (flopRule(hole, [p7[2], p7[3], p7[4]])) { evC += result(ps, ds, 2); riskC += 4; }
        else {
          for (let k = 0; k < 5; k++) rd7[2 + k] = p7[2 + k];
          let s1 = 0, cnt = 0;
          for (let a = 5; a < L; a++) { rd7[0] = rest[a]; for (let b = a + 1; b < L; b++) { rd7[1] = rest[b]; s1 += result(ps, EV(rd7, 7), 1); cnt++; } }
          if (s1 / cnt > -2) { evC += result(ps, ds, 1); riskC += 3; } else { evC += -2; riskC += 2; }
        }
      }
      cats[catOf(ps)]++;
      if (tripsPay(ps)) tripsAny++;
      if ((it & 2047) === 2047) { out.progress = it / n; yield; }
    }
    Object.assign(out, { n, win: win / n, tie: tie / n, lose: lose / n, ev4: ev4 / n, ev3: ev3 / n, evCheck: evC / nC, ev4c: ev4c / nC, riskCheck: riskC / nC, nC, nq: nq / n, cats: cats.map(x => x / n), tripsAny: tripsAny / n, done: true });
  }
  // Custom decks: the same paired comparison with the simulator's flop and river decisions (the chart uses them too)
  function* simPreflopGen(hole, n, out) {
    const sim = makeSim(deck, null, rank);
    let win = 0, tie = 0, nq = 0, ev4 = 0, ev3 = 0, evC = 0, risk = 0, tripsAny = 0;
    const cats = new Array(12).fill(0);
    for (let it = 0; it < n; it++) {
      sim.setHole(hole[0], hole[1]);
      const o = sim.play(3), bp = blindPay(o.ps) * o.win;
      win += o.win; tie += o.tie; nq += o.nq;
      ev4 += o.v4 + bp; ev3 += o.v3 + bp; evC += o.vC + (o.mC ? bp : 0); risk += o.risk;
      cats[catOf(o.ps)]++;
      if (tripsPay(o.ps)) tripsAny++;
      if ((it & 255) === 255) { out.progress = it / n; yield; }
    }
    Object.assign(out, { n, sim: true, win: win / n, tie: tie / n, lose: 1 - (win + tie) / n, ev4: ev4 / n, ev3: ev3 / n, evCheck: evC / n, ev4c: ev4 / n, riskCheck: risk / n, nC: n, nq: nq / n, cats: cats.map(x => x / n), tripsAny: tripsAny / n, done: true });
  }
  function preflopMC(hole, n) { const out = {}; const g = preflopGen(hole, n, out); while (!g.next().done); return out; }

  // The next deal with some cards set (🎛 Set cards). fx: 9 card ids in the order
  // your 2 hole cards, the dealer's 2, flop ×3, turn, river (−1 = random). Monte Carlo over the random cards,
  // exact (one deal) when every card is set. Showdown odds, Trips and the EV of a 4× preflop raise.
  const SET_KEYS = ['p0', 'p1', 'd0', 'd1', 'f0', 'f1', 'f2', 'turn', 'river'];
  function* setDealGen(fx, n, out) {
    const rest = restOf(fx.filter(c => c >= 0));
    const free = []; fx.forEach((c, i) => { if (c < 0) free.push(i); });
    const F = free.length, L = rest.length, Rn = GS.util.fastRand;
    if (!F) n = 1;
    const cards = fx.slice(), p7 = new Array(7), d7 = new Array(7);
    let win = 0, tie = 0, lose = 0, nq = 0, ev4 = 0, tripsAny = 0, tripsSum = 0, pocketSum = 0, flopSum = 0;
    const cats = new Array(12).fill(0), f5 = [0, 0, 0, 0, 0];
    for (let it = 0; it < n; it++) {
      for (let k = 0; k < F; k++) { const j = k + Math.floor(Rn() * (L - k)); const t = rest[k]; rest[k] = rest[j]; rest[j] = t; cards[free[k]] = rest[k]; }
      p7[0] = cards[0]; p7[1] = cards[1]; d7[0] = cards[2]; d7[1] = cards[3];
      for (let k = 0; k < 5; k++) { p7[2 + k] = cards[4 + k]; d7[2 + k] = cards[4 + k]; }
      const ps = EV(p7, 7), ds = EV(d7, 7);
      if (ps > ds) win++; else if (ps < ds) lose++; else tie++;
      if (ds < QUAL) nq++;
      ev4 += result(ps, ds, 4);
      cats[catOf(ps)]++;
      const tp = tripsPay(ps);
      if (tp) tripsAny++;
      tripsSum += tp ? tp : -1;
      const pp = pocketPay([cards[0], cards[1]], [cards[2], cards[3]]); pocketSum += pp ? pp : -1;
      for (let k = 0; k < 5; k++) f5[k] = p7[k];
      const fp = flopPay(EV(f5, 5)); flopSum += fp ? fp : -1;
      if (n === 1) { out.ps = ps; out.ds = ds; }
      if ((it & 2047) === 2047) { out.progress = it / n; yield; }
    }
    Object.assign(out, { n, exact: !F, win: win / n, tie: tie / n, lose: lose / n, nq: nq / n, ev4: ev4 / n, cats: cats.map(x => x / n), tripsAny: tripsAny / n, tripsEV: tripsSum / n, pocketEV: pocketSum / n, flopEV: flopSum / n, done: true });
  }

  // Flop analysis (async, chunked): EV(bet 2x) and EV(check then play optimally at the river).
  // Exact over every turn/river runout and dealer hand; for very large decks a random sample of runouts
  // (and of dealer hands per runout) is used instead. Indices, not card ids, so duplicate cards stay distinct.
  const FLOP_EXACT_MAX = 12e6, FLOP_RUNS = 1500, FLOP_DEALERS = 2500;
  function flopExact(hole, flop, token, onProgress) {
    const rest = restOf(hole.concat(flop)), L = rest.length;
    const allRuns = L * (L - 1) / 2, allDealers = (L - 2) * (L - 3) / 2;
    const exact = allRuns * allDealers <= FLOP_EXACT_MAX;
    const sampleD = !exact && allDealers > FLOP_DEALERS;
    const Rn = GS.util.fastRand;
    const RI = [], RJ = [];
    if (exact) { for (let i = 0; i < L; i++) for (let j = i + 1; j < L; j++) { RI.push(i); RJ.push(j); } }
    else for (let k = 0; k < FLOP_RUNS; k++) { const i = (Rn() * L) | 0; let j; do { j = (Rn() * L) | 0; } while (j === i); RI.push(Math.min(i, j)); RJ.push(Math.max(i, j)); }
    const nRuns = RI.length;
    const acc = { ev2: 0, evCheck: 0, win: 0, tie: 0, lose: 0, nq: 0, cats: new Array(12).fill(0), betRiver: 0, tripsAny: 0, n: 0 };
    const p7 = [hole[0], hole[1], flop[0], flop[1], flop[2], 0, 0], d7 = [0, 0, flop[0], flop[1], flop[2], 0, 0];
    let s2, s1, cnt, ps;
    const one = (a, b) => {
      d7[0] = rest[a]; d7[1] = rest[b];
      const ds = EV(d7, 7);
      if (ps > ds) acc.win++; else if (ps < ds) acc.lose++; else acc.tie++;
      if (ds < QUAL) acc.nq++;
      s2 += result(ps, ds, 2); s1 += result(ps, ds, 1);
      cnt++;
    };
    return GS.util.runChunked(nRuns, 4, (s, e) => {
      for (let ri = s; ri < e; ri++) {
        const ti = RI[ri], rj = RJ[ri];
        p7[5] = d7[5] = rest[ti]; p7[6] = d7[6] = rest[rj];
        ps = EV(p7, 7);
        acc.cats[catOf(ps)]++;
        if (tripsPay(ps)) acc.tripsAny++;
        s2 = 0; s1 = 0; cnt = 0;
        if (!sampleD) {
          for (let a = 0; a < L; a++) { if (a === ti || a === rj) continue; for (let b = a + 1; b < L; b++) { if (b === ti || b === rj) continue; one(a, b); } }
        } else {
          for (let k = 0; k < FLOP_DEALERS; k++) {
            let a, b;
            do { a = (Rn() * L) | 0; } while (a === ti || a === rj);
            do { b = (Rn() * L) | 0; } while (b === ti || b === rj || b === a);
            one(a, b);
          }
        }
        acc.ev2 += s2 / cnt;
        const e1 = s1 / cnt;
        if (e1 > -2) acc.betRiver++;
        acc.evCheck += Math.max(e1, -2);
        acc.n += cnt;
      }
    }, onProgress, token).then(ok => {
      if (!ok) return null;
      const Rr = nRuns, N = acc.n;
      return { ev2: acc.ev2 / Rr, evCheck: acc.evCheck / Rr, win: acc.win / N, tie: acc.tie / N, lose: acc.lose / N, nq: acc.nq / N, cats: acc.cats.map(x => x / Rr), betRiverFrac: acc.betRiver / Rr, tripsAny: acc.tripsAny / Rr,
        runouts: Rr, allRuns, dealerPer: N / Rr, allDealers, exact, unseen: L };
    });
  }

  // Exact river analysis over every possible dealer hand
  function riverExact(hole, board) {
    const rest = restOf(hole.concat(board));
    const ps = EV(hole.concat(board), 7);
    const d7 = [0, 0].concat(board);
    let win = 0, tie = 0, lose = 0, nq = 0, ev1 = 0, n = 0;
    const killers = new Array(C.NID).fill(0);
    const beatCats = new Array(12).fill(0);
    for (let a = 0; a < rest.length; a++) for (let b = a + 1; b < rest.length; b++) {
      d7[0] = rest[a]; d7[1] = rest[b];
      const ds = EV(d7, 7);
      n++;
      if (ps > ds) win++; else if (ps < ds) { lose++; killers[rest[a]]++; killers[rest[b]]++; beatCats[catOf(ds)]++; } else tie++;
      if (ds < QUAL) nq++;
      ev1 += result(ps, ds, 1);
    }
    return { ps, n, unseen: rest.length, win: win / n, tie: tie / n, lose: lose / n, nq: nq / n, ev1: ev1 / n, evFold: -2, losingHands: lose, killers, beatCats };
  }

  GS.uthEngine = {
    preflopRaise, stdRaise, preflopMC, flopExact, riverExact, result, get tripsEV() { return curTripsEV(); }, tripsEVfor, TRIPS_TABLES, blindWinGen, edgeFor, STD_BLIND,
    makeSim, studyGen, royalP, classKey, stdStats, calcTrips, calcBlind, calcPocket, calcFlop, pocketOdds, flopOdds, pocketClass, BASE_EDGE, STD_P7, canMake,
    POCKET_PRESETS, FLOP_PRESETS, POCKET_KEYS, TRIPS_KEYS, evOfP, statsFor,
    useDeck(id) { setDeck(id); }, useRanking(id) { setRank(id); }, get deck() { return deck; }, get ranking() { return rank; }
  };
  function curTripsEV() { return tripsEVfor(TRIPS_PAY, statsFor(deck, rank)); }

  // =====================================================================
  //  GAME
  // =====================================================================
  let phase = 'bet', hole = [], dealer = [], board = [], revealed = 0, playMult = 0, folded = false;
  let els = {}, group, spots = {}, odds, stepper, autopilot, rig;
  let roundWager = 0, roundReturn = 0, roundTheo = 0;
  let token = null, flopRes = null, preRes = null, riverRes = null, preTok = null;

  function build(root) {
    group = new U.BetGroup();
    stepper = U.stepper('uth');
    const canBet = () => phase === 'bet' || phase === 'done';
    const onChange = () => { if (phase === 'done') clearTable(); refresh(); };
    const sideOpen = id => () => canBet() && offered(id);
    spots.pocket = group.add(new U.BetSpot({ id: 'pocket', label: 'Pocket<br>Bonus', sub: '', cls: 'uth-spot side pocket', canBet: sideOpen('pocket'), canRemove: canBet, onChange, closedMsg: 'No more bets', title: 'Pocket Bonus — pays on your two hole cards' }));
    spots.trips = group.add(new U.BetSpot({ id: 'trips', label: 'Trips', sub: 'up to ' + TRIPS_PAY.royal + ':1', cls: 'uth-spot side trips', canBet: sideOpen('trips'), canRemove: canBet, onChange, closedMsg: 'No more bets', title: 'Trips — pays on your final seven-card hand' }));
    spots.flop = group.add(new U.BetSpot({ id: 'flop', label: 'Flop<br>Bonus', sub: '', cls: 'uth-spot side flop', canBet: sideOpen('flop'), canRemove: canBet, onChange, closedMsg: 'No more bets', title: 'Flop Bonus — pays on your hole cards + the flop' }));
    spots.ante = group.add(new U.BetSpot({
      id: 'ante', label: 'Ante', sub: '1:1', cls: 'uth-spot', canBet, closedMsg: 'No more bets',
      validate: (s, v) => GS.wallet.canAfford(2 * v) ? null : 'Ante requires a matching Blind — insufficient funds',
      onChange: () => { syncBlind(); if (phase === 'done') clearTable(); refresh(); }
    }));
    spots.blind = group.add(new U.BetSpot({ id: 'blind', label: 'Blind', sub: '= Ante', cls: 'uth-spot', canBet: () => false, canRemove: () => false, closedMsg: 'Blind automatically matches the Ante' }));
    spots.play = group.add(new U.BetSpot({ id: 'play', label: 'Play', sub: '4× · 3× · 2× · 1×', cls: 'uth-spot play', canBet: () => false, canRemove: () => false, closedMsg: 'Use the Bet buttons' }));

    els.dCards = h('div', { class: 'cards-row' }); els.board = h('div', { class: 'cards-row uth-board' }); els.pCards = h('div', { class: 'cards-row' });
    els.dLbl = h('span', { class: 'hand-total' }); els.pLbl = h('span', { class: 'hand-total' });
    els.msg = U.msgLine();
    els.plLeft = h('div', { class: 'placards left' });
    els.plRight = h('div', { class: 'placards right uth-plr' });
    els.print = h('div', { class: 'uth-print' });
    els.felt = h('div', { class: 'felt red uth-felt' }, U.feltDecor({ title: 'The Wick Casino', sub: 'Ultimate Hold’em', motif: '♥' }), els.print, els.plLeft, els.plRight, stepper.bar,
      h('div', { class: 'uth-zone' }, h('div', { class: 'zone-label' }, 'Dealer ', els.dLbl), els.dCards),
      h('div', { class: 'uth-zone' }, els.board),
      h('div', { class: 'uth-zone' }, els.pCards, h('div', { class: 'zone-label' }, 'You ', els.pLbl)),
      h('div', { class: 'uth-spots' }, els.sides = h('div', { class: 'uth-sides' }, spots.pocket.el, spots.trips.el, spots.flop.el), spots.ante.el, h('div', { class: 'uth-eq' }, '='), spots.blind.el, spots.play.el),
      els.msg);
    const K = U.kbd;
    els.btn = {
      deal: h('button', { class: 'btn primary xl', onclick: deal }, 'Deal ', K('Space')),
      b4: h('button', { class: 'btn green xl', onclick: () => bet(4) }, 'Bet 4× ', K('4')),
      b3: h('button', { class: 'btn blue xl', onclick: () => bet(3) }, 'Bet 3× ', K('3')),
      b2: h('button', { class: 'btn green xl', onclick: () => bet(2) }, 'Bet 2× ', K('2')),
      b1: h('button', { class: 'btn green xl', onclick: () => bet(1) }, 'Bet 1× ', K('1')),
      check: h('button', { class: 'btn xl', onclick: check }, 'Check ', K('C')),
      fold: h('button', { class: 'btn red xl', onclick: fold }, 'Fold ', K('F'))
    };
    const controls = h('div', { class: 'controls' }, U.chipTray(), U.betControls(group, () => { syncBlind(); if (phase === 'done') clearTable(); refresh(); }), h('div', { class: 'spacer' }), h('div', { class: 'action-row' }, Object.values(els.btn)));
    odds = U.oddsPanel("Live Odds · Ultimate Hold'em");
    autopilot = U.autopilot({ id: 'uth', round: autoRound, ready: () => (spots.ante.amount > 0 || group.last ? null : 'Place an Ante first — autopilot repeats your bet') });
    rig = GS.rig.create({
      game: 'uth', type: 'cards', title: "Set the cards — Ultimate Texas Hold'em",
      hint: 'Choose your hole cards, the dealer’s hole cards and any of the board cards for the next deal. Slots left on <b>?</b> are dealt at random.',
      groups: [
        { label: 'Your hole cards', slots: [{ k: 'p0', label: 'Card 1' }, { k: 'p1', label: 'Card 2' }] },
        { label: 'Dealer', slots: [{ k: 'd0', label: 'Card 1' }, { k: 'd1', label: 'Card 2' }] },
        { label: 'Board', slots: [{ k: 'f0', label: 'Flop 1' }, { k: 'f1', label: 'Flop 2' }, { k: 'f2', label: 'Flop 3' }, { k: 'turn', label: 'Turn' }, { k: 'river', label: 'River' }] }],
      counts: () => deck.counts,
      onChange: () => { if (rig && els.btn && (phase === 'bet' || phase === 'done')) renderOdds(); }   // the odds panel follows the set cards
    });
    els.sub = h('small');
    els.deckSel = U.deckSelect(() => R.deckId, v => { if (!(phase === 'bet' || phase === 'done')) { U.toast('Finish the hand first', 'warn'); els.deckSel.sync(); return; } useElement('decks', v); U.toast('Deck: ' + deck.name, 'ok'); });
    const head = h('div', { class: 'game-head' }, h('div', { class: 'game-title' }, "Ultimate Texas Hold'em", els.sub), h('div', { class: 'spacer' }), autopilot.el, els.deckSel, stepper.toggle, rig.button, U.rulesButton(openRules), U.helpButton("Ultimate Texas Hold'em — Rules & Payouts", RULES_HTML));
    root.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, controls), odds.el));
    document.addEventListener('keydown', (e) => {
      if (!U.hotkey(e, 'uth')) return;
      const k = e.key.toLowerCase();
      if ((k === ' ' || k === 'enter') && (phase === 'bet' || phase === 'done')) { e.preventDefault(); deal(); }
      else if (k === 'c' && (phase === 'pre' || phase === 'flop')) check();
      else if (k === 'f' && phase === 'river') fold();
      else if (['1', '2', '3', '4'].includes(k)) { const m = +k; if ((phase === 'pre' && m >= 3) || (phase === 'flop' && m === 2) || (phase === 'river' && m === 1)) bet(m); }
    });
    onStudyTick = (key, out) => {
      if (key !== deckHash(deck, rank) || !odds) return;
      const b = odds.el.querySelector('.uth-study-prog > div'); if (b) b.style.width = (out.progress * 100) + '%';
    };
    onStudyDone = key => {
      if (key === deckHash(deck, rank)) { if (phase === 'bet' || phase === 'done') syncPays(); syncPrint(); if (phase === 'bet' || phase === 'done' || phase === 'pre') refresh(); }
      // an open rules dialog re-reads the odds (edge badges, notes, "calculated from the deck" tables)
      if (rulesBox && rulesBox.isConnected) { const s = rulesBox.querySelector('.rules-form select'); if (s) s.dispatchEvent(new Event('change', { bubbles: true })); }
    };
    GS.el.on(kind => {
      if (kind === 'rankings') {
        if (!GS.el.rankings.exists(R.rankingId)) { useElement('rankings', 'standard'); return; }
        if ((phase === 'bet' || phase === 'done') && GS.el.rankings.get(R.rankingId) !== rank) { setRank(R.rankingId); ensureStudy(deck, rank); syncPays(); syncPrint(); refresh(); }
        return;
      }
      if (kind !== 'decks') return;
      if (!GS.el.decks.exists(R.deckId)) { useElement('decks', 'std52'); return; }
      if ((phase === 'bet' || phase === 'done') && GS.el.decks.get(R.deckId) !== deck) { setDeck(R.deckId); ensureStudy(deck, rank); syncPays(); syncPrint(); refresh(); }
    });
    ensureStudy(deck, rank);
    syncPays();
    syncPrint();
    refresh();
    ensureBlindWin(() => { if (phase === 'bet' || phase === 'done') { syncPays(); syncPrint(); renderOdds(); } });
  }

  // The pay tables in play. With a custom deck or ranking and "auto" pays, each of the player's tables is rescaled to
  // the deck's odds so it keeps its standard-deck house edge (Blind and Trips once the deck's simulation is done).
  let autoInfo = { on: false };
  function syncPays() {
    const auto = R.autoPay && !isStd();
    const st = auto ? statsFor(deck, rank) : null;
    let b = null, t = null;
    try { b = st ? calcBlind(st, R.blind) : null; t = st ? calcTrips(st, R.tripsPay) : null; } catch (e) { console.error(e); }
    const bl = b || R.blind;
    Object.keys(BLIND_PAY).concat(Object.keys(bl)).forEach(k => { BLIND_PAY[k] = bl[k] || 0; });
    TRIPS_PAY = t || R.tripsPay;
    POCKET_PAY = auto ? calcPocket(deck, R.pocket) : R.pocket;
    FLOP_PAY = auto ? calcFlop(deck, rank, R.flop) : R.flop;
    autoInfo = { on: auto, sim: !!(b && t), pending: auto && !st };
  }

  // House edge of the main game (per ante) and Trips EV for the table's deck; standard-deck values until a custom deck is simulated
  function anteEdge() { const e = edgeFor(BLIND_PAY, statsFor(deck, rank)); return e === null ? BASE_EDGE : e; }
  function tripsEVnow() { const e = curTripsEV(); return e === null ? tripsEVfor(TRIPS_PAY) : e; }
  const pocketEVnow = () => evOfP(POCKET_PAY, pocketOdds(deck), POCKET_KEYS);
  const flopEVnow = () => evOfP(FLOP_PAY, flopOdds(deck, rank), TRIPS_KEYS);
  // Pay rows this deck can actually make (Five of a Kind etc. only with extra suits / duplicates), best hand first
  const powOf = (k, rk) => k === 'royal' ? rk.power[8] + 0.5 : rk.power[+k];
  const rowsFor = (dk, rk) => { rk = rk || rank; return PAY_ROWS.filter(([k]) => canMake(k, dk, rk)).sort((a, b) => powOf(b[0], rk) - powOf(a[0], rk)); };
  function syncPrint() {
    const PL = U.payLabel;
    clear(els.plLeft); clear(els.plRight); clear(els.print);
    const rows = rowsFor(deck);
    const auto = autoInfo.on ? ' · scaled to ' + (deck.standard ? rank.name : deck.name) : '';
    els.plLeft.appendChild(U.placard('Blind', rows.filter(([k]) => k !== 3).map(([k, n]) => [n, BLIND_PAY[k] ? PL(BLIND_PAY[k]) : 'push', 'k' + k]).concat([['All other wins', 'push']]), { sub: 'paid when you win the hand' + (autoInfo.sim ? auto : '') }));
    if (offered('trips')) els.plRight.appendChild(U.placard('Trips Bonus', rows.map(([k, n]) => [n, PL(TRIPS_PAY[k] || 0), 'k' + k]), { sub: 'pays on your hand, even if you fold' + (autoInfo.sim ? auto : '') }));
    if (offered('pocket')) els.plLeft.appendChild(U.placard('Pocket Bonus', POCKET_ROWS.filter(([k]) => POCKET_PAY[k] > 0 && pocketOdds(deck)[k] > 0).map(([k, n]) => [n, PL(POCKET_PAY[k]), 'pk-' + k]), { sub: 'your two hole cards' + auto }));
    if (offered('flop')) els.plRight.appendChild(U.placard('Flop Bonus', rows.filter(([k]) => FLOP_PAY[k] > 0).map(([k, n]) => [n, PL(FLOP_PAY[k]), 'fk' + k]), { sub: 'hole cards + flop' + auto }));
    spots.pocket.setSub('up to ' + Math.max(0, ...POCKET_KEYS.map(k => POCKET_PAY[k] || 0)) + ':1');
    spots.flop.setSub('up to ' + Math.max(0, ...rows.map(([k]) => FLOP_PAY[k] || 0)) + ':1');
    ['pocket', 'trips', 'flop'].forEach(id => { spots[id].el.hidden = !offered(id); });
    els.sides.hidden = !R.sides.length;
    els.print.appendChild(U.arcText([{ text: 'DEALER NEEDS A PAIR OR BETTER TO OPEN', size: 34, cls: 'gold' },
      { text: 'Play and Ante pay 1 to 1 · Ante pushes if the dealer does not open', size: 22, cls: 'dim', inset: 110 }], { bow: 70 }));
    spots.trips.setSub('up to ' + Math.max(...rows.map(([k]) => TRIPS_PAY[k] || 0)) + ':1');
    spots.blind.setSub('= Ante · up to ' + Math.max(...rows.filter(([k]) => k !== 3).map(([k]) => BLIND_PAY[k] || 0)) + ':1');
    els.sub.textContent = (deck.standard ? '' : deck.name + ' · ') + (rank.standard ? '' : rank.name + ' · ') + 'Ante · Blind · Play' + (R.sides.length ? ' · ' + SIDE_ITEMS.filter(s => offered(s.k)).map(s => s.label).join(' · ') : '');
    if (els.deckSel) els.deckSel.sync();
  }
  // Odds of the deck chosen in the rules dialog; starts its simulation if needed (only one dialog-started study at a time)
  let rulesBox = null, formDeck = null;
  function formStats(vals) {
    const dk = GS.el.decks.get(vals.deckId), rk = GS.el.rankings.get(vals.rankingId || 'standard');
    if (formDeck && (formDeck.dk !== dk || formDeck.rk !== rk) && !(formDeck.dk === deck && formDeck.rk === rank)) cancelStudy(formDeck.dk, formDeck.rk);
    formDeck = { dk, rk };
    const st = statsFor(dk, rk);
    if (!st) ensureStudy(dk, rk);
    return { dk, rk, st };
  }
  function studyNote(dk, rk) {
    const j = ensureStudy(dk, rk);
    return '<span class="spin-loader"></span> Simulating <b>' + dk.name + (rk && !rk.standard ? ' · ' + rk.name : '') + '</b> — preflop chart, hand odds and house edge (' + Math.round(((j && j.progress) || 0) * 100) + '%, about 15 seconds, once per deck)…';
  }
  const autoNote = vals => vals.autoPay && !(GS.el.decks.get(vals.deckId).standard && GS.el.rankings.get(vals.rankingId).standard) ? ' <b class="gold">Auto pays are on:</b> at the table this table is rescaled to the deck’s odds, keeping its standard house edge.' : '';
  function openRules() {
    if (!(phase === 'bet' || phase === 'done')) { U.toast('Finish the hand first', 'warn'); return; }
    const fields = [
      { type: 'section', label: 'Deck' },
      { key: 'deckId', label: 'Deck', type: 'select', options: GS.el.options('decks'), hint: 'Custom decks: the raise chart, hand odds and house edge are simulated for the deck' },
      { key: 'rankingId', label: 'Hand ranking', type: 'select', options: GS.el.options('rankings'), hint: 'Any Workshop ranking — it decides who wins, whether the dealer qualifies (a pair or better in this ranking) and which row of each pay table a hand hits' },
      { key: 'autoPay', label: 'Scale pay tables to a custom deck or ranking automatically', type: 'check', hint: 'Each table below keeps its standard-deck house edge: Pocket and Flop Bonus at once (exact), Blind and Trips when the deck’s simulation finishes' },
      { key: 'sides', type: 'checks', label: 'Bonus bets on the table', items: SIDE_ITEMS },
      { key: 'blind', type: 'paytable', label: 'Blind — paid when you beat the dealer with a straight or better (other wins push)', rows: PAY_ROWS.filter(([k]) => k !== 3).map(([k, label]) => ({ k: String(k), label, hint: +k >= 9 ? 'Needs 5+ suits or duplicate cards' : '' })), presets: BLIND_PRESETS,
        calc: vals => calcBlind(formStats(vals).st, STD_BLIND),
        ev: (pay, vals) => { const e = edgeFor(pay, formStats(vals).st); return e === null ? null : -e; },
        note: (pay, vals) => {
          const { dk, rk, st } = formStats(vals);
          if (!st) return studyNote(dk, rk);
          if (st.std) return blindWin ? 'Edge of the whole Ante + Blind + Play game per ante: 2.185% with the standard table, adjusted by Σ P(win with hand k) × Δpay (P from a ' + GS.util.fmtBig(blindWin.n) + '-deal simulation; strategy shifts are ignored, so treat it as a close estimate).' : 'Simulating which winning hands collect the Blind…';
          return 'Edge of the whole Ante + Blind + Play game per ante for <b>' + dk.name + (rk.standard ? '' : ' · ' + rk.name) + '</b>, simulated with the deck’s raise chart (± ' + fmtPct(st.se, 2) + '): −(E<sub>0</sub> + Σ P(win with hand k) × pay). <b>⚙ Calculated from the deck’s odds</b> keeps the standard 2.185% edge.' + autoNote(vals);
        } },
      { key: 'tripsPay', type: 'paytable', label: 'Trips — pays on your final seven-card hand', rows: PAY_ROWS.map(([k, label]) => ({ k: String(k), label, hint: +k >= 9 ? 'Needs 5+ suits or duplicate cards' : '' })), presets: TRIPS_PRESETS,
        calc: vals => calcTrips(formStats(vals).st),
        ev: (pay, vals) => tripsEVfor(pay, formStats(vals).st),
        note: (pay, vals) => {
          const { dk, rk, st } = formStats(vals);
          if (!st) return studyNote(dk, rk);
          const shown = rowsFor(dk, rk);
          if (st.std) return 'Exact from the 133,784,560 seven-card hands: ' + shown.map(([k, n]) => n + ' ' + fmtPct(STD_P7[k], k === 'royal' ? 4 : 2)).join(' · ');
          return 'Seven-card hands from <b>' + dk.name + '</b> (' + GS.util.fmtBig(st.nC) + ' simulated, royal flush exact): ' + shown.map(([k, n]) => n + ' ' + fmtPct(st.p7[k] || 0, (st.p7[k] || 0) < 0.001 ? 4 : 2)).join(' · ') + '. <b>⚙ Calculated from the deck’s odds</b> keeps the standard table’s ' + fmtPct(-tripsEVfor(TRIPS_PRESETS[0].pays), 2) + ' edge.' + autoNote(vals);
        } },
      { key: 'pocket', type: 'paytable', label: 'Pocket Bonus — pays on your two hole cards (A-A + dealer A-A needs the dealer’s hole cards)', rows: POCKET_ROWS.map(([k, label]) => ({ k, label })), presets: POCKET_PRESETS,
        calc: vals => calcPocket(GS.el.decks.get(vals.deckId), POCKET_PRESETS[0].pays),
        ev: (pay, vals) => evOfP(pay, pocketOdds(GS.el.decks.get(vals.deckId)), POCKET_KEYS),
        note: (pay, vals) => { const p = pocketOdds(GS.el.decks.get(vals.deckId)); return 'Exact for ' + GS.el.decks.get(vals.deckId).name + ': ' + POCKET_ROWS.map(([k, n]) => n + ' ' + fmtPct(p[k], p[k] < 0.001 ? 4 : 2)).join(' · ') + '.' + autoNote(vals); } },
      { key: 'flop', type: 'paytable', label: 'Flop Bonus — pays on the five-card hand of your hole cards and the flop', rows: PAY_ROWS.map(([k, label]) => ({ k: String(k), label, hint: +k >= 9 ? 'Needs 5+ suits or duplicate cards' : '' })), presets: FLOP_PRESETS,
        calc: vals => calcFlop(GS.el.decks.get(vals.deckId), GS.el.rankings.get(vals.rankingId), FLOP_PRESETS[0].pays),
        ev: (pay, vals) => evOfP(pay, flopOdds(GS.el.decks.get(vals.deckId), GS.el.rankings.get(vals.rankingId)), TRIPS_KEYS),
        note: (pay, vals) => { const dk = GS.el.decks.get(vals.deckId), rk = GS.el.rankings.get(vals.rankingId), p = flopOdds(dk, rk); return 'Exact over all C(' + dk.N + ',5) five-card hands' + (rk.standard ? '' : ' (' + rk.name + ')') + ': ' + rowsFor(dk, rk).map(([k, n]) => n + ' ' + fmtPct(p[k] || 0, (p[k] || 0) < 0.001 ? 4 : 2)).join(' · ') + '.' + autoNote(vals); } }];
    const m = U.rulesModal("Ultimate Texas Hold'em rules", fields, R, v => {
      const changed = v.deckId !== R.deckId || v.rankingId !== R.rankingId;
      Object.assign(R, { blind: v.blind, tripsPay: v.tripsPay, pocket: v.pocket, flop: v.flop, autoPay: !!v.autoPay, sides: v.sides });
      // bonus bets taken off the table come back to the player
      SIDE_ITEMS.forEach(({ k }) => { if (!offered(k)) { if (spots[k].amount) { GS.wallet.credit(spots[k].amount); spots[k].set(0); } if (group.last) delete group.last[k]; } });
      if (changed) { if (phase === 'done') clearTable(); setDeck(v.deckId); setRank(v.rankingId); ensureStudy(deck, rank); }
      GS.util.store(RKEY, R);
      syncPays(); syncPrint(); refresh();
    }, { xwide: true });
    rulesBox = m && m.box;
  }
  function useElement(kind, id) {
    if (kind === 'rankings') { if (!GS.el.rankings.exists(id)) return; setRank(id); }
    else if (kind === 'decks' && GS.el.decks.exists(id)) setDeck(id);
    else return;
    GS.util.store(RKEY, R);
    ensureStudy(deck, rank);
    if (!els.felt) return;
    if (phase === 'done') clearTable();
    syncPays(); syncPrint(); refresh();
  }
  async function autoRound() {
    if (phase !== 'bet' && phase !== 'done') await GS.util.until(() => phase === 'bet' || phase === 'done', 120000);
    if (spots.ante.amount <= 0) {
      if (!group.last) return 'Autopilot stopped — no bet to repeat';
      const need = (group.last.ante || 0) * 6 + (group.last.trips || 0) + (group.last.pocket || 0) + (group.last.flop || 0);
      if (!GS.wallet.canAfford(need)) return 'Autopilot stopped — not enough funds for ante, blind and a 4× play';
    }
    await deal();
    if (phase !== 'pre') return phase === 'done' ? true : 'Autopilot stopped — could not deal';
    if (!isStd() && !statsFor(deck, rank)) await GS.util.until(() => statsFor(deck, rank) || phase !== 'pre', 180000);   // the deck's raise chart
    if (preflopRaise(hole)) await bet(4); else await check();
    if (phase === 'flop') {
      await GS.util.until(() => flopRes || phase !== 'flop', 120000);
      if (phase === 'flop') { if (flopRes.ev2 > flopRes.evCheck) await bet(2); else await check(); }
    }
    if (phase === 'river') { if (riverRes.ev1 > -2) await bet(1); else await fold(); }
    await GS.util.until(() => phase === 'done', 60000);
    return true;
  }

  function syncBlind() {
    const want = spots.ante.amount, have = spots.blind.amount;
    const diff = round2(want - have);
    if (diff > 0) {
      if (GS.wallet.debit(diff)) spots.blind.set(want);
      else { GS.wallet.credit(diff); spots.ante.set(have); U.toast('Insufficient funds for the Blind', 'err'); }
    } else if (diff < 0) { GS.wallet.credit(-diff); spots.blind.set(want); }
  }

  function clearTable() {
    [els.dCards, els.board, els.pCards].forEach(clear);
    els.dLbl.textContent = ''; els.pLbl.textContent = '';
    hole = []; dealer = []; board = []; revealed = 0; playMult = 0; folded = false;
    flopRes = preRes = riverRes = null;
    if (token) token.cancelled = true;
    if (preTok) preTok.cancelled = true;
    if (phase === 'done') phase = 'bet';
  }

  async function deal() {
    if (phase !== 'bet' && phase !== 'done') return;
    if (phase === 'done') clearTable();
    if (spots.ante.amount <= 0 && !(group.last && group.rebet())) { U.toast('Place an Ante bet (the Blind matches it)', 'warn'); spots.ante.shake(); return; }
    if (spots.ante.amount <= 0) return;
    syncBlind();
    group.remember();
    stepper.begin();
    syncPays(); syncPrint();   // a deck simulation that finished during the last hand takes effect now
    roundWager = group.total(); roundReturn = 0;
    roundTheo = spots.ante.amount * anteEdge() + spots.trips.amount * -tripsEVnow() + spots.pocket.amount * -pocketEVnow() + spots.flop.amount * -flopEVnow();
    if (setTok) { setTok.cancelled = true; setRes = null; }   // stop simulating the set deal: it is being dealt now
    phase = 'dealing'; refresh();
    const cards = GS.util.shuffle(C.cardsFromCounts(deck.counts));
    rig.begin();
    GS.rig.arrange(cards, ['p0', 'p1', 'd0', 'd1', 'f0', 'f1', 'f2', 'turn', 'river'].map((k, i) => [i, rig.card(k)]));
    hole = cards.slice(0, 2); dealer = cards.slice(2, 4); board = cards.slice(4, 9);
    for (let i = 0; i < 2; i++) {
      els.pCards.appendChild(C.renderCard(hole[i], {})); GS.sound.play('card');
      await stepper.step('Your hole card ' + (i + 1) + ': <b>' + C.strHtml(hole[i]) + '</b>', 230);
      els.dCards.appendChild(C.renderCard(dealer[i], { faceDown: true })); GS.sound.play('card'); await sleep(200);
    }
    for (let i = 0; i < 5; i++) els.board.appendChild(C.renderCard(board[i], { faceDown: true, delay: i * 60 }));
    await sleep(300);
    revealed = 0;
    phase = 'pre';
    updateLabels();
    preRes = null;
    const out = { progress: 0 };
    const tok = preTok = { cancelled: false };
    refresh();
    GS.util.runGen(preflopGen(hole, 60000, out), { token: tok, onTick: () => { const b = odds.el.querySelector('.uth-pre-prog > div'); if (b) b.style.width = out.progress * 100 + '%'; } })
      .then(ok => { if (ok && preTok === tok) { preRes = out; if (phase === 'pre') refresh(); } });
  }

  async function revealBoard(n, label) {
    for (let i = revealed; i < n; i++) { C.reveal(els.board.children[i], board[i]); GS.sound.play('flip'); await sleep(200); }
    revealed = n;
    updateLabels();
    if (label) await stepper.step(label + ': <b>' + board.slice(0, n).map(C.strHtml).join(' ') + '</b> — you have ' + els.pLbl.textContent, 200);
  }
  function updateLabels() {
    const cards = hole.concat(board.slice(0, revealed));
    els.pLbl.textContent = cards.length >= 5 ? describeS(EV(cards, cards.length)) : pairLabel();
  }
  function pairLabel() { return (hole[0] >> 3) === (hole[1] >> 3) ? 'Pocket ' + C.RANK_PLURAL[hole[0] >> 3] : C.RANK_LABEL[Math.max(hole[0] >> 3, hole[1] >> 3)] + '-high'; }

  function decisionEVs() {
    if (phase === 'pre' && preRes) return { opts: { b4: preRes.ev4 }, best: preflopRaise(hole) ? 'b4' : 'check', rule: true };
    if (phase === 'pre') return { opts: {}, best: preflopRaise(hole) ? 'b4' : 'check', rule: true };
    if (phase === 'flop' && flopRes) return { opts: { b2: flopRes.ev2, check: flopRes.evCheck }, best: flopRes.ev2 > flopRes.evCheck ? 'b2' : 'check' };
    if (phase === 'river' && riverRes) return { opts: { b1: riverRes.ev1, fold: -2 }, best: riverRes.ev1 > -2 ? 'b1' : 'fold' };
    return null;
  }
  function recordDecision(choice) {
    const d = decisionEVs(); if (!d) return;
    const ante = spots.ante.amount;
    let loss = 0;
    if (d.opts[d.best] !== undefined && d.opts[choice] !== undefined) loss = Math.max(0, d.opts[d.best] - d.opts[choice]) * ante;
    GS.wallet.recordDecision('uth', choice === d.best, loss);
  }

  async function bet(m) {
    const ok = (phase === 'pre' && (m === 4 || m === 3)) || (phase === 'flop' && m === 2) || (phase === 'river' && m === 1);
    if (!ok) return;
    const amt = spots.ante.amount * m;
    if (!GS.wallet.debit(amt)) { U.toast('Insufficient funds for a ' + m + '× bet', 'err'); return; }
    recordDecision('b' + m);
    spots.play.set(amt); roundWager += amt; playMult = m; GS.sound.play('chip');
    if (token) token.cancelled = true;
    if (preTok) preTok.cancelled = true;
    phase = 'showdown'; refresh();
    if (revealed < 3) await revealBoard(3, 'Flop');
    await revealBoard(5, 'Turn & river');
    await showdown();
  }
  async function check() {
    if (phase === 'pre') {
      recordDecision('check');
      if (preTok) preTok.cancelled = true;
      phase = 'dealing'; refresh();
      await revealBoard(3, 'Flop');
      phase = 'flop'; startFlop(); refresh();
    } else if (phase === 'flop') {
      recordDecision('check');
      phase = 'dealing'; refresh();
      if (token) token.cancelled = true;
      await revealBoard(5, 'Turn & river');
      riverRes = riverExact(hole, board);
      phase = 'river'; refresh();
    }
  }
  async function fold() {
    if (phase !== 'river') return;
    recordDecision('fold');
    folded = true; phase = 'showdown'; refresh();
    await showdown();
  }

  let flopProg = 0;
  function startFlop() {
    flopRes = null;
    token = { cancelled: false };
    const my = token;
    flopProg = 0;
    flopExact(hole, board.slice(0, 3), my, p => { if (my === token && phase === 'flop') { flopProg = p; renderProgress(); } }).then(r => {
      if (r && my === token) { flopRes = r; if (phase === 'flop') refresh(); }
    });
  }
  function renderProgress() { const bar = odds.el.querySelector('.uth-prog > div'); if (bar) bar.style.width = (flopProg * 100) + '%'; }

  async function showdown() {
    for (let i = 0; i < 2; i++) { C.reveal(els.dCards.children[i], dealer[i]); GS.sound.play('flip'); await sleep(240); }
    const ps = EV(hole.concat(board), 7), ds = EV(dealer.concat(board), 7);
    els.dLbl.textContent = describeS(ds) + (ds < QUAL ? ' (no qualify)' : '');
    await stepper.step('Dealer shows <b>' + dealer.map(C.strHtml).join(' ') + '</b>: ' + describeS(ds) + ' vs your ' + describeS(ps), 200);
    const bf = E.bestFiveWith(hole.concat(board), EV);
    [...els.pCards.children, ...els.board.children].forEach(el => el.classList.toggle('glow', bf.includes(C.parse(el.dataset.card))));
    const ante = spots.ante.amount, blind = spots.blind.amount, play = spots.play.amount, trips = spots.trips.amount;
    const pay = (spot, ret) => { const amt = spot.amount; if (!amt) return; ret = round2(ret); if (ret) GS.wallet.credit(ret); roundReturn += ret; spot.showResult(ret, amt); };
    const notes = [];
    const tp = tripsPay(ps);
    pay(spots.trips, tp ? trips * (1 + tp) : 0);
    if (trips && tp) notes.push('Trips ' + tp + ':1');
    const pk = pocketPay(hole, dealer), fs = EV(hole.concat(board.slice(0, 3)), 5), fp = flopPay(fs);
    pay(spots.pocket, pk ? spots.pocket.amount * (1 + pk) : 0);
    if (spots.pocket.amount && pk) notes.push('Pocket Bonus ' + pk + ':1');
    pay(spots.flop, fp ? spots.flop.amount * (1 + fp) : 0);
    if (spots.flop.amount && fp) notes.push('Flop Bonus ' + describeS(fs) + ' ' + fp + ':1');
    let main;
    if (folded) { pay(spots.ante, 0); pay(spots.blind, 0); main = 'You folded'; }
    else {
      const qual = ds >= QUAL;
      if (ps > ds) {
        pay(spots.play, play * 2);
        pay(spots.ante, qual ? ante * 2 : ante);
        const bp = blindPay(ps);
        pay(spots.blind, blind * (1 + bp));
        main = 'You win' + (qual ? '' : ' (dealer doesn’t qualify — Ante pushes)');
        if (bp) notes.push('Blind ' + (bp === 1.5 ? '3:2' : bp + ':1'));
      } else if (ps < ds) {
        pay(spots.play, 0); pay(spots.ante, qual ? 0 : ante); pay(spots.blind, 0);
        main = 'Dealer wins' + (qual ? '' : ' (Ante pushes — no qualify)');
      } else { pay(spots.play, play); pay(spots.ante, ante); pay(spots.blind, blind); main = 'Push'; }
    }
    const net = round2(roundReturn - roundWager);
    const type = net > 0 ? (net >= 15 * ante ? 'big' : 'win') : net < 0 ? 'lose' : 'push';
    U.banner(els.felt, (net > 0 ? 'You win ' + fmtMoney(net) : net < 0 ? 'You lose ' + fmtMoney(-net) : 'Push') + '<small>' + [main].concat(notes).join(' · ') + '</small>', type);
    GS.sound.play(net > 0 ? (type === 'big' ? 'bigwin' : 'win') : net < 0 ? 'lose' : 'push');
    GS.wallet.recordRound('uth', { wager: roundWager, returned: roundReturn, theo: roundTheo, desc: 'You ' + hole.map(C.str).join(' ') + ' · Dealer ' + dealer.map(C.str).join(' ') + ' · Board ' + board.map(C.str).join(' ') + (folded ? ' (fold)' : ' (' + playMult + '×)') });
    phase = 'done'; group.reset(); stepper.bar.hidden = true;
    els.msg.textContent = main;
    refresh();
  }

  function refresh() {
    const b = els.btn;
    const betting = phase === 'bet' || phase === 'done';
    Object.values(b).forEach(x => { x.hidden = true; x.classList.remove('recommended'); x.disabled = false; });
    if (betting) { b.deal.hidden = false; b.deal.firstChild.textContent = phase === 'done' && group.total() <= 0 && group.last ? 'Rebet & Deal ' : 'Deal '; }
    if (phase === 'pre') { b.b4.hidden = b.b3.hidden = b.check.hidden = false; }
    if (phase === 'flop') { b.b2.hidden = b.check.hidden = false; }
    if (phase === 'river') { b.b1.hidden = b.fold.hidden = false; }
    if (phase === 'dealing' || phase === 'showdown') { b.check.hidden = false; b.check.disabled = true; }
    const d = decisionEVs();
    if (d && b[d.best]) b[d.best].classList.add('recommended');
    renderOdds();
  }

  // =====================================================================
  //  ODDS PANEL
  // =====================================================================
  // ---------- Set cards (🎛) for the next deal ----------
  let setRes = null, setTok = null;
  function ensureSetOdds() {
    if (!rig || !rig.armed() || !(phase === 'bet' || phase === 'done')) return null;
    const sl = rig.slots();
    const fx = SET_KEYS.map(k => (sl[k] !== undefined ? sl[k] : -1));
    if (fx.every(c => c < 0)) return null;
    const sig = rig.signature() + '|' + JSON.stringify([BLIND_PAY, TRIPS_PAY, POCKET_PAY, FLOP_PAY]) + '|' + deckHash(deck, rank);
    if (setRes && setRes.sig === sig) return setRes;
    if (setTok) setTok.cancelled = true;
    const out = { progress: 0 }, tok = setTok = { cancelled: false };
    setRes = { sig, fx, out };
    GS.util.runGen(setDealGen(fx, 40000, out), { token: tok, onTick: () => { const b = odds.el.querySelector('.uth-set-prog > div'); if (b) b.style.width = out.progress * 100 + '%'; } })
      .then(ok => { if (ok && setTok === tok && (phase === 'bet' || phase === 'done')) renderOdds(); });
    return setRes;
  }
  function setSection(sr) {
    const fx = sr.fx, o = sr.out;
    const grp = (from, to, name) => { const cs = fx.slice(from, to).filter(c => c >= 0); return cs.length ? name + ' ' + cs.map(C.strHtml).join(' ') : ''; };
    const txt = [grp(0, 2, 'your'), grp(2, 4, 'dealer'), grp(4, 9, 'board')].filter(Boolean).join(' · ');
    const s = U.section('Next deal — set cards', { badge: o.done ? (o.exact ? 'exact · every card set' : 'Monte Carlo · ' + (o.n / 1000) + 'k deals') : 'simulating', key: 'setdeal', hold: false });
    s.body.appendChild(U.note('<b class="gold">🎛 Set cards:</b> ' + txt + '. Cards left on random are dealt from the rest of the deck.'));
    if (fx[0] >= 0 && fx[1] >= 0) s.body.appendChild(U.note(preflopRaise([fx[0], fx[1]]) ? 'Your set hole cards are on the optimal <b>4× raise</b> chart.' : 'Your set hole cards are <b>not</b> on the 4× raise chart — the optimal play is to check preflop.'));
    if (!o.done) {
      s.body.appendChild(U.note('<span class="spin-loader"></span> Simulating deals with these cards…'));
      s.body.appendChild(h('div', { class: 'progress uth-set-prog' }, h('div', { style: { width: (o.progress * 100) + '%' } })));
      return s.el;
    }
    if (o.exact) s.body.appendChild(U.note('Showdown: your <b>' + describeS(o.ps) + '</b> vs the dealer’s <b>' + describeS(o.ds) + '</b> — ' + (o.ps > o.ds ? '<b class="pos">you win</b>' : o.ps < o.ds ? '<b class="neg">the dealer wins</b>' : 'a push') + (o.ds < QUAL ? ' (dealer does not qualify)' : '') + '.'));
    s.body.appendChild(U.stackBar([
      { p: o.win, color: 'var(--green)', label: 'Win', short: 'Win' },
      { p: o.tie, color: 'var(--blue)', label: 'Tie', short: 'T' },
      { p: o.lose, color: 'var(--red)', label: 'Lose', short: 'Lose' }]));
    s.body.appendChild(U.statGrid([
      { label: 'EV of a 4× raise', value: fmtEV(o.ev4, 3), cls: o.ev4 >= 0 ? 'pos' : 'neg', hint: 'Antes won on average if you bet 4× preflop' },
      { label: 'Dealer no-qualify', value: fmtPct(o.nq, 1), cls: 'gold' },
      { label: 'Trips wins', value: fmtPct(o.tripsAny, 1), cls: o.tripsEV > 0 ? 'pos' : '', hint: 'Trips EV ' + fmtEV(o.tripsEV, 3) + ' per unit' }]));
    s.body.appendChild(U.note('Trips EV with these cards: ' + U.evSpan(o.tripsEV) + ' per unit' + (offered('pocket') ? ' · Pocket Bonus ' + U.evSpan(o.pocketEV) : '') + (offered('flop') ? ' · Flop Bonus ' + U.evSpan(o.flopEV) : '') + '.' + (o.exact ? '' : ' Simulated over ' + o.n.toLocaleString() + ' random completions (std. error of win% ≈ ' + fmtPct(GS.util.se(o.win, o.n), 2) + ').')));
    return s.el;
  }

  function renderOdds() {
    if (!odds) return;
    const nodes = [];
    const ante = spots.ante.amount || 1;
    if (phase === 'bet' || phase === 'done') { const sr = ensureSetOdds(); if (sr) nodes.push(setSection(sr)); }
    const st = statsFor(deck, rank);
    if (!isStd() && !st && phase !== 'showdown') nodes.push(studySection());
    if (phase === 'pre') {
      const raise = preflopRaise(hole);
      const cc = !isStd() && st ? st.chart[classKey(hole[0], hole[1])] : null;
      const why = isStd() ? (raise ? 'This hand is on the optimal 4× raising chart.' : 'Not strong enough to raise 4× preflop — check and see the flop for free.')
        : cc ? (raise ? 'This hand is on the 4× raise chart simulated for ' + deck.name + '.' : 'Not on the 4× raise chart simulated for ' + deck.name + ' — check and see the flop for free.') +
          ' Checking instead of raising is worth ' + fmtEV(cc[0], 3) + ' ± ' + cc[1].toFixed(3) + ' antes for this hand type (' + cc[3].toLocaleString() + ' simulated deals).'
        : 'Using the standard-deck chart until ' + deck.name + ' has been simulated.';
      nodes.push(U.recommend(raise ? 'BET 4×' : 'CHECK', why +
        (preRes ? ' Raising 4× now has EV ' + U.evSpan(preRes.ev4) + ' antes (' + fmtMoney(preRes.ev4 * ante) + ').' : '') + ' Never bet 3× — when a raise is right, 4× is always better.', raise ? '' : 'alt'));
      if (preRes) {
        const pr = preRes;
        const dC = pr.evCheck - pr.ev4c;   // paired difference: check line vs 4× on the same deals (cancels most noise)
        const cs = compareSection('Bet size comparison', [
          { name: 'Bet 4×', risk: 6, ev: pr.ev4 },
          { name: 'Bet 3×', risk: 5, ev: pr.ev3 },
          { name: pr.sim ? 'Check (then simulated flop/river play)' : 'Check (then basic strategy)', risk: pr.riskCheck, riskTxt: pr.riskCheck.toFixed(2), ev: pr.ev4 + dC }], ante, 'Monte Carlo');
        cs.body.appendChild(U.note('Same cards, different play: checking is worth <b>' + fmtEV(dC, 3) + '</b> antes (' + fmtMoney(dC * ante) + ') vs betting 4×, and 3× is worth <b>' + fmtEV(pr.ev3 - pr.ev4, 3) + '</b> antes vs 4×. ' +
          'Your win rate is the same at any size, so when you are a favourite the bigger bet earns more — 3× only costs you. ' +
          'Checking keeps the 2× flop and 1× river decisions open: it risks ' + pr.riskCheck.toFixed(2) + '× on average (2× if you fold the river, up to 4× if you bet the flop).'));
        cs.body.appendChild(U.formula('How these are estimated', pr.sim ? [
          'Bet 4× / 3× and check: ' + pr.n.toLocaleString() + ' random boards from ' + deck.name + ', each scored against 6 random dealer hands; both lines are played on the same cards.',
          'Check line: at the flop bet 2× if that beats checking over sampled turn/river cards (8 dealer hands each); at the river bet 1× unless sampled dealer hands say folding (−2) loses less. Both keep sampling until the better choice is clear (up to 64 runouts / 400 dealer hands).',
          'The same model builds this deck’s raise chart; for close hands the gap is within the simulation noise.'] : [
          'Bet 4× / 3×: average of result(play = 4 or 3) over ' + pr.n.toLocaleString() + ' random deals.',
          'Check: on ' + pr.nC.toLocaleString() + ' of those deals, play the flop with the standard rule (bet 2× with two pair+, a pair using a hole card, or four to a flush with a hole T+; otherwise check) and the river by exact outs (bet 1× unless EV(bet) < −2).',
          'The check line is an approximation (true optimal check EV is slightly higher); std. error ≈ ±0.03 antes, so the "vs best" gaps for close hands are within noise.']));
        nodes.push(cs.el);
        nodes.push(equitySection('Preflop — vs the dealer', pr, 'Monte Carlo · ' + (pr.n / 1000) + 'k deals'));
      } else {
        const s = U.section('Preflop — vs the dealer', { badge: 'simulating', key: 'equity' });
        s.body.appendChild(U.note('<span class="spin-loader"></span> Simulating ' + (isStd() ? '60,000' : '30,000') + ' boards and dealer hands…'));
        s.body.appendChild(h('div', { class: 'progress uth-pre-prog' }, h('div', { style: { width: '0%' } })));
        nodes.push(s.el);
      }
      if (isStd()) {
        const s = U.section('Optimal preflop chart', { key: 'detail', collapsed: true });
        s.body.appendChild(U.note('Raise 4× with: <b>any pair 3-3+</b>, <b>any Ace</b>, <b>K-x suited</b>, K-5 offsuit+, Q-6 suited+, Q-8 offsuit+, J-8 suited+, J-T offsuit. Check everything else.'));
        if (preRes) s.body.appendChild(U.formula('Monte Carlo estimate', [
          'EV(4×) ≈ (1/n) Σ<sub>i</sub> result(board<sub>i</sub>, dealer<sub>i</sub>, play = 4)',
          'n = ' + preRes.n.toLocaleString() + ' random boards + dealer hands; std. error of win% ≈ √(p(1−p)/n) = ' + fmtPct(GS.util.se(preRes.win, preRes.n), 2),
          'Exact check EV would require the optimal flop and river play over 1.5 billion runouts; the chart is the proven optimal strategy (within 0.03% of perfect).']));
        nodes.push(s.el);
      } else if (st) nodes.push(chartSection(st, true, hole));
    } else if (phase === 'flop') {
      if (!flopRes) {
        const L = deck.N - 5, runs = binom(L, 2), dl = binom(L - 2, 2), exact = runs * dl <= FLOP_EXACT_MAX;
        const s = U.section('Flop — ' + (exact ? 'exact' : 'sampled') + ' analysis', { badge: 'computing', key: 'equity' });
        s.body.appendChild(U.note('<span class="spin-loader"></span> ' + (exact ? 'Enumerating ' + runs.toLocaleString() + ' turn/river runouts × ' + dl.toLocaleString() + ' dealer hands (≈' + GS.util.fmtBig(runs * dl) + ' showdowns)'
          : 'Sampling ' + FLOP_RUNS.toLocaleString() + ' of the ' + runs.toLocaleString() + ' turn/river runouts × ' + Math.min(dl, FLOP_DEALERS).toLocaleString() + ' dealer hands each (the full enumeration would be ' + GS.util.fmtBig(runs * dl) + ' showdowns)') + ' with optimal river decisions…'));
        s.body.appendChild(h('div', { class: 'progress uth-prog' }, h('div', { style: { width: (flopProg * 100) + '%' } })));
        nodes.push(s.el);
      } else {
        const f = flopRes, bet2 = f.ev2 > f.evCheck, tag = f.exact ? 'exact' : 'sampled';
        nodes.push(U.recommend(bet2 ? 'BET 2×' : 'CHECK', 'EV(bet 2×) = ' + U.evSpan(f.ev2) + ' vs EV(check) = ' + U.evSpan(f.evCheck) + ' antes. ' +
          (bet2 ? 'Betting gains ' : 'Checking gains ') + fmtMoney(Math.abs(f.ev2 - f.evCheck) * ante) + ' on average.', bet2 ? '' : 'alt'));
        nodes.push(equitySection('Flop — vs the dealer', f, tag));
        const s = compareSection('Decision detail', [
          { name: 'Bet 2×', risk: 4, ev: f.ev2 },
          { name: 'Check (then optimal river)', risk: 2 + f.betRiverFrac, riskTxt: (2 + f.betRiverFrac).toFixed(2), ev: f.evCheck }], ante, tag);
        const nr = f.runouts, nd = Math.round(f.dealerPer);
        s.body.appendChild(U.formula((f.exact ? 'Exact' : 'Sampled') + ' flop EV', [
          'EV(bet 2×) = (1/' + nr + ') Σ<sub>turn,river</sub> (1/' + nd + ') Σ<sub>dealer</sub> result(play = 2)',
          'EV(check) = (1/' + nr + ') Σ<sub>turn,river</sub> max[ EV<sub>river</sub>(bet 1×), −2 (fold) ]',
          f.exact ? 'Every turn/river pair from the ' + f.unseen + ' unseen cards, against every dealer hand from the rest.' : nr.toLocaleString() + ' random turn/river pairs of ' + f.allRuns.toLocaleString() + ', ' + (nd < f.allDealers ? nd.toLocaleString() + ' random dealer hands of ' + f.allDealers.toLocaleString() + ' each' : 'every dealer hand') + ' — this deck is too large to enumerate.',
          'If you check, you would bet the river on ' + fmtPct(f.betRiverFrac, 1) + ' of runouts.',
          'result: win → +play + ante(if dealer qualifies) + blind bonus; lose → −play − ante(if qualifies) − blind.']));
        nodes.push(s.el);
      }
    } else if (phase === 'river' && riverRes) {
      const r = riverRes;
      const b1 = r.ev1 > -2;
      nodes.push(U.recommend(b1 ? 'BET 1×' : 'FOLD', 'EV(bet 1×) = ' + U.evSpan(r.ev1) + ' vs EV(fold) = ' + U.evSpan(-2) + ' antes. ' + r.losingHands.toLocaleString() + ' of ' + r.n.toLocaleString() + ' possible dealer hands beat you.', b1 ? '' : 'alt'));
      nodes.push(compareSection('Decision detail', [
        { name: 'Bet 1×', risk: 3, ev: r.ev1 },
        { name: 'Fold', risk: 2, ev: -2 }], ante, 'exact').el);
      nodes.push(equitySection('River — vs the dealer', r, 'exact · ' + r.n.toLocaleString() + ' hands'));
      const s = U.section('Dealer outs', { key: 'detail' });
      const kill = [];
      for (let c = 0; c < C.NID; c++) if (r.killers[c] > 0) kill.push([c, r.killers[c]]);
      kill.sort((a, b) => b[1] - a[1]);
      s.body.appendChild(U.note('Cards that appear most often in dealer hands that beat you:'));
      s.body.appendChild(h('div', { class: 'killer-cards' }, kill.slice(0, 14).map(k => h('span', { class: 'kc', html: C.strHtml(k[0]) + '<small>' + k[1] + '</small>' }))));
      const bc = r.beatCats.map((v, i) => [i, v]).filter(x => x[1] > 0).reverse();
      if (bc.length) s.body.appendChild(U.note('Dealer beats you with: ' + bc.map(x => E.CAT_NAMES[x[0]] + ' (' + x[1] + ')').join(', ')));
      s.body.appendChild(U.formula('River EV', [
        'Dealer hole cards = C(' + r.unseen + ',2) = ' + r.n.toLocaleString() + ' combinations, each equally likely.',
        'EV(bet 1×) = (1/' + r.n + ') Σ result(play = 1) = <span class="r">' + fmtEV(r.ev1, 4) + '</span>',
        'EV(fold) = −(ante + blind) = <span class="r">−2</span>',
        isStd() ? 'Rule of thumb: bet if fewer than 21 dealer outs (cards) beat you.' : 'Exact for ' + deck.name + ': every pair of the unseen cards (duplicates count separately).']));
      nodes.push(s.el);
    } else if (phase === 'showdown' || phase === 'done' || phase === 'dealing') {
      if (riverRes) nodes.push(equitySection('River — vs the dealer', riverRes, 'exact'));
      else if (flopRes) nodes.push(equitySection('Flop — vs the dealer', flopRes, flopRes.exact ? 'exact' : 'sampled'));
      else if (preRes) nodes.push(equitySection('Preflop — vs the dealer', preRes, 'Monte Carlo'));
    }
    if (!isStd() && st && (phase === 'bet' || phase === 'done')) nodes.push(chartSection(st, true));
    if (R.sides.length) nodes.push(bonusSection());
    nodes.push(staticSection());
    odds.set(nodes);
    if (phase === 'flop' && !flopRes) renderProgress();
  }

  // Progress of the custom-deck simulation
  function studySection() {
    const j = ensureStudy(deck, rank) || { progress: 0 };
    const s = U.section('Simulating ' + deck.name, { badge: Math.round(j.progress * 100) + '%', key: 'study', hold: false });
    s.body.appendChild(U.note('<span class="spin-loader"></span> Working out this deck’s strategy and odds: the 4× raise chart (every starting hand, raise vs check on the same deals), then the house edge and Blind odds with that chart, then seven-card hand frequencies for Trips. It runs once per deck and is saved.'));
    s.body.appendChild(h('div', { class: 'progress uth-study-prog' }, h('div', { style: { width: (j.progress * 100) + '%' } })));
    s.body.appendChild(U.note('Until it finishes the standard-deck chart is recommended. Flop and river advice is already exact for this deck.'));
    return s.el;
  }
  // 13×13 raise chart simulated for a custom deck (suited above the diagonal, offsuit below)
  function chartSection(st, collapsed, mine) {
    const s = U.section('Preflop raise chart — ' + deck.name, { key: 'chart', collapsed: !!collapsed, badge: 'simulated' });
    const rk = deck.ranks.slice().reverse(), RC = C.RANKS, myKey = mine ? classKey(mine[0], mine[1]) : -1;
    const cell = (key, label) => {
      const c = st.chart[key];
      if (!c) return h('td', { style: { opacity: 0.25, textAlign: 'center', fontSize: '11px' } }, label);
      const raise = c[0] < 0, close = Math.abs(c[0]) < 2 * c[1];
      return h('td', {
        title: label + ': EV(check) − EV(4×) = ' + fmtEV(c[0], 3) + ' ± ' + c[1].toFixed(3) + ' antes · ' + c[3].toLocaleString() + ' deals' + (close ? ' · too close to call' : ''),
        style: { background: raise ? '#2f7d4f' : '#2c3a4e', color: '#fff', textAlign: 'center', padding: '2px 0', fontSize: '11px', opacity: close ? 0.7 : 1, outline: key === myKey ? '2px solid #e6c35c' : close ? '1px dashed #9aa' : '' }
      }, label);
    };
    s.body.appendChild(h('table', { class: 'uth-chart', style: { width: '100%', borderCollapse: 'separate', borderSpacing: '1px', tableLayout: 'fixed' } },
      rk.map((ri, i) => h('tr', null, rk.map((rj, j) => i === j ? cell((ri * 13 + ri) * 2, RC[ri] + RC[ri]) : i < j ? cell((ri * 13 + rj) * 2 + 1, RC[ri] + RC[rj] + 's') : cell((rj * 13 + ri) * 2, RC[rj] + RC[ri] + 'o'))))));
    const twins = Object.keys(st.chart).map(Number).filter(k => (k & 1) && ((k >> 1) % 14 === 0));
    if (twins.length) s.body.appendChild(U.note('Two identical cards (duplicate deck): raise with ' + (twins.filter(k => st.chart[k][0] < 0).map(className).join(', ') || 'none') + '.'));
    s.body.appendChild(U.note('<b style="color:#5fd08a">Green</b> = raise 4×, dark = check. Dashed cells are too close to call (within 2 standard errors). You raise on ' + fmtPct(st.raiseShare, 1) + ' of hands. Hover a cell for its numbers.'));
    s.body.appendChild(U.formula('How the chart is simulated', [
      'For every starting hand: deal random boards from ' + deck.name + ' and play them twice — raise 4×, or check and then decide at the flop (bet 2× if that beats checking over sampled turn/river cards) and river (bet 1× unless folding loses less against sampled dealer hands), sampling until each choice is clear.',
      'Raise when EV(4×) > EV(check). ' + st.nA.toLocaleString() + ' paired deals in all, with extra deals for hands that were too close to call.']));
    return s.el;
  }

  // Side-by-side comparison of the choices at the current decision. rows: {name, risk (units of ante, total ante+blind+play), ev}
  function compareSection(title, rows, ante, badge) {
    const bestEv = Math.max(...rows.map(r => r.ev));
    const s = U.section(title, { badge, key: 'compare' });
    s.body.appendChild(U.table(['Option', 'Total risked', 'EV (antes)', '$ EV', 'EV per $ risked', 'vs best'], rows.map(r => ({
      cls: r.ev === bestEv ? 'best' : '',
      cells: [r.name, (r.riskTxt || r.risk.toFixed(0)) + '× = ' + fmtMoney(r.risk * ante), U.evSpan(r.ev), fmtMoney(r.ev * ante), U.evSpan(r.ev / r.risk), r.ev === bestEv ? 'best' : fmtMoney((r.ev - bestEv) * ante)]
    }))));
    return s;
  }

  function equitySection(title, r, badge) {
    const s = U.section(title, { badge, key: 'equity' });
    s.body.appendChild(U.stackBar([
      { p: r.win, color: 'var(--green)', label: 'Win', short: 'Win' },
      { p: r.tie, color: 'var(--blue)', label: 'Tie', short: 'T' },
      { p: r.lose, color: 'var(--red)', label: 'Lose', short: 'Lose' }]));
    s.body.appendChild(U.statGrid([
      { label: 'Win', value: fmtPct(r.win, 1), cls: 'pos' },
      { label: 'Tie', value: fmtPct(r.tie, 2), cls: 'blue' },
      { label: 'Dealer no-qualify', value: fmtPct(r.nq, 1), cls: 'gold' }]));
    if (r.cats) {
      const items = [];
      // best hand first, in this table's ranking
      rank.order.slice().reverse().forEach(i => { if (i >= 1 && rank.off.indexOf(i) < 0 && (i <= 8 || r.cats[i] > 0)) items.push({ label: E.CAT_SHORT[i].replace('Str. Flush', 'SF'), p: r.cats[i], cls: TRIPS_PAY[i] ? 'good' : '' }); });
      s.body.appendChild(U.note('Your final hand by the river:'));
      s.body.appendChild(U.columnChart(items, { d: 1, cls: 'short' }));
      if (r.tripsAny !== undefined) s.body.appendChild(h('div', { class: 'kv' }, h('span', null, 'Trips bet wins (trips or better)'), h('span', null, fmtPct(r.tripsAny, 2))));
    }
    return s.el;
  }

  // Bonus bets: off the top before the deal, then exactly as your hole cards and the flop become known
  let flopHoleCache = null;
  function flopGivenHole() {
    const key = hole.join(',') + '|' + deckHash(deck, rank) + '|' + JSON.stringify(FLOP_PAY);
    if (flopHoleCache && flopHoleCache.key === key) return flopHoleCache;
    const rest = restOf(hole), L = rest.length, f5 = [hole[0], hole[1], 0, 0, 0];
    let n = 0, ev = 0, win = 0;
    for (let a = 0; a < L; a++) { f5[2] = rest[a]; for (let b = a + 1; b < L; b++) { f5[3] = rest[b]; for (let c = b + 1; c < L; c++) { f5[4] = rest[c]; const p = flopPay(EV(f5, 5)); n++; if (p) { win++; ev += p; } else ev -= 1; } } }
    return (flopHoleCache = { key, ev: ev / n, win: win / n, n });
  }
  function bonusSection() {
    const known = hole.length === 2 && phase !== 'bet' && phase !== 'done';
    const s = U.section('Bonus bets', { badge: known ? 'live' : 'off the top', key: 'bonus', collapsed: !known && !SIDE_ITEMS.some(it => spots[it.k].amount > 0) });
    const rows = [];
    if (offered('pocket')) {
      if (known) {
        const c = pocketClass(hole[0], hole[1]);
        if (c === 'aa') {
          let nA = 0, N = 0; restOf(hole).forEach(x => { N++; if ((x >> 3) === 12) nA++; });
          const q = N > 1 ? binom(nA, 2) / binom(N, 2) : 0;
          rows.push(['Pocket Bonus — A-A', fmtPct(1, 0), U.evSpan(q * (POCKET_PAY.aaaa || 0) + (1 - q) * (POCKET_PAY.aa || 0)) + ' <span class="muted-s">(' + fmtPct(q, 2) + ' the dealer has A-A too)</span>']);
        } else rows.push(['Pocket Bonus' + (c ? ' — ' + POCKET_ROWS.find(r => r[0] === c)[1] : ''), c ? fmtPct(1, 0) : '0%', c ? '<span class="pos">+' + POCKET_PAY[c] + '</span> (won)' : '<span class="neg">−1</span> (lost)']);
      } else { const p = pocketOdds(deck); let any = 0; POCKET_KEYS.forEach(k => { any += p[k]; }); rows.push(['Pocket Bonus', fmtPct(any, 2), U.evSpan(pocketEVnow())]); }
    }
    if (offered('trips')) {
      const r = riverRes || flopRes || preRes;
      if (known && revealed >= 5) { const tp = tripsPay(EV(hole.concat(board), 7)); rows.push(['Trips', tp ? '100%' : '0%', tp ? '<span class="pos">+' + tp + '</span> (won)' : '<span class="neg">−1</span> (lost)']); }
      else rows.push(['Trips', known && r && r.tripsAny !== undefined ? fmtPct(r.tripsAny, 2) : known ? '…' : fmtPct(TRIPS_KEYS.reduce((a, k) => a + (TRIPS_PAY[k] > 0 ? ((statsFor(deck, rank) || stdStats()).p7[k] || 0) : 0), 0), 2), known ? '—' : U.evSpan(tripsEVnow())]);
    }
    if (offered('flop')) {
      if (known && revealed >= 3) { const fs = EV(hole.concat(board.slice(0, 3)), 5), fp = flopPay(fs); rows.push(['Flop Bonus — ' + describeS(fs), fp ? '100%' : '0%', fp ? '<span class="pos">+' + fp + '</span> (won)' : '<span class="neg">−1</span> (lost)']); }
      else if (known) { const f = flopGivenHole(); rows.push(['Flop Bonus', fmtPct(f.win, 2), U.evSpan(f.ev)]); }
      else { const p = flopOdds(deck, rank); let any = 0; TRIPS_KEYS.forEach(k => { if (FLOP_PAY[k] > 0) any += p[k] || 0; }); rows.push(['Flop Bonus', fmtPct(any, 2), U.evSpan(flopEVnow())]); }
    }
    s.body.appendChild(U.table(['Bet', 'P(win)', 'EV / unit'], rows));
    s.body.appendChild(U.formula('How these are computed', [
      'Pocket Bonus: every pair of cards from ' + deck.name + ' is classified (A-A, A-K suited, …); the A-A + dealer A-A award uses P(dealer A-A) = C(aces left, 2) / C(cards left, 2).',
      'Flop Bonus: the five cards (your two + the flop) are a random five-card hand, so P(hand) is the exact five-card count for the deck' + (rank.standard ? '' : ' and the ' + rank.name + ' ranking') + '; with your hole cards known, every possible flop is enumerated.',
      'Trips: seven-card frequencies (exact for the standard deck, simulated for custom decks); live chances come from the same runs as the main-bet odds.']));
    return s.el;
  }

  function staticSection() {
    const s = U.section('Payouts & house edge', { collapsed: true });
    const st = statsFor(deck, rank), rows = rowsFor(deck), PL = U.payLabel;
    const tev = st ? tripsEVfor(TRIPS_PAY, st) : null;
    s.body.appendChild(U.table(['Hand', 'Blind', 'Trips', '7-card prob.'].concat(offered('flop') ? ['Flop Bonus'] : []), rows.map(([k, n]) => [n, k === 3 ? '—' : BLIND_PAY[k] ? PL(BLIND_PAY[k]) : 'push', PL(TRIPS_PAY[k] || 0), st ? fmtPct(st.p7[k] || 0, (st.p7[k] || 0) < 0.001 ? 4 : 3) : '…'].concat(offered('flop') ? [FLOP_PAY[k] ? PL(FLOP_PAY[k]) : '—'] : []))));
    if (!rank.standard) s.body.appendChild(U.note('Hand ranking: <b>' + rank.name + '</b> (best first: ' + rank.order.slice().reverse().filter(c => rank.off.indexOf(c) < 0).map(c => E.CAT_SHORT[c]).join(' › ') + '). It decides every showdown, which row of the pay tables a hand hits, and whether the dealer qualifies (a pair or better in this ranking).'));
    if (isStd()) s.body.appendChild(U.formula('Trips expected value', [
      'Counts over C(52,7) = 133,784,560 seven-card hands:',
      rows.map(([k, n]) => n + ' ' + SEVEN[k].toLocaleString()).join(' · '),
      'EV = Σ count·pay − (hands below trips) over 133,784,560 = <span class="r">' + fmtEV(tev, 4) + '</span> (house edge ' + fmtPct(-tev, 2) + ')']));
    else if (st) s.body.appendChild(U.formula('Trips expected value — ' + deck.name, [
      'P(hand) from ' + st.nC.toLocaleString() + ' simulated seven-card hands (royal flush exact by inclusion–exclusion: ' + fmtPct(st.p7.royal, 5) + ').',
      'EV = Σ P(hand)·pay − P(below trips) = <span class="r">' + fmtEV(tev, 4) + '</span> (house edge ' + fmtPct(-tev, 2) + ')']));
    if (autoInfo.on) s.body.appendChild(U.note(autoInfo.pending ? '<b class="gold">Auto pays:</b> Pocket and Flop Bonus are already scaled to ' + deck.name + '; the Blind and Trips tables switch to the deck’s odds when its simulation finishes (at the next deal).' : '<b class="gold">Auto pays:</b> every pay table is rescaled from your table to the odds of ' + (deck.standard ? '' : deck.name) + (deck.standard || rank.standard ? '' : ' with ') + (rank.standard ? '' : rank.name) + ', keeping its standard-deck house edge. Turn it off under ⚙ Table rules.'));
    if (isStd()) {
      const stdBlind = STD_BLIND_KEYS.every(k => STD_BLIND[k] === BLIND_PAY[k]);
      s.body.appendChild(U.note(stdBlind ? 'Ante + Blind + Play with optimal strategy: house edge <b>2.19%</b> of the ante (≈0.53% of total money wagered). Dealer needs a pair or better to qualify; otherwise the Ante pushes.'
        : 'Custom Blind table: house edge ≈ <b>' + fmtPct(anteEdge(), 2) + '</b> of the ante (2.185% for the standard table, adjusted by Σ P(win with hand k) × Δpay' + (blindWin ? '' : ' — simulation still running') + ').'));
    } else if (st) {
      const e = edgeFor(BLIND_PAY, st);
      s.body.appendChild(U.note('Ante + Blind + Play with ' + deck.name + ': house edge ≈ <b>' + fmtPct(e, 2) + '</b> ± ' + fmtPct(st.se, 2) + ' of the ante (' + (e < 0 ? 'player advantage; ' : '') + 'standard deck 2.19%).'));
      s.body.appendChild(U.formula('House edge — ' + deck.name, [
        'E<sub>0</sub> (EV per hand without Blind bonuses) = EV(always raise 4×) + Σ<sub>checked hands</sub> P(hand) × [EV(check) − EV(4×)] + 0.0042 = ' + fmtEV(st.Ev4, 4) + ' + ' + fmtEV(st.E0raw - st.Ev4, 4) + ' + 0.0042 = ' + fmtEV(st.E0, 4) + '.',
        'EV(always raise 4×): ' + st.nB.toLocaleString() + ' random deals, each also scored with the player and dealer swapped (equally likely, so the play bets cancel and the noise is tiny). The check-line gains come from the chart’s ' + st.nA.toLocaleString() + ' paired deals.',
        '+0.0042 corrects the simulated flop decisions, which are slightly imperfect: on the standard deck the same method gives ≈2.60% instead of the exact 2.185%.',
        'Blind bonuses: Σ P(win with hand k) × pay(k) = ' + fmtEV(-e - st.E0, 4) + '.',
        'Edge = −(E<sub>0</sub> + Σ P(k & win)·pay(k)) = <span class="r">' + fmtPct(e, 2) + '</span>. The live flop and river advice is exact, so playing it does a little better than this estimate.']));
    } else s.body.appendChild(U.note('The odds for ' + deck.name + ' are being simulated…'));
    return s.el;
  }

  const RULES_HTML = `
<h4>How to play</h4><p>Make equal <b>Ante</b> and <b>Blind</b> bets (the Blind is placed automatically), plus an optional <b>Trips</b> bet. You and the dealer receive two cards; five community cards are dealt face down.</p>
<ul><li><b>Preflop:</b> bet 3× or 4× the ante on Play, or check.</li><li><b>Flop:</b> if you checked, bet 2× or check.</li><li><b>River:</b> if you checked twice, bet 1× or fold (losing Ante and Blind).</li><li>You may only make one Play bet per hand.</li></ul>
<h4>Showdown</h4><ul><li>Dealer qualifies with a pair or better. If not, the Ante pushes.</li><li>Beat the dealer: Play pays 1:1, Ante 1:1 (if dealer qualifies), Blind per the table below (pushes for less than a straight).</li><li>Lose: Play, Ante (if dealer qualifies) and Blind lose. Ties push.</li></ul>
<h4>Blind pay table</h4><p>Royal 500:1 · Straight flush 50:1 · Quads 10:1 · Full house 3:1 · Flush 3:2 · Straight 1:1</p>
<h4>Trips (pays on your hand even if you fold)</h4><p>Royal 50:1 · Straight flush 40:1 · Quads 30:1 · Full house 8:1 · Flush 7:1 · Straight 4:1 · Trips 3:1 by default — other common tables are selectable under ⚙ Table rules.</p>
<h4>Pocket Bonus (pays on your two hole cards)</h4><p>A-A with the dealer also holding A-A 1000:1 · A-A 30:1 · A-K suited 25:1 · A-Q/A-J suited 20:1 · A-K offsuit 15:1 · K-K/Q-Q/J-J 10:1 · A-Q/A-J offsuit 5:1 · 2-2 to 10-10 3:1.</p>
<h4>Flop Bonus (your hole cards + the flop)</h4><p>Royal flush 1000:1 · Straight flush 500:1 · Quads 100:1 · Full house 60:1 · Flush 50:1 · Straight 40:1 · Three of a kind 25:1. Both bonus bets are paid even if you fold, and can be switched off under ⚙ Table rules.</p>
<h4>Hand rankings</h4><p>Under ⚙ Table rules you can play with any Workshop hand ranking (e.g. flush above full house for a short deck). It decides every showdown, whether the dealer qualifies (a pair or better in that ranking) and which pay-table row a hand hits; the raise chart and odds are simulated for the deck and ranking together.</p>
<h4>Custom decks</h4><p>Pick any Workshop deck from the header or under ⚙ Table rules. With <b>Scale pay tables automatically</b> (on by default) every pay table is rescaled to the deck’s (and ranking’s) odds, keeping its standard house edge. Flop and river advice is computed exactly for the deck. The 4× preflop raise chart, the seven-card hand odds (Trips), the Blind odds and the house edge are simulated for the deck the first time you use it (about 15 seconds, while you play) and saved. With five or more suits or duplicate cards, Five of a Kind, Flush House and Flush Five appear in both pay tables; <b>⚙ Calculated from the deck’s odds</b> rescales either table to the deck while keeping its standard house edge.</p>
<p>Keyboard: 4 / 3 / 2 / 1 to bet, C = check, F = fold, Space = deal.</p>`;

  GS.games = GS.games || {};
  GS.games.uth = { id: 'uth', name: "Ultimate Texas Hold'em", build, useElement };
})();
