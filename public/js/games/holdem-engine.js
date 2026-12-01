/* No-Limit Texas Hold'em engine (no UI): the betting state machine with side pots, the 169 starting-hand classes,
   a GTO-approximate preflop strategy, Bayesian range tracking, weighted Monte Carlo equity, an EV model for every
   option (pot odds, minimum defence frequency, fold equity) and the bot personalities / difficulty levels.
   Used by the Hold'em table (holdem.js) and by the tests. */
(function () {
  'use strict';
  const C = GS.cards, E = GS.eval;
  const { clamp, round2, fmtMoney } = GS.util;

  // =====================================================================
  //  STARTING HANDS
  // =====================================================================
  // Class id = row * 13 + col of the usual 13×13 grid (rows/cols A..2): diagonal pairs, upper-right suited, lower-left offsuit.
  const RCH = 'AKQJT98765432';
  const NCLS = 169, NCOMBO = 1326;
  const CLS_NAME = new Array(NCLS), CLS_COMBOS = new Uint8Array(NCLS), CLS_HI = new Uint8Array(NCLS), CLS_LO = new Uint8Array(NCLS), CLS_KIND = new Uint8Array(NCLS);
  for (let r = 0; r < 13; r++) for (let c = 0; c < 13; c++) {
    const id = r * 13 + c;
    if (r === c) { CLS_NAME[id] = RCH[r] + RCH[c]; CLS_COMBOS[id] = 6; CLS_HI[id] = CLS_LO[id] = 12 - r; CLS_KIND[id] = 0; }
    else if (r < c) { CLS_NAME[id] = RCH[r] + RCH[c] + 's'; CLS_COMBOS[id] = 4; CLS_HI[id] = 12 - r; CLS_LO[id] = 12 - c; CLS_KIND[id] = 1; }
    else { CLS_NAME[id] = RCH[c] + RCH[r] + 'o'; CLS_COMBOS[id] = 12; CLS_HI[id] = 12 - c; CLS_LO[id] = 12 - r; CLS_KIND[id] = 2; }
  }
  const CLS_BY_NAME = {};
  CLS_NAME.forEach((n, i) => { CLS_BY_NAME[n] = i; });
  function classOf(c1, c2) {
    const a = c1 >> 3, b = c2 >> 3, hi = a > b ? a : b, lo = a > b ? b : a;
    if (hi === lo) return (12 - hi) * 14;
    if ((c1 & 7) === (c2 & 7)) return (12 - hi) * 13 + (12 - lo);
    return (12 - lo) * 13 + (12 - hi);
  }
  // all 1,326 two-card combos of the standard deck
  const CB1 = new Uint8Array(NCOMBO), CB2 = new Uint8Array(NCOMBO), CBC = new Uint8Array(NCOMBO);
  const COMBO_AT = new Int16Array(104 * 104).fill(-1);
  (function () {
    let k = 0;
    const D = C.STD52;
    for (let i = 0; i < 52; i++) for (let j = i + 1; j < 52; j++) {
      CB1[k] = D[i]; CB2[k] = D[j]; CBC[k] = classOf(D[i], D[j]);
      COMBO_AT[D[i] * 104 + D[j]] = COMBO_AT[D[j] * 104 + D[i]] = k;
      k++;
    }
  })();
  const comboOf = (a, b) => COMBO_AT[a * 104 + b];

  // Preflop playability, strongest first — solver opening charts compressed into one order, so "the top x%" of it
  // reproduces the usual position-by-position raise-first-in charts (suited aces, connectors and small pairs are
  // ranked by how well they play, not by raw all-in equity).
  const ORDER = ('AA KK QQ AKs JJ AQs KQs AKo TT AJs KJs ATs QJs AQo 99 KTs QTs JTs 88 A9s AJo KQo A8s K9s T9s A5s 77 A7s Q9s J9s ATo KJo ' +
    'A4s A6s A3s QJo 66 K8s T8s 98s A2s KTo J8s 55 Q8s K7s 87s QTo JTo 97s 44 K6s T7s 76s A9o K5s 86s 33 Q7s 65s J7s K4s 22 96s 75s 54s ' +
    'K3s Q6s A8o K9o K2s T9o Q5s 64s 85s J6s Q9o J9o A7o A5o T6s Q4s 53s 74s A6o 95s J5s A4o Q3s K8o 43s 63s A3o J4s 98o T8o Q2s 84s A2o ' +
    'T5s J3s 52s K7o 87o J8o 73s 94s Q8o T4s J2s K6o 42s 62s 97o T3s 76o 93s K5o 83s T2s 32s 86o 92s 65o Q7o K4o J7o 82s 72s T7o 54o K3o ' +
    'Q6o 75o 96o K2o Q5o 64o J6o 85o Q4o T6o 53o J5o 95o Q3o 74o J4o 43o Q2o 63o J3o 84o T5o J2o 52o T4o 94o 73o T3o 42o 93o T2o 62o 83o ' +
    '92o 32o 82o 72o').split(' ');
  const RANK = new Int16Array(NCLS).fill(-1);
  ORDER.forEach((n, i) => { const id = CLS_BY_NAME[n]; if (id !== undefined && RANK[id] < 0) RANK[id] = i; });
  let nextRank = ORDER.length;
  for (let id = 0; id < NCLS; id++) if (RANK[id] < 0) RANK[id] = nextRank++;   // safety: anything missing goes last
  const BY_RANK = Array.from({ length: NCLS }, (_, i) => i).sort((a, b) => RANK[a] - RANK[b]);
  const PCT = new Float32Array(NCLS);        // percentile of the class's middle combo (0 = best)
  (function () { let cum = 0; BY_RANK.forEach(id => { PCT[id] = (cum + CLS_COMBOS[id] / 2) / NCOMBO; cum += CLS_COMBOS[id]; }); })();
  const preStr = k => 1 - PCT[CBC[k]];      // preflop "strength" of a combo for range quantiles

  // Inside the top w of hands? 1 well inside, 0 well outside, mixed in a narrow band at the edge (that band is
  // where solvers mix too, so those hands get split frequencies).
  function topFreq(p, w) {
    if (w <= 0) return 0;
    if (w >= 1) return 1;
    const eps = clamp(w * 0.08, 0.004, 0.02);
    return clamp((w + eps - p) / (2 * eps), 0, 1);
  }
  // Suited hands just outside a continuing range — the blockers / playable hands solvers choose as 3-bet and 4-bet bluffs
  function bluffPicks(after, frac) {
    const out = new Uint8Array(NCLS);
    let need = frac * NCOMBO;
    for (const id of BY_RANK) {
      if (need <= 0) break;
      if (PCT[id] <= after || CLS_KIND[id] !== 1) continue;
      const hi = CLS_HI[id], lo = CLS_LO[id];
      const ok = hi === 12 ? lo <= 3 : (hi - lo <= 2 && lo >= 2) || (hi >= 9 && lo >= 6);
      if (!ok) continue;
      out[id] = 1; need -= 4;
    }
    return out;
  }

  // =====================================================================
  //  POSITIONS
  // =====================================================================
  // off = seats after the button (0 = BTN, 1 = SB, 2 = BB, 3.. = first to act preflop). Heads-up the button is the SB.
  const EARLY = { 3: [], 4: ['CO'], 5: ['HJ', 'CO'], 6: ['UTG', 'HJ', 'CO'], 7: ['UTG', 'MP', 'HJ', 'CO'], 8: ['UTG', 'UTG+1', 'MP', 'HJ', 'CO'],
    9: ['UTG', 'UTG+1', 'MP', 'LJ', 'HJ', 'CO'], 10: ['UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ', 'HJ', 'CO'] };
  function posName(n, off) {
    if (n === 2) return off === 0 ? 'BTN' : 'BB';
    if (off === 0) return 'BTN';
    if (off === 1) return 'SB';
    if (off === 2) return 'BB';
    return EARLY[n][off - 3];
  }
  function behindOf(n, off) { if (n === 2) return off === 0 ? 1 : 0; return off === 0 ? 2 : off === 1 ? 1 : off === 2 ? 0 : n - off + 2; }
  const postOrder = (n, off) => (off - 1 + n) % n;   // postflop: SB first ... BTN last (heads-up: BB first)
  // Raise-first-in widths (share of all 1,326 combos) by players left to act — 100bb, no ante, solver-style
  const RFI_BY_BEHIND = [0, 0.40, 0.45, 0.28, 0.21, 0.17, 0.14, 0.12, 0.105, 0.095];
  function rfiWidth(n, off) {
    if (n === 2) return off === 0 ? 0.80 : 0;
    return RFI_BY_BEHIND[Math.min(behindOf(n, off), 9)];
  }

  // =====================================================================
  //  HAND STATE MACHINE
  // =====================================================================
  const unitFor = bb => (bb <= 10 ? 1 : bb / 10);
  const roundTo = (x, u) => round2(Math.round(x / u) * u);
  // o: { players: [{ name, stack, isHero, style, level, st (stats object), mood (mood object) }], button, sb, bb, deck (shuffled; [0,1] = hero, [2..6] = board) }
  function newHand(o) {
    const n = o.players.length;
    const deck = o.deck.slice();
    const heroIdx = o.players.findIndex(p => p.isHero);
    const hand = {
      n, sb: o.sb, bb: o.bb, unit: unitFor(o.bb), button: o.button, street: 0, board: [], runout: deck.slice(2, 7),
      currentBet: 0, minRaise: o.bb, toAct: -1, lastAggressor: -1, pfa: -1, flopCbet: false, streetBets: 0,
      pre: [], log: [], done: false, onPut: null, heroIdx
    };
    let dp = 7;
    hand.seats = o.players.map((p, i) => {
      const off = (i - o.button + n) % n;
      const cards = i === heroIdx ? [deck[0], deck[1]] : [deck[dp++], deck[dp++]];
      return {
        i, name: p.name, isHero: !!p.isHero, style: p.style, level: p.level, st: p.st || null, mood: p.mood || null, off, pos: posName(n, off),
        stack: p.stack, start: p.stack, bet: 0, total: 0, folded: false, allIn: false, acted: false, noRaise: false,
        checkedStreet: false, hadTurnDraw: false, trapped: false,
        cards, range: new Float32Array(NCOMBO).fill(1), preRange: null, lastAction: '', vp: false, pf: false
      };
    });
    return hand;
  }
  const potOf = hand => round2(hand.seats.reduce((a, s) => a + s.total, 0));
  const collectedPot = hand => round2(hand.seats.reduce((a, s) => a + s.total - s.bet, 0));
  const live = hand => hand.seats.filter(s => !s.folded);
  function put(hand, s, amt) {
    amt = round2(Math.min(amt, s.stack));
    if (amt <= 0) return 0;
    s.stack = round2(s.stack - amt); s.bet = round2(s.bet + amt); s.total = round2(s.total + amt);
    if (s.stack <= 0.004) { s.stack = 0; s.allIn = true; }
    if (hand.onPut) hand.onPut(s, amt);
    return amt;
  }
  function seatAt(hand, off) { return hand.seats.find(s => s.off === off); }
  function postBlinds(hand) {
    const sbSeat = hand.n === 2 ? seatAt(hand, 0) : seatAt(hand, 1);
    const bbSeat = hand.n === 2 ? seatAt(hand, 1) : seatAt(hand, 2);
    put(hand, sbSeat, hand.sb);
    put(hand, bbSeat, hand.bb);
    hand.currentBet = hand.bb; hand.minRaise = hand.bb;
    hand.sbSeat = sbSeat.i; hand.bbSeat = bbSeat.i;
    hand.log.push({ street: 0, seat: sbSeat.i, type: 'post', to: sbSeat.bet, add: sbSeat.bet });
    hand.log.push({ street: 0, seat: bbSeat.i, type: 'post', to: bbSeat.bet, add: bbSeat.bet });
    const first = hand.n === 2 ? hand.button : (hand.button + 3) % hand.n;
    hand.toAct = nextActor(hand, first, true);
  }
  // the next seat (from `from`, inclusive when incl) that still has to act this round, or -1 when the round is over
  function nextActor(hand, from, incl) {
    const n = hand.n;
    const lv = live(hand);
    if (lv.length <= 1) return -1;
    const can = lv.filter(s => !s.allIn);
    if (!can.length) return -1;
    // a lone player with chips who has matched the bet has nobody left to bet against
    if (can.length === 1 && can[0].bet >= hand.currentBet - 0.004) return -1;
    for (let d = incl ? 0 : 1; d <= n; d++) {
      const s = hand.seats[(from + d) % n];
      if (s.folded || s.allIn) continue;
      if (!s.acted || s.bet < hand.currentBet) return s.i;
    }
    return -1;
  }
  function legal(hand, i) {
    const s = hand.seats[i === undefined ? hand.toAct : i];
    const toCall = round2(Math.max(0, hand.currentBet - s.bet));
    const callAmt = round2(Math.min(toCall, s.stack));
    const others = hand.seats.filter(o => o !== s && !o.folded && !o.allIn);
    const maxTo = round2(s.bet + s.stack);
    const canRaise = s.stack > toCall + 0.004 && !s.noRaise && others.length > 0;
    let minTo = round2(hand.currentBet + Math.max(hand.minRaise, hand.bb));
    if (minTo > maxTo) minTo = maxTo;
    return { toCall, callAmt, canCheck: toCall <= 0.004, canRaise, minTo, maxTo, bet: s.bet, stack: s.stack };
  }
  // Apply an action of the seat to act: { type: fold | check | call | raise | bet | allin, to (street total for raises) }
  function act(hand, a) {
    const i = hand.toAct, s = hand.seats[i], L = legal(hand, i);
    let type = a.type, to = a.to;
    if (type === 'bet') type = 'raise';
    if (type === 'check' && !L.canCheck) type = 'call';
    if (type === 'call' && L.canCheck) type = 'check';
    if (type === 'fold' && L.canCheck) type = 'check';
    if (type === 'raise' || type === 'allin') {
      if (!L.canRaise) type = L.canCheck ? 'check' : 'call';
      else { to = type === 'allin' ? L.maxTo : clamp(roundTo(to, hand.unit), L.minTo, L.maxTo); if (to > L.maxTo - hand.unit * 0.5) to = L.maxTo; type = 'raise'; }
    }
    const before = hand.currentBet, potBefore = potOf(hand);
    observe(hand, i, type, to, before, potBefore);
    let add = 0;
    if (type === 'fold') s.folded = true;
    else if (type === 'check') s.checkedStreet = true;
    else if (type === 'call') add = put(hand, s, L.callAmt);
    else if (type === 'raise') {
      add = put(hand, s, to - s.bet);
      to = s.bet;
      const inc = round2(to - before);
      if (inc >= hand.minRaise - 0.004) {
        hand.minRaise = Math.max(inc, hand.bb);
        hand.seats.forEach(o => { if (o !== s && !o.folded && !o.allIn) { o.acted = false; o.noRaise = false; } });
      } else {
        // an all-in short of a full raise re-opens the betting only for players who have not acted yet
        hand.seats.forEach(o => { if (o !== s && !o.folded && !o.allIn) { if (o.acted) o.noRaise = true; o.acted = false; } });
      }
      hand.currentBet = to; hand.lastAggressor = i;
      if (hand.street === 0) hand.pfa = i;
      if (hand.street === 1 && before <= 0 && i === hand.pfa) hand.flopCbet = true;
      hand.streetBets++;
      if (s.checkedStreet && before > 0) s.trapped = true;
    }
    s.acted = true;
    const kind = type === 'raise' ? (before <= 0 ? 'bet' : 'raise') : type;
    const rec = { street: hand.street, seat: i, type: kind, to: type === 'raise' ? to : s.bet, add, allIn: s.allIn, pot: potOf(hand), potBefore, facing: round2(before - (s.bet - add)), checkRaise: !!(kind === 'raise' && s.checkedStreet) };
    hand.log.push(rec);
    if (hand.street === 0) hand.pre.push({ seat: i, type: type === 'raise' ? 'raise' : type, to: s.bet, allIn: s.allIn });
    s.lastAction = actionText(rec, hand.bb, true);
    track(hand, s, rec);
    hand.toAct = nextActor(hand, i, false);
    return rec;
  }
  const roundOver = hand => hand.toAct < 0;
  const handOverEarly = hand => live(hand).length <= 1;
  // can anyone still bet? (false = everyone left is all-in, or all but one: the rest of the board is just dealt)
  const bettingClosed = hand => live(hand).filter(s => !s.allIn).length <= 1;
  function nextStreet(hand) {
    if (hand.street === 0) hand.seats.forEach(s => { s.preRange = s.range.slice(); });
    if (hand.street === 2 && hand.board.length === 4) {
      const biTurn = boardInfo(hand.board);
      hand.seats.forEach(s => {
        if (!s.folded) {
          const k = comboOf(s.cards[0], s.cards[1]);
          s.hadTurnDraw = biTurn.outs[k] >= 8 && biTurn.made[k] < 0.65;
        }
      });
    }
    hand.street++;
    hand.board = hand.runout.slice(0, hand.street === 1 ? 3 : hand.street === 2 ? 4 : 5);
    hand.seats.forEach(s => { s.bet = 0; s.acted = false; s.noRaise = false; s.checkedStreet = false; if (!s.folded && !s.allIn) s.lastAction = ''; });
    hand.currentBet = 0; hand.minRaise = hand.bb; hand.lastAggressorPrev = hand.lastAggressor; hand.lastAggressor = -1; hand.streetBets = 0;
    hand.toAct = bettingClosed(hand) ? -1 : nextActor(hand, (hand.button + 1) % hand.n, true);
  }
  // Split the pot(s): main pot + side pots by all-in level, odd cents to the first winner left of the button
  function settle(hand) {
    const n = hand.n, lv = live(hand);
    const won = new Array(n).fill(0), pots = [];
    const total = potOf(hand);
    if (lv.length === 1) { won[lv[0].i] = total; pots.push({ amount: total, winners: [lv[0].i], eligible: [lv[0].i], uncontested: true }); return { won, pots, showdown: false, scores: {} }; }
    while (hand.board.length < 5) hand.board = hand.runout.slice(0, 5);
    const scores = {};
    lv.forEach(s => { scores[s.i] = E.evalHand(s.cards.concat(hand.board), 7); });
    const order = s => (s.i - hand.button - 1 + 2 * n) % n;
    const caps = [...new Set(lv.map(s => s.total))].sort((a, b) => a - b);
    let prev = 0, given = 0;
    const award = (amt, winners) => {
      const cents = Math.round(amt * 100), per = Math.floor(cents / winners.length);
      let rem = cents - per * winners.length;
      winners.slice().sort((a, b) => order(hand.seats[a]) - order(hand.seats[b])).forEach(w => { won[w] = round2(won[w] + (per + (rem > 0 ? 1 : 0)) / 100); rem--; });
    };
    caps.forEach(cap => {
      let amt = 0;
      hand.seats.forEach(s => { amt += Math.max(0, Math.min(s.total, cap) - Math.min(s.total, prev)); });
      amt = round2(amt);
      const elig = lv.filter(s => s.total >= cap - 0.004);
      const best = Math.max(...elig.map(s => scores[s.i]));
      const winners = elig.filter(s => scores[s.i] === best).map(s => s.i);
      if (amt > 0) { award(amt, winners); pots.push({ amount: amt, winners, eligible: elig.map(s => s.i), score: best }); given += amt; }
      prev = cap;
    });
    const left = round2(total - given);
    if (left > 0.004 && pots.length) { award(left, pots[pots.length - 1].winners); pots[pots.length - 1].amount = round2(pots[pots.length - 1].amount + left); }
    return { won, pots, showdown: true, scores };
  }

  function actionText(rec, bb, short) {
    const m = x => fmtMoney(x);
    switch (rec.type) {
      case 'post': return 'Posts ' + m(rec.to);
      case 'fold': return 'Fold';
      case 'check': return 'Check';
      case 'call': return (rec.allIn ? 'All-in call ' : 'Call ') + m(rec.add);
      case 'bet': return (rec.allIn ? 'All-in ' : 'Bet ') + m(rec.to);
      case 'raise': return (rec.allIn ? 'All-in ' : short ? 'Raise ' : 'Raise to ') + m(rec.to);
      default: return rec.type;
    }
  }

  // HUD statistics (VPIP, PFR, aggression, fold to bets, 3-bets) — kept on each player's persistent stats object
  function newStats() { return { hands: 0, vpip: 0, pfr: 0, threeBet: 0, threeBetOpp: 0, agg: 0, calls: 0, faced: 0, foldF: 0, wtsd: 0, wsd: 0, sawFlop: 0 }; }
  function track(hand, s, rec) {
    const st = s.st;
    if (!st) return;
    if (rec.street === 0) {
      const raisesBefore = hand.pre.slice(0, -1).filter(r => r.type === 'raise').length;
      if (raisesBefore === 1 && !s._3opp) { s._3opp = true; st.threeBetOpp++; if (rec.type === 'raise') st.threeBet++; }
      if ((rec.type === 'call' || rec.type === 'raise') && !s.vp) { s.vp = true; st.vpip++; }
      if (rec.type === 'raise' && !s.pf) { s.pf = true; st.pfr++; }
    } else {
      if (rec.type === 'bet' || rec.type === 'raise') st.agg++;
      else if (rec.type === 'call') st.calls++;
      if (rec.facing > 0.004) { st.faced++; if (rec.type === 'fold') st.foldF++; }
    }
  }

  // =====================================================================
  //  PREFLOP STRATEGY (GTO-approximate)
  // =====================================================================
  function preCtx(hand, i) {
    const s = hand.seats[i], n = hand.n;
    let raises = 0, limpers = 0, callers = 0, opener = -1, lastRaiser = -1, lastTo = hand.bb, prev = null, threeBettor = -1;
    hand.pre.forEach(r => {
      if (r.type === 'raise') { raises++; if (raises === 1) opener = r.seat; if (raises === 2) threeBettor = r.seat; lastRaiser = r.seat; lastTo = r.to; callers = 0; }
      else if (r.type === 'call') { if (raises === 0) limpers++; else callers++; }
      if (r.seat === i && (r.type === 'raise' || r.type === 'call')) prev = r.type;
    });
    const L = legal(hand, i);
    const others = hand.seats.filter(o => o !== s && !o.folded);
    const effStack = Math.min(s.stack + s.bet, Math.max(0, ...others.map(o => o.stack + o.bet)));
    const lr = lastRaiser >= 0 ? hand.seats[lastRaiser] : null;
    return {
      n, off: s.off, pos: s.pos, behind: behindOf(n, s.off), isSB: n > 2 && s.off === 1, isBB: s.i === hand.bbSeat, hu: n === 2,
      raises, limpers, callers, opener, openerOff: opener >= 0 ? hand.seats[opener].off : -1, openerPos: opener >= 0 ? hand.seats[opener].pos : '',
      openerWidth: opener >= 0 ? rfiWidth(n, hand.seats[opener].off) || 0.4 : 0, lastRaiser, lastTo, lastRaiserAllIn: !!(lr && lr.allIn), lastRaiserPos: lr ? lr.pos : '',
      threeBettor, prev, wasOpener: opener === i, ipVsRaiser: lr ? postOrder(n, s.off) > postOrder(n, lr.off) : false,
      toCall: L.toCall, stack: s.stack, bet: s.bet, potNow: potOf(hand), bb: hand.bb, effBB: effStack / hand.bb, minTo: L.minTo, maxTo: L.maxTo, canRaise: L.canRaise
    };
  }
  const pctTxt = w => Math.round(w * 1000) / 10 + '%';
  function preflopPlan(x) {
    const P = { V: 0, U: 0, bluffs: null, raiseTo: 0, mode: 'chart', spot: '', label: '', why: '' };
    const bb = x.bb, allInTo = x.bet + x.stack, deep = x.effBB;
    const facingAllIn = x.toCall > 0 && (x.lastRaiserAllIn || x.toCall >= x.stack * 0.5) && x.raises > 0;
    if (x.raises === 0) {
      const W = rfiWidth(x.n, x.off);
      if (x.isBB) {
        P.spot = 'bbOption'; P.V = 0.14; P.U = 1; P.raiseTo = bb * (3 + x.limpers);
        P.label = 'Big blind option'; P.why = x.limpers ? x.limpers + ' limper' + (x.limpers > 1 ? 's' : '') + ' and you can check for free: raise the top ~14% for value (≈' + (3 + x.limpers) + 'bb), check everything else.' : 'Everyone folded — you win the blinds.';
      } else if (x.limpers === 0) {
        P.spot = 'rfi';
        P.V = deep <= 15 ? Math.min(1, W * 1.15) : W; P.U = P.V;
        P.raiseTo = deep <= 15 ? allInTo : bb * (x.hu ? 2.5 : x.isSB ? 3 : 2.5);
        P.label = (deep <= 15 ? 'Push / fold' : 'Raise first in') + ' · ' + x.pos;
        P.why = (deep <= 15 ? 'With ' + Math.round(deep) + 'bb, open by going all-in' : 'Open-raise to ' + (P.raiseTo / bb) + 'bb') + ' with the top ' + pctTxt(P.V) + ' of hands from ' + x.pos +
          ' (' + x.behind + ' player' + (x.behind === 1 ? '' : 's') + ' still to act' + (x.hu ? ', and you have position after the flop' : '') + '). Fold the rest — solvers almost never open-limp.';
      } else if (x.isSB) {
        P.spot = 'sbLimped'; P.V = 0.10; P.U = 0.45; P.raiseTo = bb * (3 + x.limpers);
        P.label = 'Limped pot · SB'; P.why = 'After limpers the small blind completes cheaply with many hands (top 45%) and raises its best 10%.';
      } else {
        P.spot = 'iso'; P.V = W * 0.8; P.U = W; P.raiseTo = bb * (3 + x.limpers);
        P.label = 'Isolate the limper' + (x.limpers > 1 ? 's' : '') + ' · ' + x.pos;
        P.why = 'Limpers have capped, weak ranges: raise (≈' + (3 + x.limpers) + 'bb) with the top ' + pctTxt(P.V) + ' to isolate them, over-limp a few speculative hands, fold the rest.';
      }
    } else if (facingAllIn) {
      P.mode = 'allin'; P.spot = 'allin';
      const req = x.toCall / (x.potNow + x.toCall);
      const wJ = x.raises === 1 ? Math.max(x.openerWidth, 0.05) * 1.1 : x.raises === 2 ? x.openerWidth * 0.3 + 0.02 : x.raises === 3 ? 0.04 : 0.02;
      P.U = clamp(wJ * 0.6 * 0.5 / Math.max(req, 0.2), 0.012, 0.9);
      P.label = 'Facing ' + (x.lastRaiserAllIn ? 'an all-in' : 'a huge raise') + ' · ' + x.pos;
      P.why = 'Pure pot odds: you need ' + pctTxt(req) + ' equity to call. Against a ' + (x.lastRaiserPos || 'raiser') + ' shoving about the top ' + pctTxt(Math.min(1, wJ)) + ', call with roughly the top ' + pctTxt(P.U) + '.';
    } else if (x.raises === 1) {
      const Wo = Math.max(x.openerWidth, 0.06);
      const cat = x.isBB ? 'BB' : x.isSB ? 'SB' : 'IP';
      const T3 = Wo * (cat === 'BB' ? 0.33 : cat === 'SB' ? 0.32 : 0.28);
      let V = T3 * 0.6, B = T3 * 0.4;
      let U = cat === 'BB' ? Math.min(0.85, 0.10 + Wo * 1.15) - B : cat === 'SB' ? V + Wo * 0.06 : V + Wo * 0.45;
      if (x.callers > 0) { V *= 0.85; B *= 0.5; U = cat === 'BB' ? U + 0.04 : V + (U - V) * 0.8; }
      if (x.prev === 'call') { V *= 0.6; B = 0; }      // limp-raised behind us: mostly call or fold
      P.spot = 'vsOpen'; P.V = V; P.U = Math.max(U, V); P.bluffs = bluffPicks(P.U, B);
      const sized = x.lastTo * (cat === 'IP' ? 3 : 4) + x.lastTo * x.callers;
      P.raiseTo = deep <= 25 || sized >= 0.4 * allInTo ? allInTo : sized;
      P.label = (x.callers ? 'Facing an open and ' + x.callers + ' caller' + (x.callers > 1 ? 's' : '') : 'Facing an open') + ' from ' + x.openerPos + ' · ' + x.pos;
      P.why = (cat === 'BB' ? 'The big blind gets a good price, so it defends wide: ' : cat === 'SB' ? 'Out of position in the small blind, play 3-bet-or-fold: ' : 'In position, mix 3-bets and calls: ') +
        '3-bet the top ' + pctTxt(V) + ' for value plus ~' + pctTxt(B) + ' bluffs (suited wheel aces / suited connectors — they block strong hands and play well), ' +
        (P.U > V + 0.002 ? 'call down to the top ' + pctTxt(P.U) + ', ' : '') + 'fold the rest. The ' + x.openerPos + ' opens about ' + pctTxt(Wo) + '.';
    } else if (x.raises === 2) {
      const W3 = Math.max(x.openerWidth, 0.06) * 0.3;
      const V = clamp(W3 * 0.3, 0.02, 0.045);
      let Ct;
      if (x.wasOpener) Ct = rfiWidth(x.n, x.off) * (x.ipVsRaiser ? 0.55 : 0.42);
      else if (x.prev === 'call') Ct = 0.06;
      else Ct = 0.035;
      Ct = Math.max(Ct, V + 0.004);
      const B = x.wasOpener ? V * 0.5 : 0;
      P.spot = 'vs3bet'; P.V = V; P.U = Math.max(V, Ct - B); P.bluffs = bluffPicks(P.U, B);
      const sized = x.lastTo * (x.ipVsRaiser ? 2.2 : 2.5);
      P.raiseTo = sized >= 0.4 * allInTo ? allInTo : sized;
      P.label = 'Facing a 3-bet' + (x.wasOpener ? '' : ' (cold)') + ' · ' + x.pos;
      P.why = (x.wasOpener ? 'Defend about ' + Math.round((x.ipVsRaiser ? 0.55 : 0.42) * 100) + '% of your opening range ' + (x.ipVsRaiser ? '(in position you can call more)' : '(out of position, fold more)') + ': ' : '') +
        '4-bet the top ' + pctTxt(V) + ' for value' + (B ? ' with a few suited-ace bluffs' : '') + ', call down to the top ' + pctTxt(P.U) + ', fold the rest.';
    } else if (x.raises === 3) {
      const deepAfter = (x.stack - x.toCall) / x.bb > 40;
      P.spot = 'vs4bet'; P.V = x.prev === 'raise' ? 0.018 : 0.009; P.U = x.prev === 'raise' && deepAfter ? 0.03 : P.V;
      P.raiseTo = allInTo; P.label = 'Facing a 4-bet · ' + x.pos;
      P.why = 'Ranges are very strong now: 5-bet all-in with the top ' + pctTxt(P.V) + ' (KK+, AK suited)' + (P.U > P.V ? ', call with the next ~' + pctTxt(P.U - P.V) + ' (QQ, AK)' : '') + ', fold the rest.';
    } else {
      P.spot = 'vs5bet'; P.V = 0.006; P.U = 0.014; P.raiseTo = allInTo; P.label = 'Facing a 5-bet+ · ' + x.pos;
      P.why = 'Only the very top of the range continues (AA, KK, AK suited).';
    }
    if (P.raiseTo) P.raiseTo = clamp(roundTo(P.raiseTo, unitFor(bb)), Math.min(x.minTo, x.maxTo), x.maxTo);
    if (P.raiseTo >= x.maxTo * 0.9) P.raiseTo = x.maxTo;
    return P;
  }
  const NEUTRAL = { openL: 1, callL: 1, A: 1, Bf: 1, shift: 1 };
  // Frequencies of raise / call / fold for one class under a plan; mods bend the strategy into a playing style
  function planFreq(P, id, m) {
    m = m || NEUTRAL;
    const p = PCT[id] * (m.shift || 1);
    const pr = p / m.openL, pc = p / m.callL;
    let r = topFreq(pr, P.V);
    let c = Math.max(0, topFreq(pc, P.U) - r);
    if (P.bluffs && P.bluffs[id] && r < 1) { const take = Math.min(1 - r, 0.8 * Math.min(1.25, m.Bf)); r += take; c = Math.max(0, c - take); }
    if (m.Bf > 1.2 && P.spot !== 'allin' && P.spot !== 'bbOption') r += (m.Bf - 1.2) * 0.07 * Math.max(0, 1 - r - c);
    if (m.A < 1) { const mv = r * (1 - m.A); r -= mv; c += mv; }
    else if (m.A > 1) { const mv = c * Math.min(1, (m.A - 1) * 0.35); r += mv; c -= mv; }
    if (P.mode === 'allin') { c = topFreq(pc, P.U); r = 0; }
    if (P.spot === 'bbOption') c = 1 - clamp(r, 0, 1);
    r = clamp(r, 0, 1); c = clamp(c, 0, 1 - r);
    return { raise: r, call: c, fold: Math.max(0, 1 - r - c) };
  }
  function preflopStrategy(ctx, mods) {
    const plan = preflopPlan(ctx);
    const raise = new Float32Array(NCLS), call = new Float32Array(NCLS);
    for (let id = 0; id < NCLS; id++) { const f = planFreq(plan, id, mods); raise[id] = f.raise; call[id] = f.call; }
    return { plan, raise, call };
  }
  // Charts for a raise-first-in spot (used by the chart viewer)
  function rfiChart(n, off) { const W = rfiWidth(n, off); const out = new Float32Array(NCLS); for (let id = 0; id < NCLS; id++) out[id] = topFreq(PCT[id], W); return { W, raise: out }; }

  // =====================================================================
  //  BOARD ANALYSIS
  // =====================================================================
  const ST5 = E.straightTable(0x1FFF, 5);
  const biCache = new Map();
  function drawOuts(a, b, board, sc) {
    const cat = sc >> 20;
    let outs = 0, fd = false, sd = 0;
    if (cat < 5 && board.length < 5) {
      for (const hs of [a & 7, b & 7]) {
        let cnt = ((a & 7) === hs ? 1 : 0) + ((b & 7) === hs ? 1 : 0);
        for (const c of board) if ((c & 7) === hs) cnt++;
        if (cnt === 4) { fd = true; break; }
      }
      if (fd) outs += 9;
    }
    if (cat < 4 && board.length < 5) {
      let m = (1 << (a >> 3)) | (1 << (b >> 3)), bm = 0;
      for (const c of board) { m |= 1 << (c >> 3); bm |= 1 << (c >> 3); }
      for (let r = 0; r < 13; r++) if (!(m & (1 << r)) && ST5[m | (1 << r)] >= 0 && ST5[bm | (1 << r)] < 0) sd++;
      outs += sd >= 2 ? 8 : sd === 1 ? 4 : 0;
      if (fd && sd) outs -= 2;
    }
    return { outs, fd, sd };
  }
  function boardInfo(board) {
    const key = board.join(',');
    if (biCache.has(key)) return biCache.get(key);
    const nb = board.length;
    const valid = new Uint8Array(NCOMBO), score = new Int32Array(NCOMBO), made = new Float32Array(NCOMBO), str = new Float32Array(NCOMBO), outs = new Uint8Array(NCOMBO);
    const used = new Uint8Array(104); board.forEach(c => { used[c] = 1; });
    const cards = [0, 0].concat(board);
    const list = [];
    for (let k = 0; k < NCOMBO; k++) {
      if (used[CB1[k]] || used[CB2[k]]) continue;
      valid[k] = 1; cards[0] = CB1[k]; cards[1] = CB2[k];
      score[k] = E.evalHand(cards, nb + 2); list.push(k);
    }
    list.sort((x, y) => score[x] - score[y]);
    const L = list.length;
    for (let i = 0; i < L;) {
      let j = i;
      while (j + 1 < L && score[list[j + 1]] === score[list[i]]) j++;
      const p = ((i + j) / 2 + 0.5) / L;
      for (let t = i; t <= j; t++) made[list[t]] = p;
      i = j + 1;
    }
    for (const k of list) {
      let s = made[k];
      if (nb < 5) {
        const d = drawOuts(CB1[k], CB2[k], board, score[k]);
        outs[k] = d.outs;
        if (d.outs) { const ds = nb === 3 ? 0.30 + d.outs * 0.028 : 0.25 + d.outs * 0.024; s = Math.max(s, ds) + (s > 0.5 ? 0.04 : 0); }
      }
      str[k] = Math.min(1, s);
    }
    const bi = { key, board: board.slice(), valid, score, made, str, outs, list, texture: texture(board) };
    if (biCache.size > 24) biCache.delete(biCache.keys().next().value);
    biCache.set(key, bi);
    return bi;
  }
  const isDraw = (bi, k) => bi.outs[k] >= 8 && bi.made[k] < 0.6;
  function texture(board) {
    if (board.length < 3) return null;
    const ranks = board.map(c => c >> 3), suits = board.map(c => c & 7);
    const sc = {}, rc = {};
    suits.forEach(s => { sc[s] = (sc[s] || 0) + 1; });
    ranks.forEach(r => { rc[r] = (rc[r] || 0) + 1; });
    const maxS = Math.max(...Object.values(sc)), maxR = Math.max(...Object.values(rc));
    const uniq = new Set(ranks);
    let conn = 0;
    for (let lo = -1; lo <= 8; lo++) { let cnt = 0; for (let r = lo; r < lo + 5; r++) if (uniq.has(r < 0 ? 12 : r)) cnt++; if (cnt >= 3) conn++; }
    const high = Math.max(...ranks);
    let wet = 0;
    if (maxS >= 3) wet += 0.45; else if (maxS === 2 && board.length < 5) wet += 0.2;
    wet += Math.min(conn, 3) * 0.15;
    if (maxR >= 2) wet -= 0.1;
    if (high <= 7) wet += 0.05;
    const label = wet >= 0.5 ? 'Wet' : wet >= 0.25 ? 'Semi-wet' : 'Dry';
    const tags = [maxS >= 3 ? (board.length === 3 ? 'monotone' : 'flush possible') : maxS === 2 && board.length < 5 ? 'two-tone (flush draws)' : 'rainbow',
      maxR >= 3 ? 'trips on board' : maxR === 2 ? 'paired' : 'unpaired', conn >= 2 ? 'connected' : conn ? 'straight possible' : 'disconnected', C.RANK_LABEL[high] + '-high'];
    const advice = label === 'Dry' ? 'Dry boards change little from street to street: the preflop raiser can c-bet small (≈⅓ pot) with most of the range.'
      : label === 'Wet' ? 'Wet boards give the caller many draws and two-pairs: bet bigger (⅔–¾ pot) but less often, and check more medium-strength hands.'
        : 'Medium texture: mix small and medium bets; bet more with hands that want protection and with strong draws.';
    return { wet, label, tags, maxS, maxR, conn, high, advice };
  }

  // =====================================================================
  //  RANGES
  // =====================================================================
  // How likely each hand is to take an action postflop (multiplies the range weights — Bayesian narrowing)
  function actionMult(type, s, draw, frac) {
    if (type === 'bet' || type === 'raise') {
      const vt = clamp(0.62 + 0.08 * Math.min(frac, 2) + (type === 'raise' ? 0.08 : 0), 0.6, 0.92);
      if (s >= vt) return 1;
      if (draw) return 0.65;
      if (s < 0.3) return 0.22;
      return 0.12 + 0.18 * (s - 0.3) / Math.max(0.01, vt - 0.3);
    }
    if (type === 'call') return s >= 0.9 ? 0.55 : s >= 0.35 || draw ? 1 : 0.15;
    if (type === 'check') return s >= 0.82 ? 0.35 : 1;
    return 1;
  }
  function observe(hand, i, type, to, before, potBefore) {
    const s = hand.seats[i];
    if (type === 'fold') return;
    if (hand.street === 0) {
      const ctx = preCtx(hand, i);
      const P = preflopPlan(ctx);
      const mult = new Float32Array(NCLS);
      for (let id = 0; id < NCLS; id++) { const f = planFreq(P, id); mult[id] = Math.max(0.02, type === 'raise' ? f.raise : f.call); }
      for (let k = 0; k < NCOMBO; k++) s.range[k] *= mult[CBC[k]];
    } else {
      const bi = boardInfo(hand.board);
      const kind = type === 'raise' ? (before > 0 ? 'raise' : 'bet') : type;
      const frac = type === 'raise' ? (to - before) / Math.max(potBefore, hand.bb) : 0;
      for (let k = 0; k < NCOMBO; k++) if (bi.valid[k]) s.range[k] *= actionMult(kind, bi.str[k], isDraw(bi, k), frac);
    }
    normalizeRange(s.range);
  }
  function normalizeRange(r) { let mx = 0; for (let k = 0; k < NCOMBO; k++) if (r[k] > mx) mx = r[k]; if (mx > 0 && mx < 0.05) for (let k = 0; k < NCOMBO; k++) r[k] /= mx; }
  // Share of all hands a range holds (frequency-weighted), and its per-class weights for the 13×13 grid
  function rangeSummary(range, dead) {
    const cls = new Float32Array(NCLS), cnt = new Float32Array(NCLS);
    let w = 0, n = 0;
    for (let k = 0; k < NCOMBO; k++) {
      if (dead && (dead[CB1[k]] || dead[CB2[k]])) continue;
      const x = range ? range[k] : 1;
      cls[CBC[k]] += x; cnt[CBC[k]]++; w += x; n++;
    }
    let mx = 0;
    for (let id = 0; id < NCLS; id++) { cls[id] = cnt[id] ? cls[id] / cnt[id] : 0; if (cls[id] > mx) mx = cls[id]; }
    return { width: n ? w / n : 0, cls, max: mx };
  }
  // Strength profile of a range on a board: average strength, share of near-nut hands, strong hands, draws and air
  function rangeProfile(range, bi, dead) {
    let w = 0, avg = 0, nut = 0, strong = 0, draws = 0, air = 0;
    for (const k of bi.list) {
      if (dead && (dead[CB1[k]] || dead[CB2[k]])) continue;
      const x = range ? range[k] : 1;
      if (x <= 0) continue;
      w += x; avg += x * bi.str[k];
      if (bi.made[k] >= 0.9) nut += x;
      if (bi.str[k] >= 0.7) strong += x;
      if (isDraw(bi, k)) draws += x;
      if (bi.str[k] < 0.3) air += x;
    }
    return w ? { avg: avg / w, nut: nut / w, strong: strong / w, draws: draws / w, air: air / w } : { avg: 0, nut: 0, strong: 0, draws: 0, air: 0 };
  }
  // Where a hand sits inside its own range: the share of the range (by weight) that is stronger
  function rangeRank(range, bi, k, dead) {
    let w = 0, above = 0;
    const me = bi.str[k];
    for (const j of bi.list) {
      if (dead && (dead[CB1[j]] || dead[CB2[j]])) continue;
      const x = range ? range[j] : 1;
      w += x; if (bi.str[j] > me) above += x; else if (bi.str[j] === me) above += x / 2;
    }
    return w ? above / w : 0.5;
  }

  // =====================================================================
  //  WEIGHTED MONTE CARLO EQUITY
  // =====================================================================
  function makeSampler(range, dead, strOf) {
    const idx = [], cum = [];
    let tot = 0;
    for (let k = 0; k < NCOMBO; k++) {
      const w = range ? range[k] : 1;
      if (w <= 0 || dead[CB1[k]] || dead[CB2[k]]) continue;
      tot += w; idx.push(k); cum.push(tot);
    }
    const I = Int16Array.from(idx), CU = Float64Array.from(cum), n = I.length;
    const ord = Array.from(I).sort((a, b) => strOf(b) - strOf(a));
    const qs = new Float32Array(n), qc = new Float64Array(n);
    let acc = 0;
    ord.forEach((k, t) => { acc += range ? range[k] : 1; qs[t] = strOf(k); qc[t] = acc; });
    return {
      n, total: tot, strOf,
      sample(rng) {
        const x = rng() * tot;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (CU[mid] < x) lo = mid + 1; else hi = mid; }
        return I[lo];
      },
      // strength above which the strongest d (by weight) of this range lies
      threshold(d) {
        if (!n || d >= 0.999) return -1;
        if (d <= 0) return 2;
        const target = d * tot;
        let lo = 0, hi = n - 1;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (qc[mid] < target) lo = mid + 1; else hi = mid; }
        return qs[lo];
      }
    };
  }
  function samplersFor(hand, i, mode) {
    const me = hand.seats[i];
    const dead = new Uint8Array(104);
    me.cards.forEach(c => { dead[c] = 1; });
    hand.board.forEach(c => { dead[c] = 1; });
    const bi = hand.board.length ? boardInfo(hand.board) : null;
    const strOf = bi ? (k => bi.str[k]) : preStr;
    return hand.seats.filter(s => s !== me && !s.folded).map(s => {
      const r = mode === 'none' ? null : mode === 'pre' ? (s.preRange || s.range) : s.range;
      const smp = makeSampler(r, dead, strOf);
      smp.seat = s.i;
      return smp;
    });
  }
  // Generator so the table's coach can run it in time slices; bots drain it synchronously.
  function* equityGen(spec, out) {
    const hero = spec.hero, board = spec.board, S = spec.samplers, iters = spec.iters, rng = spec.rng || GS.util.fastRand;
    const k = S.length, nb = board.length, need = 5 - nb;
    const known = new Uint8Array(104);
    hero.forEach(c => { known[c] = 1; }); board.forEach(c => { known[c] = 1; });
    const rest = C.STD52.filter(c => !known[c]), L = rest.length;
    const mark = new Int32Array(104);
    const h7 = new Array(7), o7 = new Array(7), oc = new Int16Array(2 * k);
    for (let t = 0; t < nb; t++) h7[2 + t] = board[t];
    const share = new Float32Array(iters), ostr = new Float32Array(iters * k), cats = new Float64Array(12);
    let win = 0, tie = 0, sum = 0;
    Object.assign(out, { k, share, ostr, n: 0, eq: 0, progress: 0, done: false });
    for (let it = 0; it < iters; it++) {
      const stamp = it + 1;
      for (let i = 0; i < k; i++) {
        const sm = S[i];
        let ok = false;
        if (sm.n) for (let tries = 0; tries < 30 && !ok; tries++) {
          const cb = sm.sample(rng), a = CB1[cb], b = CB2[cb];
          if (mark[a] === stamp || mark[b] === stamp) continue;
          mark[a] = mark[b] = stamp; oc[2 * i] = a; oc[2 * i + 1] = b; ostr[it * k + i] = sm.strOf(cb); ok = true;
        }
        if (!ok) {
          let a, b;
          do { a = rest[(rng() * L) | 0]; } while (mark[a] === stamp);
          mark[a] = stamp;
          do { b = rest[(rng() * L) | 0]; } while (mark[b] === stamp);
          mark[b] = stamp; oc[2 * i] = a; oc[2 * i + 1] = b; ostr[it * k + i] = 0.5;
        }
      }
      for (let t = 0; t < need; t++) { let c; do { c = rest[(rng() * L) | 0]; } while (mark[c] === stamp); mark[c] = stamp; h7[2 + nb + t] = c; }
      h7[0] = hero[0]; h7[1] = hero[1];
      const hs = E.evalHand(h7, 7);
      for (let t = 2; t < 7; t++) o7[t] = h7[t];
      let max = hs, cnt = 1;
      for (let i = 0; i < k; i++) {
        o7[0] = oc[2 * i]; o7[1] = oc[2 * i + 1];
        const os = E.evalHand(o7, 7);
        if (os > max) { max = os; cnt = 1; } else if (os === max) cnt++;
      }
      const sh = hs === max ? 1 / cnt : 0;
      share[it] = sh; sum += sh;
      if (sh === 1) win++; else if (sh > 0) tie++;
      cats[hs >> 20]++;
      if ((it & 255) === 255 && it + 1 < iters) { out.n = it + 1; out.eq = sum / (it + 1); out.progress = (it + 1) / iters; yield; }
    }
    const n = iters;
    Object.assign(out, { n, eq: sum / n, win: win / n, tie: tie / n, lose: 1 - (win + tie) / n, cats: Array.from(cats, x => x / n), progress: 1, done: true });
  }
  function equitySync(spec) { const out = {}; const g = equityGen(spec, out); while (!g.next().done); return out; }
  // Equity in the deals where at least one opponent holds a hand inside its calling range (strength ≥ thr[i])
  function condEq(res, thr) {
    const k = res.k, n = res.n;
    let s = 0, m = 0;
    for (let it = 0; it < n; it++) {
      for (let i = 0; i < k; i++) if (res.ostr[it * k + i] >= thr[i]) { s += res.share[it]; m++; break; }
    }
    if (m >= 30) return s / m;
    return (s + res.eq * 0.5 * 10) / (m + 10);
  }

  // =====================================================================
  //  OPTIONS AND THE EV MODEL
  // =====================================================================
  function spotOf(hand, i) {
    const s = hand.seats[i], L = legal(hand, i);
    const opp = hand.seats.filter(o => o !== s && !o.folded);
    const ip = opp.every(o => postOrder(hand.n, o.off) < postOrder(hand.n, s.off));
    const cover = Math.max(0, ...opp.map(o => o.bet + o.stack));
    return { potNow: potOf(hand), toCall: L.toCall, callAmt: L.callAmt, bet: s.bet, currentBet: hand.currentBet, stack: s.stack, street: hand.street, ip, nOpp: opp.length, cover, bb: hand.bb, L };
  }
  // The menu of actions (with standard sizes) for the seat to act
  function optionList(hand, i, plan) {
    const s = hand.seats[i], L = legal(hand, i), bb = hand.bb, u = hand.unit;
    const pot = potOf(hand);
    const out = [];
    if (!L.canCheck) out.push({ key: 'fold', type: 'fold', label: 'Fold' });
    if (L.canCheck) out.push({ key: 'check', type: 'check', label: 'Check' });
    else out.push({ key: 'call', type: 'call', to: round2(s.bet + L.callAmt), label: (L.callAmt >= s.stack ? 'Call all-in ' : 'Call ') + fmtMoney(L.callAmt) });
    if (!L.canRaise) return out;
    const tos = [];
    if (hand.street === 0) {
      const raises = hand.pre.filter(r => r.type === 'raise').length;
      const limpers = raises ? 0 : hand.pre.filter(r => r.type === 'call').length;
      if (!raises) [2, 2.5, 3, 4].forEach(x => tos.push({ to: (x + limpers) * bb, tag: (x + limpers) + 'bb' }));
      else {
        const lastTo = hand.currentBet;
        (raises === 1 ? [3, 4] : [2.2, 2.5]).forEach(x => tos.push({ to: x * lastTo, tag: x + '×' }));
      }
      if (plan && plan.raiseTo) tos.push({ to: plan.raiseTo, tag: 'chart' });
    } else if (hand.currentBet <= 0) {
      [[0.33, '⅓ pot'], [0.5, '½ pot'], [0.75, '¾ pot'], [1, 'pot'], [1.5, '1.5× pot']].forEach(([f, t]) => tos.push({ to: f * pot, tag: t, frac: f }));
    } else {
      [[2.5, '2.5×'], [3.5, '3.5×']].forEach(([x, t]) => tos.push({ to: x * hand.currentBet, tag: t }));
    }
    const seen = new Set();
    tos.forEach(o => {
      let to = clamp(roundTo(o.to, u), L.minTo, L.maxTo);
      if (to >= L.maxTo - u * 0.5) return;
      if (seen.has(to)) return;
      seen.add(to);
      const isBet = hand.currentBet <= 0;
      out.push({ key: 'r' + to, type: 'raise', to, tag: o.tag, frac: o.frac, label: (isBet ? 'Bet ' : 'Raise to ') + fmtMoney(to), sizeTxt: hand.street === 0 ? round2(to / bb) + 'bb' : o.tag });
    });
    out.push({ key: 'allin', type: 'raise', to: L.maxTo, allIn: true, label: 'All-in ' + fmtMoney(L.maxTo), sizeTxt: 'all-in' });
    return out;
  }
  // EV (in $, from now on — chips already in the pot are sunk) of each option, from equity vs the opponents' ranges.
  // Opponents are assumed to defend just enough (MDF) that a pure bluff breaks even: fold = risk / (risk + pot).
  function evaluate(hand, i, opts, res, samplers, cfg) {
    cfg = cfg || {};
    const sp = spotOf(hand, i);
    const me = hand.seats[i];
    let R = sp.street === 0 ? (sp.ip ? 0.92 : 0.8) : sp.street === 3 ? 1 : (sp.ip ? 1 : 0.9);
    if (sp.street > 0 && sp.street < 3) { const bi = boardInfo(hand.board); const k = comboOf(me.cards[0], me.cards[1]); if (isDraw(bi, k)) R = Math.min(1.1, R * 1.12); }
    const eq = res.eq, P = sp.potNow;
    const foldAdj = cfg.foldAdj || 1;
    return opts.map(o => {
      if (o.type === 'fold') return { ev: 0 };
      if (o.type === 'check') return { ev: R * eq * P, eqUsed: eq, R };
      if (o.type === 'call') {
        const c = sp.callAmt, allIn = c >= sp.stack - 0.004;
        const potEff = P - (sp.toCall - c);
        const e = allIn || sp.street === 3 ? eq : R * eq;
        return { ev: e * (potEff + c) - c, eqUsed: e, need: c / (potEff + c), R };
      }
      let X = Math.min(o.to, sp.bet + sp.stack);
      if (X > sp.cover) X = Math.max(sp.currentBet, sp.cover);
      const A = Math.max(0, X - sp.bet), Cv = Math.max(0, X - sp.currentBet);
      const fold = clamp(A / (P + A) * foldAdj, 0, 0.95);
      const d = 1 - fold;
      const di = 1 - Math.pow(1 - d, 1 / Math.max(1, samplers.length));
      const thr = samplers.map(sm => sm.threshold(di));
      const ec = condEq(res, thr);
      const allIn = X >= sp.bet + sp.stack - 0.004;
      const e = allIn || sp.street === 3 ? ec : ec * (sp.ip ? 1 : 0.95);
      return { ev: fold * P + (1 - fold) * (e * (P + A + Cv) - A), fold, eqCall: ec, risk: A, alpha: A / (P + A) };
    });
  }
  // A mixed strategy from the EVs: options close to the best share the frequency (softmax, temperature ∝ pot)
  function mixFrom(evs, pot, bb, temp) {
    const T = Math.max((temp || 0.035) * pot, 0.04 * bb);
    const best = Math.max(...evs);
    let w = evs.map(e => Math.exp((e - best) / T));
    let s = w.reduce((a, x) => a + x, 0);
    w = w.map(x => x / s);
    w = w.map(x => (x < 0.04 ? 0 : x));
    s = w.reduce((a, x) => a + x, 0) || 1;
    return w.map(x => x / s);
  }
  function grade(loss, pot, bb) {
    const rel = loss / Math.max(pot, 2 * bb);
    if (loss <= 1e-6) return { key: 'best', name: 'Best', correct: true };
    if (rel <= 0.025) return { key: 'good', name: 'Good', correct: true };
    if (rel <= 0.08) return { key: 'inacc', name: 'Inaccuracy', correct: false };
    if (rel <= 0.22) return { key: 'mistake', name: 'Mistake', correct: false };
    return { key: 'blunder', name: 'Blunder', correct: false };
  }
  // Chart frequencies mapped onto the option menu (raise goes to the size closest to the chart's size)
  function chartMix(f, opts, plan) {
    const mix = opts.map(() => 0);
    const iFold = opts.findIndex(o => o.type === 'fold'), iPass = opts.findIndex(o => o.type === 'check' || o.type === 'call');
    if (iFold >= 0) mix[iFold] += f.fold; else mix[iPass] += f.fold;
    mix[iPass] += f.call;
    const rs = opts.map((o, j) => [o, j]).filter(([o]) => o.type === 'raise');
    if (rs.length) {
      let bestJ = rs[0][1], bd = Infinity;
      rs.forEach(([o, j]) => { const d = Math.abs(o.to - (plan.raiseTo || o.to)); if (d < bd) { bd = d; bestJ = j; } });
      mix[bestJ] += f.raise;
    } else mix[iPass] += f.raise;
    return mix;
  }

  // =====================================================================
  //  BOTS
  // =====================================================================
  const STYLES = {
    gto: {
      name: 'Balanced', short: 'GTO', icon: '🤖',
      desc: 'Plays the same balanced baseline the coach recommends, mixing traps, bluffs and value cleanly.',
      openL: 1, callL: 1, A: 1, Bf: 1, fold: 0, sizeF: 1,
      limp: 0, cbet: 1.0, trap: 0.35, donk: 0.08, drawAgg: 0.55, riverBluff: 0.45, tiltRate: 0.1, pace: 1.0,
      tip: 'No big leak to attack — play solid, balanced poker and take the small edges.',
      quips: {
        allIn: ['Putting you to the test.', 'Standard spot.', 'Pot committed.'],
        bigBet: ['Applying maximum pressure.', 'Polarized here.', 'Your move.'],
        trap: ['Nice bet — I raise.', 'Walked right into it.'],
        bigWin: ['Good hand.', 'Math holds up.', 'Nice pot.'],
        bluffShow: ['Gotta keep my range balanced.', 'Needed some bluffs there.'],
        goodFold: ['Too thin to call.', 'Nice bet.'],
        tilt: ['Variance happens.'],
        limp: ['Just completing.'],
        drawHit: ['Equity realized.']
      }
    },
    tag: {
      name: 'Tight-Aggressive', short: 'TAG', icon: '🦈',
      desc: 'Disciplined preflop, relentless postflop. C-bets dry boards, punishes weakness, rarely limps.',
      openL: 0.84, callL: 0.78, A: 1.35, Bf: 0.92, fold: 0.08, sizeF: 1.02,
      limp: 0, cbet: 1.3, trap: 0.25, donk: 0.1, drawAgg: 0.7, riverBluff: 0.35, tiltRate: 0.35, pace: 0.95,
      tip: 'Its raises are value-heavy: fold marginal hands to its 3-bets, but steal its blinds — it folds a lot preflop.',
      quips: {
        allIn: ['All-in. Show me what you got.', 'Let’s play for stacks.'],
        bigBet: ['Make it expensive to draw.', 'Pay to see the next one.'],
        trap: ['Springing the trap.', 'Not letting you off cheap.'],
        bigWin: ['Patience pays off.', 'Clean spot.', 'Thanks for the chips.'],
        bluffShow: ['Had to take a stab.', 'Couldn’t let you have that one.'],
        goodFold: ['I’ll pick a better spot.', 'You probably got it.'],
        tilt: ['Unbelievable runout…', 'Alright, no more Mr. Nice Guy.'],
        limp: ['I’ll see a cheap one.'],
        drawHit: ['Bingo. Just what I needed.']
      }
    },
    lag: {
      name: 'Loose-Aggressive', short: 'LAG', icon: '🔥',
      desc: 'Wide ranges, relentless barrels, and fearless semi-bluffs. Hard to put on a hand.',
      openL: 1.45, callL: 1.18, A: 1.5, Bf: 1.5, fold: -0.05, sizeF: 1.12,
      limp: 0.05, cbet: 1.45, trap: 0.3, donk: 0.3, drawAgg: 0.85, riverBluff: 0.72, tiltRate: 0.65, pace: 0.8,
      tip: 'Wide and aggressive: call down lighter, 3-bet your strong hands for value, and let it bluff into you.',
      quips: {
        allIn: ['Ship it! Hope you brought a helmet.', 'All the chips — you calling?'],
        bigBet: ['Heat’s turning up.', 'Can you call another barrel?', 'Let’s gamble.'],
        trap: ['Surprise! Back-raise.', 'Thought I was weak, huh?'],
        bigWin: ['Too easy!', 'No guts, no glory.', 'I run this table.'],
        bluffShow: ['Air ball! Haha!', 'You folded the best hand!', 'Gotcha!'],
        goodFold: ['Fine, take it this time.', 'I’ll get it back next hand.'],
        tilt: ['Oh, it’s ON now.', 'Running so cold… time to press.'],
        limp: ['Keeping it spicy.'],
        drawHit: ['Boom! Called it!']
      }
    },
    nit: {
      name: 'Nit (Rock)', short: 'NIT', icon: '🪨',
      desc: 'Ultra-patient: waits for premiums, rarely bluffs, folds fast when the board gets scary.',
      openL: 0.6, callL: 0.68, A: 0.62, Bf: 0.25, fold: 0.32, sizeF: 0.9,
      limp: 0.08, cbet: 0.75, trap: 0.15, donk: 0.15, drawAgg: 0.2, riverBluff: 0.1, tiltRate: 0.25, pace: 1.25,
      tip: 'Bluff it relentlessly — it folds too much. When it bets or raises big, believe it and fold medium hands.',
      quips: {
        allIn: ['I have the goods.', 'I don’t do this lightly.'],
        bigBet: ['You really don’t want to call this.', 'I’ve got a real hand here.'],
        trap: ['I couldn’t fold this.', 'Waited all night for this one.'],
        bigWin: ['Slow and steady.', 'That’s why we wait for hands.'],
        bluffShow: ['Even a rock bluffs once a year.'],
        goodFold: ['Too rich for my blood.', 'Not worth the risk.', 'You can have it.'],
        tilt: ['Every time I get a hand…', 'So sick of these boards.'],
        limp: ['Just looking at the flop.'],
        drawHit: ['Finally caught a card.']
      }
    },
    station: {
      name: 'Calling Station', short: 'FISH', icon: '📞',
      desc: 'Loose-passive: open-limps often, calls down with any pair or draw, and seldom raises.',
      openL: 1.55, callL: 2.4, A: 0.45, Bf: 0.28, fold: -0.35, sizeF: 0.88,
      limp: 0.62, cbet: 0.6, trap: 0.15, donk: 0.55, drawAgg: 0.2, riverBluff: 0.12, tiltRate: 0.5, pace: 0.9,
      tip: 'Never bluff it. Value-bet thinner and bigger — it pays off with weak pairs and draws.',
      quips: {
        allIn: ['I’ve got a feeling about this one!', 'Put me all-in, let’s see!'],
        bigBet: ['Ooh, I hit something!', 'Gotta bet this one.'],
        trap: ['Wait, I actually have a monster!'],
        bigWin: ['Haha, told you I was good!', 'Never fold a pair!', 'I knew you were bluffing!'],
        bluffShow: ['Wait, I didn’t even have a pair?'],
        goodFold: ['Aw man, I really wanted to call.', 'Okay fine, I fold…'],
        tilt: ['I’m calling EVERYTHING now.', 'Stop bluffing me!'],
        limp: ['Let’s see a flop!', 'Just a call, keep it friendly.', 'I’ll limp in.'],
        drawHit: ['Got there! Never doubt the river!']
      }
    },
    maniac: {
      name: 'Maniac', short: 'MANIAC', icon: '💥',
      desc: 'Pure chaos: raises any two cards, overbets constantly, and tilts at the drop of a hat.',
      openL: 2.2, callL: 1.55, A: 2.4, Bf: 2.5, fold: -0.22, sizeF: 1.5,
      limp: 0.02, cbet: 1.75, trap: 0.1, donk: 0.7, drawAgg: 0.95, riverBluff: 0.88, tiltRate: 0.95, pace: 0.65,
      tip: 'Let it hang itself: check strong hands to it, call down wider, and don’t try to bluff it.',
      quips: {
        allIn: ['ALL IN! Let’s flip coins!', 'YOLO! Call me if you dare!', 'SHOVE!'],
        bigBet: ['BOOM! Pot-sized chaos!', 'Raise it up! Who’s scared?', 'Max pain!'],
        trap: ['Check-raise! BOOM!', 'Got you right where I want you!'],
        bigWin: ['MWAHAHA! Bow down!', 'Any two cards can win!', 'SHIP IT TO ME!'],
        bluffShow: ['7-high like a BOSS!', 'Nothing! Pure air! Haha!', 'Bluffed you off the table!'],
        goodFold: ['Ugh, fine. Next hand I’m raising blind.'],
        tilt: ['REBUY! I’m coming for EVERY chip!', 'NO WAY! Next hand is WAR!'],
        limp: ['Sneaky limp…'],
        drawHit: ['SUCKOUT CITY!']
      }
    },
    trapper: {
      name: 'Trapper', short: 'TRAP', icon: '🕷️',
      desc: 'Deceptive and patient: slow-plays monsters on dry boards and springs check-raises on later streets.',
      openL: 0.92, callL: 1.15, A: 0.95, Bf: 0.7, fold: 0.04, sizeF: 1.15,
      limp: 0.14, cbet: 0.68, trap: 0.85, donk: 0.08, drawAgg: 0.45, riverBluff: 0.3, tiltRate: 0.3, pace: 1.2,
      tip: 'Don’t get lulled by its checks — its check-raises are heavily weighted to monsters. Take free cards with draws.',
      quips: {
        allIn: ['Checkmate.', 'The trap is sprung.'],
        bigBet: ['Time to collect.', 'Now let’s build a pot.'],
        trap: ['Step into my parlor…', 'Did you really think I checked weak?', 'Gotcha. Check-raise.'],
        bigWin: ['Hook, line, and sinker.', 'Set the snare, caught the prize.'],
        bluffShow: ['Had to sell the story.', 'Even a spider spins a fake web.'],
        goodFold: ['Not taking that bait.', 'Well played.'],
        tilt: ['You slipped the snare… won’t happen again.'],
        limp: ['Just watching quietly.'],
        drawHit: ['Quietly got there.']
      }
    },
    gambler: {
      name: 'Action Gambler', short: 'GAMB', icon: '🎰',
      desc: 'Loves suited connectors, limps to hit big flops, chases every draw, and fires hard when draws hit or miss.',
      openL: 1.65, callL: 1.65, A: 1.25, Bf: 1.35, fold: -0.18, sizeF: 1.22,
      limp: 0.42, cbet: 1.1, trap: 0.25, donk: 0.5, drawAgg: 0.75, riverBluff: 0.58, tiltRate: 0.75, pace: 0.8,
      tip: 'Charges draws poorly: bet big with made hands to deny equity, and brace for bluffs when draws miss.',
      quips: {
        allIn: ['Spin the wheel! All-in!', 'One time, dealer!'],
        bigBet: ['Let’s make this pot interesting!', 'Gambling time!'],
        trap: ['Jackpot! Raising it up!'],
        bigWin: ['CHA-CHING! Dealer’s my best friend!', 'Can’t win if you don’t gamble!'],
        bluffShow: ['Missed my draw, had to fire!', 'Worth a shot, right?'],
        goodFold: ['Even I can’t call that one.', 'Bricks everywhere…'],
        tilt: ['I’m due for a heater! Let’s run it up!', 'Deck owes me one!'],
        limp: ['Suited cards! Gotta see a flop.', 'Cheap ticket to the lottery.'],
        drawHit: ['ONE TIME! Boom, got there!']
      }
    }
  };
  const LEVELS = {
    beginner: { name: 'Beginner', short: 'Beg', stars: 1, iters: 160, ranges: 'none', noise: 0.35, temp: 0.24, mistake: 0.08, evNoise: 0.18,
      desc: 'Thinks only about its own cards: ignores ranges and often misjudges pot odds.' },
    intermediate: { name: 'Intermediate', short: 'Int', stars: 2, iters: 300, ranges: 'pre', noise: 0.18, temp: 0.12, mistake: 0.04, evNoise: 0.08,
      desc: 'Uses pot odds and preflop ranges, but does not narrow ranges after the flop.' },
    advanced: { name: 'Advanced', short: 'Adv', stars: 3, iters: 550, ranges: 'full', noise: 0.08, temp: 0.06, mistake: 0.015, evNoise: 0.03,
      desc: 'Narrows every opponent’s range street by street; small mistakes and light adaptation.' },
    expert: { name: 'Expert', short: 'Exp', stars: 4, iters: 900, ranges: 'full', noise: 0.03, temp: 0.03, mistake: 0, evNoise: 0, exploit: true,
      desc: 'Accurate ranges and EVs, and adapts to your VPIP, aggression and fold-to-bet tendencies.' }
  };
  const BOT_NAMES = ['Ava', 'Ben', 'Chloe', 'Diego', 'Elena', 'Felix', 'Grace', 'Hiro', 'Ines', 'Jonas', 'Kira', 'Leo'];
  function gauss(rng) { let u = 0, v = 0; while (u === 0) u = rng(); v = rng(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  function pickWeighted(ws, rng) { let t = ws.reduce((a, x) => a + Math.max(0, x), 0), x = rng() * t; for (let j = 0; j < ws.length; j++) { x -= Math.max(0, ws[j]); if (x < 0) return j; } return ws.length - 1; }
  const isAggr = o => o.type === 'raise';

  // Persistent per-bot emotional state (tilt & heater) across hands
  function newMood() { return { tilt: 0, heater: 0, streak: 0, lastDeltaBB: 0 }; }
  function updateMood(mood, styleKey, netBB, showdown, wonPot) {
    if (!mood) return;
    const style = STYLES[styleKey] || STYLES.gto;
    const rate = style.tiltRate !== undefined ? style.tiltRate : 0.4;
    // natural decay each hand
    mood.tilt = Math.max(0, mood.tilt * 0.72 - 0.04);
    mood.heater = Math.max(0, mood.heater * 0.78 - 0.03);
    mood.lastDeltaBB = netBB;
    if (netBB <= -15) {
      const impact = clamp((-netBB - 10) / 55, 0.12, 0.75) * (showdown ? 1.25 : 0.9) * rate;
      mood.tilt = clamp(mood.tilt + impact, 0, 1);
      mood.heater = Math.max(0, mood.heater - 0.4);
      mood.streak = Math.min(0, mood.streak) - 1;
    } else if (wonPot && netBB >= 10) {
      const boost = clamp(netBB / 60, 0.15, 0.6);
      mood.heater = clamp(mood.heater + boost, 0, 1);
      mood.tilt = Math.max(0, mood.tilt - 0.35);
      mood.streak = Math.max(0, mood.streak) + 1;
    } else if (netBB < -5) {
      mood.tilt = clamp(mood.tilt + 0.08 * rate, 0, 1);
    }
  }
  function moodInfo(mood) {
    if (!mood) return { key: 'calm', icon: '', label: 'Calm' };
    if (mood.tilt >= 0.65) return { key: 'steaming', icon: '🤬', label: 'Steaming (on tilt)' };
    if (mood.tilt >= 0.32) return { key: 'tilted', icon: '😤', label: 'Tilted' };
    if (mood.heater >= 0.55 || mood.streak >= 3) return { key: 'heater', icon: '✨', label: 'On a heater' };
    return { key: 'calm', icon: '', label: 'Calm' };
  }
  function pickQuip(styleKey, event, rng) {
    const s = STYLES[styleKey] || STYLES.gto;
    const pool = s.quips && s.quips[event];
    if (!pool || !pool.length) return '';
    return pool[((rng || GS.util.cryptoRand)() * pool.length) | 0];
  }

  // Hero's tendency to fold to bets as an expert bot sees it (1 = normal)
  function heroFoldFactor(hand) {
    const h = hand.heroIdx >= 0 ? hand.seats[hand.heroIdx] : null;
    if (!h || h.folded || !h.st || h.st.faced < 6) return 1;
    return clamp((h.st.foldF / h.st.faced) / 0.42, 0.6, 1.6);
  }
  // Broader opponent profile of Hero for Expert / Advanced bots
  function heroProfile(hand) {
    const h = hand.heroIdx >= 0 ? hand.seats[hand.heroIdx] : null;
    if (!h || h.folded || !h.st || h.st.hands < 8) return { known: false, foldFactor: 1, vpip: 0.25, pfr: 0.18, af: 2.2, tag: 'unknown' };
    const st = h.st;
    const vpip = st.vpip / st.hands;
    const pfr = st.pfr / st.hands;
    const af = st.calls ? st.agg / st.calls : (st.agg > 2 ? 4 : 2);
    const foldFactor = st.faced >= 6 ? clamp((st.foldF / st.faced) / 0.42, 0.6, 1.6) : 1;
    let tag = 'balanced';
    if (vpip < 0.17) tag = 'nit';
    else if (vpip > 0.38 && af < 1.3) tag = 'station';
    else if (vpip > 0.36 && af >= 2.2) tag = 'lag';
    else if (af >= 3.2) tag = 'aggro';
    return { known: true, foldFactor, vpip, pfr, af, tag };
  }

  // Decide for bot seat i. Returns { type, to, why, eq, think, quipTag }
  function botDecide(hand, i, rng) {
    rng = rng || GS.util.cryptoRand;
    const s = hand.seats[i];
    const style = STYLES[s.style] || STYLES.gto, lvl = LEVELS[s.level] || LEVELS.intermediate;
    const mood = s.mood || { tilt: 0, heater: 0, streak: 0 };
    const tilt = mood.tilt || 0, heater = mood.heater || 0;
    const pace = style.pace || 1;
    const L = legal(hand, i);
    const opts = optionList(hand, i);
    const hp = (lvl.exploit || s.level === 'advanced') ? heroProfile(hand) : { known: false, foldFactor: 1, tag: 'unknown' };
    const exploitScale = lvl.exploit ? 1 : (s.level === 'advanced' ? 0.45 : 0);

    // Effective style parameters bent by tilt & heater
    const effOpenL = style.openL * (1 + tilt * 0.35 + heater * 0.1);
    const effCallL = style.callL * (1 + tilt * 0.28 + heater * 0.06);
    const effA = style.A * (1 + tilt * 0.4 + heater * 0.12);
    const effBf = style.Bf * (1 + tilt * 0.55 + heater * 0.12);
    const effFold = style.fold - tilt * 0.18;
    const effSizeF = style.sizeF * (1 + tilt * 0.18);

    if (lvl.mistake && rng() < lvl.mistake * (1 + tilt * 0.8)) {
      const pool = opts.filter(o => o.type !== 'fold' || !L.canCheck);
      const o = pool[(rng() * pool.length) | 0];
      return { type: o.type, to: o.to, think: 0.55 * pace, why: 'A loose, impulsive play (' + lvl.name.toLowerCase() + (tilt >= 0.32 ? ', tilted' : '') + ' mistake).' };
    }

    if (hand.street === 0) {
      const ctx = preCtx(hand, i);
      const plan = preflopPlan(ctx);
      const cls = classOf(s.cards[0], s.cards[1]);
      const name = CLS_NAME[cls];
      if (plan.mode !== 'allin') {
        const shift = Math.exp(gauss(rng) * lvl.noise);
        let openL = effOpenL, callL = effCallL, A = effA, Bf = effBf;
        // Expert/Advanced preflop adjustment against Hero's tendencies
        if (hp.known && exploitScale > 0) {
          if (hp.tag === 'nit' && ctx.raises === 0 && (ctx.pos === 'BTN' || ctx.pos === 'CO' || ctx.pos === 'SB')) {
            openL *= 1 + 0.25 * exploitScale; // steal blinds more from a nit
          } else if (hp.tag === 'station' && ctx.raises === 1) {
            Bf *= 1 - 0.35 * exploitScale; // fewer light 3-bet bluffs vs a station
          } else if (hp.tag === 'lag' && ctx.raises === 1 && ctx.opener === hand.heroIdx) {
            callL *= 1 + 0.2 * exploitScale; // defend wider vs a LAG hero
          }
        }
        const f = planFreq(plan, cls, { openL, callL, A, Bf, shift });
        const u = rng();

        // Realistic open-limping for passive / splashy styles (Calling Station, Action Gambler, occasional Nit/Trapper)
        const limpRate = (style.limp || 0) * (1 + tilt * 0.2);
        const canOpenLimp = ctx.raises === 0 && !ctx.isBB && !L.canCheck && limpRate > 0.02;
        if (canOpenLimp) {
          const limpWidth = clamp(plan.V * openL * 1.55, 0.18, 0.72);
          const inLimpBand = PCT[cls] <= limpWidth;
          // Suited connectors / small pairs / Ax suited are especially tempting to limp for gamblers & stations
          const spec = CLS_KIND[cls] === 0 || (CLS_KIND[cls] === 1 && (CLS_HI[cls] === 12 || CLS_HI[cls] - CLS_LO[cls] <= 2));
          if (inLimpBand && PCT[cls] > 0.07 && rng() < limpRate * (spec ? 1.2 : 0.85) && u >= f.raise * 0.55) {
            return {
              type: 'call', think: 0.65 * pace, quipTag: rng() < 0.22 ? 'limp' : null,
              why: plan.label + ': open-limps ' + name + ' (' + style.name.toLowerCase() + ' likes seeing cheap flops).'
            };
          }
        }

        if (u < f.raise && L.canRaise) {
          let to = plan.raiseTo * (effSizeF > 1 ? 1 + (effSizeF - 1) * (0.4 + 0.6 * rng()) : 1);
          if (to >= L.maxTo * 0.75) to = L.maxTo;
          const isAllIn = to >= L.maxTo - hand.unit * 0.5;
          const think = (ctx.raises >= 2 ? 1.25 : 0.85) * pace;
          const why = plan.label + ': ' + (topFreq(PCT[cls], plan.V) > 0.5 ? name + ' is in the value range.' :
            plan.bluffs && plan.bluffs[cls] ? name + ' is a good bluff candidate.' :
              tilt >= 0.32 ? name + ' — playing looser and pressing while tilted.' :
                name + ' — ' + style.name.toLowerCase() + ' style widens the raising range.');
          return { type: 'raise', to, think, quipTag: isAllIn ? 'allIn' : (ctx.raises >= 2 && rng() < 0.35 ? 'bigBet' : null), why };
        }
        if (u < f.raise + f.call || L.canCheck) {
          const think = (L.canCheck ? 0.5 : ctx.raises >= 2 ? 1.3 : 0.8) * pace;
          return {
            type: L.canCheck ? 'check' : 'call', think,
            why: plan.label + ': ' + (L.canCheck ? 'checks the option.' :
              name + (topFreq(PCT[cls], plan.U) > 0.5 ? ' is in the calling range.' :
                ' — calls looser than GTO (' + style.name.toLowerCase() + (tilt >= 0.32 ? ', tilted' : '') + ').'))
          };
        }
        // Snap-fold obvious trash preflop, tank slightly with borderline hands
        const borderline = Math.abs(PCT[cls] - Math.max(plan.V, plan.U)) < 0.08;
        const think = (borderline ? 0.85 : 0.38) * pace;
        return {
          type: 'fold', think, quipTag: ctx.raises >= 2 && borderline && rng() < 0.25 ? 'goodFold' : null,
          why: plan.label + ': ' + name + ' is outside the continuing range.'
        };
      }
    }

    // Equity-based decision (postflop, and preflop all-ins)
    const smp = samplersFor(hand, i, lvl.ranges);
    const res = equitySync({ hero: s.cards, board: hand.board, samplers: smp, iters: lvl.iters, rng: GS.util.fastRand });
    const foldAdj = lvl.exploit && hand.heroIdx >= 0 && !hand.seats[hand.heroIdx].folded
      ? heroFoldFactor(hand)
      : (hp.known && exploitScale > 0 ? 1 + (hp.foldFactor - 1) * exploitScale : 1);
    const evs = evaluate(hand, i, opts, res, smp, { foldAdj });
    const pot = potOf(hand);
    const sp = spotOf(hand, i);

    // Postflop board & hand texture awareness
    const bi = hand.board.length >= 3 ? boardInfo(hand.board) : null;
    const combo = comboOf(s.cards[0], s.cards[1]);
    const made = bi ? bi.made[combo] : res.eq;
    const draw = bi ? isDraw(bi, combo) : false;
    const outs = bi ? bi.outs[combo] : 0;
    const isDry = bi && bi.texture && bi.texture.label === 'Dry';
    const isWet = bi && bi.texture && bi.texture.label === 'Wet';

    const isPFA = hand.pfa === i;
    const facingBet = sp.toCall > 0.004;
    const isCbetSpot = hand.street === 1 && isPFA && !facingBet;
    const isDelayedCbet = hand.street === 2 && isPFA && !hand.flopCbet && !facingBet;
    const isDonkSpot = hand.street === 1 && !isPFA && hand.pfa >= 0 && !hand.seats[hand.pfa].folded && !facingBet && !sp.ip;
    const isCheckRaiseSpot = hand.street > 0 && s.checkedStreet && facingBet;
    const isMonster = made >= 0.88;
    const isMedium = made >= 0.48 && made < 0.78 && !draw;
    const isMissedRiverDraw = hand.street === 3 && s.hadTurnDraw && made < 0.42;
    const isDrawHitRiver = hand.street === 3 && s.hadTurnDraw && made >= 0.82;

    const adj = opts.map((o, j) => {
      let e = evs[j].ev + gauss(rng) * lvl.evNoise * pot;

      if (isAggr(o)) {
        e += (effA - 1) * 0.09 * pot;
        if (res.eq < 0.35) e += (effBf - 1) * 0.07 * pot;
        if (o.frac || o.allIn) e += (effSizeF - 1) * 0.06 * pot * ((o.allIn ? 2 : o.frac) - 0.6);

        // C-betting & delayed c-betting as preflop aggressor
        if (isCbetSpot || isDelayedCbet) {
          const cb = (style.cbet !== undefined ? style.cbet : 1) * (1 + tilt * 0.25);
          const texBonus = isDry ? 0.07 : isWet ? -0.04 : 0.02;
          e += ((cb - 1) * 0.11 + texBonus) * pot;
          // Prefer smaller c-bet on dry boards, larger on wet boards
          if (o.frac) {
            if (isDry && o.frac <= 0.5) e += 0.045 * pot;
            if (isWet && o.frac >= 0.66 && o.frac <= 1.05) e += 0.04 * pot;
          }
        }

        // Donk-betting out of position into PFA
        if (isDonkSpot) {
          const dk = style.donk !== undefined ? style.donk : 0.2;
          e += (dk - 0.35) * 0.16 * pot;
        }

        // Semi-bluffing draws on flop/turn
        if (draw && hand.street < 3) {
          const da = style.drawAgg !== undefined ? style.drawAgg : 0.5;
          e += (da - 0.45) * 0.16 * pot * (outs >= 12 ? 1.3 : 1);
        }

        // Check-raising monsters or strong draws (especially Trappers & LAGs)
        if (isCheckRaiseSpot && (isMonster || (draw && (style.drawAgg || 0.5) > 0.6))) {
          const tr = style.trap !== undefined ? style.trap : 0.3;
          e += tr * 0.22 * pot;
        }

        // River bluffing missed draws
        if (isMissedRiverDraw && !facingBet) {
          const rb = (style.riverBluff !== undefined ? style.riverBluff : 0.35) * (1 + tilt * 0.35);
          e += (rb - 0.35) * 0.22 * pot;
          if (o.frac && o.frac >= 0.66) e += (rb - 0.3) * 0.06 * pot;
        }

        // Expert/Advanced exploitation against Hero's profile
        if (hp.known && exploitScale > 0) {
          if (hp.tag === 'station' && res.eq < 0.4) e -= 0.12 * exploitScale * pot; // don't bluff a station
          if (hp.tag === 'station' && res.eq >= 0.65) e += 0.08 * exploitScale * pot; // value-bet thinner
          if (hp.tag === 'nit' && res.eq < 0.45 && !facingBet) e += 0.09 * exploitScale * pot; // barrel a nit
        }
      }

      if (o.type === 'check') {
        // Slow-playing / trapping monsters on dry boards (especially Trappers)
        if (isMonster && hand.street < 3) {
          const tr = style.trap !== undefined ? style.trap : 0.25;
          const dryMult = isDry ? 1.2 : isWet ? 0.35 : 0.7;
          e += tr * dryMult * 0.18 * pot;
        }
        // Pot control with medium showdown-value hands (check back IP or check OOP on wet boards)
        if (isMedium && hand.street > 0 && effA < 1.8) {
          e += (sp.ip ? 0.05 : 0.04) * pot;
        }
        // Trap aggro Hero by checking monsters to induce bluffs
        if (hp.known && exploitScale > 0 && (hp.tag === 'lag' || hp.tag === 'aggro') && isMonster && hand.street < 3) {
          e += 0.1 * exploitScale * pot;
        }
      }

      if (o.type === 'call') {
        e += (effCallL - 1) * 0.08 * pot;
        // Stations and Gamblers hate folding draws
        if (draw && hand.street < 3 && (s.style === 'station' || s.style === 'gambler')) {
          e += 0.11 * pot;
        }
        // Call down lighter against an aggressive Hero
        if (hp.known && exploitScale > 0 && (hp.tag === 'lag' || hp.tag === 'aggro') && res.eq >= 0.32) {
          e += 0.07 * exploitScale * pot;
        }
      }

      if (o.type === 'fold') {
        e += effFold * 0.1 * pot;
        // Respect a Nit Hero's big bets
        if (hp.known && exploitScale > 0 && hp.tag === 'nit' && sp.toCall >= pot * 0.45 && res.eq < 0.5) {
          e += 0.08 * exploitScale * pot;
        }
      }

      return e;
    });

    const mix = mixFrom(adj, pot, hand.bb, lvl.temp * (1 + tilt * 0.35));
    const j = pickWeighted(mix, rng);
    const o = opts[j];

    // Compute realistic thinking time based on decision closeness, pot size, and personality pace
    const sortedAdj = adj.slice().sort((a, b) => b - a);
    const evGap = sortedAdj.length > 1 ? (sortedAdj[0] - sortedAdj[1]) / Math.max(pot, hand.bb) : 1;
    let think = 0.9 * pace;
    if (o.type === 'fold' && evGap > 0.25 && sp.toCall < pot * 0.6) think = 0.45 * pace; // snap fold
    else if (o.type === 'check' && evGap > 0.2 && !isMonster) think = 0.6 * pace; // easy check
    else if (evGap < 0.06 || o.allIn || (facingBet && sp.toCall >= sp.stack * 0.4)) think = (1.55 + rng() * 0.55) * pace; // tanking!
    else if (isCheckRaiseSpot && isAggr(o)) think = 1.4 * pace; // theatrical pause before check-raise

    // Build concrete, personality-aware reasoning + optional table-talk trigger
    const eqTxt = 'equity ≈ ' + Math.round(res.eq * 100) + '% vs ' + (lvl.ranges === 'none' ? 'random hands' : 'the ranges');
    let why = '';
    let quipTag = null;
    if (o.type === 'fold') {
      const needPct = Math.round(((evs[opts.findIndex(x => x.type === 'call')] || {}).need || 0) * 100);
      why = 'Folds — ' + eqTxt + (needPct ? ', short of the ' + needPct + '% pot odds require' : '') + (isMissedRiverDraw ? ' (giving up missed draw)' : '') + '.';
      if (facingBet && sp.toCall >= pot * 0.5 && evGap < 0.12 && rng() < 0.35) quipTag = 'goodFold';
    } else if (o.type === 'call') {
      if (draw && hand.street < 3 && (s.style === 'station' || s.style === 'gambler')) {
        why = 'Calls to chase the draw (' + outs + ' outs) — ' + eqTxt + '.';
      } else {
        why = 'Calls — ' + eqTxt + '; pot odds' + (effCallL > 1.5 ? ' (and curiosity)' : '') + (tilt >= 0.32 ? ' while tilted' : '') + ' justify it.';
      }
    } else if (o.type === 'check') {
      if (isMonster && hand.street < 3) {
        why = 'Slow-plays a monster on a ' + (bi && bi.texture ? bi.texture.label.toLowerCase() : '') + ' board to trap — ' + eqTxt + '.';
      } else if (isMedium) {
        why = 'Checks for pot control with a medium-strength hand — ' + eqTxt + '.';
      } else {
        why = 'Checks — ' + eqTxt + '.';
      }
    } else {
      const verb = o.allIn ? 'shove' : isCheckRaiseSpot ? 'check-raise' : hand.currentBet > 0 ? 'raise' : isCbetSpot ? 'c-bet' : isDelayedCbet ? 'delayed c-bet' : isDonkSpot ? 'donk-bet' : 'bet';
      if (isCheckRaiseSpot && isMonster) {
        why = 'Springs a check-raise trap with a monster — ' + eqTxt + '.';
        quipTag = rng() < 0.65 ? 'trap' : null;
      } else if (isMissedRiverDraw) {
        why = 'River bluff ' + verb + ' with a missed draw — ' + eqTxt + (tilt >= 0.32 ? ' (tilted)' : '') + '.';
        quipTag = o.allIn ? 'allIn' : (rng() < 0.3 ? 'bigBet' : null);
      } else if (isDrawHitRiver) {
        why = 'Value ' + verb + ' after hitting the river draw — ' + eqTxt + '.';
        quipTag = rng() < 0.5 ? 'drawHit' : null;
      } else if (draw && hand.street < 3) {
        why = 'Semi-bluff ' + verb + ' with a ' + outs + '-out draw — ' + eqTxt + '.';
        quipTag = o.allIn ? 'allIn' : null;
      } else if (isCbetSpot) {
        why = (res.eq >= 0.55 ? 'Value ' : 'Bluff / range ') + 'c-bet on a ' + (bi && bi.texture ? bi.texture.label.toLowerCase() : '') + ' flop — ' + eqTxt + '.';
      } else if (isDonkSpot) {
        why = 'Leads out (donk-bet) into the preflop aggressor — ' + eqTxt + '.';
      } else {
        why = (res.eq >= 0.55 ? 'Value ' : res.eq < 0.35 ? 'Bluff ' : 'Semi-bluff / protection ') + verb + ' — ' + eqTxt +
          (foldAdj > 1.12 ? ' (exploiting how often you fold)' : tilt >= 0.32 ? ' (pressing on tilt)' : '') + '.';
      }
      if (!quipTag) {
        if (o.allIn) quipTag = 'allIn';
        else if ((o.frac && o.frac >= 0.95) || (o.to && o.to >= pot * 0.9)) quipTag = rng() < 0.35 ? 'bigBet' : null;
      }
    }
    return { type: o.type, to: o.to, why, eq: res.eq, think, quipTag, isBluff: isAggr(o) && res.eq < 0.35 };
  }

  GS.holdemEngine = {
    NCLS, NCOMBO, CLS_NAME, CLS_COMBOS, CLS_HI, CLS_LO, CLS_KIND, CLS_BY_NAME, CB1, CB2, CBC, ORDER, RANK, BY_RANK, PCT,
    classOf, comboOf, topFreq, bluffPicks, posName, behindOf, postOrder, rfiWidth, rfiChart, unitFor, roundTo,
    newHand, postBlinds, legal, act, nextActor, roundOver, handOverEarly, bettingClosed, nextStreet, settle, potOf, collectedPot, live, actionText, newStats,
    preCtx, preflopPlan, planFreq, preflopStrategy, boardInfo, texture, isDraw, actionMult, rangeSummary, rangeProfile, rangeRank,
    makeSampler, samplersFor, equityGen, equitySync, condEq, spotOf, optionList, evaluate, mixFrom, grade, chartMix,
    STYLES, LEVELS, BOT_NAMES, newMood, updateMood, moodInfo, pickQuip, botDecide, heroFoldFactor, heroProfile, preStr
  };
})();
