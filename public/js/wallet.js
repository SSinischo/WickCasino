/* Wallet, statistics and persistence (localStorage) */
(function () {
  'use strict';
  const KEY = 'edgelab_wallet_v1';
  const DEFAULT_START = 10000;
  const listeners = [];

  function blankStats() {
    return { rounds: 0, wagered: 0, returned: 0, theo: 0, biggestWin: 0, biggestLoss: 0, wins: 0, losses: 0, pushes: 0, decisions: 0, correct: 0, evLost: 0 };
  }
  function blank(start) {
    return {
      version: 1, balance: start, startBalance: start, deposits: start,
      stats: {}, history: [], series: [{ t: Date.now(), b: start }],
      settings: { sound: true }
    };
  }

  let S;
  try {
    S = JSON.parse(localStorage.getItem(KEY));
  } catch (e) { S = null; }
  if (!S || S.version !== 1) S = blank(DEFAULT_START);
  S.settings = S.settings || { sound: true };
  let sessionStart = S.balance;
  let sessionDeposits = 0;
  let sessionStartTime = Date.now();

  let saveTimer = null;
  function writeNow() { clearTimeout(saveTimer); saveTimer = null; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* storage unavailable */ } }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(writeNow, 250);
  }
  // a phone can close or freeze the page right after a round: write any pending save when the page is hidden
  const flush = () => { if (saveTimer) writeNow(); };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flush(); });
  function emit(evt) { listeners.forEach(fn => { try { fn(evt); } catch (e) { console.error(e); } }); }
  const r2 = GS.util.round2;

  const wallet = {
    get balance() { return S.balance; },
    get sessionNet() { return r2(S.balance - sessionStart - sessionDeposits); },
    get sessionStartTime() { return sessionStartTime; },
    get state() { return S; },
    settings: S.settings,
    on(fn) { listeners.push(fn); },
    canAfford(x) { return x <= S.balance + 1e-9; },
    debit(x) {
      x = r2(x);
      if (x <= 0) return true;
      if (x > S.balance + 1e-9) return false;
      S.balance = r2(S.balance - x);
      save(); emit({ type: 'balance' });
      return true;
    },
    credit(x) {
      x = r2(x);
      if (x <= 0) return;
      S.balance = r2(S.balance + x);
      save(); emit({ type: 'balance' });
    },
    stats(game) {
      if (!S.stats[game]) S.stats[game] = blankStats();
      return S.stats[game];
    },
    // Record a completed round. wager: total staked, returned: total paid back (stake + winnings), theo: expected loss
    recordRound(game, o) {
      const st = this.stats(game);
      const wager = r2(o.wager || 0), ret = r2(o.returned || 0);
      if (wager <= 0 && ret <= 0) return;
      const net = r2(ret - wager);
      st.rounds++;
      st.wagered = r2(st.wagered + wager);
      st.returned = r2(st.returned + ret);
      st.theo = st.theo + (o.theo || 0);
      if (net > 0.004) st.wins++; else if (net < -0.004) st.losses++; else st.pushes++;
      if (net > st.biggestWin) st.biggestWin = net;
      if (net < st.biggestLoss) st.biggestLoss = net;
      const rigged = !!(GS.rig && GS.rig.consumeTag(game));
      S.history.unshift({ t: Date.now(), g: game, w: wager, r: ret, n: net, b: S.balance, d: (o.desc || '') + (rigged ? ' · 🎛 outcome set' : '') });
      if (S.history.length > 400) S.history.length = 400;
      S.series.push({ t: Date.now(), b: S.balance });
      if (S.series.length > 3000) S.series.splice(0, S.series.length - 3000);
      save(); emit({ type: 'round', game, net });
    },
    // Track strategy decisions. evLoss: EV (in bet units * bet) given up vs the optimal decision
    recordDecision(game, correct, evLoss) {
      const st = this.stats(game);
      st.decisions++;
      if (correct) st.correct++;
      st.evLost = (st.evLost || 0) + Math.max(0, evLoss || 0);
      save(); emit({ type: 'decision', game, correct });
    },
    addFunds(x) {
      S.balance = r2(S.balance + x);
      S.deposits = r2(S.deposits + x);
      sessionDeposits = r2(sessionDeposits + x);
      S.series.push({ t: Date.now(), b: S.balance });
      save(); emit({ type: 'balance' });
    },
    // Set the balance to any value (>= 0). The difference is booked as a deposit/withdrawal so P&L stays honest.
    setBalance(x) {
      x = r2(x);
      if (!isFinite(x) || x < 0) return false;
      const d = r2(x - S.balance);
      S.balance = x;
      S.deposits = r2(S.deposits + d);
      sessionDeposits = r2(sessionDeposits + d);
      S.series.push({ t: Date.now(), b: S.balance });
      save(); emit({ type: 'balance' });
      return true;
    },
    resetAll(start) {
      start = start || DEFAULT_START;
      const settings = S.settings;
      S = blank(start);
      S.settings = settings;
      sessionStart = start; sessionDeposits = 0;
      wallet.settings = settings;
      save(); emit({ type: 'reset' });
    },
    // Start a new session: the session result counts from the current balance (games reset their session tallies too)
    resetSession() {
      sessionStart = S.balance; sessionDeposits = 0; sessionStartTime = Date.now();
      emit({ type: 'session' });
    },
    setSetting(k, v) { S.settings[k] = v; save(); emit({ type: 'settings' }); }
  };

  GS.wallet = wallet;
})();
