/* Baccarat (Punto Banco) — exact shoe-dependent odds, configurable commission / EZ / tie rules, custom decks,
   side bets, scoreboards and step-by-step dealing with live odds after every card */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, fmtEV, fmtOneIn, round2 } = GS.util;
  const C = GS.cards;
  const U = GS.ui;

  // =====================================================================
  //  ENGINE
  // =====================================================================
  function bankerDraws(bt, p3) {
    if (p3 < 0) return bt <= 5;
    if (bt <= 2) return true;
    if (bt === 3) return p3 !== 8;
    if (bt === 4) return p3 >= 2 && p3 <= 7;
    if (bt === 5) return p3 >= 4 && p3 <= 7;
    if (bt === 6) return p3 === 6 || p3 === 7;
    return false;
  }
  function bankerRuleText(bt, p3) {
    if (p3 < 0) return bt <= 5 ? 'Player stood, so Banker draws on 0–5' : 'Player stood, so Banker stands on 6–7';
    const d = bankerDraws(bt, p3);
    const rule = bt <= 2 ? '0–2 always draws' : bt === 3 ? '3 draws unless Player’s third card is 8' : bt === 4 ? '4 draws when Player’s third card is 2–7' : bt === 5 ? '5 draws when Player’s third card is 4–7' : bt === 6 ? '6 draws when Player’s third card is 6–7' : '7 always stands';
    return 'Banker has ' + bt + ', Player’s third card counts ' + p3 + ' → Banker ' + (d ? 'draws' : 'stands') + ' (' + rule + ')';
  }

  // Exact enumeration of all deal sequences from a value-count shoe (cnt[0..9]),
  // optionally continuing from partially dealt hands P and B (arrays of values, dealt P,B,P,B,...).
  // fixed (optional): { P: [v1, v2, v3], B: [...] } values set for cards still to come (🎛 Set cards); a set card is
  // dealt for certain when the tableau calls for it and must already be taken out of cntIn.
  function enumerate(cntIn, P0, B0, fixed) {
    const c = cntIn.slice();
    let n = 0; for (let v = 0; v < 10; v++) n += c[v];
    const P = (P0 || []).slice(), B = (B0 || []).slice();
    const acc = { player: 0, banker: 0, tie: 0, b6: 0, b6two: 0, b6three: 0, b7three: 0, p8three: 0, pNat: 0, bNat: 0, natTie: 0, pBy: new Float64Array(10), bBy: new Float64Array(10), tieBy: new Float64Array(10), pDraw: 0, bDraw: 0, cards4: 0 };
    function finish(w, natural) {
      const pt = (P[0] + P[1] + (P[2] || 0)) % 10, bt = (B[0] + B[1] + (B[2] || 0)) % 10;
      if (P.length === 3) acc.pDraw += w;
      if (B.length === 3) acc.bDraw += w;
      if (P.length + B.length === 4) acc.cards4 += w;
      if (pt > bt) { acc.player += w; if (natural) acc.pNat += w; else acc.pBy[pt - bt] += w; if (P.length === 3 && pt === 8) acc.p8three += w; }
      else if (bt > pt) { acc.banker += w; if (bt === 6) { acc.b6 += w; if (B.length === 3) acc.b6three += w; else acc.b6two += w; } if (natural) acc.bNat += w; else acc.bBy[bt - pt] += w; if (B.length === 3 && bt === 7) acc.b7three += w; }
      else { acc.tie += w; acc.tieBy[pt] += w; if (natural) acc.natTie += w; }
    }
    function draw(toP, w) {
      const arr = toP ? P : B;
      const fv = fixed ? fixed[toP ? 'P' : 'B'][arr.length] : undefined;
      if (fv !== undefined && fv !== null) { arr.push(fv); next(w); arr.pop(); return; }
      for (let v = 0; v < 10; v++) {
        const k = c[v]; if (!k) continue;
        const q = k / n;
        c[v]--; n--; arr.push(v);
        next(w * q);
        arr.pop(); c[v]++; n++;
      }
    }
    function next(w) {
      const pl = P.length, bl = B.length;
      if (pl < 2 || bl < 2) { draw(pl <= bl, w); return; }
      const pt = (P[0] + P[1]) % 10, bt = (B[0] + B[1]) % 10;
      if (pl === 2 && bl === 2) {
        if (pt >= 8 || bt >= 8) return finish(w, true);
        if (pt <= 5) return draw(true, w);
        if (bt <= 5) return draw(false, w);
        return finish(w, false);
      }
      if (pl === 3 && bl === 2) {
        if (bankerDraws(bt, P[2])) return draw(false, w);
        return finish(w, false);
      }
      return finish(w, false);
    }
    next(1);
    return acc;
  }
  function outcomeProbs(cnt) { return enumerate(cnt); }

  // Pay tables (x to 1). The first preset of each list is the default.
  const PRESETS = {
    banker: [{ name: 'Commission 5% — Banker pays 0.95 to 1', pays: { win: 0.95, six: 0.5 } }, { name: 'Commission 4% — pays 0.96 to 1', pays: { win: 0.96, six: 0.5 } }, { name: 'Commission 2.5% — pays 0.975 to 1', pays: { win: 0.975, six: 0.5 } }],
    tie: [{ name: 'Tie pays 8 to 1', pays: { tie: 8 } }, { name: 'Tie pays 9 to 1', pays: { tie: 9 } }, { name: 'Tie pays 7 to 1', pays: { tie: 7 } }],
    pair: [{ name: 'Player / Banker Pair 11 to 1', pays: { pair: 11 } }, { name: 'Pair 12 to 1', pays: { pair: 12 } }],
    either: [{ name: 'Either Pair 5 to 1', pays: { either: 5 } }],
    perfect: [{ name: 'Perfect Pair 25 · both 200', pays: { one: 25, both: 200 } }, { name: 'Perfect Pair 25 · both 250', pays: { one: 25, both: 250 } }],
    dragon: [{ name: 'Standard Dragon Bonus (30 · 10 · 6 · 4 · 2 · 1)', pays: { nat: 1, m9: 30, m8: 10, m7: 6, m6: 4, m5: 2, m4: 1 } }],
    ez: [{ name: 'Dragon 7 40 to 1 · Panda 8 25 to 1', pays: { dragon7: 40, panda8: 25 } }],
    tiger: [{ name: 'Small Tiger 22 · Big Tiger 50 · Tiger Tie 45', pays: { small: 22, big: 50, tie: 45 } }, { name: 'Small Tiger 20 · Big Tiger 45 · Tiger Tie 35', pays: { small: 20, big: 45, tie: 35 } }],
    tpair: [{ name: 'Tiger Pair — one pair 4 · two pairs 20 · twin pairs 100', pays: { single: 4, double: 20, twin: 100 } }, { name: 'Tiger Pair 4 · 15 · 75', pays: { single: 4, double: 15, twin: 75 } }],
    bs: [{ name: 'Big 0.54 to 1 · Small 1.5 to 1', pays: { big: 0.54, small: 1.5 } }, { name: 'Big 0.5 to 1 · Small 1.5 to 1', pays: { big: 0.5, small: 1.5 } }],
    l6: [{ name: 'Lucky 6 — 2 cards 12 · 3 cards 20', pays: { two: 12, three: 20 } }, { name: 'Super 6 — any banker 6 pays 12', pays: { two: 12, three: 12 } }]
  };
  const defaultPay = () => { const o = {}; Object.keys(PRESETS).forEach(k => { o[k] = Object.assign({}, PRESETS[k][0].pays); }); return o; };
  function payOf(rules) {
    if (rules.pay) return rules.pay;
    const p = defaultPay();   // legacy rule objects: { mode, tiePays }
    if (rules.mode === 'comm4') p.banker.win = 0.96;
    if (rules.tiePays) p.tie.tie = rules.tiePays;
    return p;
  }
  const DRAGON = { 9: 30, 8: 10, 7: 6, 6: 4, 5: 2, 4: 1 };
  function dragonEV(winNat, natTie, by, dp) {
    dp = dp || PRESETS.dragon[0].pays;
    let ev = winNat * dp.nat, pWin = winNat;
    const pPush = natTie;
    for (let m = 4; m <= 9; m++) { const pay = dp['m' + m]; if (pay > 0) { ev += by[m] * pay; pWin += by[m]; } }
    return { ev: ev - (1 - pWin - pPush), pWin, pPush };
  }

  // Pair side bets from a count array by card id
  function pairOdds(cnt) {
    let N = 0; const nr = new Array(13).fill(0);
    for (let i = 0; i < cnt.length; i++) { N += cnt[i]; nr[i >> 3] += cnt[i]; }
    const D2 = N * (N - 1), D4 = N * (N - 1) * (N - 2) * (N - 3);
    let S = 0; for (let r = 0; r < 13; r++) S += nr[r] * (nr[r] - 1);
    const pPair = S / D2;
    let both = 0;
    for (let r = 0; r < 13; r++) { const a = nr[r] * (nr[r] - 1); both += a * (S - a + (nr[r] - 2) * (nr[r] - 3)); }
    both /= D4;
    let Sp = 0; for (let i = 0; i < cnt.length; i++) Sp += cnt[i] * (cnt[i] - 1);
    const pPerf = Sp / D2;
    let bothP = 0;
    for (let i = 0; i < cnt.length; i++) { const a = cnt[i] * (cnt[i] - 1); bothP += a * (Sp - a + (cnt[i] - 2) * (cnt[i] - 3)); }
    bothP /= D4;
    const pEither = 2 * pPair - both;
    const pPerfAny = 2 * pPerf - bothP;
    // twin pairs: both hands paired in the same rank (all four first cards one rank)
    let twin = 0; for (let r = 0; r < 13; r++) twin += nr[r] * (nr[r] - 1) * (nr[r] - 2) * (nr[r] - 3);
    twin /= D4;
    return {
      pPair, both, pEither, pPerf, bothP, pPerfAny, twin,
      evPair: pPair * 11 - (1 - pPair),
      evEither: pEither * 5 - (1 - pEither),
      evPerfect: (pPerfAny - bothP) * 25 + bothP * 200 - (1 - pPerfAny), N, S, Sp
    };
  }
  // Pair bets when some of the first four cards are set (🎛 Set cards). cnt: the shoe by card id with the set cards
  // already removed; fx: [P1, B1, P2, B2] card ids, −1 = random. Every random card is enumerated in dealing order.
  function pairOddsFixed(cnt, fx) {
    const c = Array.from(cnt);
    let N = 0; for (let i = 0; i < c.length; i++) N += c[i];
    const cards = [0, 0, 0, 0];
    let pP = 0, pB = 0, both = 0, fP = 0, fB = 0, fBoth = 0, twin = 0;
    (function rec(i, w) {
      if (i === 4) {
        const pp = (cards[0] >> 3) === (cards[2] >> 3), bp = (cards[1] >> 3) === (cards[3] >> 3);
        const pf = cards[0] === cards[2], bf = cards[1] === cards[3];
        if (pp) pP += w; if (bp) pB += w; if (pp && bp) { both += w; if ((cards[0] >> 3) === (cards[1] >> 3)) twin += w; }
        if (pf) fP += w; if (bf) fB += w; if (pf && bf) fBoth += w;
        return;
      }
      if (fx[i] >= 0) { cards[i] = fx[i]; rec(i + 1, w); return; }
      if (N <= 0) return;
      for (let id = 0; id < c.length; id++) {
        if (!c[id]) continue;
        const q = c[id] / N;
        c[id]--; N--; cards[i] = id;
        rec(i + 1, w * q);
        c[id]++; N++;
      }
    })(0, 1);
    return { fixed: true, pPair: pP, pPairB: pB, both, twin, pEither: pP + pB - both, pPerf: fP, pPerfB: fB, bothP: fBoth, pPerfAny: fP + fB - fBoth, N };
  }
  function pairEVs(pr, P) {
    if (pr.pPair === undefined) return { pair: pr.evPair, pairB: pr.evPair, either: pr.evEither, perfect: pr.evPerfect, tigerPair: 0 };
    const pB = pr.pPairB !== undefined ? pr.pPairB : pr.pPair;
    const tp = tigerPairP(pr), TP = P.tpair || PRESETS.tpair[0].pays;
    return {
      tigerPair: tp.single * TP.single + tp.double * TP.double + tp.twin * TP.twin - (1 - tp.single - tp.double - tp.twin),
      pairB: pB * P.pair.pair - (1 - pB),
      pair: pr.pPair * P.pair.pair - (1 - pr.pPair),
      either: pr.pEither * P.either.either - (1 - pr.pEither),
      perfect: (pr.pPerfAny - pr.bothP) * P.perfect.one + pr.bothP * P.perfect.both - (1 - pr.pPerfAny)
    };
  }
  // Tiger Pair outcomes: exactly one hand paired / both, different ranks / both in the same rank
  function tigerPairP(pr) { const tw = pr.twin || 0; return { single: pr.pEither - pr.both, double: pr.both - tw, twin: tw }; }
  function valCounts(cnt) { const v = new Array(10).fill(0); for (let i = 0; i < cnt.length; i++) if (cnt[i]) v[C.bacVal(i)] += cnt[i]; return v; }

  const MODES = {
    comm5: { label: 'Commission — Banker pays 0.95 to 1', short: 'Commission' },
    comm4: { label: 'Reduced commission (4%)', short: 'Commission 4%' },
    nocomm: { label: 'No commission — Banker 6 pays ½', short: 'No commission' },
    ez: { label: 'EZ Baccarat — Banker 3-card 7 pushes', short: 'EZ Baccarat' }
  };
  function bankerLabel(rules) {
    const P = payOf(rules), m = rules.mode;
    if (m === 'comm5' || m === 'comm4') return GS.ui.payLabel(m === 'comm4' && !rules.pay ? 0.96 : P.banker.win, ' : ');
    if (m === 'nocomm') return '1 : 1 (6 pays ' + GS.ui.payLabel(P.banker.six, ':') + ')';
    return '1 : 1 (3-card 7 push)';
  }
  function betEVs(r, pr, rules) {
    const m = rules.mode, P = payOf(rules);
    const bw = m === 'comm4' && !rules.pay ? 0.96 : P.banker.win;
    const evB = m === 'comm5' || m === 'comm4' ? bw * r.banker - r.player
      : m === 'nocomm' ? (r.banker - r.b6) + P.banker.six * r.b6 - r.player : (r.banker - r.b7three) - r.player;
    const dP = dragonEV(r.pNat, r.natTie, r.pBy, P.dragon), dB = dragonEV(r.bNat, r.natTie, r.bBy, P.dragon);
    const pe = pairEVs(pr, P);
    const small = r.cards4, big = 1 - r.cards4;
    return {
      banker: evB, player: r.player - r.banker, tie: P.tie.tie * r.tie - (1 - r.tie),
      pPair: pe.pair, bPair: pe.pairB, either: pe.either, perfect: pe.perfect, dragonP: dP.ev, dragonB: dB.ev, dP, dB,
      dragon7: P.ez.dragon7 * r.b7three - (1 - r.b7three), panda8: P.ez.panda8 * r.p8three - (1 - r.p8three),
      big: P.bs.big * big - small, small: P.bs.small * small - big,
      lucky6: P.l6.two * r.b6two + P.l6.three * r.b6three - (1 - r.b6),
      smallTiger: (P.tiger || PRESETS.tiger[0].pays).small * r.b6two - (1 - r.b6two),
      bigTiger: (P.tiger || PRESETS.tiger[0].pays).big * r.b6three - (1 - r.b6three),
      tigerTie: (P.tiger || PRESETS.tiger[0].pays).tie * r.tieBy[6] - (1 - r.tieBy[6]),
      tigerPair: pe.tigerPair,
      pBig: big, pSmall: small
    };
  }

  GS.bacEngine = { outcomeProbs, enumerate, bankerDraws, pairOdds, pairOddsFixed, dragonEV, betEVs, valCounts, tigerPairP, MODES, PRESETS, defaultPay };

  // =====================================================================
  //  GAME
  // =====================================================================
  const RKEY = 'edgelab_bac_rules';
  const DEFAULT_R = { deckId: 'std52', decks: 8, mode: 'comm5', pen: 0.9, shuffle: 'shoe', sides: ['pairs', 'dragon', 'bigsmall', 'tiger', 'tpair'], sidesV: 2, autoPay: true, pay: defaultPay() };
  const savedR = GS.util.load(RKEY, {});
  let R = Object.assign({}, JSON.parse(JSON.stringify(DEFAULT_R)), savedR);
  R.pay = Object.assign(defaultPay(), savedR.pay || {});
  if (!savedR.pay) { if (savedR.tiePays) R.pay.tie.tie = savedR.tiePays; if (savedR.mode === 'comm4') R.pay.banker.win = 0.96; }
  if (R.mode === 'comm4') R.mode = 'comm5';
  delete R.tiePays;
  if (!Array.isArray(R.sides)) R.sides = DEFAULT_R.sides.slice();
  if (!R.sidesV) { ['tiger', 'tpair'].forEach(k => { if (R.sides.indexOf(k) < 0) R.sides.push(k); }); R.sidesV = 2; }   // the new bets start on the table once
  if (R.autoPay === undefined) R.autoPay = true;
  try { if (localStorage.getItem('edgelab_bac_nocomm') === '1' && !GS.util.load(RKEY, null)) R.mode = 'nocomm'; } catch (e) { }
  if (!GS.el.decks.exists(R.deckId)) R.deckId = 'std52';
  const SIDE_GROUP = { pPair: 'pairs', bPair: 'pairs', either: 'either', perfect: 'perfect', dragonP: 'dragon', dragonB: 'dragon', big: 'bigsmall', small: 'bigsmall', lucky6: 'lucky6', smallTiger: 'tiger', bigTiger: 'tiger', tigerTie: 'tiger', tigerPair: 'tpair' };
  const offered = id => id === 'dragon7' || id === 'panda8' ? R.mode === 'ez' : SIDE_GROUP[id] ? R.sides.includes(SIDE_GROUP[id]) : true;

  let shoe, deck, phase = 'bet', P = [], B = [], results = [];
  let els = {}, group, spots = {}, odds, stepper, autopilot, rig;
  let shoeCache = null, fresh = null;
  let roundWager = 0, roundReturn = 0, roundTheo = 0;

  // Pay tables in play: the player's tables, or (custom deck, auto pays) the same tables rescaled to the deck's exact
  // odds, each keeping its house edge for the same number of standard decks. RX() = the rules with those pays.
  let PAYX = R.pay, autoOn = false;
  const RX = () => Object.assign({}, R, { pay: PAYX });
  function syncPays() {
    autoOn = R.autoPay && !GS.el.decks.get(R.deckId).standard;
    PAYX = R.pay;
    if (!autoOn) return;
    const ref = formOdds({ deckId: 'std52', decks: R.decks }), now = formOdds(R);
    const out = {};
    Object.keys(R.pay).forEach(part => {
      const rp = probsOf(ref, part), np = probsOf(now, part);
      if (!rp) { out[part] = R.pay[part]; return; }
      const keys = Object.keys(rp);
      if (SEPARATE[part]) { out[part] = Object.assign({}, R.pay[part]); keys.forEach(k => { out[part][k] = GS.util.scalePays({ keys: [k], refPays: R.pay[part], refP: { [k]: rp[k] }, newP: { [k]: np[k] } }).pays[k]; }); }
      else out[part] = Object.assign({}, R.pay[part], GS.util.scalePays({ keys, refPays: R.pay[part], refP: rp, newP: np }).pays);
    });
    PAYX = out;
  }
  // single-outcome probabilities of a bet (for rescaling its table); null for bets that are not rescaled
  const SEPARATE = { ez: true, bs: true, tiger: true };   // their rows are independent bets
  function probsOf(o, part) {
    const r = o.r, pr = o.pr;
    switch (part) {
      case 'tie': return { tie: r.tie };
      case 'pair': return { pair: pr.pPair };
      case 'either': return { either: pr.pEither };
      case 'perfect': return { one: pr.pPerfAny - pr.bothP, both: pr.bothP };
      case 'ez': return { dragon7: r.b7three, panda8: r.p8three };
      case 'bs': return { big: 1 - r.cards4, small: r.cards4 };
      case 'l6': return { two: r.b6two, three: r.b6three };
      case 'tiger': return { small: r.b6two, big: r.b6three, tie: r.tieBy[6] };
      case 'tpair': return tigerPairP(pr);
    }
    return null;
  }

  function newShoe() {
    deck = GS.el.decks.get(R.deckId);
    shoe = new C.Shoe({ counts: deck.counts, decks: R.decks, pen: R.shuffle === 'every' ? 0.999 : R.pen });
    results = [];
    shoeCache = null;
    computeFresh();
  }
  function shoeOdds() {
    if (shoeCache && shoeCache.pos === shoe.pos && shoeCache.shuffles === shoe.shuffles) return shoeCache;
    const cnt = shoe.unseenCounts();
    const r = outcomeProbs(valCounts(cnt));
    const pr = pairOdds(cnt);
    shoeCache = { pos: shoe.pos, shuffles: shoe.shuffles, r, pr, N: shoe.remaining };
    return shoeCache;
  }
  function computeFresh() {
    const cnt = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) cnt[i] = deck.counts[i] * R.decks;
    const r = outcomeProbs(valCounts(cnt)); const pr = pairOdds(cnt);
    syncPays();
    fresh = { r, pr, ev: betEVs(r, pr, RX()) };
  }

  const SPOT_DEFS = [
    { id: 'panda8', label: 'Panda 8', cls: 'bac-side ez', title: 'Player wins with a three-card 8' },
    { id: 'big', label: 'Big', cls: 'bac-side bs', title: 'Big: five or six cards are dealt in total' },
    { id: 'pPair', label: 'Player Pair', cls: 'bac-side' },
    { id: 'either', label: 'Either Pair', cls: 'bac-side' },
    { id: 'perfect', label: 'Perfect Pair', cls: 'bac-side' },
    { id: 'bPair', label: 'Banker Pair', cls: 'bac-side' },
    { id: 'small', label: 'Small', cls: 'bac-side bs', title: 'Small: only four cards are dealt (no third card for either hand)' },
    { id: 'lucky6', label: 'Lucky 6', cls: 'bac-side l6', title: 'Banker wins with a total of 6' },
    { id: 'dragon7', label: 'Dragon 7', cls: 'bac-side ez', title: 'Banker wins with a three-card 7' },
    { id: 'smallTiger', label: 'Small<br>Tiger', cls: 'bac-side tg', title: 'Small Tiger: Banker wins with a two-card 6' },
    { id: 'tigerTie', label: 'Tiger Tie', cls: 'bac-side tg', title: 'Tiger Tie: the hand ties on 6' },
    { id: 'tigerPair', label: 'Tiger Pair', cls: 'bac-side tg', title: 'Tiger Pair: either hand’s first two cards a pair (more for both, most for twin pairs)' },
    { id: 'bigTiger', label: 'Big<br>Tiger', cls: 'bac-side tg', title: 'Big Tiger: Banker wins with a three-card 6' },
    { id: 'dragonP', label: 'Dragon<br>Player', cls: 'bac-dragon p' },
    { id: 'player', label: 'Player', sub: '1 : 1', cls: 'bac-main p' },
    { id: 'tie', label: 'Tie', cls: 'bac-main t' },
    { id: 'banker', label: 'Banker', cls: 'bac-main b' },
    { id: 'dragonB', label: 'Dragon<br>Banker', cls: 'bac-dragon b' }
  ];
  const NAME = { pPair: 'Player Pair', bPair: 'Banker Pair', either: 'Either Pair', perfect: 'Perfect Pair', dragonP: 'Dragon Player', dragonB: 'Dragon Banker', player: 'Player', banker: 'Banker', tie: 'Tie', dragon7: 'Dragon 7', panda8: 'Panda 8', big: 'Big', small: 'Small', lucky6: 'Lucky 6', smallTiger: 'Small Tiger', bigTiger: 'Big Tiger', tigerTie: 'Tiger Tie', tigerPair: 'Tiger Pair' };
  const TOP_IDS = ['panda8', 'smallTiger', 'big', 'pPair', 'either', 'perfect', 'tigerTie', 'tigerPair', 'bPair', 'small', 'lucky6', 'bigTiger', 'dragon7'];

  function build(root) {
    newShoe();
    group = new U.BetGroup();
    stepper = U.stepper('baccarat');
    const canBet = () => phase === 'bet' || phase === 'done';
    const onChange = () => { if (phase === 'done') clearTable(); refresh(); };
    SPOT_DEFS.forEach(d => { spots[d.id] = group.add(new U.BetSpot(Object.assign({ canBet: () => canBet() && offered(d.id), canRemove: canBet, onChange, closedMsg: 'No more bets' }, d))); });

    els.pCards = h('div', { class: 'bac-cards' }); els.bCards = h('div', { class: 'bac-cards' });
    els.pTot = h('div', { class: 'bac-total p' }); els.bTot = h('div', { class: 'bac-total b' });
    els.live = h('div', { class: 'bac-live' });
    els.msg = U.msgLine();
    els.shoe = h('div', { class: 'shoe-ind' });
    els.plLeft = h('div', { class: 'placards left' });
    els.plRight = h('div', { class: 'placards right' });
    els.felt = h('div', { class: 'felt blue bac-felt' },
      U.feltDecor({ title: 'Wick Casino', sub: 'Rip A Rag', motif: '♦' }), els.plLeft, els.plRight,
      els.shoe, stepper.bar,
      h('div', { class: 'bac-hands' },
        h('div', { class: 'bac-hand p' }, h('div', { class: 'bac-hl' }, 'Player'), els.pTot, els.pCards),
        els.live,
        h('div', { class: 'bac-hand b' }, h('div', { class: 'bac-hl' }, 'Banker'), els.bTot, els.bCards)),
      h('div', { class: 'bac-spots-top' }, TOP_IDS.map(k => spots[k].el)),
      h('div', { class: 'bac-spots-main' }, ['dragonP', 'player', 'tie', 'banker', 'dragonB'].map(k => spots[k].el)),
      els.msg);
    els.roads = h('div', { class: 'roads' });
    els.deal = h('button', { class: 'btn primary xl', onclick: deal }, 'Deal ', U.kbd('Space'));
    const controls = h('div', { class: 'controls' }, U.chipTray(), U.betControls(group, () => { if (phase === 'done') clearTable(); refresh(); }), h('div', { class: 'spacer' }), els.deal);
    odds = U.oddsPanel('Live Odds · Baccarat');
    els.modeSel = U.selectEl(['comm5', 'nocomm', 'ez'].map(k => ({ value: k, label: MODES[k].label })), R.mode, v => { if (!(phase === 'bet' || phase === 'done')) { els.modeSel.value = R.mode; return; } R.mode = v; saveRules(); computeFresh(); syncLabels(); refresh(); }, 'head-sel');
    els.deckSel = U.deckSelect(() => R.deckId, v => { if (!(phase === 'bet' || phase === 'done')) { U.toast('Wait for the hand to finish', 'warn'); els.deckSel.sync(); return; } useElement('decks', v); U.toast('New shoe: ' + deck.name + ' × ' + R.decks, 'ok'); });
    autopilot = U.autopilot({ id: 'baccarat', round: autoRound, ready: () => (group.total() > 0 || group.last ? null : 'Place a bet first — autopilot repeats your bet') });
    els.sub = h('small');
    rig = GS.rig.create({
      game: 'baccarat', type: 'cards', title: 'Set the cards — Baccarat',
      hint: 'Choose any of the next hand’s cards. Third cards are only used if the tableau draws them. The cards are taken from what is left in the shoe, so the live shoe odds stay correct; slots left on <b>?</b> come off the shoe at random.',
      groups: [
        { label: 'Player', slots: [{ k: 'p1', label: '1st card' }, { k: 'p2', label: '2nd card' }, { k: 'p3', label: '3rd card' }] },
        { label: 'Banker', slots: [{ k: 'b1', label: '1st card' }, { k: 'b2', label: '2nd card' }, { k: 'b3', label: '3rd card' }] }],
      counts: () => shoe.unseenCounts(),
      onChange: () => { if (rig && els.deal) refresh(); }   // the odds panel follows the set cards
    });
    const head = h('div', { class: 'game-head' },
      h('div', { class: 'game-title' }, 'Baccarat', els.sub),
      h('div', { class: 'spacer' }), autopilot.el, els.deckSel, stepper.toggle, els.modeSel, rig.button, U.rulesButton(openRules), U.helpButton('Baccarat — Rules & Payouts', RULES_HTML));
    root.appendChild(h('div', { class: 'game' }, h('div', { class: 'game-main' }, head, els.felt, els.roads, controls), odds.el));
    document.addEventListener('keydown', (e) => {
      if (!U.hotkey(e, 'baccarat')) return;
      if ((e.key === ' ' || e.key === 'Enter') && (phase === 'bet' || phase === 'done')) { e.preventDefault(); deal(); }
    });
    GS.el.on(kind => { if (kind === 'decks' && (phase === 'bet' || phase === 'done') && GS.el.decks.get(R.deckId) !== deck) { newShoe(); refresh(); } });
    syncLabels();
    refresh();
  }
  function saveRules() { GS.util.store(RKEY, R); }
  function syncLabels() {
    const P = PAYX, PL = x => U.payLabel(x, ' : ');
    spots.banker.setSub(bankerLabel(RX()));
    spots.tie.setSub(PL(P.tie.tie));
    spots.pPair.setSub(PL(P.pair.pair)); spots.bPair.setSub(PL(P.pair.pair));
    spots.either.setSub(PL(P.either.either));
    spots.perfect.setSub(P.perfect.one + ' : 1 · both ' + P.perfect.both + ' : 1');
    spots.dragonP.setSub('up to ' + Math.max(P.dragon.m9, P.dragon.m8) + ' : 1'); spots.dragonB.setSub('up to ' + Math.max(P.dragon.m9, P.dragon.m8) + ' : 1');
    spots.dragon7.setSub(PL(P.ez.dragon7)); spots.panda8.setSub(PL(P.ez.panda8));
    spots.big.setSub('5–6 cards · ' + PL(P.bs.big)); spots.small.setSub('4 cards · ' + PL(P.bs.small));
    spots.lucky6.setSub('2 cards ' + P.l6.two + ' · 3 cards ' + P.l6.three);
    spots.smallTiger.setSub(PL(P.tiger.small)); spots.bigTiger.setSub(PL(P.tiger.big)); spots.tigerTie.setSub('tie on 6 · ' + PL(P.tiger.tie));
    spots.tigerPair.setSub(P.tpair.single + ' · ' + P.tpair.double + ' · ' + P.tpair.twin);
    SPOT_DEFS.forEach(d => { spots[d.id].el.hidden = !offered(d.id); });
    const topRow = els.felt.querySelector('.bac-spots-top'), nTop = TOP_IDS.filter(offered).length;
    if (topRow) { topRow.classList.toggle('many', nTop > 6); topRow.dataset.n = nTop; }
    els.sub.textContent = (deck.standard ? 'Punto Banco' : deck.name) + ' · ' + R.decks + ' deck' + (R.decks > 1 ? 's' : '') + (R.shuffle === 'every' ? ' · shuffled every hand' : '');
    els.modeSel.value = R.mode;
    // printed pay tables
    clear(els.plLeft); clear(els.plRight);
    els.plLeft.appendChild(U.placard('Baccarat', [['Player', '1 to 1'], ['Banker', R.mode === 'comm5' ? U.payLabel(P.banker.win) : R.mode === 'nocomm' ? '1 to 1' : '1 to 1'], R.mode === 'nocomm' ? ['Banker wins with 6', U.payLabel(P.banker.six)] : R.mode === 'ez' ? ['Banker 3-card 7', 'push'] : null, ['Tie', U.payLabel(P.tie.tie)]].filter(Boolean),
      { sub: R.mode === 'comm5' ? Math.round((1 - P.banker.win) * 1000) / 10 + '% commission on Banker' : MODES[R.mode].short }));
    if (offered('dragonP')) els.plLeft.appendChild(U.placard('Dragon Bonus', [['Natural win', U.payLabel(P.dragon.nat)], ['Natural tie', 'push']].concat([9, 8, 7, 6, 5, 4].filter(m => P.dragon['m' + m] > 0).map(m => ['Win by ' + m, U.payLabel(P.dragon['m' + m])]))));
    if (offered('big')) els.plRight.appendChild(U.placard('Big / Small', [['Big (5 or 6 cards)', U.payLabel(P.bs.big)], ['Small (4 cards)', U.payLabel(P.bs.small)]]));
    if (offered('lucky6')) els.plRight.appendChild(U.placard('Lucky 6', [['Banker wins, 2-card 6', U.payLabel(P.l6.two)], ['Banker wins, 3-card 6', U.payLabel(P.l6.three)]]));
    const auto = autoOn ? 'scaled to ' + deck.name : '';
    const tg = (offered('smallTiger') ? [['Small Tiger · B 2-card 6', U.payLabel(P.tiger.small)], ['Big Tiger · B 3-card 6', U.payLabel(P.tiger.big)], ['Tiger Tie · tie on 6', U.payLabel(P.tiger.tie)]] : [])
      .concat(offered('tigerPair') ? [['Tiger Pair · one pair', U.payLabel(P.tpair.single)], ['· both hands paired', U.payLabel(P.tpair.double)], ['· twin pairs', U.payLabel(P.tpair.twin)]] : []);
    if (tg.length) els.plRight.appendChild(U.placard('Tiger bets', tg, auto ? { sub: auto } : undefined));
    if (R.mode === 'ez') els.plRight.appendChild(U.placard('EZ Bonus', [['Dragon 7 (Banker 3-card 7)', U.payLabel(P.ez.dragon7)], ['Panda 8 (Player 3-card 8)', U.payLabel(P.ez.panda8)]]));
    if (offered('pPair') || offered('either') || offered('perfect')) els.plRight.appendChild(U.placard('Pairs', [offered('pPair') ? ['Player / Banker Pair', U.payLabel(P.pair.pair)] : null, offered('either') ? ['Either Pair', U.payLabel(P.either.either)] : null,
      offered('perfect') ? ['Perfect Pair', U.payLabel(P.perfect.one)] : null, offered('perfect') ? ['Both perfect', U.payLabel(P.perfect.both)] : null].filter(Boolean)));
  }
  // Probabilities of a full shoe of the deck chosen in the rules form (cached)
  const formCache = {};
  function formOdds(vals) {
    const key = vals.deckId + '|' + vals.decks;
    if (formCache[key]) return formCache[key];
    const d = GS.el.decks.get(vals.deckId), cnt = new Int16Array(C.NID);
    for (let i = 0; i < C.NID; i++) cnt[i] = d.counts[i] * vals.decks;
    return (formCache[key] = { d, r: outcomeProbs(valCounts(cnt)), pr: pairOdds(cnt) });
  }
  const REF = () => formOdds({ deckId: 'std52', decks: 8 });
  function openRules() {
    if (!(phase === 'bet' || phase === 'done')) { U.toast('Wait for the hand to finish', 'warn'); return; }
    // EV of one bet for the form's deck and pays
    const evFor = (id, part) => (pay, vals) => { const o = formOdds(vals); const P = Object.assign({}, R.pay, { [part]: pay }); return betEVs(o.r, o.pr, { mode: vals.mode, pay: P })[id]; };
    // single-outcome probabilities, used by "Calculated from the deck's odds"
    const probs = probsOf, separate = SEPARATE;
    const calcFor = part => vals => {
      const ref = REF(), now = formOdds(vals), keys = Object.keys(PRESETS[part][0].pays), base = PRESETS[part][0].pays;
      const rp = probs(ref, part), np = probs(now, part);
      if (!separate[part]) return GS.util.scalePays({ keys, refPays: base, refP: rp, newP: np }).pays;
      const out = {};
      keys.forEach(k => { out[k] = GS.util.scalePays({ keys: [k], refPays: base, refP: { [k]: rp[k] }, newP: { [k]: np[k] } }).pays[k]; });
      return out;
    };
    const pf = (part, label, rows, id, extra) => Object.assign({ key: 'pay_' + part, type: 'paytable', label, rows, presets: PRESETS[part], ev: id ? evFor(id, part) : undefined, calc: probs(REF(), part) ? calcFor(part) : undefined }, extra || {});
    const pctNote = (fn) => (pay, vals) => fn(formOdds(vals), pay, vals);
    const fields = [
      { type: 'section', label: 'Cards & shuffling' },
      { key: 'deckId', label: 'Deck', type: 'select', options: GS.el.options('decks'), hint: 'Build custom decks in the Workshop' },
      { key: 'decks', label: 'Number of decks', type: 'select', options: [1, 2, 4, 6, 8].map(d => ({ value: d, label: d + (d > 1 ? ' decks' : ' deck') })) },
      { key: 'shuffle', label: 'Shuffle', type: 'select', options: [{ value: 'shoe', label: 'At the cut card' }, { value: 'every', label: 'Every hand (continuous shuffler)' }] },
      { key: 'pen', label: 'Cut card at', type: 'range', min: 0.5, max: 0.95, step: 0.05, fmt: v => Math.round(v * 100) + '% of the shoe' },
      { type: 'section', label: 'Main bets' },
      { key: 'mode', label: 'Banker bet', type: 'select', options: ['comm5', 'nocomm', 'ez'].map(k => ({ value: k, label: MODES[k].label })) },
      pf('banker', 'Banker pays', [{ k: 'win', label: 'Banker win (commission games)' }, { k: 'six', label: 'Banker wins with 6 (no-commission)' }], 'banker',
        { note: pctNote((o, pay, vals) => 'P(Banker) ' + fmtPct(o.r.banker, 3) + ' · P(Player) ' + fmtPct(o.r.player, 3) + ' · P(Banker wins with 6) ' + fmtPct(o.r.b6, 3) + ' — the edge shown is for the Banker bet in the mode selected above. Player always pays 1 to 1: ' + U.edgeText(o.r.player - o.r.banker)) }),
      pf('tie', 'Tie', [{ k: 'tie', label: 'Tie' }], 'tie', { note: pctNote(o => 'P(tie) = ' + fmtPct(o.r.tie, 3)) }),
      { type: 'section', label: 'Side bets' },
      { key: 'sides', type: 'checks', label: 'Side bets on the table', hint: 'Dragon 7 and Panda 8 appear automatically in EZ Baccarat',
        items: [{ k: 'pairs', label: 'Player / Banker Pair' }, { k: 'either', label: 'Either Pair' }, { k: 'perfect', label: 'Perfect Pair' }, { k: 'dragon', label: 'Dragon Bonus' }, { k: 'bigsmall', label: 'Big / Small' }, { k: 'lucky6', label: 'Lucky 6' }, { k: 'tiger', label: 'Small / Big Tiger · Tiger Tie' }, { k: 'tpair', label: 'Tiger Pair' }] },
      { key: 'autoPay', label: 'Scale pay tables to a custom deck automatically', type: 'check', hint: 'Every side bet and the Tie keep the house edge they have with the same number of standard decks' },
      pf('tiger', 'Tiger bets — Banker wins with 6, or a tie on 6', [{ k: 'small', label: 'Small Tiger (Banker two-card 6)' }, { k: 'big', label: 'Big Tiger (Banker three-card 6)' }, { k: 'tie', label: 'Tiger Tie (tie on 6)' }], null,
        { note: pctNote((o, pay) => 'Small Tiger: P ' + fmtPct(o.r.b6two, 3) + ' → ' + U.edgeText(pay.small * o.r.b6two - (1 - o.r.b6two)) + ' · Big Tiger: P ' + fmtPct(o.r.b6three, 3) + ' → ' + U.edgeText(pay.big * o.r.b6three - (1 - o.r.b6three)) + ' · Tiger Tie: P ' + fmtPct(o.r.tieBy[6], 3) + ' → ' + U.edgeText(pay.tie * o.r.tieBy[6] - (1 - o.r.tieBy[6]))) }),
      pf('tpair', 'Tiger Pair — first two cards of the Player and/or Banker hand', [{ k: 'single', label: 'One hand paired' }, { k: 'double', label: 'Both hands paired' }, { k: 'twin', label: 'Twin pairs (both the same rank)' }], 'tigerPair',
        { note: pctNote(o => { const t = tigerPairP(o.pr); return 'P(one pair) ' + fmtPct(t.single, 3) + ' · P(two pairs) ' + fmtPct(t.double, 4) + ' · P(twin pairs) ' + fmtPct(t.twin, 5); }) }),
      pf('bs', 'Big / Small — total number of cards dealt', [{ k: 'big', label: 'Big (5 or 6 cards)' }, { k: 'small', label: 'Small (4 cards)' }], null,
        { note: pctNote((o, pay) => { const pS = o.r.cards4; return 'P(4 cards) = ' + fmtPct(pS, 3) + ' · Big: ' + U.edgeText(pay.big * (1 - pS) - pS) + ' · Small: ' + U.edgeText(pay.small * pS - (1 - pS)); }) }),
      pf('l6', 'Lucky 6 — Banker wins with 6', [{ k: 'two', label: 'With two cards' }, { k: 'three', label: 'With three cards' }], 'lucky6',
        { note: pctNote(o => 'P(two-card 6 win) ' + fmtPct(o.r.b6two, 3) + ' · P(three-card 6 win) ' + fmtPct(o.r.b6three, 3)) }),
      pf('pair', 'Player Pair / Banker Pair', [{ k: 'pair', label: 'First two cards a pair' }], 'pPair', { note: pctNote(o => 'P(pair) = ' + fmtPct(o.pr.pPair, 3)) }),
      pf('either', 'Either Pair', [{ k: 'either', label: 'Either hand a pair' }], 'either', { note: pctNote(o => 'P(either) = ' + fmtPct(o.pr.pEither, 3)) }),
      pf('perfect', 'Perfect Pair (same rank and suit)', [{ k: 'one', label: 'One perfect pair' }, { k: 'both', label: 'Both hands' }], 'perfect',
        { note: pctNote(o => 'P(one) ' + fmtPct(o.pr.pPerfAny - o.pr.bothP, 4) + ' · P(both) ' + fmtPct(o.pr.bothP, 5)) }),
      pf('dragon', 'Dragon Bonus (Player and Banker)', [{ k: 'nat', label: 'Natural win' }, { k: 'm9', label: 'Win by 9' }, { k: 'm8', label: 'Win by 8' }, { k: 'm7', label: 'Win by 7' }, { k: 'm6', label: 'Win by 6' }, { k: 'm5', label: 'Win by 5' }, { k: 'm4', label: 'Win by 4' }], null,
        { note: pctNote((o, pay) => { const dP = dragonEV(o.r.pNat, o.r.natTie, o.r.pBy, pay), dB = dragonEV(o.r.bNat, o.r.natTie, o.r.bBy, pay); return 'Dragon Player: ' + U.edgeText(dP.ev) + ' · Dragon Banker: ' + U.edgeText(dB.ev) + ' · natural tie pushes, other non-paying results lose'; }) }),
      pf('ez', 'EZ Baccarat bonus bets', [{ k: 'dragon7', label: 'Dragon 7 (Banker 3-card 7)' }, { k: 'panda8', label: 'Panda 8 (Player 3-card 8)' }], null,
        { note: pctNote((o, pay) => 'Dragon 7: P ' + fmtPct(o.r.b7three, 3) + ' → ' + U.edgeText(pay.dragon7 * o.r.b7three - (1 - o.r.b7three)) + ' · Panda 8: P ' + fmtPct(o.r.p8three, 3) + ' → ' + U.edgeText(pay.panda8 * o.r.p8three - (1 - o.r.p8three))) }),
      { type: 'note', label: 'Every probability and edge is computed exactly for the deck and number of decks chosen above. <b>⚙ Calculated from the deck’s odds</b> rescales the standard table to your deck while keeping the standard 8-deck house edge.' }
    ];
    const values = Object.assign({}, R);
    Object.keys(R.pay).forEach(k => { values['pay_' + k] = R.pay[k]; });
    U.rulesModal('Baccarat table rules', fields, values, v => {
      const reshoe = v.deckId !== R.deckId || v.decks !== R.decks || v.shuffle !== R.shuffle || v.pen !== R.pen;
      const pay = {};
      Object.keys(R.pay).forEach(k => { pay[k] = v['pay_' + k] || R.pay[k]; delete v['pay_' + k]; });
      v.autoPay = !!v.autoPay;
      Object.assign(R, v, { pay });
      SPOT_DEFS.forEach(d => { if (!offered(d.id)) { if (spots[d.id].amount) { GS.wallet.credit(spots[d.id].amount); spots[d.id].set(0); } if (group.last) delete group.last[d.id]; } });
      saveRules();
      if (reshoe) { newShoe(); clearTable(); } else computeFresh();
      syncLabels(); refresh();
      U.toast(reshoe ? 'New shoe with updated rules' : 'Rules updated', 'ok');
    }, { xwide: true, extra: h('button', { class: 'btn ctl', onclick: () => { Object.assign(R, JSON.parse(JSON.stringify(DEFAULT_R))); saveRules(); document.querySelector('.modal-overlay').remove(); openRules(); } }, 'Reset to defaults') });
  }
  function useElement(kind, id) {
    if (kind !== 'decks') return;
    R.deckId = id; saveRules();
    if (els.deckSel) els.deckSel.sync();
    if (shoe && (phase === 'bet' || phase === 'done')) { newShoe(); clearTable(); syncLabels(); refresh(); }
  }

  function renderShoe() {
    const rem = shoe.remaining, tot = shoe.cards.length;
    els.shoe.innerHTML = '<div class="shoe-box"><div class="shoe-fill" style="height:' + (rem / tot * 100) + '%"></div>' + (R.shuffle === 'every' ? '' : '<div class="shoe-cut" style="bottom:' + ((1 - shoe.penetration) * 100) + '%"></div>') + '</div>' +
      '<div class="shoe-txt"><b>' + rem + '</b> cards<br>hand #' + (results.length + 1) + '</div>';
  }

  function clearTable() {
    clear(els.pCards); clear(els.bCards);
    els.pTot.textContent = ''; els.bTot.textContent = '';
    els.pTot.className = 'bac-total p'; els.bTot.className = 'bac-total b';
    P = []; B = [];
    if (phase === 'done') phase = 'bet';
  }

  const tot = arr => arr.reduce((a, c) => a + C.bacVal(c), 0) % 10;

  async function dealCard(toP, caption) {
    const k = (toP ? 'p' : 'b') + ((toP ? P : B).length + 1);
    const c = GS.rig.drawFrom(shoe, rig.card(k), (toP ? 'Player' : 'Banker') + ' card ' + k.slice(1));
    (toP ? P : B).push(c);
    const third = (toP ? P : B).length === 3;
    const el = C.renderCard(c, {});
    if (third) el.classList.add('third');
    (toP ? els.pCards : els.bCards).appendChild(el);
    GS.sound.play('card');
    renderTotals(); renderShoe();
    const live = renderLive();
    const odd = live ? ' <span class="step-odds">Now: Player <b>' + fmtPct(live.player, 1) + '</b> · Tie <b>' + fmtPct(live.tie, 1) + '</b> · Banker <b>' + fmtPct(live.banker, 1) + '</b></span>' : '';
    await stepper.step((typeof caption === 'function' ? caption(c) : caption) + odd, third ? 650 : 420);
  }
  function renderTotals() {
    els.pTot.textContent = P.length ? tot(P) : '';
    els.bTot.textContent = B.length ? tot(B) : '';
  }

  async function deal() {
    if (phase !== 'bet' && phase !== 'done') return;
    if (phase === 'done') clearTable();
    if (group.total() <= 0) { if (!(group.last && group.rebet())) { U.toast('Place a bet first', 'warn'); return; } }
    if (R.shuffle === 'every') { const res = results; newShoe(); results = res; }
    else if (shoe.needsShuffle) { newShoe(); U.toast('New shoe shuffled', 'ok'); }
    group.remember();
    stepper.begin();
    roundWager = group.total(); roundReturn = 0;
    roundTheo = group.list().reduce((a, s) => a + s.amount * Math.max(0, -(fresh.ev[s.id] || 0)), 0);
    rig.begin();
    phase = 'dealing'; refresh();
    els.msg.textContent = 'No more bets';
    const cv = c => C.strHtml(c) + ' (counts ' + C.bacVal(c) + ')';
    await dealCard(true, c => 'Player’s first card: <b>' + cv(c) + '</b>');
    await dealCard(false, c => 'Banker’s first card: <b>' + cv(c) + '</b>');
    await dealCard(true, c => 'Player’s second card: <b>' + cv(c) + '</b> → Player ' + tot(P));
    await dealCard(false, c => 'Banker’s second card: <b>' + cv(c) + '</b> → Banker ' + tot(B));
    const pt = tot(P), bt = tot(B);
    const natural = pt >= 8 || bt >= 8;
    if (natural) { els.msg.textContent = 'Natural ' + Math.max(pt, bt) + '!'; await stepper.step('<b>Natural ' + Math.max(pt, bt) + '</b> — an 8 or 9 on two cards: both hands stand, no more cards.', 500); }
    else {
      let p3 = -1;
      if (pt <= 5) { els.msg.textContent = 'Player draws'; await dealCard(true, c => 'Player has ' + pt + ' (0–5 draws): third card <b>' + cv(c) + '</b> → Player ' + tot(P)); p3 = C.bacVal(P[2]); }
      else { els.msg.textContent = 'Player stands on ' + pt; await stepper.step('Player stands on ' + pt + ' (6–7 stand).', 350); }
      if (bankerDraws(bt, p3)) { els.msg.textContent = 'Banker draws'; await dealCard(false, c => bankerRuleText(bt, p3) + ': <b>' + cv(c) + '</b> → Banker ' + tot(B)); }
      else await stepper.step(bankerRuleText(bt, p3) + '.', 350);
    }
    resolve(natural);
  }

  function resolve(natural) {
    const pt = tot(P), bt = tot(B);
    const w = pt > bt ? 'P' : bt > pt ? 'B' : 'T';
    const pPair = (P[0] >> 3) === (P[1] >> 3), bPair = (B[0] >> 3) === (B[1] >> 3);
    const pPerf = P[0] === P[1], bPerf = B[0] === B[1];
    const margin = Math.abs(pt - bt);
    const b7 = w === 'B' && B.length === 3 && bt === 7, p8 = w === 'P' && P.length === 3 && pt === 8;
    const pays = {}, PY = PAYX;
    const nCards = P.length + B.length;
    pays.player = w === 'P' ? 2 : w === 'T' ? 1 : 0;
    pays.banker = w === 'B' ? (R.mode === 'comm5' || R.mode === 'comm4' ? 1 + PY.banker.win : R.mode === 'nocomm' ? (bt === 6 ? 1 + PY.banker.six : 2) : (b7 ? 1 : 2)) : w === 'T' ? 1 : 0;
    pays.tie = w === 'T' ? PY.tie.tie + 1 : 0;
    pays.pPair = pPair ? PY.pair.pair + 1 : 0;
    pays.bPair = bPair ? PY.pair.pair + 1 : 0;
    pays.either = pPair || bPair ? PY.either.either + 1 : 0;
    pays.perfect = pPerf && bPerf ? PY.perfect.both + 1 : pPerf || bPerf ? PY.perfect.one + 1 : 0;
    pays.dragon7 = b7 ? PY.ez.dragon7 + 1 : 0;
    pays.panda8 = p8 ? PY.ez.panda8 + 1 : 0;
    pays.big = nCards >= 5 ? 1 + PY.bs.big : 0;
    pays.small = nCards === 4 ? 1 + PY.bs.small : 0;
    pays.lucky6 = w === 'B' && bt === 6 ? 1 + (B.length === 3 ? PY.l6.three : PY.l6.two) : 0;
    pays.smallTiger = w === 'B' && bt === 6 && B.length === 2 ? 1 + PY.tiger.small : 0;
    pays.bigTiger = w === 'B' && bt === 6 && B.length === 3 ? 1 + PY.tiger.big : 0;
    pays.tigerTie = w === 'T' && pt === 6 ? 1 + PY.tiger.tie : 0;
    pays.tigerPair = pPair && bPair ? 1 + ((P[0] >> 3) === (B[0] >> 3) ? PY.tpair.twin : PY.tpair.double) : pPair || bPair ? 1 + PY.tpair.single : 0;
    const dragon = (side) => {
      const win = (side === 'P' && w === 'P') || (side === 'B' && w === 'B');
      if (natural && w === 'T') return 1;
      if (!win) return 0;
      if (natural) return 1 + PY.dragon.nat;
      const m = PY.dragon['m' + margin];
      return m > 0 ? 1 + m : 0;
    };
    pays.dragonP = dragon('P'); pays.dragonB = dragon('B');
    let net = 0;
    group.list().forEach(s => {
      if (!s.amount) return;
      const ret = round2(s.amount * pays[s.id]);
      if (ret) GS.wallet.credit(ret);
      roundReturn += ret; net += ret - s.amount;
      s.showResult(ret, s.amount);
    });
    if (w === 'P') els.pTot.classList.add('win');
    else if (w === 'B') els.bTot.classList.add('win');
    else { els.pTot.classList.add('win'); els.bTot.classList.add('win'); }
    results.push({ w, pt, bt, pPair, bPair, natural });
    const winTxt = w === 'P' ? 'Player wins ' + pt + ' – ' + bt : w === 'B' ? 'Banker wins ' + bt + ' – ' + pt : 'Tie ' + pt + ' – ' + bt;
    els.msg.textContent = winTxt + ' · ' + (nCards === 4 ? 'Small (4 cards)' : 'Big (' + nCards + ' cards)') + (b7 ? ' · Banker three-card 7' : '') + (p8 ? ' · Player three-card 8' : '') + (pPair ? ' · Player pair' : '') + (bPair ? ' · Banker pair' : '');
    const type = roundWager ? (net > 0 ? 'win' : net < 0 ? 'lose' : 'push') : 'push';
    if (roundWager) U.banner(els.felt, (net > 0 ? 'You win ' + fmtMoney(net) : net < 0 ? 'You lose ' + fmtMoney(-net) : 'Push') + '<small>' + winTxt + '</small>', type);
    GS.sound.play(net > 0 ? 'win' : net < 0 ? 'lose' : 'push');
    GS.wallet.recordRound('baccarat', { wager: roundWager, returned: roundReturn, theo: roundTheo, desc: 'P ' + P.map(C.str).join(' ') + ' (' + pt + ') vs B ' + B.map(C.str).join(' ') + ' (' + bt + ')' });
    phase = 'done';
    stepper.bar.hidden = true;
    group.reset();
    refresh();
  }

  function refresh() {
    els.deal.disabled = !(phase === 'bet' || phase === 'done');
    els.deal.firstChild.textContent = (phase === 'done' && group.total() <= 0 && group.last) ? 'Rebet & Deal ' : 'Deal ';
    renderShoe(); renderRoads(); renderLive(); renderOdds();
  }

  // ---------- Set cards (🎛) ----------
  // The set cards still to be dealt, taken out of the unseen shoe (by card id). A set card that is no longer in the
  // shoe is dealt at random, so it is left random here too.
  const SET_ORDER = ['p1', 'b1', 'p2', 'b2', 'p3', 'b3'];
  function pendingSet(cnt) {
    const sl = rig ? rig.slots() : {}, fx = {};
    SET_ORDER.forEach(k => {
      const n = +k.slice(1), dealt = (k[0] === 'p' ? P : B).length;
      const c = sl[k];
      if (c === undefined || n <= dealt || !(cnt[c] > 0)) return;
      cnt[c]--; fx[k] = c;
    });
    const vals = side => [1, 2, 3].map(i => fx[side + i] === undefined ? undefined : C.bacVal(fx[side + i]));
    return { fx, n: Object.keys(fx).length, vfix: { P: vals('p'), B: vals('b') } };
  }
  // Odds of the next hand with the set cards (null when none is set); cached per setup and shoe position
  let setCache = null;
  function setShoeOdds() {
    if (!rig || !rig.armed()) return null;
    const sig = rig.signature() + '|' + shoe.pos + '|' + shoe.shuffles;
    if (setCache && setCache.sig === sig) return setCache.v;
    const cnt = Int16Array.from(shoe.unseenCounts());
    const ps = pendingSet(cnt);
    let v = null;
    if (ps.n) {
      const f = ps.fx, id = k => (f[k] === undefined ? -1 : f[k]);
      const r = enumerate(valCounts(cnt), [], [], ps.vfix);
      const pr = ['p1', 'b1', 'p2', 'b2'].some(k => f[k] !== undefined) ? pairOddsFixed(cnt, [id('p1'), id('b1'), id('p2'), id('b2')]) : pairOdds(cnt);
      v = { r, pr, fx: f, N: shoe.remaining };
    }
    setCache = { sig, v };
    return v;
  }
  function setCardsText(fx) {
    const side = (s, name) => { const ks = [1, 2, 3].filter(i => fx[s + i] !== undefined); return ks.length ? name + ' ' + ks.map(i => (i === 3 ? '3rd ' : '') + C.strHtml(fx[s + i])).join(' ') : ''; };
    return [side('p', 'Player'), side('b', 'Banker')].filter(Boolean).join(' · ');
  }

  // Live hand odds bar on the felt
  let lastLive = null;
  function renderLive() {
    if (!(phase === 'dealing') || P.length + B.length === 0) { els.live.innerHTML = '<div class="bac-vs">VS</div>'; lastLive = null; return null; }
    const cntId = Int16Array.from(shoe.unseenCounts());
    const ps = pendingSet(cntId);   // set cards still to come are certain when the tableau calls for them
    const r = enumerate(valCounts(cntId), P.map(C.bacVal), B.map(C.bacVal), ps.n ? ps.vfix : null);
    r.setTxt = ps.n ? setCardsText(ps.fx) : '';
    clear(els.live);
    els.live.appendChild(h('div', { class: 'bac-live-t' }, 'This hand — live'));
    els.live.appendChild(U.stackBar([
      { p: r.player, color: 'var(--blue)', label: 'Player', short: 'P' },
      { p: r.tie, color: 'var(--green)', label: 'Tie', short: 'T' },
      { p: r.banker, color: 'var(--red)', label: 'Banker', short: 'B' }]));
    lastLive = r;
    renderOddsLive(r);
    return r;
  }

  // ---------- Roads ----------
  function renderRoads() {
    clear(els.roads);
    const bead = h('div', { class: 'road bead' });
    const start = Math.max(0, results.length - 6 * 14);
    results.slice(start).forEach((r, i) => {
      const cell = h('div', { class: 'bead-c ' + r.w, title: (r.w === 'P' ? 'Player' : r.w === 'B' ? 'Banker' : 'Tie') + ' ' + r.pt + '–' + r.bt },
        r.w === 'B' ? r.bt : r.pt, r.pPair ? h('i', { class: 'dot pp' }) : null, r.bPair ? h('i', { class: 'dot bp' }) : null);
      cell.style.gridRow = (i % 6) + 1; cell.style.gridColumn = Math.floor(i / 6) + 1;
      bead.appendChild(cell);
    });
    const big = h('div', { class: 'road big' });
    const occ = new Set();
    let startCol = -1, curCol = 0, row = 0, lastW = null, lastEl = null;
    results.forEach(r => {
      if (r.w === 'T') {
        if (lastEl) { lastEl.dataset.ties = (+lastEl.dataset.ties || 0) + 1; lastEl.classList.add('tied'); }
        return;
      }
      if (r.w !== lastW) {
        startCol++;
        while (occ.has(startCol + ',0')) startCol++;
        curCol = startCol; row = 0; lastW = r.w;
      } else if (row + 1 < 6 && !occ.has(curCol + ',' + (row + 1))) row++;
      else curCol++;
      occ.add(curCol + ',' + row);
      const el = h('div', { class: 'big-c ' + r.w + (r.natural ? ' nat' : '') });
      el.style.gridColumn = curCol + 1; el.style.gridRow = row + 1;
      lastEl = el;
      big.appendChild(el);
    });
    const cnt = { P: 0, B: 0, T: 0, pp: 0, bp: 0 };
    results.forEach(r => { cnt[r.w]++; if (r.pPair) cnt.pp++; if (r.bPair) cnt.bp++; });
    els.roads.appendChild(h('div', { class: 'road-wrap' }, h('div', { class: 'road-t' }, 'Bead Plate'), bead));
    els.roads.appendChild(h('div', { class: 'road-wrap grow' }, h('div', { class: 'road-t' }, 'Big Road'), big));
    els.roads.appendChild(h('div', { class: 'road-sum' },
      h('span', { class: 'rs B' }, 'B ' + cnt.B), h('span', { class: 'rs P' }, 'P ' + cnt.P), h('span', { class: 'rs T' }, 'T ' + cnt.T),
      h('span', { class: 'rs' }, 'PP ' + cnt.pp), h('span', { class: 'rs' }, 'BP ' + cnt.bp)));
    requestAnimationFrame(() => { big.scrollLeft = big.scrollWidth; bead.scrollLeft = bead.scrollWidth; });
  }

  // ---------- Odds panel ----------
  let liveSection = null;
  function renderOddsLive(r) {
    if (!liveSection) return;
    clear(liveSection.body);
    liveSection.body.appendChild(U.stackBar([
      { p: r.player, color: 'var(--blue)', label: 'Player', short: 'P' },
      { p: r.tie, color: 'var(--green)', label: 'Tie', short: 'T' },
      { p: r.banker, color: 'var(--red)', label: 'Banker', short: 'B' }]));
    liveSection.body.appendChild(U.statGrid([
      { label: 'Player', value: fmtPct(r.player, 2), cls: 'blue' },
      { label: 'Tie', value: fmtPct(r.tie, 2), cls: 'pos' },
      { label: 'Banker', value: fmtPct(r.banker, 2), cls: 'neg' }]));
    // what each bet on the table is worth right now
    const bets = group.list().filter(s => s.amount > 0 && (s.id === 'player' || s.id === 'banker' || s.id === 'tie'));
    if (bets.length) {
      const ev = betEVs(r, { evPair: 0, evEither: 0, evPerfect: 0 }, RX());
      liveSection.body.appendChild(U.table(['Your bet', 'Amount', 'EV now'], bets.map(s => [NAME[s.id], fmtMoney(s.amount), '<span class="' + U.evClass(ev[s.id]) + '">' + fmtMoney(ev[s.id] * s.amount, { sign: true }) + '</span>'])));
    }
    const pv = P.map(C.bacVal), bv = B.map(C.bacVal);
    if (r.setTxt) liveSection.body.appendChild(U.note('<b class="gold">🎛 Set cards still to come:</b> ' + r.setTxt + ' — dealt for certain if the tableau calls for them, and included above.'));
    liveSection.body.appendChild(U.formula('How this is computed', [
      'Known: Player ' + (pv.length ? pv.join('+') : '—') + ', Banker ' + (bv.length ? bv.join('+') : '—') + (r.setTxt ? ' · set: ' + r.setTxt : ''),
      'Enumerate every remaining card sequence (third-card rules applied), weighting each by Π n<sub>v</sub>/N without replacement.',
      'P(third card for player) = ' + fmtPct(r.pDraw, 1) + ' · P(third card for banker) = ' + fmtPct(r.bDraw, 1)]));
  }

  function renderOdds() {
    if (!odds) return;
    const nodes = [];
    const so = shoeOdds();
    // with cards set for the next hand (🎛 Set cards) the next-hand odds are conditioned on them
    const sx = phase !== 'dealing' ? setShoeOdds() : null;
    const { r, pr } = sx || so;
    const ev = betEVs(r, pr, RX());
    if (phase === 'dealing') {
      liveSection = U.section('This hand — live', { badge: 'exact' });
      nodes.push(liveSection.el);
    } else liveSection = null;
    const mains = [['Banker', ev.banker, 'banker'], ['Player', ev.player, 'player'], ['Tie', ev.tie, 'tie']];
    const sides = ['pPair', 'bPair', 'either', 'perfect', 'dragonP', 'dragonB', 'big', 'small', 'lucky6', 'smallTiger', 'bigTiger', 'tigerTie', 'tigerPair', 'dragon7', 'panda8'].filter(offered).map(k => [NAME[k], ev[k]]);
    const all = mains.concat(sides).sort((a, b) => b[1] - a[1]);
    const best = all[0];
    nodes.push(U.recommend(best[0], sx
      ? '<b class="gold">🎛 Set cards:</b> ' + setCardsText(sx.fx) + '. With them, ' + best[0] + ' is the best bet on the next hand: EV ' + U.evSpan(best[1]) + ' per unit.'
      : best[1] > 0
      ? '<b class="pos">Positive expectation!</b> This shoe’s remaining cards give ' + best[0] + ' an EV of ' + U.evSpan(best[1]) + ' per unit.'
      : 'Lowest house edge with this shoe: ' + fmtPct(-best[1], 3) + '. Every baccarat bet is −EV off the top; the shoe composition shifts them slightly.', best[1] > 0 ? '' : 'alt'));
    const s = U.section(sx ? 'Next hand — with the set cards' : 'Next hand — from the live shoe', { badge: sx ? 'set cards · ' + so.N + ' cards' : so.N + ' cards', key: 'next hand from the live shoe' });
    if (sx) s.body.appendChild(U.note('<b class="gold">🎛 Set cards:</b> ' + setCardsText(sx.fx) + '. They are dealt for certain (a third card only if the tableau draws it); every other card comes from the ' + so.N + ' left in the shoe. Every figure in this section and in Side bets follows them.'));
    s.body.appendChild(U.stackBar([
      { p: r.player, color: 'var(--blue)', label: 'Player', short: 'P' },
      { p: r.tie, color: 'var(--green)', label: 'Tie', short: 'T' },
      { p: r.banker, color: 'var(--red)', label: 'Banker', short: 'B' }]));
    const dlt = (x, y) => '<span class="muted-s">' + (x - y >= 0 ? '+' : '−') + Math.abs((x - y) * 100).toFixed(3) + '</span>';
    s.body.appendChild(U.table(['Bet', 'P(win)', 'EV / unit', 'Δ vs fresh'], [
      { cls: best[0] === 'Banker' ? 'best' : '', cells: ['Banker', fmtPct(r.banker, 3), U.evSpan(ev.banker), dlt(ev.banker, fresh.ev.banker)] },
      { cls: best[0] === 'Player' ? 'best' : '', cells: ['Player', fmtPct(r.player, 3), U.evSpan(ev.player), dlt(ev.player, fresh.ev.player)] },
      { cls: best[0] === 'Tie' ? 'best' : '', cells: ['Tie ' + U.payLabel(PAYX.tie.tie, ':'), fmtPct(r.tie, 3), U.evSpan(ev.tie), dlt(ev.tie, fresh.ev.tie)] }]));
    const bankerF = R.mode === 'comm5' || R.mode === 'comm4' ? PAYX.banker.win + '·P<sub>B</sub> − P<sub>P</sub>' : R.mode === 'nocomm' ? '1·(P<sub>B</sub> − P<sub>B6</sub>) + ' + R.pay.banker.six + '·P<sub>B6</sub> − P<sub>P</sub>' : '1·(P<sub>B</sub> − P<sub>B,3-card 7</sub>) − P<sub>P</sub>';
    s.body.appendChild(U.formula('Banker / Player / Tie', [
      'Every deal sequence P1,B1,P2,B2[,P3][,B3] is enumerated from the actual remaining shoe (by card value 0–9)' + (sx ? ', with the set cards fixed in their positions' : '') + ':',
      'P(seq) = Π<sub>i</sub> (n<sub>v<sub>i</sub></sub> − used) / (N − i)   <span class="c">' + so.N + ' cards left</span>',
      'EV(Banker) = ' + bankerF + ' = <span class="r">' + fmtEV(ev.banker, 5) + '</span>',
      'EV(Player) = P<sub>P</sub> − P<sub>B</sub> = ' + r.player.toFixed(5) + ' − ' + r.banker.toFixed(5) + ' = <span class="r">' + fmtEV(ev.player, 5) + '</span>',
      'EV(Tie) = ' + PAYX.tie.tie + '·P<sub>T</sub> − (1 − P<sub>T</sub>) = <span class="r">' + fmtEV(ev.tie, 5) + '</span>',
      R.mode === 'nocomm' ? 'P(Banker wins with 6) = ' + fmtPct(r.b6, 3) : R.mode === 'ez' ? 'P(Banker wins with a three-card 7) = ' + fmtPct(r.b7three, 3) : '<span class="c">Ties push Banker and Player bets.</span>']));
    nodes.push(s.el);

    const s2 = U.section('Side bets', { badge: sx ? 'set cards · exact' : 'exact', collapsed: !TOP_IDS.concat(['dragonP', 'dragonB']).some(id => spots[id] && spots[id].amount > 0) });
    const PY = PAYX;
    const sr = (id, label, p, e) => offered(id) ? { cls: e > 0 ? 'hit' : '', cells: [label, fmtPct(p, p < 0.01 ? 3 : 2), U.evSpan(e)] } : null;
    // set cards can make the two pair bets differ
    const splitPairs = pr.pPairB !== undefined && Math.abs(pr.pPairB - pr.pPair) > 1e-12;
    const sideRows = [
      splitPairs ? sr('pPair', 'Player Pair (' + U.payLabel(PY.pair.pair, ':') + ')', pr.pPair, ev.pPair) : sr('pPair', 'Player / Banker Pair (' + U.payLabel(PY.pair.pair, ':') + ')', pr.pPair, ev.pPair),
      splitPairs ? sr('bPair', 'Banker Pair (' + U.payLabel(PY.pair.pair, ':') + ')', pr.pPairB, ev.bPair) : null,
      sr('either', 'Either Pair (' + U.payLabel(PY.either.either, ':') + ')', pr.pEither, ev.either),
      sr('perfect', 'Perfect Pair', pr.pPerfAny, ev.perfect),
      sr('dragonP', 'Dragon Player', ev.dP.pWin, ev.dragonP),
      sr('dragonB', 'Dragon Banker', ev.dB.pWin, ev.dragonB),
      sr('big', 'Big — 5 or 6 cards (' + U.payLabel(PY.bs.big, ':') + ')', ev.pBig, ev.big),
      sr('small', 'Small — 4 cards (' + U.payLabel(PY.bs.small, ':') + ')', ev.pSmall, ev.small),
      sr('lucky6', 'Lucky 6 (' + PY.l6.two + ' / ' + PY.l6.three + ')', r.b6, ev.lucky6),
      sr('smallTiger', 'Small Tiger — Banker 2-card 6 (' + U.payLabel(PY.tiger.small, ':') + ')', r.b6two, ev.smallTiger),
      sr('bigTiger', 'Big Tiger — Banker 3-card 6 (' + U.payLabel(PY.tiger.big, ':') + ')', r.b6three, ev.bigTiger),
      sr('tigerTie', 'Tiger Tie — tie on 6 (' + U.payLabel(PY.tiger.tie, ':') + ')', r.tieBy[6], ev.tigerTie),
      sr('tigerPair', 'Tiger Pair (' + PY.tpair.single + ' / ' + PY.tpair.double + ' / ' + PY.tpair.twin + ')', pr.pEither, ev.tigerPair),
      sr('dragon7', 'Dragon 7 (' + U.payLabel(PY.ez.dragon7, ':') + ')', r.b7three, ev.dragon7),
      sr('panda8', 'Panda 8 (' + U.payLabel(PY.ez.panda8, ':') + ')', r.p8three, ev.panda8)].filter(Boolean);
    s2.body.appendChild(sideRows.length ? U.table(['Bet', 'P(win)', 'EV / unit'], sideRows) : U.note('No side bets offered — choose them under ⚙ Table rules.'));
    if (offered('big')) s2.body.appendChild(U.formula('Big / Small', [
      'Small wins when neither hand draws a third card (4 cards); Big wins with 5 or 6 cards.',
      'P(4 cards) = Σ over deals where both hands stand = ' + fmtPct(r.cards4, 3) + ' (from the same enumeration as the main bets)',
      'EV(Big) = ' + PY.bs.big + '·' + (1 - r.cards4).toFixed(5) + ' − ' + r.cards4.toFixed(5) + ' = <span class="r">' + fmtEV(ev.big, 4) + '</span>',
      'EV(Small) = ' + PY.bs.small + '·' + r.cards4.toFixed(5) + ' − ' + (1 - r.cards4).toFixed(5) + ' = <span class="r">' + fmtEV(ev.small, 4) + '</span>']));
    if (offered('smallTiger') || offered('tigerPair')) { const tp = tigerPairP(pr); s2.body.appendChild(U.formula('Tiger bets', [
      'Small / Big Tiger: Banker wins with a total of 6 on two / three cards — P = ' + fmtPct(r.b6two, 3) + ' / ' + fmtPct(r.b6three, 3) + ' (from the deal enumeration).',
      'Tiger Tie: the hand ties on 6 — P = ' + fmtPct(r.tieBy[6], 3) + ' (of all ties ' + fmtPct(r.tie, 2) + ': ' + [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(t => t + ' ' + fmtPct(r.tieBy[t], 2)).join(', ') + ').',
      'Tiger Pair: one hand paired ' + fmtPct(tp.single, 3) + ' × ' + PY.tpair.single + ' · both ' + fmtPct(tp.double, 4) + ' × ' + PY.tpair.double + ' · twin (all four cards one rank: Σ n<sub>r</sub>(n<sub>r</sub>−1)(n<sub>r</sub>−2)(n<sub>r</sub>−3) / (N)<sub>4</sub>) ' + fmtPct(tp.twin, 5) + ' × ' + PY.tpair.twin,
      'EV: Small Tiger <span class="r">' + fmtEV(ev.smallTiger, 4) + '</span> · Big Tiger <span class="r">' + fmtEV(ev.bigTiger, 4) + '</span> · Tiger Tie <span class="r">' + fmtEV(ev.tigerTie, 4) + '</span> · Tiger Pair <span class="r">' + fmtEV(ev.tigerPair, 4) + '</span>'])); }
    if (offered('lucky6')) s2.body.appendChild(U.formula('Lucky 6', [
      'P(Banker wins with a two-card 6) = ' + fmtPct(r.b6two, 3) + ' × ' + PY.l6.two + ' · three-card 6 = ' + fmtPct(r.b6three, 3) + ' × ' + PY.l6.three,
      'EV = <span class="r">' + fmtEV(ev.lucky6, 4) + '</span>']));
    if (pr.fixed) s2.body.appendChild(U.formula('Pair bets — with the set cards', [
      'Every random first-two card of each hand is enumerated from the ' + pr.N + ' cards left once the set cards are taken out, weighting each by n<sub>card</sub>/N without replacement.',
      'P(Player pair) = ' + fmtPct(pr.pPair, 3) + ' · P(Banker pair) = ' + fmtPct(pr.pPairB, 3) + ' · P(both) = ' + fmtPct(pr.both, 4) + ' · P(either) = ' + fmtPct(pr.pEither, 3),
      'Perfect pair: Player ' + fmtPct(pr.pPerf, 4) + ' · Banker ' + fmtPct(pr.pPerfB, 4) + ' · both ' + fmtPct(pr.bothP, 5),
      'EV(Player Pair) = <span class="r">' + fmtEV(ev.pPair, 4) + '</span> · EV(Banker Pair) = <span class="r">' + fmtEV(ev.bPair, 4) + '</span>']));
    else s2.body.appendChild(U.formula('Pair bets', [
      'P(pair) =Σ<sub>r</sub> n<sub>r</sub>(n<sub>r</sub>−1) / (N(N−1)) = ' + pr.S + ' / ' + (pr.N * (pr.N - 1)) + ' = ' + fmtPct(pr.pPair, 3),
      'P(both pair) = Σ<sub>r</sub> n<sub>r</sub>(n<sub>r</sub>−1)·[S − n<sub>r</sub>(n<sub>r</sub>−1) + (n<sub>r</sub>−2)(n<sub>r</sub>−3)] / (N)<sub>4</sub> = ' + fmtPct(pr.both, 4),
      'P(either) = 2·P(pair) − P(both) = ' + fmtPct(pr.pEither, 3),
      'Perfect pair (same rank & suit): P = Σ<sub>card</sub> n<sub>c</sub>(n<sub>c</sub>−1)/(N(N−1)) = ' + fmtPct(pr.pPerf, 4) + ' per hand',
      'EV(Pair) = 11·P − (1−P) = <span class="r">' + fmtEV(ev.pPair, 4) + '</span>']));
    const dp = r.pBy, db = r.bBy;
    s2.body.appendChild(U.formula('Dragon Bonus', [
      'Natural win pays ' + U.payLabel(PY.dragon.nat, ':') + ', natural tie pushes; non-natural win by 9/8/7/6/5/4 pays ' + [9, 8, 7, 6, 5, 4].map(m => PY.dragon['m' + m]).join('/') + '.',
      'Player: P(natural win) ' + fmtPct(r.pNat, 2) + ' · win by 9: ' + fmtPct(dp[9], 3) + ' · by 8: ' + fmtPct(dp[8], 3) + ' · by 7: ' + fmtPct(dp[7], 3),
      'Banker: P(natural win) ' + fmtPct(r.bNat, 2) + ' · win by 9: ' + fmtPct(db[9], 3) + ' · by 8: ' + fmtPct(db[8], 3) + ' · by 7: ' + fmtPct(db[7], 3),
      'EV = P<sub>nat</sub> + Σ<sub>m≥4</sub> pay<sub>m</sub>·P(win by m) − P(lose) → Player <span class="r">' + fmtEV(ev.dragonP, 4) + '</span>, Banker <span class="r">' + fmtEV(ev.dragonB, 4) + '</span>']));
    nodes.push(s2.el);

    // house edge off the top for these rules / deck
    const s4 = U.section('House edge for these rules', { badge: R.decks + ' × ' + (deck.standard ? '52' : deck.name), collapsed: true });
    s4.body.appendChild(U.table(['Bet', 'House edge', 'Pays'], [
      ['Banker', fmtPct(-fresh.ev.banker, 3), bankerLabel(RX())], ['Player', fmtPct(-fresh.ev.player, 3), '1 : 1'], ['Tie', fmtPct(-fresh.ev.tie, 3), U.payLabel(PAYX.tie.tie, ' : ')]]
      .concat(['big', 'small', 'lucky6', 'smallTiger', 'bigTiger', 'tigerTie', 'tigerPair', 'pPair', 'either', 'perfect', 'dragonP', 'dragonB', 'dragon7', 'panda8'].filter(offered).map(k => [NAME[k], fmtPct(-fresh.ev[k], 2), '']))));
    if (autoOn) s4.body.appendChild(U.note('<b class="gold">Auto pays:</b> the Tie and every side bet pay your tables rescaled to ' + deck.name + '’s exact odds, keeping the house edge they have with ' + R.decks + ' standard deck' + (R.decks > 1 ? 's' : '') + '. Turn it off under ⚙ Table rules.'));
    s4.body.appendChild(U.note('Computed exactly by enumerating every deal from a full shoe of these decks. Off the top of 8 standard decks: Banker 45.86%, Player 44.62%, Tie 9.52%.'));
    nodes.push(s4.el);

    const s3 = U.section('Shoe history', { badge: results.length + ' hands', collapsed: true });
    if (results.length) {
      let streak = 1; const lastW = results.filter(x => x.w !== 'T');
      for (let i = lastW.length - 1; i > 0 && lastW[i].w === lastW[i - 1].w; i--) streak++;
      const cur = lastW.length ? lastW[lastW.length - 1].w : null;
      const pStreak = cur ? Math.pow(cur === 'B' ? r.banker / (r.banker + r.player) : r.player / (r.banker + r.player), streak) : 0;
      const nB = results.filter(x => x.w === 'B').length, nP = results.filter(x => x.w === 'P').length, nT = results.length - nB - nP;
      s3.body.appendChild(U.statGrid([{ label: 'Banker', value: nB + ' (' + fmtPct(nB / results.length, 0) + ')', cls: 'neg' }, { label: 'Player', value: nP + ' (' + fmtPct(nP / results.length, 0) + ')', cls: 'blue' }, { label: 'Tie', value: nT, cls: 'pos' }]));
      if (cur) s3.body.appendChild(U.note('Current streak: <b>' + streak + '× ' + (cur === 'B' ? 'Banker' : 'Player') + '</b>. Chance of a streak this long (ignoring ties): ' + fmtPct(pStreak, 2) + ' (' + fmtOneIn(pStreak) + '). The next hand’s odds above already account for every card dealt — <b>patterns in the roads do not predict outcomes</b>.'));
    } else s3.body.appendChild(U.note('Results will appear on the Bead Plate and Big Road below the table.'));
    nodes.push(s3.el);
    odds.set(nodes);
    if (lastLive && liveSection) renderOddsLive(lastLive);
  }

  async function autoRound() {
    if (phase !== 'bet' && phase !== 'done') await GS.util.until(() => phase === 'bet' || phase === 'done', 60000);
    if (group.total() <= 0) {
      if (!group.last) return 'Autopilot stopped — no bet to repeat';
      const need = Object.values(group.last).reduce((a, b) => a + b, 0);
      if (!GS.wallet.canAfford(need)) return 'Autopilot stopped — not enough funds to rebet ' + fmtMoney(need);
    }
    await deal();
    return phase === 'done' ? true : 'Autopilot stopped — could not deal';
  }

  const RULES_HTML = `
<h4>Objective</h4><p>Bet on which hand — Player or Banker — finishes closer to 9, or on a Tie. Cards 2–9 count face value, tens and faces count 0, aces count 1; only the last digit of the total counts (e.g. 7+8 = 5).</p>
<h4>Drawing rules (automatic)</h4><ul><li>Either hand with 8 or 9 on two cards is a <b>natural</b>: both stand.</li><li>Player draws on 0–5, stands on 6–7.</li>
<li>If Player stood, Banker draws on 0–5. If Player drew, Banker acts on its total and the Player’s third card: 0–2 draw; 3 draw unless P3 = 8; 4 draw on P3 2–7; 5 draw on P3 4–7; 6 draw on P3 6–7; 7 stands.</li></ul>
<h4>Payouts</h4><table><tr><th>Bet</th><th>Pays</th></tr><tr><td>Player</td><td>1:1</td></tr><tr><td>Banker</td><td>0.95:1 (5% commission), 0.96:1 (4%), 1:1 with Banker-6 paying ½ (no-commission), or 1:1 with a three-card 7 pushing (EZ Baccarat)</td></tr><tr><td>Tie</td><td>8:1 or 9:1 (Player/Banker push)</td></tr>
<tr><td>Player / Banker Pair</td><td>11:1 — first two cards of that hand are a pair</td></tr><tr><td>Either Pair</td><td>5:1</td></tr><tr><td>Perfect Pair</td><td>25:1 suited pair in either hand, 200:1 both</td></tr>
<tr><td>Dragon Bonus</td><td>Natural win 1:1, natural tie push; non-natural win by 9: 30:1, 8: 10:1, 7: 6:1, 6: 4:1, 5: 2:1, 4: 1:1</td></tr>
<tr><td>Dragon 7 (EZ)</td><td>40:1 when Banker wins with a three-card 7</td></tr><tr><td>Panda 8 (EZ)</td><td>25:1 when Player wins with a three-card 8</td></tr>
<tr><td>Big</td><td>0.54:1 when five or six cards are dealt in total</td></tr><tr><td>Small</td><td>1.5:1 when only four cards are dealt (both hands stand on two cards)</td></tr>
<tr><td>Lucky 6</td><td>Banker wins with 6: 12:1 with two cards, 20:1 with three cards</td></tr>
<tr><td>Small Tiger / Big Tiger</td><td>Banker wins with a two-card 6: 22:1 · with a three-card 6: 50:1</td></tr><tr><td>Tiger Tie</td><td>45:1 when the hand ties on 6</td></tr>
<tr><td>Tiger Pair</td><td>4:1 one hand’s first two cards a pair · 20:1 both hands · 100:1 twin pairs (both pairs the same rank)</td></tr></table>
<p>Every payout can be changed under <b>⚙ Table rules</b> — choose a preset, type your own values, or let the game calculate a table from your deck’s odds. Side bets can be switched on and off there too.</p>
<h4>About the odds</h4><p>Before every hand the panel enumerates <i>every possible deal</i> from the exact cards left in the shoe. While a hand is being dealt the live bar updates after each card. Turn on <b>Step-by-step</b> to pause after every card and see how the probabilities move and which drawing rule applies.</p>`;

  GS.games = GS.games || {};
  GS.games.baccarat = { id: 'baccarat', name: 'Baccarat', build, useElement };
})();
