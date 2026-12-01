/* No-Limit Texas Hold'em against bots — 2 to 10 players, eight playing styles × four difficulty levels, and a GTO coach:
   preflop charts, equity against estimated ranges, pot odds / MDF / fold equity, an EV and a mixed-strategy frequency
   for every option, decision grading, opponent reads and a hand-by-hand review. The maths lives in holdem-engine.js. */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, sleep, round2, clamp } = GS.util;
  const C = GS.cards, E = GS.eval, U = GS.ui, HE = GS.holdemEngine, HL = GS.holdemLearn;
  const W = GS.wallet;

  // =====================================================================
  //  SETTINGS
  // =====================================================================
  const RKEY = 'edgelab_holdem_rules', CKEY = 'edgelab_holdem_coach';
  const STAKES = [[1, 2], [2, 5], [5, 10], [25, 50], [100, 200]];
  const DEPTHS = [20, 40, 60, 100, 150, 200];
  const SPEEDS = [[1400, 'Slow'], [800, 'Normal'], [380, 'Fast'], [60, 'Instant']];
  const STYLE_KEYS = Object.keys(HE.STYLES), LEVEL_KEYS = Object.keys(HE.LEVELS);
  const DEFAULTS = { players: 6, stakes: 0, depth: 100, level: 'intermediate', speed: 1, quiz: false, tips: true, showBots: false, autoNext: false, chatter: true, seats: [] };
  const R = Object.assign({}, DEFAULTS, GS.util.load(RKEY, {}));
  function ensureSeats() {
    R.players = clamp(Math.round(R.players) || 6, 2, 10);
    R.seats = (R.seats || []).slice(0, R.players - 1);
    while (R.seats.length < R.players - 1) { const i = R.seats.length; R.seats.push({ name: HE.BOT_NAMES[i], style: STYLE_KEYS[(i + 1) % STYLE_KEYS.length], level: R.level }); }
    R.seats.forEach((s, i) => { if (!HE.STYLES[s.style]) s.style = 'gto'; if (!HE.LEVELS[s.level]) s.level = R.level; if (!s.name) s.name = HE.BOT_NAMES[i]; });
  }
  ensureSeats();
  const saveR = () => GS.util.store(RKEY, R);
  const blinds = () => STAKES[R.stakes] || STAKES[0];
  const activePlayers = () => (training ? training.lesson.players : R.players);
  const activeSeats = () => (training ? training.lesson.opponents : R.seats);
  const activeBlinds = () => (training ? [training.lesson.sb, training.lesson.bb] : blinds());
  const activeDepth = () => (training ? training.lesson.depth : R.depth);

  const blankCoach = () => ({ n: 0, correct: 0, lossBB: 0, hands: 0, streets: [0, 1, 2, 3].map(() => ({ n: 0, correct: 0, lossBB: 0 })), grades: { best: 0, good: 0, inacc: 0, mistake: 0, blunder: 0 } });
  let coach = Object.assign(blankCoach(), GS.util.load(CKEY, {}));
  const saveCoach = () => GS.util.store(CKEY, coach);

  // HUD stats and emotional state (tilt / heater) for opponents (this session) and for you (expert bots read these)
  const hud = {}, moods = {};
  const heroSt = HE.newStats();
  const seatKey = s => s.name + '|' + s.style + '|' + s.level;
  const hudOf = s => (hud[seatKey(s)] = hud[seatKey(s)] || HE.newStats());
  const moodOf = s => (moods[seatKey(s)] = moods[seatKey(s)] || HE.newMood());

  // =====================================================================
  //  STATE
  // =====================================================================
  let hand = null, phase = 'idle', handNo = 0, buttonSeat = -1;
  let heroResolve = null, analysis = null, lastReview = null, cur = null, lastResult = null, anaTok = null;
  let training = null; // null in normal mode; { lesson, focusGraded, passed, feedback } in Training Mode
  const history = [];
  const els = {};
  let seatEls = [], odds, stepper, autopilot, rig, tips;
  const RIG_KEYS = ['p0', 'p1', 'f0', 'f1', 'f2', 'turn', 'river'];
  const STREET = ['Preflop', 'Flop', 'Turn', 'River'];
  const money = x => fmtMoney(x);
  const pct = (p, d) => fmtPct(p, d === undefined ? 0 : d);
  const bbOf = x => round2(x / activeBlinds()[1]);
  const heroPreview = () => training ? training.lesson.depth * training.lesson.bb : Math.min(R.depth * blinds()[1], Math.floor(W.balance * 100) / 100);

  function setTipsEnabled(v) {
    R.tips = !!v;
    saveR();
    if (tips) tips.hide();
    if (els.gameRoot) els.gameRoot.classList.toggle('tips-off', !R.tips);
    if (els.tipsInp) els.tipsInp.checked = R.tips;
    renderTrainBar();
    refresh();
  }

  // =====================================================================
  //  BUILD
  // =====================================================================
  function build(root) {
    stepper = U.stepper('holdem');
    tips = HL.createTipController(() => !!R.tips);
    els.seatLayer = h('div', { class: 'hm-seats' });
    els.pot = h('div', { class: 'hm-pot' });
    els.board = h('div', { class: 'hm-board' });
    els.msg = h('div', { class: 'hm-msg' });
    els.dealer = h('div', { class: 'hm-dealer', title: 'Dealer button' }, 'D');
    els.trainBar = h('div', { class: 'hm-train-bar', hidden: true });
    els.felt = h('div', { class: 'felt hm-felt' }, U.feltDecor({ title: 'The Wick Casino', sub: "No-Limit Hold'em", motif: '♠' }), h('div', { class: 'hm-rail' }),
      h('div', { class: 'hm-center' }, els.pot, els.board, els.msg), els.seatLayer, els.dealer, stepper.bar);
    els.info = h('div', { class: 'hm-info' });
    els.actions = h('div', { class: 'action-row hm-actions' });
    els.range = h('input', { type: 'range', min: 0, max: 1000, step: 1, value: 0, class: 'hm-range' });
    els.amt = h('input', { type: 'number', class: 'hm-amt', step: 'any', min: 0 });
    els.raiseBtn = h('button', { class: 'btn green', onclick: customRaise }, 'Raise to ', U.kbd('R'));
    els.range.addEventListener('input', () => { const L = heroLegal(); if (!L) return; els.amt.value = sliderTo(L, +els.range.value); });
    els.amt.addEventListener('input', () => { const L = heroLegal(); if (!L) return; els.range.value = toSlider(L, +els.amt.value); });
    els.sizer = h('div', { class: 'hm-sizer', title: 'Any size: drag or type the total you raise to, then Raise' }, els.range, els.amt, els.raiseBtn);
    els.deal = h('button', { class: 'btn primary xl', onclick: () => deal() }, 'Deal ', U.kbd('Space'));
    const controls = h('div', { class: 'controls hm-controls' }, els.info, h('div', { class: 'spacer' }), els.actions, els.sizer, els.deal);
    odds = U.oddsPanel("GTO Coach · Texas Hold'em");
    autopilot = U.autopilot({ id: 'holdem', round: autoRound, gap: 500, ready: () => (training ? 'Exit Training Mode to use Autopilot' : W.balance >= blinds()[1] ? null : 'Not enough funds for the big blind') });
    rig = GS.rig.create({
      game: 'holdem', type: 'cards', title: "Set the cards — Texas Hold'em",
      hint: 'Choose your hole cards and any of the board cards for the next hand, to practise a specific spot. Slots left on <b>?</b> are dealt at random; the bots always get random cards.',
      groups: [
        { label: 'Your hole cards', slots: [{ k: 'p0', label: 'Card 1' }, { k: 'p1', label: 'Card 2' }] },
        { label: 'Board', slots: [{ k: 'f0', label: 'Flop 1' }, { k: 'f1', label: 'Flop 2' }, { k: 'f2', label: 'Flop 3' }, { k: 'turn', label: 'Turn' }, { k: 'river', label: 'River' }] }],
      counts: () => C.STD_COUNTS
    });
    const quiz = U.switchEl('🎓 Quiz', R.quiz, v => { R.quiz = v; saveR(); refresh(); }, 'Quiz mode: the coach hides its advice until you have acted, then grades your decision');
    const tipsSw = U.switchEl('💡 Tips', R.tips, v => setTipsEnabled(v), 'Toggle GTO tooltips and contextual strategy hints on or off');
    els.tipsInp = tipsSw.querySelector('input');
    els.trainBtn = h('button', { class: 'btn head-btn', onclick: openTraining, title: 'Preset GTO training lessons with curated hands and boards' }, '🎯 Train');
    els.sub = h('small');
    const head = h('div', { class: 'game-head' }, h('div', { class: 'game-title' }, "Texas Hold'em", els.sub), h('div', { class: 'spacer' }),
      autopilot.el, stepper.toggle, quiz, tipsSw, els.trainBtn,
      h('button', { class: 'btn head-btn', onclick: openTutorials, title: 'Interactive GTO Academy tutorials covering ranges, position, pot odds, MDF & more' }, '📖 Tutorials'),
      rig.button,
      h('button', { class: 'btn head-btn', onclick: openCharts, title: 'Preflop charts for every position and table size' }, '📊 Charts'),
      h('button', { class: 'btn head-btn', onclick: openHistory, title: 'Review your last hands: every action, the bots’ reasoning and your graded decisions' }, '📜 Hands'),
      U.rulesButton(openSetup, 'Table setup'), U.helpButton("Texas Hold'em — Rules & GTO guide", HELP_HTML));
    els.gameRoot = h('div', { class: 'game hm-game' + (R.tips ? '' : ' tips-off') }, h('div', { class: 'game-main' }, head, els.trainBar, els.felt, controls), odds.el);
    root.appendChild(els.gameRoot);
    document.addEventListener('keydown', onKey);
    buildTable();
    refresh();
  }

  function onKey(e) {
    if (GS.app.current !== 'holdem' || document.querySelector('.modal-overlay')) return;
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') { if (e.key === 'Enter' && e.target === els.amt) customRaise(); return; }
    if ((e.key === ' ' || e.key === 'Enter') && e.target.closest && e.target.closest('button, summary, a[href]')) return;   // the browser presses the focused button
    const k = e.key.toLowerCase();
    if ((k === ' ' || k === 'enter') && phase !== 'play') { e.preventDefault(); deal(); return; }
    if (!heroResolve || !analysis) return;
    const opts = analysis.opts;
    const pick = f => { const o = opts.find(f); if (o) { e.preventDefault(); heroAct(o.type, o.to); } };
    if (k === 'f') pick(o => o.type === 'fold');
    else if (k === 'c' || k === 'k') pick(o => o.type === 'check' || o.type === 'call');
    else if (k === 'a') pick(o => o.allIn);
    else if (k === 'r') { e.preventDefault(); customRaise(); }
    else if (/^[1-6]$/.test(k)) { const rs = opts.filter(o => o.type === 'raise'); const o = rs[+k - 1]; if (o) { e.preventDefault(); heroAct(o.type, o.to); } }
  }

  // Seats around an oval: you at the bottom, play moves clockwise (to your left)
  function buildTable() {
    clear(els.seatLayer);
    seatEls = [];
    const n = activePlayers();
    for (let i = 0; i < n; i++) {
      const a = (90 + i * 360 / n) * Math.PI / 180, cx = Math.cos(a), cy = Math.sin(a);
      const se = {
        cards: h('div', { class: 'hm-cards' }), nm: h('b'), sub: h('small'), stk: h('div', { class: 'hm-stack' }), ava: h('span', { class: 'hm-ava' }),
        mood: h('span', { class: 'hm-mood' }), quip: h('div', { class: 'hm-quip' }), quipT: 0,
        act: h('div', { class: 'hm-act' }), pos: h('div', { class: 'hm-pos' }), desc: h('div', { class: 'hm-desc' }),
        bet: h('div', { class: 'hm-bet' }), dpos: { x: 50 + 30 * Math.cos(a + 0.32), y: 50 + 27 * Math.sin(a + 0.32) }
      };
      se.plate = h('div', { class: 'hm-plate' }, se.ava, h('div', { class: 'hm-id' }, se.nm, se.sub), se.mood, se.stk, se.pos);
      se.el = h('div', { class: 'hm-seat' + (i === 0 ? ' you' : ''), style: { left: (50 + 42 * cx) + '%', top: (50 + 37 * cy + (i === 0 ? 1 : 0)) + '%' } }, se.quip, se.cards, se.plate, se.act, se.desc);
      se.bet.style.left = (50 + 26 * cx) + '%'; se.bet.style.top = (48 + 22 * cy) + '%';
      els.seatLayer.append(se.el, se.bet);
      seatEls.push(se);
    }
    clear(els.board);
    for (let j = 0; j < 5; j++) els.board.appendChild(h('div', { class: 'hm-slot' }));
    renderSeats();
  }

  // =====================================================================
  //  RENDERING
  // =====================================================================
  const stars = lv => '★'.repeat(HE.LEVELS[lv].stars);
  function sayQuip(seatIdx, text) {
    if (!R.chatter || !text || autopilot.running() || R.speed === 3) return;
    const se = seatEls[seatIdx];
    if (!se || !se.quip) return;
    if (se.quipT) clearTimeout(se.quipT);
    se.quip.textContent = text;
    se.quip.classList.add('show');
    se.quipT = setTimeout(() => { se.quip.classList.remove('show'); se.quipT = 0; }, 2900);
  }
  function renderSeats() {
    const n = activePlayers(), [sb, bb] = activeBlinds(), seatsCfg = activeSeats(), depth = activeDepth();
    for (let i = 0; i < n; i++) {
      const se = seatEls[i], s = hand ? hand.seats[i] : null, cfg = i ? seatsCfg[i - 1] : null;
      const st = cfg ? HE.STYLES[cfg.style] : null;
      const md = cfg && !training ? HE.moodInfo(moodOf(cfg)) : null;
      se.ava.textContent = i === 0 ? '🙂' : st.icon;
      se.nm.textContent = i === 0 ? 'You' : cfg.name;
      se.sub.textContent = i === 0 ? '' : st.short + ' · ' + stars(cfg.level);
      se.mood.textContent = md && md.icon ? md.icon : '';
      se.mood.title = md ? 'Mood: ' + md.label : '';
      se.mood.hidden = !(md && md.icon);
      se.el.classList.toggle('tilted', !!(md && (md.key === 'tilted' || md.key === 'steaming')));
      se.el.classList.toggle('heater', !!(md && md.key === 'heater'));
      se.el.title = i === 0 ? 'You' : cfg.name + ' — ' + st.name + ', ' + HE.LEVELS[cfg.level].name +
        (md && md.key !== 'calm' ? ' · ' + md.label : '') + '\n' + st.desc + '\n' + HE.LEVELS[cfg.level].desc;
      const stack = s ? s.stack : i === 0 ? heroPreview() : depth * bb;
      se.stk.textContent = money(stack);
      se.pos.textContent = s ? s.pos : '';
      se.pos.hidden = !s;
      if (s && tips) tips.attach(se.pos, 'pos:' + s.pos);
      se.act.textContent = s ? s.lastAction : '';
      se.act.className = 'hm-act' + (s && /Raise|Bet|All-in/.test(s.lastAction) ? ' aggr' : s && s.lastAction === 'Fold' ? ' fold' : '');
      se.el.classList.toggle('folded', !!(s && s.folded));
      se.el.classList.toggle('allin', !!(s && s.allIn));
      const bet = s ? s.bet : 0;
      clear(se.bet);
      if (bet > 0) se.bet.append(U.chipEl(chipFor(bet), 'hm-chip'), h('span', null, money(bet)));
      se.bet.hidden = !(bet > 0);
    }
    const btn = hand ? hand.button : buttonSeat;
    els.dealer.hidden = btn < 0;
    if (btn >= 0 && seatEls[btn]) { els.dealer.style.left = seatEls[btn].dpos.x + '%'; els.dealer.style.top = seatEls[btn].dpos.y + '%'; }
    renderPot();
    els.sub.textContent = (training ? '🎯 Training · ' : 'No-limit · ') + n + ' players · ' + money(sb) + '/' + money(bb) + ' · ' + depth + 'bb';
  }
  function chipFor(x) { const D = U.DENOMS; let c = D[0]; for (const d of D) if (d <= x) c = d; return c; }
  function renderPot() {
    if (!hand) { els.pot.innerHTML = ''; return; }
    const col = HE.collectedPot(hand), tot = HE.potOf(hand);
    els.pot.innerHTML = 'Pot <b>' + money(tot) + '</b>' + (tot > col + 0.004 && col > 0 ? ' <span>· ' + money(col) + ' + bets</span>' : '');
  }
  function markActor(i) { seatEls.forEach((se, j) => se.el.classList.toggle('to-act', j === i)); }
  function clearTableCards() {
    seatEls.forEach(se => { clear(se.cards); se.desc.textContent = ''; se.el.classList.remove('winner', 'folded', 'allin', 'to-act'); });
    [...els.board.children].forEach(sl => clear(sl));
    els.felt.querySelectorAll('.card.glow').forEach(c => c.classList.remove('glow'));
  }
  function showBotCards(i) { return i === 0 || R.showBots; }
  function revealLive() {
    hand.seats.forEach(s => {
      if (s.folded || s.isHero) return;
      [...seatEls[s.i].cards.children].forEach((el, j) => { if (el.classList.contains('facedown')) { C.reveal(el, s.cards[j]); el.classList.remove('peek'); } });
    });
  }

  // =====================================================================
  //  TRAINING MODE
  // =====================================================================
  function openTutorials(startId) {
    HL.openTutorialsModal({
      startId: typeof startId === 'string' ? startId : undefined,
      onStartLesson: id => startLesson(id)
    });
  }
  function openTraining() {
    HL.openTrainingModal({
      activeId: training ? training.lesson.id : null,
      onSelect: id => startLesson(id),
      onExit: () => exitTraining()
    });
  }
  function renderTrainBar() {
    if (!els.trainBar) return;
    if (els.trainBtn) {
      els.trainBtn.classList.toggle('armed', !!training);
      els.trainBtn.textContent = training ? '🎯 Lesson #' + training.lesson.num : '🎯 Train';
    }
    if (!training) { els.trainBar.hidden = true; clear(els.trainBar); return; }
    const l = training.lesson;
    const idx = HL.LESSONS.findIndex(x => x.id === l.id);
    const hasNext = idx >= 0 && idx < HL.LESSONS.length - 1;
    els.trainBar.hidden = false;
    clear(els.trainBar);
    els.trainBar.append(
      h('div', { class: 'hm-tb-top' },
        h('span', { class: 'hm-tb-badge' }, '🎯 Training #' + l.num + '/' + HL.LESSONS.length),
        h('b', { class: 'hm-tb-title' }, l.title),
        h('span', { class: 'tag' + (l.difficulty === 'Beginner' ? ' pos' : l.difficulty === 'Advanced' ? ' neg' : ' gold') }, l.difficulty),
        h('span', { class: 'hm-tb-free' }, 'Practice chips · balance unchanged'),
        h('div', { class: 'spacer' }),
        h('button', { class: 'btn sm', onclick: () => startLesson(l.id), title: 'Reset and replay this preset spot' }, '↻ Retry'),
        h('button', { class: 'btn sm', onclick: openTraining, title: 'Choose another preset lesson' }, '📋 Lessons'),
        hasNext ? h('button', { class: 'btn sm primary', onclick: nextLesson, title: 'Go to the next training lesson' }, 'Next →') : null,
        h('button', { class: 'btn sm ghost', onclick: exitTraining, title: 'Return to normal Hold’em table' }, '✕ Exit')),
      h('div', { class: 'hm-tb-brief' }, l.brief),
      R.tips && !R.quiz && l.hint ? h('div', { class: 'hm-tb-hint' }, '💡 ', l.hint) : null);
  }
  function startLesson(id) {
    const lesson = HL.LESSONS.find(l => l.id === id) || HL.LESSONS[0];
    if (!lesson) return;
    if (anaTok) anaTok.cancelled = true;
    heroResolve = null;
    hand = null;
    phase = 'idle';
    const prevN = seatEls.length;
    training = { lesson, focusGraded: false, passed: null, feedback: null };
    if (prevN !== lesson.players) buildTable();
    renderTrainBar();
    dealTrainingHand(lesson);
  }
  function nextLesson() {
    if (!training) return;
    const idx = HL.LESSONS.findIndex(l => l.id === training.lesson.id);
    if (idx >= 0 && idx < HL.LESSONS.length - 1) startLesson(HL.LESSONS[idx + 1].id);
    else openTraining();
  }
  function exitTraining() {
    if (anaTok) anaTok.cancelled = true;
    heroResolve = null;
    training = null;
    hand = null;
    phase = 'idle';
    analysis = null;
    lastResult = null;
    cur = null;
    renderTrainBar();
    buildTable();
    refresh();
    U.toast('Exited Training Mode — back to normal play', 'ok');
  }
  async function dealTrainingHand(lesson) {
    if (anaTok) anaTok.cancelled = true;
    const deck = GS.util.shuffle(C.freshDeck());
    const wants = [
      [0, C.parse(lesson.heroCards[0])],
      [1, C.parse(lesson.heroCards[1])]
    ];
    lesson.board.forEach((c, j) => wants.push([2 + j, C.parse(c)]));
    lesson.opponents.forEach((o, j) => {
      if (o.cards && o.cards.length === 2) {
        wants.push([7 + j * 2, C.parse(o.cards[0])]);
        wants.push([7 + j * 2 + 1, C.parse(o.cards[1])]);
      }
    });
    GS.rig.arrange(deck, wants);
    const players = [{ name: 'You', stack: lesson.depth * lesson.bb, isHero: true, st: null }].concat(
      lesson.opponents.map(o => ({ name: o.name, stack: lesson.depth * lesson.bb, style: o.style, level: o.level, st: null, mood: HE.newMood() }))
    );
    buttonSeat = lesson.button;
    const my = hand = HE.newHand({ players, button: lesson.button, sb: lesson.sb, bb: lesson.bb, deck });
    // Training Mode uses practice chips — do not touch wallet
    my.onPut = null;
    handNo++; phase = 'play'; analysis = null; lastResult = null; heroResolve = null;
    if (training) { training.focusGraded = false; training.passed = null; training.feedback = null; }
    cur = {
      no: handNo, n: lesson.players, sb: lesson.sb, bb: lesson.bb, button: lesson.button, heroPos: my.seats[0].pos, heroCards: my.seats[0].cards.slice(), board: [], actions: [], decisions: [],
      seats: my.seats.map(s => ({ name: s.name, pos: s.pos, style: s.style, level: s.level, cards: s.cards.slice(), isHero: s.isHero }))
    };
    stepper.begin();
    clearTableCards();
    HE.postBlinds(my);
    // Deal hole cards immediately for snappy lesson setup
    for (let i = 0; i < lesson.players; i++) {
      for (let pass = 0; pass < 2; pass++) {
        const el = C.renderCard(my.seats[i].cards[pass], { faceDown: !showBotCards(i) });
        if (i && R.showBots) el.classList.add('peek');
        seatEls[i].cards.appendChild(el);
      }
    }
    // Replay scripted setup actions so Hero starts right at the exact GTO lesson spot
    for (const step of (lesson.setupActions || [])) {
      if (step.streetAdvance) {
        HE.nextStreet(my);
        const slots = [...els.board.children];
        for (let j = 0; j < my.board.length; j++) {
          if (!slots[j].firstChild) slots[j].appendChild(C.renderCard(my.board[j], {}));
        }
        cur.board = my.board.slice();
      } else {
        if (my.toAct !== step.seat) break;
        const rec = HE.act(my, { type: step.type, to: step.to });
        const s = my.seats[rec.seat];
        cur.actions.push({ street: rec.street, seat: rec.seat, name: s.name, hero: s.isHero, txt: HE.actionText(rec, my.bb), why: 'Lesson setup', pot: rec.pot });
      }
    }
    renderSeats();
    renderTrainBar();
    refresh();
    GS.sound.play('card');
    await runHand(my);
  }

  // =====================================================================
  //  HAND FLOW
  // =====================================================================
  async function deal() {
    if (phase === 'play') return;
    if (training) { startLesson(training.lesson.id); return; }
    const [sb, bb] = blinds();
    const stack0 = heroPreview();
    if (stack0 < bb) { U.toast('Not enough funds for the big blind — add funds with “+ Funds”', 'err'); return; }
    if (anaTok) anaTok.cancelled = true;
    const n = R.players;
    buttonSeat = buttonSeat < 0 || buttonSeat >= n ? Math.floor(Math.random() * n) : (buttonSeat + 1) % n;
    const players = [{ name: 'You', stack: stack0, isHero: true, st: heroSt }].concat(R.seats.map(s => ({ name: s.name, stack: R.depth * bb, style: s.style, level: s.level, st: hudOf(s), mood: moodOf(s) })));
    const deck = GS.util.shuffle(C.freshDeck());
    rig.begin();
    GS.rig.arrange(deck, RIG_KEYS.map((k, i) => [i, rig.card(k)]));
    const my = hand = HE.newHand({ players, button: buttonSeat, sb, bb, deck });
    my.onPut = (s, amt) => { if (s.isHero && !W.debit(amt)) console.error('holdem: could not debit ' + amt); };
    my.seats.forEach(s => { if (s.st) s.st.hands++; });
    handNo++; phase = 'play'; analysis = null; lastResult = null; heroResolve = null;
    cur = {
      no: handNo, n, sb, bb, button: buttonSeat, heroPos: my.seats[0].pos, heroCards: my.seats[0].cards.slice(), board: [], actions: [], decisions: [],
      seats: my.seats.map(s => ({ name: s.name, pos: s.pos, style: s.style, level: s.level, cards: s.cards.slice(), isHero: s.isHero }))
    };
    stepper.begin();
    clearTableCards();
    HE.postBlinds(my);
    renderSeats();
    refresh();
    GS.sound.play('chip');
    for (let pass = 0; pass < 2; pass++) for (let d = 1; d <= n; d++) {
      const i = (buttonSeat + d) % n;
      const el = C.renderCard(my.seats[i].cards[pass], { faceDown: !showBotCards(i) });
      if (i && R.showBots) el.classList.add('peek');
      seatEls[i].cards.appendChild(el);
      GS.sound.play('card');
      await sleep(n > 6 ? 45 : 70);
    }
    await stepper.step('Your hand: <b>' + my.seats[0].cards.map(C.strHtml).join(' ') + '</b> (' + HE.CLS_NAME[HE.classOf(my.seats[0].cards[0], my.seats[0].cards[1])] + ') in the <b>' + my.seats[0].pos + '</b>', 250);
    await runHand(my);
  }

  async function runHand(my) {
    for (;;) {
      while (!HE.roundOver(my) && !HE.handOverEarly(my)) {
        const i = my.toAct, s = my.seats[i];
        markActor(i);
        let d;
        if (s.isHero) d = await heroTurn();
        else {
          refresh();
          d = HE.botDecide(my, i);
          const think = d.think || 1;
          els.msg.textContent = s.name + (think >= 1.45 ? ' is tanking…' : ' is thinking…');
          const baseMs = SPEEDS[R.speed][0] * (my.seats[0].folded ? 0.32 : 1) * think;
          const ms = R.speed === 3 ? Math.min(baseMs, 110) : baseMs * (0.75 + Math.random() * 0.45);
          await sleep(ms);
        }
        if (hand !== my) return;
        const rec = HE.act(my, d);
        if (!s.isHero && d.isBluff) s._bluffed = true;
        if (!s.isHero && d.quipTag) sayQuip(i, HE.pickQuip(s.style, d.quipTag));
        onAction(my, rec, d.why);
        if (!s.isHero) await stepper.step('<b>' + s.name + '</b> (' + HE.STYLES[s.style].short + ', ' + s.pos + '): ' + HE.actionText(rec, my.bb), 60);
      }
      markActor(-1);
      if (HE.handOverEarly(my) || my.street === 3) break;
      seatEls.forEach(se => se.bet.classList.add('collect'));
      await sleep(260);
      seatEls.forEach(se => se.bet.classList.remove('collect'));
      if (HE.bettingClosed(my) && !my.shown) { my.shown = true; revealLive(); els.msg.textContent = 'All-in — the cards are turned over'; await sleep(700); }
      HE.nextStreet(my);
      renderSeats();
      await revealBoard(my);
    }
    await finishHand(my);
  }

  async function revealBoard(my) {
    const slots = [...els.board.children];
    for (let j = 0; j < my.board.length; j++) {
      if (slots[j].firstChild) continue;
      slots[j].appendChild(C.renderCard(my.board[j], {}));
      GS.sound.play('flip');
      await sleep(150);
    }
    cur.board = my.board.slice();
    const hero = my.seats[0];
    const mine = hero.folded ? '' : ' — you have <b>' + E.describe(E.evalHand(hero.cards.concat(my.board))) + '</b>';
    els.msg.textContent = STREET[my.street];
    await stepper.step(STREET[my.street] + ': <b>' + my.board.map(C.strHtml).join(' ') + '</b>' + mine, 220);
  }

  function onAction(my, rec, why) {
    const s = my.seats[rec.seat];
    cur.actions.push({ street: rec.street, seat: rec.seat, name: s.name, hero: s.isHero, txt: HE.actionText(rec, my.bb), why: why || '', pot: rec.pot });
    GS.sound.play(rec.type === 'fold' ? 'click' : rec.type === 'check' ? 'click' : 'chip');
    renderSeats();
    els.msg.textContent = s.name + ': ' + HE.actionText(rec, my.bb);
    refresh();
  }

  async function finishHand(my) {
    markActor(-1);
    const st = HE.settle(my);
    if (st.showdown) {
      revealLive();
      await sleep(350);
      const lv = HE.live(my);
      lv.forEach(s => {
        seatEls[s.i].desc.textContent = E.describe(st.scores[s.i]);
        if (s.st) s.st.wtsd++;
      });
      const winners = new Set(st.pots.flatMap(p => p.winners));
      winners.forEach(w => {
        const s = my.seats[w];
        seatEls[w].el.classList.add('winner');
        if (s.st) s.st.wsd++;
        const bf = E.bestFive(s.cards.concat(my.board));
        [...seatEls[w].cards.children, ...[...els.board.children].map(sl => sl.firstChild).filter(Boolean)].forEach(el => { if (el.dataset.card && bf.includes(C.parse(el.dataset.card))) el.classList.add('glow'); });
      });
    } else {
      const w = st.pots[0].winners[0];
      seatEls[w].el.classList.add('winner');
    }
    my.seats.forEach((s, i) => {
      s.stack = round2(s.stack + st.won[i]); s.bet = 0;
      if (!s.isHero && s.mood) {
        const beforeTilt = s.mood.tilt;
        const deltaBB = (st.won[i] - s.total) / my.bb;
        HE.updateMood(s.mood, s.style, deltaBB, st.showdown, st.won[i] > 0);
        if (s.mood.tilt >= 0.35 && beforeTilt < 0.35) sayQuip(i, HE.pickQuip(s.style, 'tilt'));
        else if (st.won[i] > 0 && deltaBB >= 18) {
          const tag = !st.showdown && s._bluffed ? 'bluffShow' : 'bigWin';
          if (Math.random() < 0.55) sayQuip(i, HE.pickQuip(s.style, tag));
        }
      }
    });
    const hero = my.seats[0], won = st.won[0];
    if (!training && won > 0) W.credit(won);
    const net = round2(won - hero.total);
    const potTxt = st.pots.map((p, j) => (st.pots.length > 1 ? (j ? 'Side pot ' + j : 'Main pot') + ' ' : '') + money(p.amount) + ' → ' + p.winners.map(w => my.seats[w].name).join(' & ') +
      (st.showdown && p.eligible.length > 1 ? ' (' + E.describe(p.score) + ')' : p.eligible.length === 1 && st.showdown ? ' (uncalled)' : '')).join(' · ');
    if (!training && (hero.total > 0 || won > 0)) {
      W.recordRound('holdem', { wager: hero.total, returned: won, theo: 0, desc: hero.pos + ' ' + hero.cards.map(C.str).join(' ') + (my.board.length ? ' · Board ' + my.board.map(C.str).join(' ') : '') + (hero.folded ? ' (fold ' + STREET[Math.min(3, lastHeroStreet())] + ')' : '') + ' · ' + potTxt.replace(/<[^>]*>/g, '') });
    }
    const type = net > 0 ? (net >= 40 * my.bb ? 'big' : 'win') : net < 0 ? 'lose' : 'push';
    const head = hero.total <= 0 && won <= 0 ? 'Hand over' : net > 0 ? 'You win ' + money(net) : net < 0 ? 'You lose ' + money(-net) : 'Even';
    U.banner(els.felt, head + '<small>' + potTxt + '</small>', hero.total <= 0 && won <= 0 ? 'push' : type, 3200);
    if (hero.total > 0 || won > 0) GS.sound.play(net > 0 ? (type === 'big' ? 'bigwin' : 'win') : net < 0 ? 'lose' : 'push');
    cur.result = { net, potTxt, showdown: st.showdown, shown: st.showdown ? HE.live(my).map(s => ({ name: s.name, cards: s.cards.slice(), desc: E.describe(st.scores[s.i]) })) : [] };
    cur.board = my.board.slice();
    if (!training) {
      history.unshift(cur);
      if (history.length > 40) history.length = 40;
      coach.hands++; saveCoach();
    }
    lastResult = { st, net, my };
    els.msg.textContent = '';
    phase = 'done'; heroResolve = null;
    renderSeats();
    refresh();
    if (R.autoNext && !training && !autopilot.running()) {
      await sleep(2200);
      if (phase === 'done' && hand === my && GS.app.current === 'holdem' && !document.querySelector('.modal-overlay')) deal();
    }
  }
  function lastHeroStreet() { const a = cur.actions.filter(x => x.hero && /^Fold/.test(x.txt)); return a.length ? a[a.length - 1].street : 0; }

  // =====================================================================
  //  YOUR DECISIONS + COACH
  // =====================================================================
  function heroTurn() {
    startAnalysis();
    els.msg.textContent = 'Your turn';
    GS.sound.play('step');
    return new Promise(res => { heroResolve = res; refresh(); });
  }
  function heroLegal() { return heroResolve && hand ? HE.legal(hand, 0) : null; }
  function sliderTo(L, v) { return round2(Math.round((L.minTo + (L.maxTo - L.minTo) * Math.pow(v / 1000, 2)) / hand.unit) * hand.unit); }
  function toSlider(L, to) { return L.maxTo > L.minTo ? Math.round(1000 * Math.sqrt(clamp((to - L.minTo) / (L.maxTo - L.minTo), 0, 1))) : 0; }
  function customRaise() {
    const L = heroLegal();
    if (!L || !L.canRaise) return;
    let to = +els.amt.value;
    if (!(to > 0)) { U.toast('Type the total amount to raise to', 'warn'); return; }
    to = clamp(to, L.minTo, L.maxTo);
    heroAct('raise', to);
  }
  function heroAct(type, to) {
    if (!heroResolve || !hand) return;
    const d = { type, to };
    try { gradeHero(d); } catch (e) { console.error(e); }
    if (anaTok) anaTok.cancelled = true;
    const r = heroResolve; heroResolve = null;
    r(d);
  }

  const ITERS = [3000, 5000, 5000, 5000];
  function startAnalysis() {
    if (anaTok) anaTok.cancelled = true;
    const s = hand.seats[0];
    const A = { hand, street: hand.street, spot: HE.spotOf(hand, 0), out: { n: 0 }, ready: false, cls: HE.classOf(s.cards[0], s.cards[1]), combo: HE.comboOf(s.cards[0], s.cards[1]) };
    if (hand.street === 0) {
      A.ctx = HE.preCtx(hand, 0); A.strat = HE.preflopStrategy(A.ctx); A.plan = A.strat.plan;
      A.freq = HE.planFreq(A.plan, A.cls); A.chartMode = A.plan.mode !== 'allin';
    } else A.bi = HE.boardInfo(hand.board);
    A.opts = HE.optionList(hand, 0, A.plan);
    A.samplers = HE.samplersFor(hand, 0, 'full');
    if (A.chartMode) { A.mix = HE.chartMix(A.freq, A.opts, A.plan); A.best = argmax(A.mix); }
    analysis = A;
    const tok = anaTok = { cancelled: false };
    const tick = GS.util.throttle(() => { if (analysis === A && heroResolve) { try { renderOdds(); } catch (e) { console.error(e); } } }, 300);
    GS.util.runGen(HE.equityGen({ hero: s.cards, board: hand.board, samplers: A.samplers, iters: ITERS[hand.street] }, A.out), { token: tok, onTick: tick })
      .then(ok => { if (ok && analysis === A && !A.ready) { finalize(A); refresh(); } });
  }
  const argmax = a => a.reduce((b, x, i) => (x > a[b] + 1e-12 ? i : b), 0);
  function finalize(A) {
    A.res = A.out;
    A.evs = HE.evaluate(A.hand, 0, A.opts, A.res, A.samplers);
    const evs = A.evs.map(e => e.ev);
    if (!A.chartMode) { A.mix = HE.mixFrom(evs, A.spot.potNow, A.hand.bb); A.best = argmax(evs); }
    A.evBest = evs[A.best];
    if (A.bi) {
      const me = A.hand.seats[0];
      const dead = new Uint8Array(104); me.cards.forEach(c => { dead[c] = 1; });
      A.heroRank = HE.rangeRank(me.range, A.bi, A.combo, null);
      A.prof = [{ name: 'You', p: HE.rangeProfile(me.range, A.bi, null), hero: true }].concat(HE.live(A.hand).filter(o => !o.isHero).map(o => ({ name: o.name, p: HE.rangeProfile(o.range, A.bi, dead) })));
    }
    A.ready = true;
  }
  function optName(o, bb) {
    if (!o) return '';
    if (o.type === 'fold') return 'Fold';
    if (o.type === 'check') return 'Check';
    if (o.type === 'call') return o.label;
    if (o.allIn) return 'All-in (' + money(o.to) + ')';
    return (o.label.startsWith('Bet') ? 'Bet ' : 'Raise to ') + (o.sizeTxt && o.sizeTxt.indexOf('bb') < 0 ? o.sizeTxt + ' (' + money(o.to) + ')' : money(o.to) + ' (' + bbOf(o.to) + 'bb)');
  }
  function mixText(A, min) {
    return A.opts.map((o, j) => [o, A.mix[j]]).filter(x => x[1] >= (min || 0.05)).sort((a, b) => b[1] - a[1]).map(([o, f]) => optName(o) + ' <b>' + pct(f) + '</b>').join(' · ');
  }
  function freqText(f) { return ['raise', 'call', 'fold'].filter(k => f[k] >= 0.01).map(k => (k === 'raise' ? 'raise' : k === 'call' ? 'call / check' : 'fold') + ' ' + pct(f[k])).join(' · '); }

  function gradeHero(d) {
    const A = analysis;
    if (!A || A.hand !== hand) return;
    if (!A.ready) {
      if (anaTok) anaTok.cancelled = true;
      A.out = HE.equitySync({ hero: hand.seats[0].cards, board: hand.board, samplers: A.samplers, iters: 1500 });
      finalize(A);
    }
    const bb = hand.bb, pot = A.spot.potNow;
    let j = A.opts.findIndex(o => o.type === d.type && (o.type !== 'raise' || Math.abs(o.to - d.to) < 0.004));
    if (j < 0 && d.type === 'raise' && d.to >= A.spot.L.maxTo - 0.004) j = A.opts.findIndex(o => o.allIn);
    let chosen, evC;
    if (j >= 0) { chosen = A.opts[j]; evC = A.evs[j].ev; }
    else {
      chosen = { type: 'raise', to: round2(d.to), label: (hand.currentBet > 0 ? 'Raise to ' : 'Bet ') + money(d.to), sizeTxt: hand.street ? round2(d.to / Math.max(pot, 1) * 100) + '% pot' : bbOf(d.to) + 'bb' };
      evC = HE.evaluate(hand, 0, [chosen], A.res, A.samplers)[0].ev;
    }
    let loss = Math.max(0, A.evBest - evC), g;
    let chartNote = '';
    if (A.chartMode) {
      const cat = d.type === 'raise' ? 'raise' : d.type === 'fold' ? 'fold' : 'call';
      const f = A.freq, fc = f[cat], fmax = Math.max(f.raise, f.call, f.fold);
      if (fc >= 0.5 || fc >= fmax - 1e-6) { g = { key: 'best', name: 'Best', correct: true }; loss = 0; }
      else if (fc >= 0.15) { g = { key: 'good', name: 'Good (mixed)', correct: true }; loss = 0; }
      else {
        // size the mistake with the model's EV gap, kept within reason (the one-street model is rough this early)
        loss = (fmax - fc) * clamp(loss, 0.25 * bb, Math.max(pot, 2 * bb));
        g = HE.grade(loss, pot, bb);
        if (g.correct) g = { key: 'inacc', name: 'Inaccuracy', correct: false };
      }
      if (cat === 'raise' && A.plan.raiseTo && Math.abs(d.to - A.plan.raiseTo) > Math.max(bb, A.plan.raiseTo * 0.3) && d.to < A.spot.L.maxTo) chartNote = 'Standard size here: ' + bbOf(A.plan.raiseTo) + 'bb.';
    } else g = HE.grade(loss, pot, bb);
    const rev = {
      street: A.street, spot: A.street === 0 ? A.plan.label : STREET[A.street] + (A.spot.toCall > 0 ? ' · facing ' + money(A.spot.toCall) : '') + ' · pot ' + money(pot),
      chosen: optName(chosen), best: optName(A.opts[A.best]), grade: g, loss, lossBB: loss / bb, eq: A.res.eq, mix: mixText(A),
      why: explain(A).concat(chartNote ? [chartNote] : []), cards: hand.seats[0].cards.slice(), board: hand.board.slice(), handNo
    };
    lastReview = rev;
    cur.decisions.push(rev);
    if (training && A.street === training.lesson.focusStreet && !training.focusGraded) {
      const targetHit = training.lesson.targetTypes && training.lesson.targetTypes.includes(d.type);
      const passed = g.correct || (targetHit && g.key !== 'blunder');
      training.focusGraded = true;
      training.passed = passed;
      training.feedback = { rev, passed };
      if (passed) {
        HL.markLessonDone(training.lesson.id, g.key);
        U.toast('✓ Lesson #' + training.lesson.num + ' mastered: ' + g.name + '!', 'ok');
      } else {
        U.toast('Lesson #' + training.lesson.num + ': ' + g.name + ' — check the GTO debrief in the Coach panel', 'warn');
      }
    }
    if (!training) {
      coach.n++; if (g.correct) coach.correct++; coach.lossBB += rev.lossBB;
      const cs = coach.streets[A.street]; cs.n++; if (g.correct) cs.correct++; cs.lossBB += rev.lossBB;
      coach.grades[g.key] = (coach.grades[g.key] || 0) + 1;
      saveCoach();
      W.recordDecision('holdem', g.correct, loss);
    }
  }

  function explain(A) {
    const sp = A.spot, out = [];
    if (A.chartMode) {
      out.push(A.plan.why);
      out.push('<b>' + HE.CLS_NAME[A.cls] + '</b> here: ' + freqText(A.freq) + '.');
      return out;
    }
    if (!A.ready) return out;
    const eq = A.res.eq;
    if (sp.toCall > 0) {
      const potEff = sp.potNow - (sp.toCall - sp.callAmt);
      const need = sp.callAmt / (potEff + sp.callAmt);
      const ci = A.opts.findIndex(o => o.type === 'call'), ce = ci >= 0 ? A.evs[ci] : null;
      out.push('Pot odds: call ' + money(sp.callAmt) + ' to win ' + money(potEff) + ' → you need <b>' + pct(need, 1) + '</b> equity. You have <b>' + pct(eq, 1) + '</b> against the estimated ranges' +
        (ce && ce.eqUsed < eq - 0.005 ? ' (≈' + pct(ce.eqUsed, 1) + ' after equity realization' + (sp.ip ? '' : ' out of position') + ')' : '') + '.');
      if (A.street > 0 && A.heroRank !== undefined) {
        const mdf = (sp.potNow - sp.toCall) / sp.potNow;
        out.push('MDF: to stop any two cards from bluffing profitably you must continue with ' + pct(mdf) + ' of your range. Your hand is in the <b>top ' + pct(Math.max(0.01, A.heroRank)) + '</b> of your range' +
          (A.heroRank <= mdf ? ' — inside the defending part.' : ' — outside it, so folding is consistent with balanced play.'));
      }
    }
    const best = A.opts[A.best], be = A.evs[A.best];
    const draw = A.bi && HE.isDraw(A.bi, A.combo);
    if (best.type === 'raise') {
      if (be.eqCall >= 0.5) out.push('Value: even against the ' + pct(1 - be.fold) + ' of hands that continue you have ' + pct(be.eqCall) + ' equity, so ' + optName(best).toLowerCase() + ' gets called by worse.');
      else out.push((draw ? 'Semi-bluff' : 'Bluff') + ': opponents should fold about ' + pct(be.fold) + ' (= risk ÷ (risk + pot))' + (draw ? ' and your draw still has ' + pct(be.eqCall) + ' equity when called' : '') +
        '. With bluffs and value in the right ratio the opponent cannot exploit you.');
    } else if (best.type === 'check') out.push(eq >= 0.6 ? 'Checking is about as good as betting: a strong hand can check to keep bluffs in and protect your checking range.' : eq >= 0.35 ? 'Medium strength: a bet mostly folds out worse hands and gets called by better ones, so check and keep the pot small.' : 'Little equity and little to gain from a bluff here: check.');
    else if (best.type === 'call') out.push('Calling is worth ' + money(be.ev) + ' more than folding on average' + (A.opts.some(o => o.type === 'raise') ? '; raising would mostly fold out the hands you beat.' : '.'));
    else if (best.type === 'fold') { const ci = A.opts.findIndex(o => o.type === 'call'); out.push('Fold: calling loses about ' + money(-A.evs[ci].ev) + ' on average — the price is too high for your equity.'); }
    return out;
  }

  // =====================================================================
  //  CONTROLS
  // =====================================================================
  function refresh() {
    renderControls();
    try { renderOdds(); } catch (e) { console.error(e); }
  }
  function renderControls() {
    clear(els.actions);
    const [sb, bb] = activeBlinds();
    const live = hand && phase === 'play';
    els.deal.hidden = live;
    els.deal.firstChild.textContent = training ? '↻ Retry lesson ' : phase === 'done' ? 'Deal next hand ' : 'Deal ';
    const hs = hand ? hand.seats[0] : null;
    els.info.innerHTML = (training ? '<span class="gold">🎯 Lesson #' + training.lesson.num + '</span> · ' : hand ? 'Hand #' + handNo + ' · ' : '') + 'Blinds ' + money(sb) + '/' + money(bb) + ' · Stack <b>' + money(hs && live ? hs.stack : heroPreview()) + '</b>' +
      (hs && live && hs.folded ? ' · <span class="muted">folded</span>' : '');
    const A = heroResolve ? analysis : null;
    els.sizer.hidden = !A;
    if (!A) {
      if (live) els.actions.appendChild(h('span', { class: 'hm-wait' }, hs.folded ? 'You folded — finishing the hand…' : 'Waiting for ' + (hand.toAct >= 0 ? hand.seats[hand.toAct].name : 'the dealer') + '…'));
      return;
    }
    const L = HE.legal(hand, 0);
    const rec = !R.quiz && A.mix ? A.best : -1;
    A.opts.forEach((o, j) => {
      let b, tipKey = null;
      if (o.type === 'fold') { b = h('button', { class: 'btn red xl', onclick: () => heroAct('fold') }, 'Fold ', U.kbd('F')); tipKey = 'act:fold'; }
      else if (o.type === 'check') { b = h('button', { class: 'btn blue xl', onclick: () => heroAct('check') }, 'Check ', U.kbd('C')); tipKey = 'act:check'; }
      else if (o.type === 'call') { b = h('button', { class: 'btn blue xl', onclick: () => heroAct('call') }, o.label + ' ', U.kbd('C')); tipKey = 'act:call'; }
      else {
        const ri = A.opts.filter(x => x.type === 'raise').indexOf(o);
        b = h('button', { class: 'btn green hm-size' + (o.allIn ? ' allin' : ''), onclick: () => heroAct('raise', o.to), title: o.label },
          h('span', { class: 'hm-sz' }, o.allIn ? 'All-in' : o.sizeTxt), h('small', null, money(o.to)), o.allIn ? U.kbd('A') : ri < 6 ? U.kbd(String(ri + 1)) : null);
        if (o.allIn) tipKey = 'act:allin';
        else if (o.frac !== undefined) tipKey = o.frac <= 0.4 ? 'act:smallbet' : o.frac <= 0.8 ? 'act:medbet' : 'act:bigbet';
        else tipKey = 'act:raise';
      }
      if (tipKey && tips) tips.attach(b, tipKey);
      if (j === rec) b.classList.add('recommended');
      els.actions.appendChild(b);
    });
    els.raiseBtn.disabled = !L.canRaise;
    els.range.disabled = els.amt.disabled = !L.canRaise;
    els.raiseBtn.firstChild.textContent = hand.currentBet > 0 ? 'Raise to ' : 'Bet ';
    if (L.canRaise && !(+els.amt.value >= L.minTo && +els.amt.value <= L.maxTo)) { els.amt.value = L.minTo; els.range.value = 0; }
    els.amt.min = L.minTo; els.amt.max = L.maxTo;
  }

  // =====================================================================
  //  ODDS / COACH PANEL
  // =====================================================================
  const GC = { raise: '#e0566a', call: '#35b46f', fold: '#2c3a4e' };
  // 13×13 grid. cell(id) -> { r, c } (strategy colours) or { w } (range heat-map); opts: { me, mini }
  function rangeGrid(cell, opts) {
    opts = opts || {};
    const g = h('div', { class: 'hm-grid' + (opts.mini ? ' mini' : '') });
    for (let id = 0; id < HE.NCLS; id++) {
      const x = cell(id);
      let bg, tip = HE.CLS_NAME[id];
      if (x.w !== undefined) { bg = 'rgba(244, 194, 91, ' + (0.08 + 0.92 * x.w).toFixed(3) + ')'; tip += ': ' + pct(x.w) + ' of combos'; }
      else {
        const r = x.r * 100, c = (x.r + x.c) * 100;
        bg = 'linear-gradient(90deg, ' + GC.raise + ' 0 ' + r + '%, ' + GC.call + ' ' + r + '% ' + c + '%, ' + GC.fold + ' ' + c + '% 100%)';
        tip += ': raise ' + pct(x.r) + ' · call ' + pct(x.c) + ' · fold ' + pct(Math.max(0, 1 - x.r - x.c));
      }
      g.appendChild(h('div', { class: 'hm-gc' + (id === opts.me ? ' me' : '') + (HE.CLS_KIND[id] === 0 ? ' pair' : ''), style: { background: bg }, title: tip }, opts.mini ? '' : HE.CLS_NAME[id]));
    }
    return g;
  }
  const legend = () => h('div', { class: 'hm-legend' }, [['raise', 'Raise'], ['call', 'Call / check'], ['fold', 'Fold']].map(([k, t]) => h('span', null, h('i', { style: { background: GC[k] } }), t)));
  const gradeBadge = g => '<span class="hm-grade ' + g.key + '">' + g.name + '</span>';

  function addSecTip(sec, key) {
    if (!R.tips || !tips) return;
    const hd = sec.el.querySelector('.op-title');
    if (hd) {
      const right = hd.querySelector('.op-t-right');
      const dot = tips.badge(key);
      if (right) right.insertBefore(dot, right.firstChild);
      else hd.appendChild(dot);
    }
  }
  function attachGridTips(gridEl, keys) {
    if (!tips) return;
    [...gridEl.children].forEach((cell, i) => { if (keys[i]) tips.attach(cell, keys[i]); });
  }

  function trainingFeedbackSection() {
    const l = training.lesson;
    const fb = training.feedback;
    const idx = HL.LESSONS.findIndex(x => x.id === l.id);
    const hasNext = idx >= 0 && idx < HL.LESSONS.length - 1;
    const sec = U.section('Lesson #' + l.num + ' — ' + l.title, { key: 'trainfb', badge: fb ? (fb.passed ? '✓ Passed' : 'Try again') : l.category });
    if (fb) {
      sec.body.appendChild(h('div', { class: 'hm-tr-debrief ' + (fb.passed ? 'pass' : 'fail') },
        h('div', { class: 'hm-tr-debrief-h', html: (fb.passed ? '<b>✓ Well played!</b> ' : '<b>✗ Review this spot</b> ') + gradeBadge(fb.rev.grade) }),
        h('div', { class: 'hm-tr-debrief-act', html: 'Your play: <b>' + fb.rev.chosen + '</b>' + (fb.rev.grade.key === 'best' ? '' : ' · Coach best: <b>' + fb.rev.best + '</b>') }),
        h('div', { class: 'hm-tr-debrief-why' }, l.takeaway),
        h('div', { class: 'hm-tr-debrief-btns' },
          h('button', { class: 'btn sm', onclick: () => startLesson(l.id) }, '↻ Retry lesson'),
          hasNext ? h('button', { class: 'btn sm primary', onclick: nextLesson }, 'Next lesson →') : h('button', { class: 'btn sm primary', onclick: openTraining }, '📋 All lessons'))));
    } else {
      sec.body.appendChild(U.note('<b>Goal:</b> ' + l.concept + '. ' + l.brief));
      if (R.tips && !R.quiz && l.hint) sec.body.appendChild(U.note('💡 <b>Hint:</b> ' + l.hint));
    }
    return sec.el;
  }

  function streetTipNode(A) {
    const tip = HL.streetTip(A);
    if (!tip) return null;
    return h('div', { class: 'hm-tip-card', dataset: { key: 'gtotip' } },
      h('div', { class: 'hm-tip-card-h' },
        h('span', null, '💡 ', h('b', null, tip.title)),
        h('button', { class: 'hm-tip-hide', onclick: () => setTipsEnabled(false), title: 'Disable GTO tooltips and strategy hints' }, 'Hide tips')),
      h('div', { class: 'hm-tip-card-b' }, tip.body));
  }

  function renderOdds() {
    if (!odds) return;
    const nodes = [];
    const A = heroResolve && analysis && analysis.hand === hand ? analysis : null;
    if (training) nodes.push(trainingFeedbackSection());
    if (A) {
      if (R.quiz) nodes.push(h('div', { class: 'recommend alt', dataset: { key: 'rec' } }, h('div', { class: 'rec-label' }, '🎓 Quiz mode'), h('div', { class: 'rec-action' }, 'Your move'),
        h('div', { class: 'rec-detail', html: 'The coach hides its advice and equity until you act, then grades your decision below. Use the situation facts: pot odds, MDF, position and stack depth.' })));
      else nodes.push(recommendNode(A));
      if (R.tips && !R.quiz && !training) {
        const tipCard = streetTipNode(A);
        if (tipCard) nodes.push(tipCard);
      }
      nodes.push(situationSection(A));
      if (!R.quiz) { nodes.push(optionsSection(A)); nodes.push(equitySection(A)); }
      if (A.street === 0) { if (!R.quiz) nodes.push(chartSection(A)); }
      else nodes.push(boardSection(A));
    } else if (hand && phase === 'play') nodes.push(waitSection());
    else if (phase === 'done' && lastResult) nodes.push(resultSection());
    else nodes.push(welcomeSection());
    if (lastReview) nodes.push(reviewSection());
    if (hand) nodes.push(logSection());
    nodes.push(readsSection());
    nodes.push(sessionSection());
    nodes.push(toolkitSection());
    odds.set(nodes);
  }

  function recommendNode(A) {
    if (!A.mix) return U.recommend('…', '<span class="spin-loader"></span> Computing equity and EVs…', 'alt');
    const best = A.opts[A.best];
    const lines = explain(A);
    return U.recommend(optName(best), (A.chartMode ? '' : 'GTO-style mix: ' + mixText(A) + '<br>') + lines.join('<br>'), best.type === 'raise' ? '' : 'alt');
  }

  function situationSection(A) {
    const sp = A.spot, bb = hand.bb, s = hand.seats[0];
    const opp = HE.live(hand).filter(o => !o.isHero);
    const eff = Math.min(s.stack, Math.max(0, ...opp.map(o => o.stack + o.bet - s.bet)));
    const sec = U.section('Situation — ' + STREET[A.street], { key: 'situ', badge: s.pos + (sp.ip ? ' · in position' : A.street ? ' · out of position' : '') });
    const items = [
      { label: 'Pot', value: money(sp.potNow), hint: round2(sp.potNow / bb) + 'bb' },
      { label: 'To call', value: sp.toCall > 0 ? money(sp.callAmt) : '—' },
      { label: 'Pot odds', value: sp.toCall > 0 ? pct(sp.callAmt / (sp.potNow + sp.callAmt), 1) : '—', cls: 'gold', hint: 'Equity you need to call: call ÷ (pot + call)' },
      { label: 'MDF', value: sp.toCall > 0 ? pct((sp.potNow - sp.toCall) / sp.potNow, 0) : '—', cls: 'blue', hint: 'Minimum defence frequency: pot before the bet ÷ (pot + bet)' },
      { label: 'SPR', value: A.street ? (eff / Math.max(sp.potNow, 1)).toFixed(1) : '—', hint: 'Stack-to-pot ratio: low SPR = commit with top pair+, high SPR = play carefully' },
      { label: 'Eff. stack', value: round2(eff / bb) + 'bb', hint: money(eff) }];
    const sg = U.statGrid(items);
    attachGridTips(sg, ['stat:pot', 'stat:tocall', 'stat:potodds', 'stat:mdf', 'stat:spr', 'stat:eff']);
    sec.body.appendChild(sg);
    sec.body.appendChild(U.note(opp.length + ' opponent' + (opp.length > 1 ? 's' : '') + ' in the hand: ' + opp.map(o => '<b>' + o.name + '</b> ' + o.pos + ' <span class="muted-s">' + HE.STYLES[o.style].short + '</span>').join(', ')));
    if (sp.toCall > 0) {
      const b = sp.toCall, P0 = sp.potNow - sp.toCall;
      sec.body.appendChild(U.formula('Pot odds, MDF and alpha', [
        'Pot odds = call ÷ (pot + call) = ' + money(sp.callAmt) + ' ÷ ' + money(sp.potNow + sp.callAmt) + ' = <span class="r">' + pct(sp.callAmt / (sp.potNow + sp.callAmt), 1) + '</span>',
        'MDF = pot ÷ (pot + bet) = ' + money(P0) + ' ÷ ' + money(P0 + b) + ' = <span class="r">' + pct(P0 / (P0 + b), 1) + '</span> — defend at least this much of your range or any two cards can bluff you.',
        'Alpha (how often a pure bluff must work) = bet ÷ (pot + bet) = <span class="r">' + pct(b / (P0 + b), 1) + '</span>']));
    }
    return sec.el;
  }

  function optionsSection(A) {
    const bb = hand.bb;
    const mixbar = () => h('div', { class: 'hm-mixbar' }, A.opts.map((o, j) => A.mix[j] > 0.005 ? h('div', { style: { width: A.mix[j] * 100 + '%', background: o.type === 'raise' ? GC.raise : o.type === 'fold' ? GC.fold : GC.call }, title: optName(o) + ': ' + pct(A.mix[j]) }, A.mix[j] > 0.12 ? optName(o).replace(/ \(.*\)/, '') + ' ' + pct(A.mix[j]) : '') : null));
    if (A.chartMode) {
      const sec = U.section('Your options', { key: 'opts', badge: 'preflop chart' });
      addSecTip(sec, 'sec:options');
      sec.body.appendChild(U.table(['Option', 'Chart frequency'], A.opts.map((o, j) => ({ cls: j === A.best ? 'best' : '', cells: [optName(o) + (o.type === 'raise' && o.to === A.plan.raiseTo ? ' <span class="tag gold">chart size</span>' : ''), A.mix[j] >= 0.005 ? pct(A.mix[j]) : '—'] }))));
      sec.body.appendChild(mixbar());
      sec.body.appendChild(U.note('Preflop, the frequencies come from the chart for this exact spot. A one-street EV estimate would ignore position and the streets still to come, so the coach only uses EVs preflop for all-in decisions.'));
      return sec.el;
    }
    const sec = U.section('Your options', { key: 'opts', badge: A.ready ? 'EV · ' + A.res.n.toLocaleString() + ' runouts' : 'computing' });
    addSecTip(sec, 'sec:options');
    if (!A.ready) {
      sec.body.appendChild(U.note('<span class="spin-loader"></span> Simulating against the estimated ranges… ' + (A.out.n || 0).toLocaleString() + ' runouts so far'));
      return sec.el;
    }
    const best = A.evBest;
    sec.body.appendChild(U.table(['Option', 'Mix', 'EV', 'EV (bb)', 'vs best'], A.opts.map((o, j) => ({
      cls: j === A.best ? 'best' : '',
      cells: [optName(o), A.mix[j] >= 0.005 ? pct(A.mix[j]) : '—', '<span class="ev ' + U.evClass(A.evs[j].ev / bb) + '">' + fmtMoney(round2(A.evs[j].ev), { sign: true }) + '</span>', (A.evs[j].ev / bb).toFixed(2), j === A.best ? '<span class="gold">best</span>' : money(round2(A.evs[j].ev - best))]
    }))));
    sec.body.appendChild(mixbar());
    sec.body.appendChild(U.formula('How the coach values each option', [
      'EV is measured from now on (chips already in the pot are sunk): <b>fold = 0</b>, <b>check = R · equity · pot</b>, <b>call = R · equity · (pot + call) − call</b>.',
      '<b>bet / raise</b> = fold% · pot + (1 − fold%) · (equity-when-called · final pot − amount risked).',
      'Opponents are assumed to defend just enough that a pure bluff breaks even (fold% = risk ÷ (risk + pot)), calling with the strongest part of their range — the GTO baseline, not how any one bot plays.',
      'R is equity realization: ' + (A.street === 0 ? '1.0 when all-in' : '1.0 in position, 0.9 out of position (×1.12 for strong draws), 1.0 on the river') + '.',
      'The mix spreads frequency over options within a few % of the pot of the best (solvers mix close spots too).']));
    return sec.el;
  }

  function equitySection(A) {
    const o = A.out;
    const sec = U.section('Equity vs the estimated ranges', { key: 'eq', badge: o.done ? 'Monte Carlo · ' + o.n.toLocaleString() : 'simulating' });
    if (!o.n) { sec.body.appendChild(U.note('<span class="spin-loader"></span> Sampling hands from each opponent’s range…')); return sec.el; }
    if (o.done) sec.body.appendChild(U.stackBar([{ p: o.win, color: 'var(--green)', label: 'Win', short: 'Win' }, { p: o.tie, color: 'var(--blue)', label: 'Split', short: 'Split' }, { p: o.lose, color: 'var(--red)', label: 'Lose', short: 'Lose' }]));
    const eqGrid = U.statGrid([
      { label: 'Your equity', value: pct(o.eq, 1), cls: o.eq >= 0.5 ? 'pos' : '' },
      { label: 'Fair share', value: pct(1 / (A.samplers.length + 1), 0), hint: '1 ÷ players in the hand' },
      { label: 'Std. error', value: '±' + pct(GS.util.se(o.eq, o.n), 1) }]);
    attachGridTips(eqGrid, ['stat:equity', 'stat:fairshare', 'stat:se']);
    sec.body.appendChild(eqGrid);
    if (o.done && A.street > 0 && A.street < 3) {
      const items = [];
      for (let c = 8; c >= 1; c--) items.push({ label: E.CAT_SHORT[c].replace('Str. Flush', 'SF'), p: o.cats[c], cls: c >= 3 ? 'good' : '' });
      sec.body.appendChild(U.disclosure('Hand by the river', U.columnChart(items, { d: 1, cls: 'short' }), { key: 'hm-river-cats' }));
    }
    const dead = new Uint8Array(104); hand.seats[0].cards.concat(hand.board).forEach(c => { dead[c] = 1; });
    const opps = HE.live(hand).filter(s => !s.isHero);
    const wrap = h('div', { class: 'hm-ranges' });
    opps.forEach(s => {
      const sum = HE.rangeSummary(s.range, dead);
      wrap.appendChild(h('div', { class: 'hm-rng' }, h('div', { class: 'hm-rng-h', html: '<b>' + s.name + '</b> ' + s.pos + ' · ≈' + pct(sum.width, 0) + ' of hands' }),
        opps.length <= 4 ? rangeGrid(id => ({ w: sum.max ? sum.cls[id] / sum.max : 0 }), { mini: true }) : null));
    });
    sec.body.appendChild(U.disclosure('Opponent ranges', wrap, { key: 'hm-opp-ranges', badge: opps.length + ' opp' + (opps.length > 1 ? 's' : '') }));
    sec.body.appendChild(U.formula('How the ranges are estimated', [
      'Every opponent starts with all 1,326 hands. Each action re-weights them by how often the baseline strategy takes that action with that hand (Bayes):',
      'preflop by the GTO-approximate chart for the spot (open, call, 3-bet…); after the flop by hand strength on this board — bets and raises keep strong hands, draws and some bluffs; calls keep medium hands and draws; checks remove most strong hands.',
      'Your equity = average pot share over ' + o.n.toLocaleString() + ' simulated deals, drawing each opponent’s hand from its weighted range.']));
    return sec.el;
  }

  function chartSection(A) {
    const P = A.plan;
    const sec = U.section('Preflop chart — ' + P.label, { key: 'chart', badge: HE.CLS_NAME[A.cls] + ' · ' + activeDepth() + 'bb', collapsed: true });
    addSecTip(sec, 'sec:chart');
    sec.body.appendChild(rangeGrid(id => ({ r: A.strat.raise[id], c: A.strat.call[id] }), { me: A.cls }));
    sec.body.appendChild(legend());
    let rw = 0, cw = 0;
    for (let id = 0; id < HE.NCLS; id++) { rw += A.strat.raise[id] * HE.CLS_COMBOS[id]; cw += A.strat.call[id] * HE.CLS_COMBOS[id]; }
    sec.body.appendChild(U.note('Raise ' + pct(rw / 1326, 1) + ' · call ' + pct(cw / 1326, 1) + ' · fold ' + pct(1 - (rw + cw) / 1326, 1) + ' of all hands. Your <b>' + HE.CLS_NAME[A.cls] + '</b>: ' + freqText(A.freq) + '.'));
    sec.body.appendChild(U.note(P.why));
    return sec.el;
  }

  function boardSection(A) {
    const tx = A.bi.texture;
    const sec = U.section('Board & range advantage', { key: 'board', badge: tx.label, collapsed: true });
    addSecTip(sec, 'sec:board');
    sec.body.appendChild(U.note('<b>' + hand.board.map(C.strHtml).join(' ') + '</b> — ' + tx.tags.join(' · ') + '. ' + tx.advice));
    if (A.prof) {
      sec.body.appendChild(U.table(['Range', 'Avg. strength', 'Nutted', 'Strong', 'Draws', 'Air'], A.prof.map(r => ({
        cls: r.hero ? 'best' : '', cells: [r.name, pct(r.p.avg, 0), pct(r.p.nut, 0), pct(r.p.strong, 0), pct(r.p.draws, 0), pct(r.p.air, 0)]
      }))));
      const me = A.prof[0].p, others = A.prof.slice(1);
      const topAvg = Math.max(...others.map(r => r.p.avg)), topNut = Math.max(...others.map(r => r.p.nut));
      sec.body.appendChild(U.note((me.avg > topAvg + 0.03 ? '<b class="pos">You have the range advantage</b> — your range is stronger on average: bet more often (often small).' : me.avg < topAvg - 0.03 ? '<b class="neg">Range disadvantage</b> — the opponent’s range hits this board harder: check more and defend with your best hands.' : 'Ranges are close on this board.') + ' ' +
        (me.nut > topNut + 0.02 ? 'You also hold more of the nuts, which allows bigger (even overbet) sizes.' : me.nut < topNut - 0.02 ? 'They hold more of the nuts — be careful with big pots.' : '')));
      if (!R.quiz && A.heroRank !== undefined) sec.body.appendChild(U.note('Your hand sits in the <b>top ' + pct(Math.max(0.01, A.heroRank)) + '</b> of your own range here (strength = made-hand rank on this board, with draws counted by their outs).'));
    } else sec.body.appendChild(U.note('<span class="spin-loader"></span> Comparing ranges…'));
    return sec.el;
  }

  function reviewSection() {
    const r = lastReview;
    const sec = U.section('Last decision', { key: 'review', badge: 'hand #' + r.handNo });
    sec.body.appendChild(h('div', { class: 'hm-review', html: gradeBadge(r.grade) + ' <span class="muted">' + r.spot + '</span><br>You: <b>' + r.chosen + '</b>' +
      (r.grade.key === 'best' ? '' : ' · Coach: <b>' + r.best + '</b>') + (r.loss > 0.004 ? ' · EV lost ≈ <b class="neg">' + money(r.loss) + '</b> (' + r.lossBB.toFixed(2) + 'bb)' : '') }));
    if (r.mix) sec.body.appendChild(U.note('Mix: ' + r.mix));
    r.why.forEach(t => sec.body.appendChild(U.note(t)));
    return sec.el;
  }

  function waitSection() {
    const sec = U.section('Hand in progress', { key: 'wait', badge: STREET[hand.street] });
    const hs = hand.seats[0];
    const who = hand.toAct >= 0 ? hand.seats[hand.toAct] : null;
    sec.body.appendChild(U.note(hs.folded ? 'You folded. The coach will show the bots’ reasoning when the hand is over.' : who && who.isHero ? 'Your turn…' : who ? 'Waiting for <b>' + who.name + '</b> (' + HE.STYLES[who.style].name + ', ' + who.pos + ')…' : 'Dealing…'));
    if (!hs.folded && hand.board.length) sec.body.appendChild(U.note('You have <b>' + E.describe(E.evalHand(hs.cards.concat(hand.board))) + '</b>.'));
    return sec.el;
  }

  function resultSection() {
    const r = cur.result;
    const sec = U.section('Hand #' + cur.no + ' result', { key: 'wait', badge: r.showdown ? 'showdown' : 'no showdown' });
    sec.body.appendChild(h('div', { class: 'hm-review', html: (r.net > 0 ? '<b class="pos">+' + money(r.net) + '</b>' : r.net < 0 ? '<b class="neg">−' + money(-r.net) + '</b>' : '<b>±0</b>') + ' · ' + r.potTxt }));
    if (r.shown.length) sec.body.appendChild(U.table(['Player', 'Cards', 'Hand'], r.shown.map(s => [s.name, s.cards.map(C.strHtml).join(' '), s.desc])));
    return sec.el;
  }

  function welcomeSection() {
    const sec = U.section('Welcome to the table', { key: 'wait' });
    sec.body.appendChild(U.note('Press <b>Deal</b> to start. Each hand starts every stack at <b>' + R.depth + ' big blinds</b> (like a solver), and your result is settled with your balance after every hand.'));
    sec.body.appendChild(U.note('When it is your turn the coach shows the <b>GTO-approximate</b> play: a preflop chart for the exact spot, your equity against each opponent’s estimated range, pot odds and MDF, and an EV and frequency for every option. Turn on <b>🎓 Quiz</b> to hide the advice until you have acted.'));
    sec.body.appendChild(h('div', { class: 'hm-welcome-cta' },
      h('button', { class: 'btn sm primary', onclick: openTraining }, '🎯 Start Training Mode (10 Preset Lessons)'),
      h('button', { class: 'btn sm', onclick: openTutorials }, '📖 Open GTO Tutorials')));
    return sec.el;
  }

  function logSection() {
    const sec = U.section('Hand log', { key: 'log', badge: 'hand #' + cur.no + ' · ' + cur.actions.length + ' acts', collapsed: true });
    const over = phase !== 'play';
    const rows = [];
    let st = -1;
    cur.actions.forEach(a => {
      if (a.street !== st) { st = a.street; rows.push(h('div', { class: 'hm-log-st', html: STREET[st] + (st > 0 && cur.board.length ? ' <span>' + cur.board.slice(0, st === 1 ? 3 : st === 2 ? 4 : 5).map(C.strHtml).join(' ') + '</span>' : '') })); }
      rows.push(h('div', { class: 'hm-log-row' + (a.hero ? ' you' : '') }, h('b', null, a.name), ' ' + a.txt, over && a.why && !a.hero ? h('div', { class: 'hm-why' }, '💭 ' + a.why) : null));
    });
    if (!over) rows.push(U.note('Bots’ reasoning is revealed when the hand is over.'));
    sec.body.appendChild(h('div', { class: 'hm-log' }, rows));
    return sec.el;
  }

  function readsSection() {
    const sec = U.section('Table reads (HUD)', { key: 'reads', badge: training ? 'training' : activeSeats().length + ' bots', collapsed: true });
    addSecTip(sec, 'sec:reads');
    const p = (a, b) => (b ? pct(a / b) : '—');
    const seatsCfg = activeSeats();
    const rows = seatsCfg.map(s => {
      const st = training ? HE.newStats() : hudOf(s), S = HE.STYLES[s.style], md = training ? { icon: '', label: '' } : HE.moodInfo(moodOf(s));
      const moodBadge = md.icon ? ' <span title="' + md.label + '">' + md.icon + '</span>' : '';
      return { cells: [S.icon + ' ' + s.name + moodBadge + ' <span class="muted-s">' + S.short + ' ' + stars(s.level) + '</span>', st.hands, p(st.vpip, st.hands), p(st.pfr, st.hands), p(st.threeBet, st.threeBetOpp), st.calls ? (st.agg / st.calls).toFixed(1) : st.agg ? '∞' : '—', p(st.foldF, st.faced)] };
    });
    rows.push({ cls: 'best', cells: ['🙂 You', heroSt.hands, p(heroSt.vpip, heroSt.hands), p(heroSt.pfr, heroSt.hands), p(heroSt.threeBet, heroSt.threeBetOpp), heroSt.calls ? (heroSt.agg / heroSt.calls).toFixed(1) : heroSt.agg ? '∞' : '—', p(heroSt.foldF, heroSt.faced)] });
    sec.body.appendChild(U.table(['Player', 'Hands', 'VPIP', 'PFR', '3-bet', 'AF', 'Fold vs bet'], rows));
    const tipsList = seatsCfg.map(s => '<b>' + HE.STYLES[s.style].icon + ' ' + s.name + '</b> (' + HE.STYLES[s.style].name + '): ' + HE.STYLES[s.style].tip);
    sec.body.appendChild(U.formula('How to exploit this table', tipsList.concat([
      'VPIP = how often a player puts money in voluntarily preflop; PFR = how often they raise; AF = (bets + raises) ÷ calls after the flop. A balanced 6-max player is near VPIP 24% · PFR 19% · AF 2–3.',
      'Mood badges: 😤 / 🤬 tilted bots loosen up and press harder after big losses; ✨ bots on a heater play with extra confidence.',
      'Advanced & Expert bots read your VPIP, aggression and fold-to-bet stats and adjust against you automatically.'])));
    return sec.el;
  }

  function sessionSection() {
    const c = coach;
    const sec = U.section('Your GTO score', { key: 'session', badge: c.n ? pct(c.correct / c.n, 0) + ' · ' + c.n + ' dec.' : '0 decisions', collapsed: true });
    sec.body.appendChild(U.statGrid([
      { label: 'Accuracy', value: c.n ? pct(c.correct / c.n, 0) : '—', cls: 'pos', hint: 'Best or good (inside the mix) decisions' },
      { label: 'EV lost', value: c.lossBB.toFixed(1) + 'bb', cls: 'neg', hint: 'Total estimated EV given up vs the coach' },
      { label: 'Per decision', value: c.n ? (c.lossBB / c.n).toFixed(2) + 'bb' : '—' },
      { label: 'Hands', value: c.hands }]));
    sec.body.appendChild(U.table(['Street', 'Decisions', 'Accuracy', 'EV lost'], c.streets.map((s, i) => [STREET[i], s.n, s.n ? pct(s.correct / s.n) : '—', s.lossBB.toFixed(1) + 'bb'])));
    const G = c.grades;
    sec.body.appendChild(h('div', { class: 'hm-grades', html: ['best', 'good', 'inacc', 'mistake', 'blunder'].map(k => '<span class="hm-grade ' + k + '">' + ({ best: 'Best', good: 'Good', inacc: 'Inaccuracy', mistake: 'Mistake', blunder: 'Blunder' })[k] + ' ' + (G[k] || 0) + '</span>').join(' ') }));
    sec.body.appendChild(h('button', { class: 'btn sm ghost', onclick: () => { coach = blankCoach(); saveCoach(); renderOdds(); U.toast('GTO score reset', 'ok'); } }, '↺ Reset score'));
    return sec.el;
  }

  function toolkitSection() {
    const sec = U.section('GTO toolkit', { key: 'tool', collapsed: true });
    addSecTip(sec, 'sec:toolkit');
    const sizes = [[0.25, '¼ pot'], [0.33, '⅓ pot'], [0.5, '½ pot'], [0.75, '¾ pot'], [1, 'Pot'], [1.5, '1.5× pot'], [2, '2× pot']];
    sec.body.appendChild(U.table(['Bet size', 'Pot odds given', 'MDF', 'Alpha', 'River bluffs'], sizes.map(([b, t]) => [t, pct(b / (1 + 2 * b), 0), pct(1 / (1 + b), 0), pct(b / (1 + b), 0), pct(b / (1 + 2 * b), 0)])));
    sec.body.appendChild(U.formula('What the columns mean', [
      '<b>Pot odds given</b>: the equity the caller needs = b ÷ (1 + 2b) for a bet of b × pot.',
      '<b>MDF</b> = 1 ÷ (1 + b): the share of your range you must continue with so bluffs don’t profit automatically.',
      '<b>Alpha</b> = b ÷ (1 + b): how often a pure bluff must succeed to break even.',
      '<b>River bluffs</b>: in a balanced river betting range, bluffs make up b ÷ (1 + 2b) of the bets — exactly the caller’s pot odds, so bluff-catchers are indifferent.',
      'Bigger bets → more polarized ranges (nuts + bluffs); smaller bets → many medium hands bet for thin value and protection.']));
    return sec.el;
  }

  // =====================================================================
  //  AUTOPILOT
  // =====================================================================
  async function autoRound() {
    if (phase === 'play') await GS.util.until(() => phase !== 'play', 600000);
    if (W.balance < blinds()[1]) return 'Autopilot stopped — not enough funds for the big blind';
    const before = handNo;
    const p = deal();
    if (handNo === before) return 'Autopilot stopped — could not deal';
    for (;;) {
      await GS.util.until(() => heroResolve || phase !== 'play', 600000);
      if (phase !== 'play') break;
      const A = analysis;
      if (!A) { await sleep(20); continue; }
      if (!A.mix) await GS.util.until(() => A.mix || !heroResolve, 60000);
      if (!heroResolve || analysis !== A) continue;
      const o = A.opts[A.best];
      heroAct(o.type, o.to);
      await sleep(0);
    }
    await p;
    return true;
  }

  // =====================================================================
  //  MODALS: setup, charts, hand history
  // =====================================================================
  function openSetup() {
    if (phase === 'play') { U.toast('Finish the hand first', 'warn'); return; }
    const draft = JSON.parse(JSON.stringify(R));
    const sel = (opts, v, on) => U.selectEl(opts, v, on);
    const lineup = h('div', { class: 'hm-lineup' });
    function drawLineup() {
      clear(lineup);
      while (draft.seats.length < draft.players - 1) { const i = draft.seats.length; draft.seats.push({ name: HE.BOT_NAMES[i], style: STYLE_KEYS[(i + 1) % STYLE_KEYS.length], level: draft.level }); }
      lineup.appendChild(h('div', { class: 'hm-lu-row head' }, h('span', null, 'Seat'), h('span', null, 'Name'), h('span', null, 'Style'), h('span', null, 'Difficulty')));
      draft.seats.slice(0, draft.players - 1).forEach((s, i) => {
        const nm = h('input', { type: 'text', value: s.name, maxlength: 12 });
        nm.addEventListener('input', () => { s.name = nm.value.trim() || HE.BOT_NAMES[i]; });
        const stSel = sel(STYLE_KEYS.map(k => ({ value: k, label: HE.STYLES[k].icon + ' ' + HE.STYLES[k].name })), s.style, v => { s.style = v; desc.innerHTML = HE.STYLES[v].desc; });
        const lvSel = sel(LEVEL_KEYS.map(k => ({ value: k, label: stars(k) + ' ' + HE.LEVELS[k].name })), s.level, v => { s.level = v; });
        const desc = h('small', { html: HE.STYLES[s.style].desc });
        lineup.appendChild(h('div', { class: 'hm-lu-row' }, h('span', null, '#' + (i + 2)), nm, h('span', null, stSel, desc), lvSel));
      });
    }
    const pSel = sel(Array.from({ length: 9 }, (_, i) => ({ value: i + 2, label: (i + 2) + ' players' + (i + 2 === 2 ? ' (heads-up)' : i + 2 === 6 ? ' (6-max)' : i + 2 === 9 ? ' (full ring)' : '') })), draft.players, v => { draft.players = +v; drawLineup(); });
    const sSel = sel(STAKES.map(([a, b], i) => ({ value: i, label: money(a) + ' / ' + money(b) })), draft.stakes, v => { draft.stakes = +v; });
    const dSel = sel(DEPTHS.map(d => ({ value: d, label: d + ' big blinds' + (d === 100 ? ' (standard)' : d <= 20 ? ' (push/fold)' : '') })), draft.depth, v => { draft.depth = +v; });
    const lSel = sel(LEVEL_KEYS.map(k => ({ value: k, label: HE.LEVELS[k].name })), draft.level, v => { draft.level = v; });
    const spSel = sel(SPEEDS.map(([, t], i) => ({ value: i, label: t })), draft.speed, v => { draft.speed = +v; });
    const sw = (label, key, tip) => U.switchEl(label, draft[key], v => { draft[key] = v; }, tip);
    const all = (fn) => { draft.seats.slice(0, draft.players - 1).forEach(fn); drawLineup(); };
    drawLineup();
    const m = U.modal("Table setup — Texas Hold'em", h('div', { class: 'hm-setup' },
      h('div', { class: 'hm-setup-grid' },
        h('label', null, h('span', null, 'Players'), pSel), h('label', null, h('span', null, 'Blinds'), sSel),
        h('label', null, h('span', null, 'Starting stacks'), dSel), h('label', null, h('span', null, 'Bot speed'), spSel)),
      h('div', { class: 'rf-section' }, 'Opponents'),
      h('div', { class: 'hm-lu-tools' },
        h('button', { class: 'btn sm', onclick: () => all(s => { s.style = STYLE_KEYS[Math.floor(Math.random() * STYLE_KEYS.length)]; }) }, '🎲 Random styles'),
        h('button', { class: 'btn sm', onclick: () => all((s, i) => { s.style = STYLE_KEYS[(i + 1) % STYLE_KEYS.length]; }) }, 'One of each style'),
        h('button', { class: 'btn sm', onclick: () => all(s => { s.style = 'gto'; }) }, '🤖 All balanced'),
        h('span', { class: 'spacer' }), h('span', { class: 'muted-s' }, 'Set every level to'), lSel,
        h('button', { class: 'btn sm', onclick: () => all(s => { s.level = draft.level; }) }, 'Set all')),
      lineup,
      h('div', { class: 'op-note', html: LEVEL_KEYS.map(k => '<b>' + stars(k) + ' ' + HE.LEVELS[k].name + '</b>: ' + HE.LEVELS[k].desc).join('<br>') }),
      h('div', { class: 'rf-section' }, 'Coach & training'),
      h('div', { class: 'hm-switches' },
        sw('🎓 Quiz mode', 'quiz', 'Hide advice until you act'),
        sw('💡 GTO tooltips & hints', 'tips', 'Show interactive GTO concept tooltips on hover/focus and contextual street tips'),
        sw('💬 Table talk (bot banter)', 'chatter', 'Bots react with personality-driven quips on big pots, traps, bluffs and tilt'),
        sw('👁 Show the bots’ cards (study mode)', 'showBots', 'See every hand face up — useful to check how ranges and bots play'),
        sw('Deal the next hand automatically', 'autoNext', 'Start a new hand 2 seconds after the last one ends')),
      h('div', { class: 'rf-actions' }, h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => {
          const lineupChanged = JSON.stringify(R.seats) !== JSON.stringify(draft.seats.slice(0, draft.players - 1)) || R.players !== draft.players;
          Object.assign(R, draft); R.seats = draft.seats.slice(0, draft.players - 1); ensureSeats(); saveR();
          if (lineupChanged) { buttonSeat = -1; hand = null; phase = 'idle'; cur = null; lastResult = null; }
          if (els.gameRoot) els.gameRoot.classList.toggle('tips-off', !R.tips);
          if (els.tipsInp) els.tipsInp.checked = R.tips;
          if (!R.tips && tips) tips.hide();
          buildTable(); refresh(); m.close();
          GS.app.views.holdem && GS.app.views.holdem.querySelectorAll('.game-head .switch input').forEach(inp => { if (/Quiz/.test(inp.parentNode.textContent)) inp.checked = R.quiz; });
          U.toast('Table updated', 'ok');
        } }, 'Apply'))), { xwide: true });
  }

  // Build a preflop spot on a fresh table and read the strategy the coach would use there
  function scenario(n, mode, heroOff, villOff) {
    const hd = HE.newHand({ players: Array.from({ length: n }, (_, i) => ({ name: 'P' + i, stack: R.depth * 2 })), button: 0, sb: 1, bb: 2, deck: C.freshDeck() });
    HE.postBlinds(hd);
    const foldTo = seat => { for (let g = 0; g < 20 && hd.toAct >= 0 && hd.toAct !== seat; g++) HE.act(hd, { type: 'fold' }); return hd.toAct === seat; };
    const raise = seat => { const P = HE.preflopPlan(HE.preCtx(hd, seat)); HE.act(hd, { type: 'raise', to: P.raiseTo || hd.currentBet * 3 }); };
    if (mode === 'rfi') { if (!foldTo(heroOff)) return null; }
    else if (mode === 'open') { if (!foldTo(villOff)) return null; raise(villOff); if (!foldTo(heroOff)) return null; }
    else { if (!foldTo(heroOff)) return null; raise(heroOff); if (!foldTo(villOff)) return null; raise(villOff); if (!foldTo(heroOff)) return null; }
    return HE.preflopStrategy(HE.preCtx(hd, heroOff));
  }
  function openCharts() {
    const st = { n: R.players, mode: 'rfi', hero: -1, vill: -1 };
    const order = (n, off) => (n === 2 ? (off === 0 ? 0 : 1) : (off - 3 + n) % n);
    const body = h('div', { class: 'hm-charts' });
    const ctl = h('div', { class: 'hm-chart-ctl' });
    const out = h('div', { class: 'hm-chart-out' });
    body.append(ctl, out);
    function draw() {
      clear(ctl); clear(out);
      const n = st.n;
      const offs = Array.from({ length: n }, (_, o) => o).sort((a, b) => order(n, a) - order(n, b));
      let heroList = offs, villList = [];
      if (st.mode === 'rfi') heroList = offs.filter(o => o !== (n === 2 ? 1 : 2));
      if (st.mode === 'open') heroList = offs.filter(o => order(n, o) > 0);
      if (st.mode === '3bet') heroList = offs.filter(o => order(n, o) < n - 1);
      if (heroList.indexOf(st.hero) < 0) st.hero = heroList[heroList.length > 2 ? heroList.length - 3 : 0];
      if (st.mode === 'open') villList = offs.filter(o => order(n, o) < order(n, st.hero));
      if (st.mode === '3bet') villList = offs.filter(o => order(n, o) > order(n, st.hero));
      if (villList.length && villList.indexOf(st.vill) < 0) st.vill = st.mode === 'open' ? villList[villList.length - 1] : villList[0];
      const name = o => HE.posName(n, o);
      ctl.append(
        U.selectEl(Array.from({ length: 9 }, (_, i) => ({ value: i + 2, label: (i + 2) + '-handed' })), n, v => { st.n = +v; st.hero = st.vill = -1; draw(); }),
        U.selectEl([{ value: 'rfi', label: 'Raise first in' }, { value: 'open', label: 'Facing an open' }, { value: '3bet', label: 'Facing a 3-bet' }], st.mode, v => { st.mode = v; draw(); }),
        h('span', { class: 'muted-s' }, 'You:'), U.selectEl(heroList.map(o => ({ value: o, label: name(o) })), st.hero, v => { st.hero = +v; draw(); }),
        villList.length ? h('span', { class: 'muted-s' }, st.mode === 'open' ? 'Opener:' : '3-bettor:') : null,
        villList.length ? U.selectEl(villList.map(o => ({ value: o, label: name(o) })), st.vill, v => { st.vill = +v; draw(); }) : null);
      const S = st.mode !== 'rfi' && !villList.length ? null : scenario(n, st.mode, st.hero, st.vill);
      if (!S) { out.appendChild(U.note('No such spot at this table size.')); return; }
      let rw = 0, cw = 0;
      for (let id = 0; id < HE.NCLS; id++) { rw += S.raise[id] * HE.CLS_COMBOS[id]; cw += S.call[id] * HE.CLS_COMBOS[id]; }
      out.append(h('div', { class: 'hm-chart-title' }, S.plan.label), rangeGrid(id => ({ r: S.raise[id], c: S.call[id] }), {}), legend(),
        U.note('Raise ' + pct(rw / 1326, 1) + ' · call ' + pct(cw / 1326, 1) + ' · fold ' + pct(1 - (rw + cw) / 1326, 1) + ' of hands' + (S.plan.raiseTo ? ' · raise size ' + round2(S.plan.raiseTo / 2) + 'bb' : '') + '.'),
        U.note(S.plan.why));
    }
    draw();
    U.modal('Preflop charts (GTO-approximate, ' + R.depth + 'bb)', h('div', null, body,
      U.note('These charts are a compact model of solver strategies for 100bb cash games without antes: one hand-strength order, with widths set by position, the opener’s range and pot odds; edge hands mix. They are close to published solver charts but not a solver output — use them to learn the shape of good ranges.')), { wide: true });
  }

  function openHistory() {
    if (!history.length) { U.toast('No hands played yet', 'warn'); return; }
    const list = h('div', { class: 'hm-hist' }, history.map(hd => {
      const net = hd.result ? hd.result.net : 0;
      const d = h('details', { class: 'hm-hh' });
      d.appendChild(h('summary', { html: '<b>#' + hd.no + '</b> ' + hd.heroPos + ' ' + hd.heroCards.map(C.strHtml).join('') + (hd.board.length ? ' · ' + hd.board.map(C.strHtml).join(' ') : '') +
        ' · <span class="' + (net > 0 ? 'pos' : net < 0 ? 'neg' : 'muted') + '">' + (net > 0 ? '+' : net < 0 ? '−' : '±') + money(Math.abs(net)) + '</span>' +
        (hd.decisions.length ? ' · ' + hd.decisions.map(x => gradeBadge(x.grade)).join(' ') : '') }));
      const body = h('div', { class: 'hm-hh-body' });
      body.appendChild(U.note('Players: ' + hd.seats.map(s => '<b>' + s.name + '</b> ' + s.pos + (s.isHero ? '' : ' <span class="muted-s">' + HE.STYLES[s.style].short + ' ' + stars(s.level) + '</span>') + ' ' + (s.isHero || (hd.result && hd.result.shown.some(x => x.name === s.name)) ? s.cards.map(C.strHtml).join('') : '')).join(' · ')));
      let st = -1;
      hd.actions.forEach(a => {
        if (a.street !== st) { st = a.street; body.appendChild(h('div', { class: 'hm-log-st', html: STREET[st] + (st > 0 ? ' <span>' + hd.board.slice(0, st === 1 ? 3 : st === 2 ? 4 : 5).map(C.strHtml).join(' ') + '</span>' : '') })); }
        body.appendChild(h('div', { class: 'hm-log-row' + (a.hero ? ' you' : '') }, h('b', null, a.name), ' ' + a.txt, a.why && !a.hero ? h('div', { class: 'hm-why' }, '💭 ' + a.why) : null));
      });
      if (hd.result) body.appendChild(U.note('Result: ' + hd.result.potTxt));
      hd.decisions.forEach(x => {
        body.appendChild(h('div', { class: 'hm-review', html: gradeBadge(x.grade) + ' <b>' + STREET[x.street] + '</b> <span class="muted">' + x.spot + '</span><br>You: <b>' + x.chosen + '</b>' + (x.grade.key === 'best' ? '' : ' · Coach: <b>' + x.best + '</b>') +
          (x.loss > 0.004 ? ' · EV lost ≈ ' + money(x.loss) : '') + '<br><span class="muted-s">Equity ' + pct(x.eq, 1) + (x.mix ? ' · mix: ' + x.mix : '') + '</span>' }));
        x.why.forEach(t => body.appendChild(U.note(t)));
      });
      d.appendChild(body);
      return d;
    }));
    if (list.firstChild) list.firstChild.open = true;
    U.modal('Hand history — last ' + history.length + ' hands', list, { wide: true });
  }

  const HELP_HTML = `
<h4>How a hand works</h4>
<p>No-limit Texas Hold'em against 1–9 bots. Every player gets two private cards; five community cards come in three rounds (flop, turn, river). Make the best five-card hand from your two cards and the board, or make everyone else fold.</p>
<ul><li><b>Blinds:</b> the two players left of the dealer button post the small and big blind. Heads-up the button posts the small blind and acts first preflop.</li>
<li><b>Betting rounds:</b> preflop, flop, turn and river. You can fold, check (if nothing to call), call, or bet / raise any amount from the minimum (the size of the last bet or raise) up to all-in.</li>
<li><b>Showdown:</b> the best hand wins; equal hands split. Players who are all-in can only win the part of the pot they matched (side pots).</li>
<li><b>Training format:</b> every hand starts all stacks at the chosen depth (default 100bb), the way solvers study poker. Your chips come from your balance and the result is settled after every hand. There is no rake.</li></ul>
<h4>The bots</h4>
<ul>${Object.keys(HE.STYLES).map(k => '<li><b>' + HE.STYLES[k].icon + ' ' + HE.STYLES[k].name + '</b> — ' + HE.STYLES[k].desc + ' <i>Exploit:</i> ' + HE.STYLES[k].tip + '</li>').join('')}</ul>
<p>Difficulty: ${Object.keys(HE.LEVELS).map(k => '<b>' + HE.LEVELS[k].name + '</b> — ' + HE.LEVELS[k].desc).join(' ')}</p>
<h4>GTO in one page</h4>
<ul><li><b>Ranges, not hands.</b> Think about every hand a player would take this line with. The coach shows each opponent’s estimated range as a heat-map.</li>
<li><b>Position.</b> Open tighter from early position (≈10–17%) and wider from late position (≈28% CO, ≈45% BTN). Being last to act after the flop is worth a lot.</li>
<li><b>Raise or fold first in.</b> Open-limping is (almost) never part of a GTO strategy.</li>
<li><b>3-bets are polarized:</b> strong value hands plus a few suited bluffs (A5s, suited connectors) that block strong hands and play well when called.</li>
<li><b>Pot odds:</b> call when your equity ≥ call ÷ (pot + call), adjusted for how much of that equity you can realize (less out of position).</li>
<li><b>Minimum defence frequency:</b> facing a bet of b × pot, continue with at least 1 ÷ (1 + b) of your range or any two cards can bluff you.</li>
<li><b>Balanced betting:</b> on the river bet value hands and bluffs so that bluffs are b ÷ (1 + 2b) of your bets (25% for a half-pot bet, 33% for a pot bet).</li>
<li><b>Range advantage → bet small and often</b> (dry boards that favour the preflop raiser). <b>Nut advantage → bet big.</b> Wet boards → bet bigger, less often.</li>
<li><b>GTO vs exploitative:</b> GTO is the safe baseline that cannot be beaten; against bots with clear leaks (stations, nits, maniacs) the biggest profits come from deviating — the “Table reads” panel tells you how.</li></ul>
<h4>About the coach</h4>
<p>True GTO strategies come from solvers that take hours. The coach is a fast approximation: GTO-style preflop charts for every position and spot, Bayesian range estimates, Monte Carlo equity and a one-street EV model in which opponents defend at the minimum defence frequency. Use it to learn the principles and the shape of good ranges; close decisions are genuinely close, which is why it shows mixes.</p>
<p>Keyboard: <b>F</b> fold · <b>C</b> check / call · <b>1–6</b> bet sizes · <b>A</b> all-in · <b>R</b> raise the typed amount · <b>Space</b> deal.</p>`;

  GS.games = GS.games || {};
  GS.games.holdem = { id: 'holdem', name: "Texas Hold'em", build, onShow() { renderSeats(); renderControls(); } };
})();
