/* Video Poker — Jacks or Better family, Bonus / Double Bonus / Double Double Bonus, custom pay tables and decks,
   with exact hold-EV analysis of all 32 holds */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtOneIn, nCr, sleep, round2 } = GS.util;
  const C = GS.cards, E = GS.eval;
  const U = GS.ui;

  // =====================================================================
  //  ENGINE
  // =====================================================================
  const ROW_NAMES = {
    fflush5: 'Flush Five', fhouse: 'Flush House', fivek: 'Five of a Kind', royal: 'Royal Flush', sf: 'Straight Flush',
    quadsAk: '4 Aces + 2-4', quads24k: '4 2s-4s + A-4', quadsA: 'Four Aces', quads24: 'Four 2s–4s', quads5K: 'Four 5s–Ks', quads: 'Four of a Kind',
    fh: 'Full House', flush: 'Flush', straight: 'Straight', trips: 'Three of a Kind', twopair: 'Two Pair', jacks: 'Jacks or Better', tens: 'Tens or Better', nothing: 'Nothing'
  };
  const FAMILY_ROWS = {
    job: ['royal', 'sf', 'quads', 'fh', 'flush', 'straight', 'trips', 'twopair', 'jacks'],
    tens: ['royal', 'sf', 'quads', 'fh', 'flush', 'straight', 'trips', 'twopair', 'tens'],
    bonus: ['royal', 'sf', 'quadsA', 'quads24', 'quads5K', 'fh', 'flush', 'straight', 'trips', 'twopair', 'jacks'],
    ddb: ['royal', 'sf', 'quadsAk', 'quads24k', 'quadsA', 'quads24', 'quads5K', 'fh', 'flush', 'straight', 'trips', 'twopair', 'jacks']
  };
  const PAYTABLES = {
    job96: { name: '9/6 Jacks or Better', family: 'job', rtp: 0.995439, pays: { royal: 800, sf: 50, quads: 25, fh: 9, flush: 6, straight: 4, trips: 3, twopair: 2, jacks: 1 } },
    job86: { name: '8/6 Jacks or Better', family: 'job', rtp: 0.983927, pays: { royal: 800, sf: 50, quads: 25, fh: 8, flush: 6, straight: 4, trips: 3, twopair: 2, jacks: 1 } },
    job85: { name: '8/5 Jacks or Better', family: 'job', rtp: 0.973046, pays: { royal: 800, sf: 50, quads: 25, fh: 8, flush: 5, straight: 4, trips: 3, twopair: 2, jacks: 1 } },
    job75: { name: '7/5 Jacks or Better', family: 'job', rtp: 0.961472, pays: { royal: 800, sf: 50, quads: 25, fh: 7, flush: 5, straight: 4, trips: 3, twopair: 2, jacks: 1 } },
    job65: { name: '6/5 Jacks or Better', family: 'job', rtp: 0.950042, pays: { royal: 800, sf: 50, quads: 25, fh: 6, flush: 5, straight: 4, trips: 3, twopair: 2, jacks: 1 } },
    tens65: { name: '6/5 Tens or Better', family: 'tens', rtp: 0.991383, pays: { royal: 800, sf: 50, quads: 25, fh: 6, flush: 5, straight: 4, trips: 3, twopair: 2, tens: 1 } },
    bonus85: { name: '8/5 Bonus Poker', family: 'bonus', rtp: 0.991660, pays: { royal: 800, sf: 50, quadsA: 80, quads24: 40, quads5K: 25, fh: 8, flush: 5, straight: 4, trips: 3, twopair: 2, jacks: 1 } },
    dbonus107: { name: '10/7 Double Bonus', family: 'bonus', rtp: 1.001725, pays: { royal: 800, sf: 50, quadsA: 160, quads24: 80, quads5K: 50, fh: 10, flush: 7, straight: 5, trips: 3, twopair: 1, jacks: 1 } },
    ddb96: { name: '9/6 Double Double Bonus', family: 'ddb', rtp: 0.989808, pays: { royal: 800, sf: 50, quadsAk: 400, quads24k: 160, quadsA: 160, quads24: 80, quads5K: 50, fh: 9, flush: 6, straight: 4, trips: 3, twopair: 1, jacks: 1 } }
  };
  // Optimal-strategy final-hand frequencies for 9/6 JoB (max coins)
  const FREQ96 = { royal: 0.0000247583, sf: 0.000109, quads: 0.002363, fh: 0.011512, flush: 0.011015, straight: 0.011229, trips: 0.074449, twopair: 0.129279, jacks: 0.214585 };

  // Full row list for a pay table (extra multi-deck rows only when they have their own pay)
  function rowsOf(pt) {
    const base = FAMILY_ROWS[pt.family] || FAMILY_ROWS.job;
    const extra = ['fflush5', 'fhouse', 'fivek'].filter(k => pt.pays[k] > 0);
    return extra.concat(base).concat(['nothing']);
  }
  // Classify a 5-card hand into a pay-table row index
  function makeClassifier(pt, ctx) {
    const rows = rowsOf(pt), idx = {};
    rows.forEach((r, i) => { idx[r] = i; });
    const fam = pt.family;
    const minPair = fam === 'tens' ? 8 : 9;
    const NOTH = idx.nothing;
    const quadRow = (r, k) => {
      if (fam === 'ddb') {
        if (r === 12 && k >= 0 && k <= 2) return idx.quadsAk;
        if (r <= 2 && (k === 12 || k <= 2)) return idx.quads24k;
      }
      if (fam === 'bonus' || fam === 'ddb') return r === 12 ? idx.quadsA : r <= 2 ? idx.quads24 : idx.quads5K;
      return idx.quads;
    };
    const score = ctx.fast ? (c => E.evalHand(c, 5)) : (c => ctx.score5(c[0], c[1], c[2], c[3], c[4]));
    return {
      rows,
      classify(cards) {
        const s = score(cards);
        const cat = ctx.cat(s), r1 = (s >> 16) & 15, r2 = (s >> 12) & 15;
        switch (cat) {
          case 11: if (idx.fflush5 !== undefined) return idx.fflush5; if (idx.fivek !== undefined) return idx.fivek; return quadRow(r1, r1);
          case 9: if (idx.fivek !== undefined) return idx.fivek; return quadRow(r1, r1);
          case 10: return idx.fhouse !== undefined ? idx.fhouse : idx.fh;
          case 8: return r1 === 12 ? idx.royal : idx.sf;
          case 7: return quadRow(r1, r2);
          case 6: return idx.fh;
          case 5: return idx.flush;
          case 4: return idx.straight;
          case 3: return idx.trips;
          case 2: return idx.twopair;
          case 1: return r1 >= minPair ? (idx.jacks !== undefined ? idx.jacks : idx.tens) : NOTH;
          default: return NOTH;
        }
      }
    };
  }
  function payVector(pt, rows, maxCoins) {
    return rows.map(r => r === 'nothing' ? 0 : r === 'royal' && !maxCoins ? Math.min(pt.pays.royal, 250) : (pt.pays[r] || 0));
  }

  // Analyze a single hold mask: returns {mask, ev (coins per coin), dist[rows]}
  function analyzeMask(hand, mask, pays, rest, cls) {
    const held = [];
    for (let i = 0; i < 5; i++) if (mask & (1 << i)) held.push(hand[i]);
    const k = 5 - held.length;
    const cur = held.slice(); cur.length = 5;
    const dist = new Float64Array(pays.length);
    const n = rest.length;
    let count = 0;
    const hc = held.length;
    function rec(start, depth) {
      if (depth === k) { dist[cls.classify(cur)]++; count++; return; }
      for (let i = start; i <= n - (k - depth); i++) { cur[hc + depth] = rest[i]; rec(i + 1, depth + 1); }
    }
    rec(0, 0);
    let ev = 0;
    for (let c = 0; c < pays.length; c++) { dist[c] /= count; ev += dist[c] * pays[c]; }
    return { mask, ev, dist: Array.from(dist), draws: count, held };
  }
  function restOf(hand, deck) {
    const avail = Int16Array.from(deck.counts);
    hand.forEach(c => avail[c]--);
    return C.cardsFromCounts(avail);
  }
  function setup(hand, pt, maxCoins, deck) {
    deck = deck || GS.el.decks.get('std52');
    const ctx = E.context(deck);
    const cls = makeClassifier(pt, ctx);
    return { pays: payVector(pt, cls.rows, maxCoins !== false), rest: restOf(hand, deck), cls };
  }
  function analyzeSync(hand, pt, maxCoins, deck) {
    const S = setup(hand, pt, maxCoins, deck);
    const out = [];
    for (let m = 0; m < 32; m++) out.push(analyzeMask(hand, m, S.pays, S.rest, S.cls));
    return out.sort((a, b) => b.ev - a.ev);
  }
  function analyzeAsync(hand, pt, maxCoins, deck, token, onProgress) {
    const S = setup(hand, pt, maxCoins, deck);
    const out = [];
    const masks = []; for (let m = 0; m < 32; m++) masks.push(m);
    masks.sort((a, b) => popc(b) - popc(a));
    return GS.util.runChunked(32, 1, (s, e) => { for (let i = s; i < e; i++) out.push(analyzeMask(hand, masks[i], S.pays, S.rest, S.cls)); }, onProgress, token)
      .then(ok => ok ? out.sort((a, b) => b.ev - a.ev) : null);
  }
  function popc(m) { let c = 0; while (m) { c += m & 1; m >>= 1; } return c; }

  // ---------- Exact optimal-strategy return of a pay table (standard 52-card deck) ----------
  // 1. sums[S] = Σ pay(F) over the final hands F ⊇ S, for every subset S of ≤ 5 cards (2,893,164 subsets).
  // 2. For a dealt hand, the total pay of holding H over all draws that avoid the discards D is, by inclusion–exclusion,
  //    Σ_{T ⊆ D} (−1)^|T| sums[H ∪ T]  (a superset Möbius transform over the 32 holds).
  // 3. RTP = average over all 2,598,960 deals of the best hold's EV. Final-hand frequencies use the same transform
  //    with indicator "pays" for each hand type, evaluated at each deal's optimal hold.
  const NH = 2598960, NSUB = 2893164;
  const BN = new Float64Array(53 * 6);
  for (let n = 0; n <= 52; n++) for (let k = 0; k <= 5; k++) BN[n * 6 + k] = GS.util.binom(n, k);
  const OFF = [0, 1, 53, 1379, 23479, 294204];
  const DRAWS = [1, 47, 1081, 16215, 178365, 1533939];
  const POP = new Int8Array(32), HIB = new Int8Array(32);
  for (let m = 1; m < 32; m++) { POP[m] = popc(m); HIB[m] = 31 - Math.clz32(m); }
  let rowCache = null;
  function subsetIds(x, raw, ids) {
    raw[0] = 0; ids[0] = 0;
    for (let m = 1; m < 32; m++) { const j = HIB[m], p = POP[m]; raw[m] = raw[m ^ (1 << j)] + BN[x[j] * 6 + p]; ids[m] = raw[m] + OFF[p]; }
  }
  function* exactGen(pt, maxCoins, out) {
    const ctx = E.context(GS.el.decks.get('std52'));
    const cls = makeClassifier(pt, ctx);
    const rows = cls.rows, pays = payVector(pt, rows, maxCoins);
    const code = new Int32Array(52); for (let i = 0; i < 52; i++) code[i] = ((i >> 2) << 3) | (i & 3);
    const x = new Int32Array(5), raw = new Float64Array(32), ids = new Int32Array(32), f = new Float64Array(32);
    const hc = [0, 0, 0, 0, 0];
    const rkey = pt.family + '|' + rows.join(',');
    const needCls = !(rowCache && rowCache.key === rkey);
    const paying = rows.map((r, i) => i).filter(i => rows[i] !== 'nothing');
    const passes = (needCls ? 1 : 0) + 2 + paying.length * 2;
    let pass = 0;
    const prog = (a, b) => { out.progress = (pass + ((a * 52 + b) / (52 * 52))) / passes; };
    let rowOf;
    if (needCls) {
      rowOf = new Uint8Array(NH); let n = 0;
      for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) {
        for (let c = b + 1; c < 50; c++) for (let d = c + 1; d < 51; d++) for (let e = d + 1; e < 52; e++) {
          hc[0] = code[a]; hc[1] = code[b]; hc[2] = code[c]; hc[3] = code[d]; hc[4] = code[e];
          rowOf[n++] = cls.classify(hc);
        }
        prog(a, b); yield;
      }
      rowCache = { key: rkey, rows: rowOf };
      pass++;
    } else rowOf = rowCache.rows;
    const sums = new Float64Array(NSUB);
    // pass 1: subset pay sums
    let n = 0;
    for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) {
      x[0] = a; x[1] = b;
      for (let c = b + 1; c < 50; c++) { x[2] = c; for (let d = c + 1; d < 51; d++) { x[3] = d; for (let e = d + 1; e < 52; e++) {
        const p = pays[rowOf[n++]];
        if (p) { x[4] = e; subsetIds(x, raw, ids); for (let m = 0; m < 32; m++) sums[ids[m]] += p; }
      } } }
      prog(a, b); yield;
    }
    pass++;
    // pass 2: best hold of every deal
    const best = new Uint8Array(NH);
    let tot = 0; n = 0;
    for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) {
      x[0] = a; x[1] = b;
      for (let c = b + 1; c < 50; c++) { x[2] = c; for (let d = c + 1; d < 51; d++) { x[3] = d; for (let e = d + 1; e < 52; e++) {
        x[4] = e; subsetIds(x, raw, ids);
        for (let m = 0; m < 32; m++) f[m] = sums[ids[m]];
        for (let j = 0; j < 5; j++) { const bit = 1 << j; for (let m = 0; m < 32; m++) if (!(m & bit)) f[m] -= f[m | bit]; }
        let bm = 0, bv = -1;
        for (let m = 0; m < 32; m++) { const v = f[m] / DRAWS[5 - POP[m]]; if (v > bv + 1e-12) { bv = v; bm = m; } }
        best[n++] = bm; tot += bv;
      } } }
      prog(a, b); yield;
    }
    pass++;
    out.rtp = tot / NH;
    // pass 3: final-hand frequencies under optimal play
    const freq = new Float64Array(rows.length);
    for (const r of paying) {
      sums.fill(0); n = 0;
      for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) {
        x[0] = a; x[1] = b;
        for (let c = b + 1; c < 50; c++) { x[2] = c; for (let d = c + 1; d < 51; d++) { x[3] = d; for (let e = d + 1; e < 52; e++) {
          if (rowOf[n++] === r) { x[4] = e; subsetIds(x, raw, ids); for (let m = 0; m < 32; m++) sums[ids[m]] += 1; }
        } } }
        prog(a, b); yield;
      }
      pass++;
      let acc = 0; n = 0;
      for (let a = 0; a < 48; a++) for (let b = a + 1; b < 49; b++) {
        x[0] = a; x[1] = b;
        for (let c = b + 1; c < 50; c++) { x[2] = c; for (let d = c + 1; d < 51; d++) { x[3] = d; for (let e = d + 1; e < 52; e++) {
          const H = best[n++], D = (~H) & 31;
          x[4] = e; subsetIds(x, raw, ids);
          let num = 0;
          for (let s = D; ; s = (s - 1) & D) { const v = sums[ids[H | s]]; num += (POP[s] & 1) ? -v : v; if (!s) break; }
          acc += num / DRAWS[5 - POP[H]];
        } } }
        prog(a, b); yield;
      }
      pass++;
      freq[r] = acc / NH;
    }
    let pn = 1; paying.forEach(r => { pn -= freq[r]; });
    freq[rows.indexOf('nothing')] = Math.max(0, pn);
    out.freq = {}; rows.forEach((r, i) => { out.freq[r] = freq[i]; });
    out.progress = 1;
    out.done = true;
  }
  // Synchronous version (tests / tools)
  function exactRTP(pt, maxCoins) { const out = {}; const g = exactGen(pt, maxCoins !== false, out); while (!g.next().done); return out; }

  // ---------- Return of a pay table for any deck (optimal holds) ----------
  // Copies of a card are interchangeable, so everything depends only on how many copies of each distinct card a hand
  // holds (card multisets). 1. sums[S] = Σ pay(F) × (physical ways F contains a fixed copy of S) over the 5-card
  // multisets F ⊇ S, for every multiset S of ≤ 4 cards. 2. Every distinct deal, weighted by its number of physical
  // deals, is played with its best hold using the same inclusion–exclusion over the 32 holds → the exact RTP.
  // Final-hand frequencies: one random draw from each distinct deal's best hold, with the same weights (a stratified
  // simulation over every deal, so it is very precise).
  function* deckRTPGen(pt, maxCoins, dk, out) {
    const ctx = E.context(dk), cls = makeClassifier(pt, ctx), rows = cls.rows, pays = payVector(pt, rows, maxCoins);
    const U = [], cnt = [];
    for (let id = 0; id < C.NID; id++) if (dk.counts[id] > 0) { U.push(id); cnt.push(dk.counts[id]); }
    const D = U.length, N = dk.N, B = GS.util.binom;
    const BNm = new Float64Array((D + 5) * 6);
    for (let n = 0; n < D + 5; n++) for (let k = 0; k <= 5; k++) BNm[n * 6 + k] = B(n, k);
    const OFFm = [0];
    for (let k = 0; k < 5; k++) OFFm.push(OFFm[k] + B(D + k - 1, k));
    const sums = new Float64Array(OFFm[5]);
    const DR = [0, 1, 2, 3, 4, 5].map(k => B(N - 5, k));
    const x = new Int32Array(5), hc = [0, 0, 0, 0, 0], raw = new Float64Array(32), ids = new Int32Array(32), f = new Float64Array(32);
    // multiset index of every sub-hand (mask over the 5 sorted positions); the top element of a k-subset is x + (k − 1)
    const subIds = () => { raw[0] = 0; ids[0] = 0; for (let m = 1; m < 32; m++) { const j = HIB[m], p = POP[m]; raw[m] = raw[m ^ (1 << j)] + BNm[(x[j] + p - 1) * 6 + p]; ids[m] = raw[m] + OFFm[p]; } };
    const dup = dk.dupes;
    // canonical sub-multisets (within a run of equal cards only a prefix may be chosen) and their copy factors
    const fac = new Float64Array(32);
    function factors() {
      for (let m = 0; m < 31; m++) {
        let ok = true, v = 1, i = 0;
        while (i < 5 && ok) {
          let j = i; while (j + 1 < 5 && x[j + 1] === x[i]) j++;
          let s = 0, prefix = true;
          for (let t = i; t <= j; t++) { if (m & (1 << t)) { if (!prefix) ok = false; s++; } else prefix = false; }
          v *= BNm[(cnt[x[i]] - s) * 6 + (j - i + 1 - s)];
          i = j + 1;
        }
        fac[m] = ok ? v : 0;
      }
    }
    const ways = () => { let v = 1, i = 0; while (i < 5) { let j = i; while (j + 1 < 5 && x[j + 1] === x[i]) j++; v *= BNm[cnt[x[i]] * 6 + (j - i + 1)]; i = j + 1; } return v; };
    const total = B(N, 5);
    let distinct = 0;
    // enumerate the 5-card multisets (a ≤ b ≤ c ≤ d ≤ e, never more copies than the deck has)
    function* each(leaf, pass) {
      for (let a = 0; a < D; a++) {
        x[0] = a;
        for (let b = a; b < D; b++) {
          const mb = b === a ? 2 : 1; if (mb > cnt[b]) continue; x[1] = b;
          for (let c = b; c < D; c++) {
            const mc = c === b ? mb + 1 : 1; if (mc > cnt[c]) continue; x[2] = c;
            for (let d = c; d < D; d++) {
              const md = d === c ? mc + 1 : 1; if (md > cnt[d]) continue; x[3] = d;
              for (let e = d; e < D; e++) {
                const me = e === d ? md + 1 : 1; if (me > cnt[e]) continue; x[4] = e;
                leaf();
              }
            }
          }
          out.progress = (pass + (a + (b - a) / (D - a)) / D) / 2; yield;
        }
      }
    }
    const payOf = () => { for (let i = 0; i < 5; i++) hc[i] = U[x[i]]; return pays[cls.classify(hc)]; };
    // pass 1
    yield* each(() => {
      distinct++;
      const p = payOf();
      if (!p) return;
      subIds();
      if (!dup) { for (let m = 0; m < 31; m++) sums[ids[m]] += p; }
      else { factors(); for (let m = 0; m < 31; m++) if (fac[m]) sums[ids[m]] += p * fac[m]; }
    }, 0);
    // pass 2
    const P = C.cardsFromCounts(dk.counts), first = new Int32Array(C.NID).fill(-1);
    for (let i = P.length - 1; i >= 0; i--) first[P[i]] = i;
    const dealt = new Int32Array(C.NID), drawn = [0, 0, 0, 0, 0], fin = [0, 0, 0, 0, 0], Rn = GS.util.fastRand;
    const freq = new Float64Array(rows.length);
    let rtp = 0;
    yield* each(() => {
      const w = ways();
      subIds();
      for (let m = 0; m < 31; m++) f[m] = sums[ids[m]];
      f[31] = payOf();
      for (let j = 0; j < 5; j++) { const bit = 1 << j; for (let m = 0; m < 32; m++) if (!(m & bit)) f[m] -= f[m | bit]; }
      let bm = 0, bv = -1;
      for (let m = 0; m < 32; m++) { const v = f[m] / DR[5 - POP[m]]; if (v > bv + 1e-12) { bv = v; bm = m; } }
      rtp += w * bv;
      // one random draw from the best hold (physical copies: the first copies of each dealt card are "in the hand")
      let nf = 0;
      for (let i = 0; i < 5; i++) { dealt[hc[i]]++; if (bm & (1 << i)) fin[nf++] = hc[i]; }
      let nd = 0;
      while (nf < 5) {
        const j = (Rn() * N) | 0, id = P[j];
        if (j - first[id] < dealt[id]) continue;
        let k = 0; while (k < nd && drawn[k] !== j) k++;
        if (k < nd) continue;
        drawn[nd++] = j; fin[nf++] = id;
      }
      for (let i = 0; i < 5; i++) dealt[hc[i]] = 0;
      freq[cls.classify(fin)] += w;
    }, 1);
    out.rtp = rtp / total;
    out.freq = {}; rows.forEach((r, i) => { out.freq[r] = freq[i] / total; });
    out.distinct = distinct; out.total = total; out.sim = true;
    out.progress = 1; out.done = true;
  }
  function deckRTP(pt, maxCoins, dk) { const out = {}; const g = deckRTPGen(pt, maxCoins !== false, dk, out); while (!g.next().done); return out; }

  GS.vpEngine = { analyzeSync, analyzeAsync, PAYTABLES, rowsOf, makeClassifier, ROW_NAMES, exactGen, exactRTP, deckRTPGen, deckRTP };

  // =====================================================================
  //  GAME
  // =====================================================================
  const RKEY = 'edgelab_vp2';
  const old = GS.util.load('edgelab_vp', {});
  let S0 = Object.assign({ pt: old.pt || 'job96', denom: old.denom || 1, coins: old.coins || 5, deckId: 'std52', custom: null, hands: 1 }, GS.util.load(RKEY, {}));
  const HAND_OPTS = [1, 3, 5, 10, 25, 50, 100];
  if (HAND_OPTS.indexOf(S0.hands) < 0) S0.hands = 1;
  if (S0.pt !== 'custom' && !PAYTABLES[S0.pt]) S0.pt = 'job96';
  if (!GS.el.decks.exists(S0.deckId)) S0.deckId = 'std52';
  const save = () => GS.util.store(RKEY, S0);
  const curPT = () => S0.pt === 'custom' && S0.custom ? S0.custom : PAYTABLES[S0.pt] || PAYTABLES.job96;
  const curDeck = () => GS.el.decks.get(S0.deckId);

  let phase = 'bet', deck = [], hand = [], dealt = [], held = [false, false, false, false, false], results = null, token = null, progress = 0;
  let els = {}, odds, lastWin = 0, autopilot, rig;
  let roundWager = 0, rowsNow = null;
  let extra = [];          // the other hands of a multi-hand game: [{cards, row, pay}]
  let lastTally = null;    // result of the last draw: {tally, ret, wager, ...}
  const blankSess = () => ({ hands: 0, rounds: 0, wins: 0, wagered: 0, returned: 0, rows: {}, paid: {}, t: Date.now() });
  let sess = blankSess();  // session tally (reset with the button in the odds panel or the ↺ next to Session in the header)
  GS.wallet.on(e => { if (e.type === 'session' || e.type === 'reset') { sess = blankSess(); if (els.felt) renderOdds(); } });

  // ---------- Exact RTP of the current pay table (background job, cached per pay vector) ----------
  const RTP_KEY = 'edgelab_vp_rtp';
  // Return of a pay table on a deck: background job, shared by key and cached (standard deck: exactGen; any other
  // deck: deckRTPGen). The standard deck's keys are unchanged, so earlier cached results stay valid.
  const jobs = {};
  let mainJob = null;
  const deckKey = dk => dk.standard ? '' : '|' + GS.util.hashStr(Array.from(dk.counts).join(','));
  function exactKey(pt, maxCoins, dk) { const rows = rowsOf(pt); return GS.util.hashStr(pt.family + '|' + rows.join(',') + '|' + payVector(pt, rows, maxCoins).join(',')) + deckKey(dk || GS.el.decks.get('std52')); }
  // multiset: use deckRTPGen for the standard deck too (1 s instead of the full exact frequency passes)
  function rtpJob(pt, mc, dk, multiset) {
    const ms = !!multiset && dk.standard;
    const key = exactKey(pt, mc, dk) + (ms ? '|m' : '');
    if (jobs[key]) return jobs[key];
    const cached = GS.util.load(RTP_KEY, {})[key];
    if (cached) return (jobs[key] = { key, out: Object.assign({ done: true, progress: 1 }, cached), listeners: [] });
    const out = { progress: 0 }, tok = { cancelled: false };
    const j = jobs[key] = { key, out, tok, listeners: [] };
    j.promise = GS.util.runGen(dk.standard && !ms ? exactGen(pt, mc, out) : deckRTPGen(pt, mc, dk, out), { token: tok, slice: 16, onTick: GS.util.throttle(() => j.listeners.forEach(fn => fn(out)), 120) }).then(ok => {
      if (!ok || !out.done) { if (jobs[key] === j) delete jobs[key]; return null; }
      const c = GS.util.load(RTP_KEY, {}); const ks = Object.keys(c); if (ks.length > 40) delete c[ks[0]];
      c[key] = { rtp: out.rtp, freq: out.freq, sim: !!out.sim, distinct: out.distinct || 0 }; GS.util.store(RTP_KEY, c);
      return out;
    });
    return j;
  }
  // The machine's current pays, coins and deck (a job for an older machine is stopped unless the rules dialog uses it)
  function exactInfo() {
    const j = rtpJob(curPT(), S0.coins === 5, curDeck());
    if (mainJob !== j) {
      if (mainJob && mainJob.tok && !mainJob.out.done && !mainJob.keep) { mainJob.tok.cancelled = true; if (jobs[mainJob.key] === mainJob) delete jobs[mainJob.key]; }
      mainJob = j;
      if (!j.out.done) {
        j.listeners.push(() => { const b = odds && odds.el.querySelector('.vp-rtp-prog > div'); if (b) b.style.width = (j.out.progress * 100) + '%'; });
        j.promise.then(o => { if (o && mainJob === j && els.felt) refresh(); });
      }
    }
    return j.out;
  }

  function rtpInfo(pt, maxCoins) {
    const dk = curDeck();
    const ex = maxCoins === (S0.coins === 5) && pt === curPT() ? exactInfo() : null;
    if (ex && ex.done) return { rtp: ex.rtp, label: dk.standard ? 'exact, optimal strategy' : 'exact for ' + dk.name + ', optimal strategy', exact: true, freq: ex.freq, sim: !!ex.sim, distinct: ex.distinct };
    const lowAdj = maxCoins ? 0 : 550 * 2.4758e-5;
    if (pt.rtp && dk.standard) return { rtp: pt.rtp - lowAdj, label: 'published, optimal play' };
    if (pt.family === 'job' && dk.standard) {
      let est = PAYTABLES.job96.rtp;
      Object.keys(FREQ96).forEach(k => { est += FREQ96[k] * ((pt.pays[k] || 0) - PAYTABLES.job96.pays[k]); });
      return { rtp: est - lowAdj, label: '≈ first-order estimate', approx: true };
    }
    return null;
  }

  function build(root) {
    // on phones the pay table is a compact strip of the current coin column; tap it for the full table
    els.paytable = h('div', { class: 'vp-paytable', title: 'Pay table', onclick: () => els.paytable.classList.toggle('full') });
    els.cards = h('div', { class: 'vp-cards' });
    els.status = h('div', { class: 'vp-status' });
    els.credits = h('div', { class: 'vp-meter' });
    els.msg = U.msgLine();
    els.multi = h('div', { class: 'vp-multi' });
    els.tally = h('div', { class: 'vp-tally', hidden: true });
    els.screen = h('div', { class: 'vp-screen' }, els.paytable, els.status, els.multi, els.cards, els.tally, els.credits);
    els.felt = h('div', { class: 'felt vp-felt' }, els.screen, els.msg);
    for (let i = 0; i < 5; i++) {
      const slot = h('div', { class: 'vp-slot', onclick: () => toggle(i) }, h('div', { class: 'vp-held' }, 'HELD'), h('div', { class: 'vp-card' }), h('div', { class: 'vp-ev' }), h('button', { class: 'btn ctl vp-hold-btn', tabindex: -1 }, 'Hold ', U.kbd(String(i + 1))));
      els.cards.appendChild(slot);
    }
    els.denom = U.selectEl([0.25, 1, 5, 25, 100].map(d => ({ value: d, label: fmtMoney(d) + ' / coin' })), S0.denom, v => { S0.denom = +v; save(); refresh(); });
    els.ptSel = U.selectEl(ptOptions(), S0.pt, v => { if (!(phase === 'bet' || phase === 'done')) { els.ptSel.value = S0.pt; return; } S0.pt = v; save(); refresh(); reanalyze(); });
    els.handsSel = U.selectEl(HAND_OPTS.map(n => ({ value: n, label: n === 1 ? 'Single hand' : n + ' hands' })), S0.hands, v => {
      if (!(phase === 'bet' || phase === 'done')) { els.handsSel.value = S0.hands; return; }
      S0.hands = +v; save(); extra = []; lastTally = null; renderMulti(); refresh();
    });
    els.handsSel.title = 'Multi-hand play: every hand starts with the same held cards and draws from its own fresh deck';
    els.btn = {
      betOne: h('button', { class: 'btn xl vp-betbtn', onclick: () => { if (phase !== 'bet' && phase !== 'done') return; const was5 = S0.coins === 5; S0.coins = S0.coins % 5 + 1; save(); GS.sound.play('chip'); refresh(); if (was5 !== (S0.coins === 5)) reanalyze(); } }, h('span', { class: 'lbl-l' }, 'Bet One'), h('span', { class: 'lbl-s' }, 'Bet 5')),
      betMax: h('button', { class: 'btn xl vp-betbtn', onclick: () => { if (phase !== 'bet' && phase !== 'done') return; S0.coins = 5; save(); deal(); } }, h('span', { class: 'lbl-l' }, 'Bet Max'), h('span', { class: 'lbl-s' }, 'Max')),
      optimal: h('button', { class: 'btn blue xl', onclick: holdOptimal }, '★ ', h('span', { class: 'lbl-l' }, 'Hold Optimal '), h('span', { class: 'lbl-s' }, 'Optimal'), U.kbd('O')),
      deal: h('button', { class: 'btn primary xl', onclick: () => (phase === 'hold' ? draw() : deal()) }, 'Deal ', U.kbd('Space'))
    };
    const controls = h('div', { class: 'controls' }, els.ptSel, els.denom, els.handsSel, h('div', { class: 'spacer' }), h('div', { class: 'action-row' }, Object.values(els.btn)));
    odds = U.oddsPanel('Live Odds · Video Poker');
    els.sub = h('small');
    autopilot = U.autopilot({ id: 'videopoker', round: autoRound, gap: 700 });
    rig = GS.rig.create({
      game: 'videopoker', type: 'cards', title: 'Set the cards — Video Poker',
      hint: 'Pick the five cards of the next deal and, optionally, the replacement cards. Replacements fill the positions you discard from left to right; slots left on <b>?</b> are dealt at random. In multi-hand play the extra hands still draw at random from their own decks.',
      groups: [
        { label: 'Dealt hand', slots: [0, 1, 2, 3, 4].map(i => ({ k: 'd' + i, label: 'Card ' + (i + 1) })) },
        { label: 'Draw (in order)', queue: 'draw', n: 5, item: i => 'Draw ' + (i + 1) }],
      counts: () => curDeck().counts,
      onChange: () => { if (rig && els.btn && (phase === 'bet' || phase === 'done')) renderOdds(); }   // the odds panel follows the set cards
    });
    const head = h('div', { class: 'game-head' }, h('div', { class: 'game-title' }, 'Video Poker', els.sub), h('div', { class: 'spacer' }), autopilot.el, rig.button, U.rulesButton(openRules, 'Pay table & deck'), U.helpButton('Video Poker — Rules & Payouts', RULES_HTML));
    root.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, controls), odds.el));
    document.addEventListener('keydown', (e) => {
      if (!U.hotkey(e, 'videopoker')) return;
      if (e.key >= '1' && e.key <= '5' && phase === 'hold') toggle(+e.key - 1);
      else if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); phase === 'hold' ? draw() : deal(); }
      else if (e.key.toLowerCase() === 'o' && phase === 'hold') holdOptimal();
    });
    renderCards(true);
    renderMulti();
    refresh();
  }
  function ptOptions() { const o = Object.keys(PAYTABLES).map(k => ({ value: k, label: PAYTABLES[k].name })); if (S0.custom) o.push({ value: 'custom', label: '✎ ' + S0.custom.name }); return o; }

  function openRules() {
    if (!(phase === 'bet' || phase === 'done')) { U.toast('Finish the hand first', 'warn'); return; }
    const base = curPT();
    const famSel = U.selectEl([{ value: 'job', label: 'Jacks or Better' }, { value: 'tens', label: 'Tens or Better' }, { value: 'bonus', label: 'Bonus / Double Bonus (quads by rank)' }, { value: 'ddb', label: 'Double Double Bonus (quad kickers)' }], base.family);
    const deckSel = U.selectEl(GS.el.options('decks'), S0.deckId);
    const presetSel = U.selectEl(Object.keys(PAYTABLES).map(k => ({ value: k, label: PAYTABLES[k].name })).concat(S0.custom ? [{ value: 'custom', label: '✎ ' + S0.custom.name }] : []), S0.pt);
    const grid = h('div', { class: 'vp-edit' });
    const inputs = {};
    function drawGrid(src) {
      clear(grid);
      const fam = famSel.value;
      const rows = ['fflush5', 'fhouse', 'fivek'].concat(FAMILY_ROWS[fam]);
      rows.forEach(r => {
        const inp = h('input', { type: 'number', min: 0, step: 1, value: src.pays[r] !== undefined ? src.pays[r] : (['fflush5', 'fhouse', 'fivek'].includes(r) ? '' : 0) });
        inputs[r] = inp;
        grid.appendChild(h('label', { class: 'vp-edit-row' + (['fflush5', 'fhouse', 'fivek'].includes(r) ? ' extra' : '') }, h('span', null, ROW_NAMES[r]), inp));
      });
    }
    drawGrid(base);
    presetSel.addEventListener('change', () => { const src = presetSel.value === 'custom' ? S0.custom : PAYTABLES[presetSel.value]; famSel.value = src.family; drawGrid(src); });
    famSel.addEventListener('change', () => drawGrid({ pays: {} }));
    // Rescale the pays to the chosen deck: each hand keeps its share of the return it has on the standard deck
    // (both frequency tables come from the exact optimal-play return jobs), rounded to whole coins.
    const scaleNote = h('div', { class: 'op-note' }, 'Uses the frequencies of each hand under optimal play on both decks; takes a few seconds the first time.');
    let scaleRun = 0;
    async function scaleToDeck() {
      const dk = GS.el.decks.get(deckSel.value), my = ++scaleRun;
      if (dk.standard) { scaleNote.innerHTML = 'Choose a custom deck above — these pays are already for the standard deck.'; return; }
      const pays = {};
      Object.keys(inputs).forEach(r => { if (inputs[r].value !== '') pays[r] = Math.max(0, +inputs[r].value || 0); });
      const base = { name: 'scale', family: famSel.value, pays };
      const jr = rtpJob(base, true, GS.el.decks.get('std52'), true), jd = rtpJob(base, true, dk);
      jr.keep = jd.keep = true;
      const show = () => { if (my === scaleRun && !(jr.out.done && jd.out.done)) scaleNote.innerHTML = '<span class="spin-loader"></span> Optimal-play hand frequencies — standard deck ' + Math.round(jr.out.progress * 100) + '% · ' + dk.name + ' ' + Math.round(jd.out.progress * 100) + '%…'; };
      jr.listeners.push(show); jd.listeners.push(show); show();
      const [ref, now] = await Promise.all([jr.out.done ? jr.out : jr.promise, jd.out.done ? jd.out : jd.promise]);
      if (my !== scaleRun || !m.box.isConnected) return;
      if (!ref || !now) { scaleNote.textContent = 'The calculation was interrupted — try again.'; return; }
      const keys = rowsOf(base).filter(r => r !== 'nothing'), refPays = {}, refP = {};
      keys.forEach(r => { refPays[r] = (pays[r] || 0) - 1; refP[r] = ref.freq[r] || 0; });
      // the best holds change with the pays: round 1 rescales the standard table's return shares to the deck; later
      // rounds nudge the latest pays (using their own exact frequencies) toward the target, keeping the closest table
      let cur = now, prev = null, best = null;
      for (let round = 1; round <= 4; round++) {
        const newP = {}; keys.forEach(r => { newP[r] = cur.freq[r] || 0; });
        const from = prev ? (() => { const o = {}; keys.forEach(r => { o[r] = prev.pays[r] - 1; }); return o; })() : refPays;
        const sp = GS.util.scalePays({ keys, refPays: from, refP: prev ? newP : refP, newP, targetEdge: 1 - ref.rtp, round: x => Math.max(0, Math.round(x)), step: () => 1 });
        const cand = { name: 'scale', family: famSel.value, pays: Object.assign({}, pays) };
        keys.forEach(r => { cand.pays[r] = sp.pays[r] + 1; });
        const jc = rtpJob(cand, true, dk); jc.keep = true;
        const prog = () => { if (my === scaleRun && !jc.out.done) scaleNote.innerHTML = '<span class="spin-loader"></span> Checking the exact return of the rescaled pays on ' + dk.name + ' (round ' + round + ') ' + Math.round(jc.out.progress * 100) + '%…'; };
        jc.listeners.push(prog); prog();
        const res = jc.out.done ? jc.out : await jc.promise;
        if (my !== scaleRun || !m.box.isConnected) return;
        if (!res) { scaleNote.textContent = 'The calculation was interrupted — try again.'; return; }
        if (!best || Math.abs(res.rtp - ref.rtp) < Math.abs(best.rtp - ref.rtp)) best = { pays: cand.pays, rtp: res.rtp };
        if (Math.abs(res.rtp - ref.rtp) < 0.0025) break;
        cur = res; prev = cand;
      }
      keys.forEach(r => { if (inputs[r]) inputs[r].value = best.pays[r]; });
      scaleNote.innerHTML = 'Scaled to ' + dk.name + ': with the old pays this deck returns <b>' + fmtPct(now.rtp, 2) + '</b>; with these pays it returns <b>' + fmtPct(best.rtp, 2) + '</b> (exact, optimal holds) against the standard deck’s <b>' + fmtPct(ref.rtp, 2) + '</b>. <b>Apply custom pays</b> to use them.';
    }
    const m = U.modal('Video poker pay table & deck', h('div', { class: 'rules-modal' },
      h('label', { class: 'rf-row' }, h('span', { class: 'rf-l' }, 'Deck', h('small', null, 'Custom decks use the same exact hold analysis; the return is computed for the deck')), deckSel),
      h('label', { class: 'rf-row' }, h('span', { class: 'rf-l' }, 'Start from'), presetSel),
      h('label', { class: 'rf-row' }, h('span', { class: 'rf-l' }, 'Game family'), famSel),
      h('div', { class: 'rf-section' }, 'Pays per coin (royal pays 250/coin unless 5 coins are bet)'), grid,
      U.note('Multi-deck rows (Flush Five, Flush House, Five of a Kind) only matter for decks with duplicate cards or 5+ suits; leave them blank to pay them as quads / full house.'),
      h('div', { class: 'rf-row' }, h('button', { class: 'btn', onclick: scaleToDeck }, '⚙ Scale pays to the deck’s odds'), scaleNote),
      h('div', { class: 'rf-actions' }, h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn', onclick: () => { const dk = S0.deckId !== deckSel.value; S0.deckId = deckSel.value; S0.pt = presetSel.value; save(); m.close(); syncSel(); afterRulesChange(dk); } }, 'Use preset as is'),
        h('button', { class: 'btn primary', onclick: () => {
          const pays = {};
          Object.keys(inputs).forEach(r => { if (inputs[r].value !== '') pays[r] = Math.max(0, +inputs[r].value || 0); });
          S0.custom = { name: 'Custom ' + ({ job: 'JoB', tens: 'Tens', bonus: 'Bonus', ddb: 'DDB' }[famSel.value]) + ' (' + (pays.fh || 0) + '/' + (pays.flush || 0) + ')', family: famSel.value, pays };
          const dk = S0.deckId !== deckSel.value;
          S0.pt = 'custom'; S0.deckId = deckSel.value; save(); m.close(); syncSel(); afterRulesChange(dk);
        } }, 'Apply custom pays'))), { wide: true });
  }
  function syncSel() { clear(els.ptSel); ptOptions().forEach(o => els.ptSel.appendChild(h('option', { value: o.value, selected: o.value === S0.pt }, o.label))); els.ptSel.value = S0.pt; }
  function useElement(kind, id) { if (kind !== 'decks') return; const dk = S0.deckId !== id; S0.deckId = id; save(); if (els.felt && (phase === 'bet' || phase === 'done')) afterRulesChange(dk); }
  // Pay table / deck changed: every EV, odds and RTP figure is recomputed for the new machine
  function afterRulesChange(deckChanged) {
    if (deckChanged && phase === 'done') {
      // the last hand may hold cards the new deck does not have — start from a clean screen
      if (token) token.cancelled = true;
      phase = 'bet'; hand = []; dealt = []; results = null; extra = []; lastTally = null; lastWin = 0;
      renderCards(true); renderMulti();
    }
    refresh();
    reanalyze();
  }
  // Re-run the exact 32-hold analysis of the last deal under the current pay table and coins
  function reanalyze() {
    if (!(phase === 'hold' || phase === 'done') || dealt.length !== 5) return;
    if (token) token.cancelled = true;
    results = null; progress = 0;
    const my = token = { cancelled: false };
    refresh();
    analyzeAsync(dealt, curPT(), S0.coins === 5, curDeck(), my, p => { progress = p; const b = odds.el.querySelector('.vp-prog > div'); if (b) b.style.width = (p * 100) + '%'; })
      .then(r => { if (r && my === token) { results = r; refresh(); } });
  }

  function handWager() { return round2(S0.coins * S0.denom); }
  function wager() { return round2(S0.coins * S0.denom * S0.hands); }

  // ---------- Multi-hand display ----------
  function miniCard(c, cls) {
    if (c === undefined || c === null || c < 0) return h('span', { class: 'mc back' });
    return h('span', { class: 'mc ' + C.colorCls(c) + (cls ? ' ' + cls : '') }, C.RANK_LABEL[c >> 3] + C.SUIT_SYM[c & 7]);
  }
  function renderMulti() {
    clear(els.multi);
    const n = S0.hands - 1;
    els.screen.classList.toggle('multi', n > 0);
    els.screen.dataset.hands = S0.hands;
    if (n <= 0) return;
    const pt = curPT(), cls = rowsNow;
    for (let j = 0; j < n; j++) {
      const x = extra[j];
      const cards = [];
      for (let i = 0; i < 5; i++) {
        if (x) cards.push(miniCard(x.cards[i], held[i] ? 'h' : ''));
        else if ((phase === 'hold' || phase === 'drawing') && held[i]) cards.push(miniCard(hand[i], 'h'));
        else cards.push(miniCard(-1));
      }
      const res = x ? h('span', { class: 'mres' + (x.pay ? ' win' : '') }, x.pay ? ROW_SHORT(cls[x.row]) + ' ' + x.pay * S0.coins : '') : h('span', { class: 'mres' });
      els.multi.appendChild(h('div', { class: 'vp-mini' + (x && x.pay ? ' win' : '') + (x && x.pay >= 25 ? ' big' : '') }, h('span', { class: 'mcards' }, cards), res));
    }
    void pt;
  }
  const SHORT = { fflush5: 'F.Five', fhouse: 'F.House', fivek: '5 Kind', royal: 'ROYAL', sf: 'S.Flush', quadsAk: '4A+k', quads24k: '4L+k', quadsA: '4 Aces', quads24: '4 2-4', quads5K: '4 Kind', quads: '4 Kind', fh: 'F.House', flush: 'Flush', straight: 'Straight', trips: '3 Kind', twopair: '2 Pair', jacks: 'Jacks+', tens: 'Tens+', nothing: '' };
  const ROW_SHORT = r => SHORT[r] || ROW_NAMES[r];

  async function deal() {
    if (phase !== 'bet' && phase !== 'done') return;
    const w = wager();
    if (!GS.wallet.debit(w)) { U.toast('Insufficient funds for ' + fmtMoney(w) + (S0.hands > 1 ? ' (' + S0.hands + ' hands)' : ''), 'err'); return; }
    roundWager = w;
    if (setTok) { setTok.cancelled = true; setRes = null; }   // the set deal is being dealt now
    deck = GS.util.shuffle(C.cardsFromCounts(curDeck().counts));
    // set cards: positions 0-4 are the deal, 5-9 the replacement cards in order
    rig.begin();
    const wants = [];
    for (let i = 0; i < 5; i++) wants.push([i, rig.card('d' + i)]);
    for (let i = 0; i < 5; i++) wants.push([5 + i, rig.next('draw')]);
    GS.rig.arrange(deck, wants);
    hand = deck.slice(0, 5);
    dealt = hand.slice();
    held = [false, false, false, false, false];
    results = null; progress = 0; lastWin = 0; extra = []; lastTally = null;
    phase = 'dealing'; refresh();
    renderMulti();
    renderCards(false);
    GS.sound.play('card');
    await sleep(350);
    phase = 'hold';
    els.msg.textContent = '';
    if (token) token.cancelled = true;
    const my = token = { cancelled: false };
    refresh();
    analyzeAsync(hand, curPT(), S0.coins === 5, curDeck(), my, p => { progress = p; const b = odds.el.querySelector('.vp-prog > div'); if (b) b.style.width = (p * 100) + '%'; })
      .then(r => { if (r && my === token) { results = r; refresh(); } });
  }

  function toggle(i) {
    if (phase !== 'hold') return;
    held[i] = !held[i];
    GS.sound.play('click');
    refresh();
    if (S0.hands > 1) renderMulti();
  }
  function maskNow() { let m = 0; held.forEach((x, i) => { if (x) m |= 1 << i; }); return m; }
  function holdOptimal() {
    if (phase !== 'hold') return;
    if (!results) { U.toast('Still analysing…', 'warn'); return; }
    const m = results[0].mask;
    held = held.map((_, i) => !!(m & (1 << i)));
    GS.sound.play('click'); refresh();
    if (S0.hands > 1) renderMulti();
  }

  async function draw() {
    if (phase !== 'hold') return;
    if (!results) {
      if (token) token.cancelled = true;
      results = analyzeSync(hand, curPT(), S0.coins === 5, curDeck());
    }
    const m = maskNow();
    const mine = results.find(r => r.mask === m), best = results[0];
    const N = S0.hands;
    const loss = (best.ev - mine.ev) * S0.coins * S0.denom * N;
    GS.wallet.recordDecision('videopoker', loss < 1e-9, loss);
    phase = 'drawing'; refresh();
    let p = 5;
    for (let i = 0; i < 5; i++) if (!held[i]) hand[i] = deck[p++];
    renderCards(false, true);
    GS.sound.play('card');
    const pt = curPT();
    const cls = makeClassifier(pt, E.context(curDeck()));
    const pays = payVector(pt, cls.rows, S0.coins === 5);
    // every other hand keeps the same held cards and draws from its own copy of the 47 unseen cards
    extra = [];
    if (N > 1) {
      const pool = deck.slice(5), L = pool.length, R = GS.util.cryptoRand;
      for (let j = 1; j < N; j++) {
        const cards = hand.slice();
        let k = 0;
        for (let i = 0; i < 5; i++) if (!held[i]) { const r = k + Math.floor(R() * (L - k)); const t = pool[k]; pool[k] = pool[r]; pool[r] = t; cards[i] = pool[k]; k++; }
        const row = cls.classify(cards);
        extra.push({ cards, row, pay: pays[row] });
      }
    }
    await sleep(380);
    if (N > 1) { renderMulti(); await sleep(Math.min(700, 120 + N * 6)); }
    const row = cls.classify(hand);
    const rowKey = cls.rows[row];
    const tally = {};
    let coinsWon = pays[row] * S0.coins;
    tally[rowKey] = 1;
    extra.forEach(x => { const k = cls.rows[x.row]; tally[k] = (tally[k] || 0) + 1; coinsWon += x.pay * S0.coins; });
    const ret = round2(coinsWon * S0.denom);
    if (ret) GS.wallet.credit(ret);
    lastWin = ret;
    // session tally
    sess.hands += N; sess.rounds++; sess.wagered = round2(sess.wagered + roundWager); sess.returned = round2(sess.returned + ret);
    Object.keys(tally).forEach(k => {
      sess.rows[k] = (sess.rows[k] || 0) + tally[k];
      const pay = pays[cls.rows.indexOf(k)] || 0;
      if (pay) { sess.wins += tally[k]; sess.paid[k] = round2((sess.paid[k] || 0) + tally[k] * pay * S0.coins * S0.denom); }
    });
    lastTally = { tally, ret, wager: roundWager, ev: mine.ev, dist: mine.dist, pays, rows: cls.rows, n: N };
    const ri = rtpInfo(pt, S0.coins === 5);
    const bestRow = [row].concat(extra.map(x => x.row)).reduce((a, b) => (pays[b] > pays[a] ? b : a), row);
    GS.wallet.recordRound('videopoker', { wager: roundWager, returned: ret, theo: roundWager * (ri ? 1 - ri.rtp : 0.02), desc: (N > 1 ? N + ' hands · held ' + hand.filter((c, i) => held[i]).map(C.str).join(' ') + ' · best ' + ROW_NAMES[cls.rows[bestRow]] : hand.map(C.str).join(' ') + ' — ' + ROW_NAMES[rowKey]) + (loss > 1e-9 ? ' (suboptimal hold, −' + fmtMoney(loss) + ' EV)' : '') });
    const net = round2(ret - roundWager);
    if (N > 1) {
      if (ret) U.banner(els.felt, (net >= 0 ? 'Win ' + fmtMoney(ret) : 'Paid ' + fmtMoney(ret)) + '<small>' + N + ' hands · ' + Object.keys(tally).filter(k => k !== 'nothing').map(k => ROW_NAMES[k] + ' ×' + tally[k]).join(' · ') + '</small>', pays[bestRow] >= 25 ? 'big' : net >= 0 ? 'win' : 'push');
      GS.sound.play(ret ? (pays[bestRow] >= 9 ? 'bigwin' : 'win') : 'lose');
    } else if (ret) {
      U.banner(els.felt, ROW_NAMES[rowKey] + '!<small>Pays ' + coinsWon + ' coins · ' + fmtMoney(ret) + '</small>', pays[row] >= 25 ? 'big' : 'win');
      GS.sound.play(pays[row] >= 9 ? 'bigwin' : 'win');
    } else GS.sound.play('lose');
    els.msg.textContent = (loss > 1e-9 ? 'Your hold cost ' + fmtMoney(loss) + ' in expected value vs optimal' : 'Optimal hold ✓') + ' · ' + (N > 1 ? 'net ' + fmtMoney(net, { sign: true }) + ' over ' + N + ' hands' : ROW_NAMES[rowKey]);
    phase = 'done';
    refresh();
  }

  async function autoRound() {
    if (phase !== 'bet' && phase !== 'done') await GS.util.until(() => phase === 'bet' || phase === 'done', 60000);
    if (!GS.wallet.canAfford(wager())) return 'Autopilot stopped — not enough funds for ' + fmtMoney(wager());
    await deal();
    if (phase !== 'hold') return 'Autopilot stopped — could not deal';
    await GS.util.until(() => !!results || phase !== 'hold', 120000);
    holdOptimal();
    await draw();
    return true;
  }

  function renderCards(empty, onlyDrawn) {
    [...els.cards.children].forEach((slot, i) => {
      const holder = slot.querySelector('.vp-card');
      if (onlyDrawn && held[i]) return;
      clear(holder);
      holder.appendChild(empty ? C.renderCard(-1, { faceDown: true, noAnim: true }) : C.renderCard(hand[i], { delay: i * 70 }));
    });
  }

  function refresh() {
    const pt = curPT();
    const dk = curDeck();
    const ctx = E.context(dk);
    const cls = makeClassifier(pt, ctx);
    rowsNow = cls.rows;
    const curRow = (phase === 'done' || phase === 'hold') && hand.length === 5 ? cls.classify(hand) : -1;
    els.sub.textContent = pt.name + (dk.standard ? '' : ' · ' + dk.name);
    clear(els.paytable);
    cls.rows.forEach((r, c) => {
      if (r === 'nothing') return;
      const row = h('div', { class: 'vp-pt-row' + (curRow === c ? ' hit' : '') }, h('span', { class: 'vp-pt-name' }, ROW_NAMES[r]), h('span', { class: 'vp-pt-short' }, r === 'royal' ? 'Royal' : ROW_SHORT(r)));
      for (let k = 1; k <= 5; k++) row.appendChild(h('span', { class: 'vp-pt-v' + (k === S0.coins ? ' cur' : '') }, r === 'royal' ? (k === 5 ? pt.pays.royal * 5 : Math.min(pt.pays.royal, 250) * k) : (pt.pays[r] || 0) * k));
      els.paytable.appendChild(row);
    });
    els.status.textContent = phase === 'hold' ? (curRow >= 0 && cls.rows[curRow] !== 'nothing' ? ROW_NAMES[cls.rows[curRow]] + ' — pick cards to hold' : 'Pick cards to hold, then Draw') : phase === 'done' ? (lastWin ? 'WINNER ' + fmtMoney(lastWin) : 'Game over') : 'Press Deal';
    els.credits.innerHTML = '<span>BET <b>' + S0.coins + '</b> × ' + fmtMoney(S0.denom) + (S0.hands > 1 ? ' × <b>' + S0.hands + '</b> hands' : '') + ' = <b>' + fmtMoney(wager()) + '</b></span><span>WIN <b>' + fmtMoney(lastWin) + '</b></span><span class="vp-credit">CREDIT <b>' + fmtMoney(GS.wallet.balance) + '</b></span>';
    const best = results ? results[0].mask : -1;
    [...els.cards.children].forEach((slot, i) => {
      slot.classList.toggle('held', (phase === 'hold' || phase === 'done') && held[i]);
      slot.classList.toggle('opt', phase === 'hold' && best >= 0 && !!(best & (1 << i)));
      slot.querySelector('.vp-ev').textContent = phase === 'hold' && best >= 0 && (best & (1 << i)) ? '★ optimal' : '';
      slot.querySelector('.vp-hold-btn').disabled = phase !== 'hold';
    });
    const b = els.btn;
    b.deal.firstChild.textContent = phase === 'hold' ? 'Draw ' : 'Deal ';
    b.deal.disabled = phase === 'dealing' || phase === 'drawing';
    b.betOne.disabled = b.betMax.disabled = !(phase === 'bet' || phase === 'done');
    b.optimal.hidden = phase !== 'hold';
    b.betOne.firstChild.textContent = 'Bet One (' + S0.coins + ')';
    b.betOne.children[1].textContent = 'Bet ' + S0.coins;
    const mine = results && results.find(r => r.mask === maskNow());
    b.deal.classList.toggle('recommended', phase === 'hold' && !!results && mine && mine.mask === best);
    b.optimal.classList.toggle('recommended', phase === 'hold' && !!results && mine && mine.mask !== best);
    renderTally();
    renderOdds();
  }

  const ROW_ORDER = Object.keys(ROW_NAMES);
  const byRowOrder = (a, b) => ROW_ORDER.indexOf(a) - ROW_ORDER.indexOf(b);
  // Summary on the machine screen after a draw: how many hands hit and with what
  function renderTally() {
    clear(els.tally);
    const t = lastTally;
    if (phase !== 'done' || !t) { els.tally.hidden = true; return; }
    els.tally.hidden = false;
    const keys = Object.keys(t.tally).filter(k => k !== 'nothing').sort(byRowOrder);
    const hits = keys.reduce((a, k) => a + t.tally[k], 0);
    const unit = S0.coins * S0.denom;
    els.tally.appendChild(h('div', { class: 'vt-head' },
      h('b', null, t.n > 1 ? hits + ' of ' + t.n + ' hands hit' : hits ? 'Winner' : 'No win'),
      h('span', null, 'Paid ' + fmtMoney(t.ret) + ' on ' + fmtMoney(t.wager) + ' · net ', h('b', { class: t.ret - t.wager >= 0 ? 'pos' : 'neg' }, fmtMoney(round2(t.ret - t.wager), { sign: true })))));
    const chips = h('div', { class: 'vt-chips' });
    keys.forEach(k => {
      const pay = t.pays[t.rows.indexOf(k)] || 0;
      chips.appendChild(h('span', { class: 'vt-chip' + (pay >= 25 ? ' big' : pay >= 5 ? ' mid' : '') },
        h('b', null, '×' + t.tally[k]), ' ' + ROW_NAMES[k], h('small', null, fmtMoney(round2(t.tally[k] * pay * unit)))));
    });
    if (t.tally.nothing) chips.appendChild(h('span', { class: 'vt-chip none' }, h('b', null, '×' + t.tally.nothing), ' Nothing'));
    els.tally.appendChild(chips);
  }

  function sessionSection() {
    if (!sess.hands) return null;
    const ri = rtpInfo(curPT(), S0.coins === 5);
    const s = U.section('Session tally', { hold: false, badge:sess.hands.toLocaleString() + ' hand' + (sess.hands > 1 ? 's' : '') + ' · ' + sess.rounds.toLocaleString() + ' deal' + (sess.rounds > 1 ? 's' : '') });
    const net = round2(sess.returned - sess.wagered);
    s.body.appendChild(U.statGrid([
      { label: 'Hands hit', value: sess.wins.toLocaleString() + ' <small>(' + fmtPct(sess.wins / sess.hands, 1) + ')</small>' },
      { label: 'Net', value: fmtMoney(net, { sign: true }), cls: net >= 0 ? 'pos' : 'neg' },
      { label: 'Actual return', value: sess.wagered ? fmtPct(sess.returned / sess.wagered, 2) : '—', hint: 'Returned ÷ wagered this session' }]));
    const keys = Object.keys(sess.rows).sort(byRowOrder);
    const tr = keys.map(k => {
      const n = sess.rows[k], exp = ri && ri.exact && ri.freq[k] !== undefined ? ri.freq[k] : null;
      return { cls: k === 'nothing' ? 'muted' : '', cells: [ROW_NAMES[k], n.toLocaleString(), fmtPct(n / sess.hands, n / sess.hands < 0.01 ? 3 : 1), exp === null ? '—' : fmtPct(exp, exp < 0.01 ? 3 : 1), k === 'nothing' ? '' : fmtMoney(sess.paid[k] || 0)] };
    });
    tr.push({ cls: 'best', cells: ['<b>Total</b>', '<b>' + sess.hands.toLocaleString() + '</b>', '100%', '', '<b>' + fmtMoney(sess.returned) + '</b>'] });
    s.body.appendChild(U.table(['Hand', 'Count', 'Share', 'Optimal play', 'Paid'], tr));
    s.body.appendChild(U.note('“Optimal play” is the exact frequency of each final hand under perfect strategy for the current pay table. Wagered ' + fmtMoney(sess.wagered) + ' · returned ' + fmtMoney(sess.returned) + ' since ' + new Date(sess.t).toLocaleTimeString() + '.'));
    s.body.appendChild(h('div', { class: 'op-actions' }, h('button', { class: 'btn ctl', onclick: () => { sess = blankSess(); U.toast('Session tally reset', 'ok'); renderOdds(); } }, '↺ Reset session tally')));
    return s.el;
  }

  function holdLabel(r) {
    if (!r.held.length) return '<span class="muted">Discard all</span>';
    return r.held.map(C.strHtml).join(' ');
  }

  // ---------- Set cards (🎛) for the next deal ----------
  // All five dealt cards set: the exact 32-hold analysis before you deal (and, with the draw cards set too, what the
  // best hold turns into). Some of them set: the odds of the dealt hand. Only draw cards set: where they will go.
  let setRes = null, setTok = null;
  function ensureSetVP() {
    if (!rig || !rig.armed() || !(phase === 'bet' || phase === 'done')) return null;
    const dk = curDeck(), pt = curPT();
    const sig = rig.signature() + '|' + JSON.stringify(pt) + '|' + S0.coins + '|' + S0.deckId + '|' + Array.from(dk.counts).join('');
    if (setRes && setRes.sig === sig) return setRes.v;
    if (setTok) setTok.cancelled = true;
    setTok = null;
    const sl = rig.slots(), avail = Int16Array.from(dk.counts);
    const fx = [0, 1, 2, 3, 4].map(i => { const c = sl['d' + i]; if (c !== undefined && avail[c] > 0) { avail[c]--; return c; } return -1; });
    const draws = rig.upcoming('draw').map(c => (c !== null && c !== undefined && avail[c] > 0 ? c : null));
    const nSet = fx.filter(c => c >= 0).length;
    if (!nSet && !draws.some(c => c !== null)) { setRes = { sig, v: null }; return null; }
    const v = { fx, draws, nSet, progress: 0 };
    setRes = { sig, v };
    if (nSet === 5) {
      const tok = setTok = { cancelled: false };
      analyzeAsync(fx, pt, S0.coins === 5, dk, tok, p => { v.progress = p; const b = odds.el.querySelector('.vp-set-prog > div'); if (b) b.style.width = (p * 100) + '%'; })
        .then(r => { if (r && setTok === tok) { v.results = r; if (phase === 'bet' || phase === 'done') renderOdds(); } });
    } else if (nSet) {
      // the dealt hand before the draw: every completion of the set cards from what is left
      const cls = makeClassifier(pt, E.context(dk));
      const rest = C.cardsFromCounts(avail), n = rest.length, k = 5 - nSet;
      const cur = fx.filter(c => c >= 0); const hc = cur.length; cur.length = 5;
      const dist = new Float64Array(cls.rows.length); let count = 0;
      (function rec(start, depth) {
        if (depth === k) { dist[cls.classify(cur)]++; count++; return; }
        for (let i = start; i <= n - (k - depth); i++) { cur[hc + depth] = rest[i]; rec(i + 1, depth + 1); }
      })(0, 0);
      v.dealt = { dist: Array.from(dist, x => x / count), count, rows: cls.rows };
    }
    return v;
  }
  function setVPSection(v, pays) {
    const dk = curDeck(), pt = curPT();
    const s = U.section('Next deal — set cards', { badge: v.nSet === 5 ? (v.results ? 'exact · 32 holds' : 'analysing') : v.nSet + ' of 5 set', key: 'setdeal', hold: false });
    const setDraws = v.draws.filter(c => c !== null);
    s.body.appendChild(U.note('<b class="gold">🎛 Set cards:</b> ' + (v.nSet ? 'dealt ' + v.fx.map(c => (c >= 0 ? C.strHtml(c) : '?')).join(' ') : 'dealt hand random') +
      (setDraws.length ? ' · draw ' + v.draws.map(c => (c === null ? '?' : C.strHtml(c))).join(' ') + ' (filling the positions you discard, left to right)' : '') + '.'));
    if (v.nSet === 5) {
      if (!v.results) {
        s.body.appendChild(U.note('<span class="spin-loader"></span> Analysing every hold of the set hand…'));
        s.body.appendChild(h('div', { class: 'progress vp-set-prog' }, h('div', { style: { width: (v.progress * 100) + '%' } })));
        return s.el;
      }
      const best = v.results[0], unit = S0.coins * S0.denom;
      s.body.appendChild(U.table(['Hold', 'EV', 'Return'], v.results.slice(0, 4).map((r, i) => ({ cls: i === 0 ? 'best' : '', cells: [(i + 1) + '. ' + holdLabel(r), r.ev.toFixed(4), fmtPct(r.ev, 1)] }))));
      // with draw cards set, the best hold's final hand is known
      const k = 5 - best.held.length;
      if (k > 0 && v.draws.length >= k && v.draws.slice(0, k).every(c => c !== null)) {
        const fin = v.fx.slice(); let p = 0;
        for (let i = 0; i < 5; i++) if (!(best.mask & (1 << i))) fin[i] = v.draws[p++];
        const cls = makeClassifier(pt, E.context(dk)), row = cls.classify(fin);
        s.body.appendChild(U.note('With the set draw cards, the best hold becomes <b>' + fin.map(C.strHtml).join(' ') + '</b> — ' + (pays[row] ? '<b class="pos">' + ROW_NAMES[cls.rows[row]] + ', pays ' + fmtMoney(pays[row] * unit) + '</b>' : 'no win') + '.'));
      } else if (k === 0) s.body.appendChild(U.note('The best play is to hold all five cards.'));
      s.body.appendChild(U.note('Best hold: EV ' + best.ev.toFixed(4) + ' coins per coin (' + fmtMoney(best.ev * unit) + ' for this bet) — the analysis treats the draw as unknown.'));
    } else if (v.dealt) {
      const d = v.dealt, rows = [];
      d.rows.forEach((r, c) => { if (d.dist[c] > 0) rows.push({ cls: pays[c] ? '' : 'muted', cells: [ROW_NAMES[r], fmtPct(d.dist[c], d.dist[c] < 0.001 ? 4 : 2), pays[c] ? pays[c] * S0.coins + ' coins' : '—'] }); });
      s.body.appendChild(U.note('Your dealt hand (before the draw), over the ' + d.count.toLocaleString() + ' ways to complete the set cards:'));
      s.body.appendChild(U.table(['Dealt hand', 'Prob.', 'Pays as is'], rows));
      s.body.appendChild(U.note('Set all five dealt cards to see the best hold and its EV before you deal.'));
    } else s.body.appendChild(U.note('The dealt hand is random; whatever you discard is replaced by the set draw cards in order.'));
    return s.el;
  }

  function renderOdds() {
    if (!odds) return;
    const pt = curPT();
    const dk = curDeck();
    const rows = rowsNow;
    const pays = payVector(pt, rows, S0.coins === 5);
    const nodes = [];
    if (phase === 'bet' || phase === 'done') { const sv = ensureSetVP(); if (sv) nodes.push(setVPSection(sv, pays)); }
    if (phase === 'hold' || phase === 'done' || phase === 'drawing') {
      if (!results) {
        const s = U.section('Analysing all 32 holds', { badge: 'exact', key: 'holds' });
        s.body.appendChild(U.note('<span class="spin-loader"></span> Evaluating every possible draw — ' + nCr(dk.N - 5, 5).toLocaleString() + ' outcomes for a full discard alone.'));
        s.body.appendChild(h('div', { class: 'progress vp-prog' }, h('div', { style: { width: (progress * 100) + '%' } })));
        nodes.push(s.el);
      } else {
        const best = results[0];
        const mine = results.find(r => r.mask === maskNow());
        const unit = S0.coins * S0.denom;
        if (phase === 'hold') {
          const ok = mine.mask === best.mask;
          nodes.push(U.recommend('Hold ' + (best.held.length ? best.held.map(C.strHtml).join(' ') : 'nothing'),
            'EV ' + best.ev.toFixed(4) + ' coins per coin bet (' + fmtPct(best.ev, 2) + ' return, ' + fmtMoney(best.ev * unit) + ' for this bet). ' +
            (ok ? '<b class="pos">Your selection is optimal.</b>' : 'Your current hold returns ' + mine.ev.toFixed(4) + ' — costing ' + fmtMoney((best.ev - mine.ev) * unit) + ' per hand on average.'), ok ? '' : 'alt'));
        }
        const s = U.section('Top holds by expected value', { badge: '32 holds', key: 'holds' });
        const trs = results.slice(0, 8).map((r, i) => ({ cls: r.mask === best.mask ? 'best' : r.mask === (mine && mine.mask) ? 'hit' : '', cells: [(i + 1) + '. ' + holdLabel(r), r.ev.toFixed(4), fmtPct(r.ev, 1), r.draws.toLocaleString()] }));
        if (mine && results.indexOf(mine) >= 8) trs.push({ cls: 'hit', cells: [(results.indexOf(mine) + 1) + '. ' + holdLabel(mine) + ' (yours)', mine.ev.toFixed(4), fmtPct(mine.ev, 1), mine.draws.toLocaleString()] });
        s.body.appendChild(U.table(['Hold', 'EV', 'Return', 'Draws'], trs));
        s.body.appendChild(U.formula('Expected value of a hold', [
          'EV(H) = Σ<sub>D</sub> pay(H ∪ D) / C(' + (dk.N - 5) + ', 5 − |H|)',
          'Best hold keeps ' + best.held.length + ' card(s): C(' + (dk.N - 5) + ', ' + (5 - best.held.length) + ') = ' + nCr(dk.N - 5, 5 - best.held.length).toLocaleString() + ' equally likely draws.',
          'EV = Σ<sub>hand</sub> P(hand)·pay = ' + best.dist.map((p, c) => p > 0 && pays[c] ? (p < 0.001 ? p.toExponential(2) : p.toFixed(4)) + '×' + pays[c] : null).filter(Boolean).join(' + ') + ' = <span class="r">' + best.ev.toFixed(4) + '</span>']));
        nodes.push(s.el);
        if (S0.hands > 1) {
          const sel0 = mine || best, N = S0.hands, unitH = S0.coins * S0.denom;
          let m2 = 0; sel0.dist.forEach((p, c) => { m2 += p * pays[c] * pays[c]; });
          const sd = Math.sqrt(Math.max(0, m2 - sel0.ev * sel0.ev));
          const sm = U.section(N + '-hand play', { badge: phase === 'done' ? 'this draw' : 'your hold' });
          sm.body.appendChild(U.statGrid([
            { label: 'Expected return', value: fmtMoney(sel0.ev * unitH * N), cls: 'gold', hint: 'N × EV of the hold' },
            { label: 'Std. dev.', value: fmtMoney(sd * unitH * Math.sqrt(N)), hint: '√N × σ of one hand' },
            { label: 'Wagered', value: fmtMoney(unitH * N) }]));
          if (phase === 'done' && lastTally && lastTally.n === N) {
            const tr = rows.map((r, c) => [r, c]).filter(([r]) => lastTally.tally[r]).map(([r, c]) => [ROW_NAMES[r], String(lastTally.tally[r]), fmtPct(lastTally.tally[r] / N, 1), fmtPct(sel0.dist[c], sel0.dist[c] < 0.01 ? 2 : 1), fmtMoney(lastTally.tally[r] * pays[c] * unitH)]);
            sm.body.appendChild(U.table(['Hand', 'Count', 'Share', 'Expected', 'Paid'], tr));
            const z = sd > 0 ? (lastTally.ret - sel0.ev * unitH * N) / (sd * unitH * Math.sqrt(N)) : 0;
            sm.body.appendChild(U.note('Paid <b>' + fmtMoney(lastTally.ret) + '</b> vs expected ' + fmtMoney(sel0.ev * unitH * N) + ' — ' + (Math.abs(z) < 1 ? 'well within one standard deviation.' : (z > 0 ? 'a lucky draw (' : 'an unlucky draw (') + z.toFixed(1) + 'σ).')));
          }
          sm.body.appendChild(U.formula('Multi-hand maths', [
            'Each extra hand keeps the same held cards and draws from its own copy of the ' + (dk.N - 5) + ' unseen cards, so the hands are independent given the hold.',
            'E[total] = N · EV(hold) · bet = ' + N + ' × ' + sel0.ev.toFixed(4) + ' × ' + fmtMoney(unitH) + ' = <span class="r">' + fmtMoney(sel0.ev * unitH * N) + '</span>',
            'σ[total] = √N · σ(one hand) · bet, σ(one hand) = √(Σ p·pay² − EV²) = ' + sd.toFixed(3) + ' coins per coin',
            'The optimal hold is the same as for a single hand: the expected value of every hand is maximised separately.']));
          nodes.push(sm.el);
        }
        const diff = mine && mine.mask !== best.mask;
        const s2 = U.section('Final-hand odds' + (diff ? ' — your hold vs optimal' : ''), { key: 'final' });
        const sel = mine || best;
        const rows2 = [];
        for (let c = 0; c < rows.length; c++) if (sel.dist[c] > 0 || best.dist[c] > 0) rows2.push([ROW_NAMES[rows[c]], fmtPct(sel.dist[c], sel.dist[c] < 0.001 ? 4 : 2), diff ? fmtPct(best.dist[c], best.dist[c] < 0.001 ? 4 : 2) : (sel.dist[c] > 0 ? fmtOneIn(sel.dist[c]) : '—')]);
        s2.body.appendChild(U.table(['Hand', diff ? 'Your hold' : 'Prob.', diff ? 'Optimal' : 'Odds'], rows2));
        nodes.push(s2.el);
      }
    }
    const ri = rtpInfo(pt, S0.coins === 5);
    const ex = exactInfo();
    const s3 = U.section('Machine: ' + pt.name + (dk.standard ? '' : ' · ' + dk.name), { key: 'machine', collapsed: phase !== 'bet', badge:ri ? 'RTP ' + (ri.approx ? '≈ ' : '') + fmtPct(ri.rtp, ri.exact ? 3 : 2) + (ri.rtp > 1 ? ' · player edge' : '') : ex && !ex.done ? 'RTP computing…' : 'RTP n/a' });
    const nDeals = nCr(dk.N, 5);
    if (ex && !ex.done) {
      s3.body.appendChild(U.note('<span class="spin-loader"></span> ' + (dk.standard ? 'Computing the exact return and hand frequencies for this pay table — all 2,598,960 deals, each played with its best hold…'
        : 'Computing the exact return of these pays for ' + dk.name + ' — all ' + nDeals.toLocaleString() + ' deals (grouped where copies of a card make them identical), each played with its best hold…')));
      s3.body.appendChild(h('div', { class: 'progress vp-rtp-prog' }, h('div', { style: { width: (ex.progress * 100) + '%' } })));
    }
    if (ri && ri.exact) {
      const tr = rows.filter(r => r !== 'nothing' && ri.freq[r] > 0).map(r => { const c = rows.indexOf(r), p = ri.freq[r]; return [ROW_NAMES[r], pays[c], fmtPct(p, p < 0.001 ? 4 : 2), fmtOneIn(p), fmtPct(p * pays[c], 2)]; });
      tr.push({ cls: 'muted', cells: ['Nothing', 0, fmtPct(ri.freq.nothing || 0, 2), '', '—'] });
      tr.push({ cls: 'best', cells: ['<b>Total (RTP)</b>', '', '100%', '', '<b>' + fmtPct(ri.rtp, 3) + '</b>'] });
      s3.body.appendChild(U.table(['Hand', 'Pays', ri.sim ? 'P (optimal, simulated)' : 'P (optimal)', 'Odds', 'Return'], tr));
    } else if (S0.pt === 'job96' && dk.standard) s3.body.appendChild(U.table(['Hand', 'Pays', 'P (optimal)', 'Return'], Object.keys(FREQ96).map(k => [ROW_NAMES[k], pays[rows.indexOf(k)], fmtPct(FREQ96[k], k === 'royal' || k === 'sf' ? 4 : 2), fmtPct(FREQ96[k] * pays[rows.indexOf(k)], 2)])));
    else s3.body.appendChild(U.table(['Hand', 'Pays (per coin)'], rows.filter(r => r !== 'nothing').map(r => [ROW_NAMES[r], pays[rows.indexOf(r)]])));
    s3.body.appendChild(U.formula('Return to player', [
      'RTP = Σ<sub>hands</sub> P(final hand | optimal strategy) × pay',
      ri ? (ri.exact ? (dk.standard ? 'Exact for this pay table: every one of the 2,598,960 deals is played with the hold of highest EV (inclusion–exclusion over the 32 holds, so strategy changes from your pays are included): <span class="r">' + fmtPct(ri.rtp, 4) + '</span>' + (pt.rtp && S0.coins === 5 ? ' · published ' + fmtPct(pt.rtp, 4) : '')
          : 'Exact for this pay table and ' + dk.name + ': every one of the C(' + dk.N + ',5) = ' + nDeals.toLocaleString() + ' deals' + (ri.distinct && ri.distinct < nDeals ? ' (' + ri.distinct.toLocaleString() + ' distinct — copies of a card are interchangeable)' : '') + ' is played with the hold of highest EV (inclusion–exclusion over the 32 holds): <span class="r">' + fmtPct(ri.rtp, 4) + '</span>')
        : ri.approx ? 'Custom pays: RTP ≈ 99.54% + Σ ΔPay × P(hand) using the 9/6 Jacks or Better optimal frequencies (strategy shifts are ignored) — the exact value replaces this as soon as it is computed.' : 'Published value for this pay table with optimal strategy and max coins: <span class="r">' + fmtPct(pt.rtp, 2) + '</span>')
        : 'Being computed exactly for these pays' + (dk.standard ? '' : ' and this deck') + '…',
      ri && ri.sim ? 'Hand frequencies: one random draw from every distinct deal’s best hold, weighted by how many deals it stands for (a stratified simulation, accurate to a few parts in 10,000).' : '',
      S0.coins < 5 ? '<span class="c">Royal pays 250/coin unless you bet 5 coins.</span>' : '<span class="c">Max coins: the royal pays ' + (pt.pays.royal * 5).toLocaleString() + ' coins.</span>'].filter(Boolean)));
    if (!dk.standard && ri && ri.exact && Math.abs(ri.rtp - (pt.rtp || 0.99)) > 0.02) s3.body.appendChild(U.note('<b class="gold">This deck changes the odds a lot.</b> Under <b>⚙ Pay table & deck</b>, <b>⚙ Scale pays to the deck’s odds</b> rescales the pays so this deck returns what the table returns on a standard deck.', 'warn'));
    if (S0.coins < 5) s3.body.appendChild(U.note('<b class="gold">Tip:</b> always play 5 coins — the royal flush bonus is worth about 1.4% of return on standard tables.', 'warn'));
    const st = GS.wallet.stats('videopoker');
    if (st.decisions) s3.body.appendChild(U.note('Strategy accuracy: <b>' + fmtPct(st.correct / st.decisions, 1) + '</b> optimal holds; EV given up ' + fmtMoney(st.evLost) + '.'));
    nodes.push(s3.el);
    nodes.push(sessionSection());
    odds.set(nodes);
  }

  const RULES_HTML = `
<h4>How to play</h4><p>Choose a denomination and number of coins (1–5), then <b>Deal</b>. Click cards (or press 1–5) to <b>hold</b> them, then <b>Draw</b> to replace the rest. You are paid according to the final hand.</p>
<h4>Pay tables</h4><p>Choose from 9/6, 8/6, 8/5, 7/5 and 6/5 Jacks or Better, 6/5 Tens or Better, 8/5 Bonus Poker, 10/7 Double Bonus and 9/6 Double Double Bonus — or build your own under <b>⚙ Pay table & deck</b>. Bonus games pay extra for four aces or four 2s–4s; Double Double Bonus also pays for the kicker.</p>
<h4>Multi-hand play</h4><p>Choose 3 to 100 hands next to the denomination. You play one hand on the bottom row; every other hand starts with the same cards you hold and draws its replacements from its own fresh copy of the unseen cards. Each hand is a full bet, so the wager is coins × denomination × hands. The odds panel shows the expected total and its spread, and after the draw how the results compare with the exact probabilities.</p>
<h4>Set the cards</h4><p><b>🎛 Set cards</b> lets you choose the next deal (and the replacement cards) to study any situation. Use it once or for every round; rounds played with set cards are tagged in your history.</p>
<h4>Tallies</h4><p>After every draw the screen shows how many hands hit and with what. The odds panel keeps a session tally of every final hand compared with its exact optimal-play frequency; reset it with <b>↺ Reset session tally</b> (or ↺ next to Session in the header).</p>
<h4>About the analysis</h4><p>After each deal the engine evaluates all 32 ways to hold your cards against every possible draw from the unseen cards and ranks them by exact expected value. “Hold Optimal” (O) applies the best one. The analysis works for custom decks too (e.g. a 5-suit deck where five of a kind is possible). For any deck the machine’s return is computed exactly (every deal played with its best hold), and <b>⚙ Scale pays to the deck’s odds</b> under ⚙ Pay table & deck rescales a pay table so a custom deck returns what the table returns on a standard deck.</p>`;

  GS.games = GS.games || {};
  GS.games.videopoker = { id: 'videopoker', name: 'Video Poker', build, useElement };
})();
