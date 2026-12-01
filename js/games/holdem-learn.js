/* Hold'em GTO Learning Suite:
   - Rich, disableable GTO tooltips (hover / focus / tap popovers)
   - Interactive GTO Tutorials (7 structured chapters with progress tracking)
   - Contextual street coach tips
   - 10 preset Training Mode drills with curated cards, boards, and scripted setup actions */
(function () {
  'use strict';
  const { h, clear } = GS.util;

  const LKEY = 'edgelab_holdem_learn';
  const progress = Object.assign({ tutorials: {}, lessons: {} }, GS.util.load(LKEY, {}));
  progress.tutorials = progress.tutorials || {};
  progress.lessons = progress.lessons || {};
  const saveProgress = () => GS.util.store(LKEY, progress);

  // =====================================================================
  //  GTO TOOLTIP DICTIONARY
  // =====================================================================
  const TIPS = {
    // Positions
    'pos:UTG': { title: 'Under the Gun (UTG)', body: 'First to act preflop with the entire table left behind. Play tight (~10–17% of hands) because you will frequently be out of position postflop.' },
    'pos:UTG+1': { title: 'Early Position (UTG+1)', body: 'Still early to act with many players behind. Keep your opening range tight and strong — avoid easily dominated offsuit broadways.' },
    'pos:UTG+2': { title: 'Early Position (UTG+2)', body: 'Early full-ring seat. Stick to strong pairs, suited broadways, and top offsuit aces.' },
    'pos:MP': { title: 'Middle Position (MP)', body: 'Slightly wider than UTG, adding medium pairs and stronger suited connectors, but still cautious of late-position 3-bets.' },
    'pos:LJ': { title: 'Lojack (LJ)', body: 'Middle-to-late seat. Opens ~17–20% of hands — strong pairs, broadways, suited aces, and top suited connectors.' },
    'pos:HJ': { title: 'Hijack (HJ)', body: 'Two seats before the Button. Opens ~21% of hands as fewer players remain behind you.' },
    'pos:CO': { title: 'Cutoff (CO)', body: 'One seat right of the Button. Strong late position (~28% RFI) — great for stealing blinds and playing postflop in position.' },
    'pos:BTN': { title: 'Button (BTN) — Best Seat', body: 'Acts last on every postflop street! Acting with full information lets you open very wide (~45% 6-max, ~80% heads-up) and realize more equity.' },
    'pos:SB': { title: 'Small Blind (SB)', body: 'Posts half a blind and acts first on every postflop street. GTO uses a raise-or-fold (or polarized) strategy to avoid playing weak hands out of position.' },
    'pos:BB': { title: 'Big Blind (BB)', body: 'Already has 1bb invested and closes preflop action. Great pot odds let you defend wide against late-position opens, especially with suited and connected hands.' },

    // Situation & Coach stats
    'stat:pot': { title: 'Current Pot', body: 'Total chips already in the middle (including current street bets). Chips already in the pot are sunk — GTO decisions maximize EV from this point forward.' },
    'stat:tocall': { title: 'Amount to Call', body: 'How much you must put in right now to stay in the hand. Compare this against the pot size to compute your pot odds.' },
    'stat:potodds': { title: 'Pot Odds', body: 'Minimum equity needed for a call to break even: call ÷ (pot + call). Example: facing a half-pot bet, you risk 0.5 to win 1.5, so you need 0.5 ÷ 2.0 = 25% equity.' },
    'stat:mdf': { title: 'Minimum Defense Frequency (MDF)', body: 'Share of your range you must continue with (call or raise) so an opponent cannot profitably bluff you with any two cards: pot ÷ (pot + bet). Facing ½ pot → defend 67%.' },
    'stat:spr': { title: 'Stack-to-Pot Ratio (SPR)', body: 'Effective stack ÷ current pot. Low SPR (< 4): commit easily with top pair or strong draws. High SPR (> 10): play cautiously — big pots require two pair+.' },
    'stat:eff': { title: 'Effective Stack', body: 'The smaller of your stack and the largest active opponent’s stack. You can never win or lose more than the effective stack in a hand.' },
    'stat:equity': { title: 'Your Equity', body: 'Your average share of the pot if the remaining cards are dealt out against each opponent’s estimated range (not a single hand!).' },
    'stat:fairshare': { title: 'Fair Share', body: '1 ÷ players in the hand (50% heads-up, 33% 3-way). Having above fair share means your hand is stronger than average against the field.' },
    'stat:se': { title: 'Standard Error', body: 'Monte Carlo estimation uncertainty. With 5,000 simulated runouts, equity is typically accurate within ±0.7%.' },

    // Concepts & sections
    'sec:chart': { title: '13×13 Preflop Range Grid', body: 'Diagonal = pocket pairs (6 combos each). Upper-right = suited hands (4 combos). Lower-left = offsuit hands (12 combos). Split colors mean GTO mixes actions at those frequencies.' },
    'sec:options': { title: 'EV & Mixed Strategies', body: 'EV is expected profit in dollars/bb from this decision onward. When two options have nearly identical EV, GTO mixes them so opponents cannot read your hand.' },
    'sec:board': { title: 'Range & Nut Advantage', body: 'Range advantage = higher average hand strength → bet small & often. Nut advantage = more top-end hands (sets, straights, flushes) → use larger, polarized bets.' },
    'sec:reads': { title: 'HUD Stats & Exploits', body: 'VPIP = voluntarily put $ in preflop. PFR = preflop raise %. AF = postflop aggression (bets+raises ÷ calls). Balanced 6-max is ~24% VPIP, ~19% PFR, AF 2–3.' },
    'sec:toolkit': { title: 'GTO Sizing Math', body: 'Every bet size locks together four numbers: Pot Odds given to caller, MDF required to stop auto-bluffs, Alpha (bluff break-even %), and balanced River Bluff ratio.' },

    // Actions
    'act:fold': { title: 'Fold (EV = 0)', body: 'Surrenders the pot for 0 EV from now on. Folding is right when your hand lacks the equity for pot odds and sits outside your defending range (MDF).' },
    'act:check': { title: 'Check', body: 'Pass action without adding chips. Used for pot control with medium hands, trapping with some strong hands (range protection), and giving up with weak air.' },
    'act:call': { title: 'Call', body: 'Match the bet to see the next card or showdown. Best when your equity beats pot odds, or with bluff-catchers that beat bluffs but would fold out worse if raised.' },
    'act:smallbet': { title: 'Small Bet (¼–⅓ pot)', body: 'High-frequency "range bet" sizing. Great on dry boards where you have range advantage — forces opponents to defend wide and denies cheap equity.' },
    'act:medbet': { title: 'Medium Bet (½–¾ pot)', body: 'Balanced value + semi-bluff sizing. Builds the pot with strong hands and charges draws on connected boards.' },
    'act:bigbet': { title: 'Large / Polarized Bet (Pot+)', body: 'Used when you have a nut advantage on wet or dynamic boards, or on the river with a polarized range (very strong value hands + balanced bluffs).' },
    'act:allin': { title: 'All-In (Shove)', body: 'Commits your entire stack. Common at low SPR or short stacks (< 25bb) to maximize fold equity and deny opponents the chance to outdraw you.' },
    'act:raise': { title: 'Raise / 3-Bet', body: 'Applies pressure and builds the pot. GTO raises with strong value hands plus selected bluffs (often with blockers like A5s) so opponents cannot simply fold everything.' }
  };

  // =====================================================================
  //  FLOATING TOOLTIP CONTROLLER
  // =====================================================================
  function createTipController(isEnabled) {
    const pop = h('div', { class: 'hm-tip-pop', role: 'tooltip' });
    const popTitle = h('div', { class: 'hm-tip-title' });
    const popBody = h('div', { class: 'hm-tip-body' });
    pop.append(popTitle, popBody);
    document.body.appendChild(pop);

    let activeEl = null, hideTimer = 0;

    function getTip(el) {
      if (!el) return null;
      const key = el.dataset.gtotip;
      if (key && TIPS[key]) return TIPS[key];
      if (el.dataset.gtotitle || el.dataset.gtobody) {
        return { title: el.dataset.gtotitle || '', body: el.dataset.gtobody || '' };
      }
      return null;
    }

    function position(el) {
      const r = el.getBoundingClientRect();
      pop.style.left = '0px';
      pop.style.top = '0px';
      const pr = pop.getBoundingClientRect();
      const pad = 10;
      let left = r.left + r.width / 2 - pr.width / 2;
      left = Math.max(pad, Math.min(window.innerWidth - pr.width - pad, left));
      let top = r.top - pr.height - 8;
      if (top < pad) top = r.bottom + 8;
      if (top + pr.height > window.innerHeight - pad) top = Math.max(pad, window.innerHeight - pr.height - pad);
      pop.style.left = Math.round(left) + 'px';
      pop.style.top = Math.round(top) + 'px';
    }

    function show(el) {
      if (!isEnabled()) return;
      const tip = getTip(el);
      if (!tip) return;
      clearTimeout(hideTimer);
      activeEl = el;
      popTitle.textContent = tip.title;
      popTitle.hidden = !tip.title;
      popBody.textContent = tip.body;
      pop.classList.add('show');
      position(el);
    }

    function hide(immediate) {
      clearTimeout(hideTimer);
      if (immediate) {
        pop.classList.remove('show');
        activeEl = null;
      } else {
        hideTimer = setTimeout(() => {
          pop.classList.remove('show');
          activeEl = null;
        }, 90);
      }
    }

    document.addEventListener('pointerover', e => {
      if (!isEnabled()) return;
      const el = e.target && e.target.closest ? e.target.closest('[data-gtotip], [data-gtobody]') : null;
      if (el) show(el);
    });
    document.addEventListener('pointerout', e => {
      if (!activeEl) return;
      const to = e.relatedTarget && e.relatedTarget.closest ? e.relatedTarget.closest('[data-gtotip], [data-gtobody]') : null;
      if (to !== activeEl) hide(false);
    });
    document.addEventListener('focusin', e => {
      if (!isEnabled()) return;
      const el = e.target && e.target.closest ? e.target.closest('[data-gtotip], [data-gtobody]') : null;
      if (el) show(el);
    });
    document.addEventListener('focusout', () => hide(true));
    window.addEventListener('scroll', () => { if (activeEl) hide(true); }, true);
    window.addEventListener('resize', () => { if (activeEl) hide(true); });

    function attach(el, keyOrObj) {
      if (!el) return el;
      if (typeof keyOrObj === 'string') el.dataset.gtotip = keyOrObj;
      else if (keyOrObj) {
        if (keyOrObj.title) el.dataset.gtotitle = keyOrObj.title;
        if (keyOrObj.body) el.dataset.gtobody = keyOrObj.body;
      }
      el.classList.add('hm-has-tip');
      return el;
    }

    function badge(keyOrObj) {
      const b = h('span', { class: 'hm-tip-dot', tabindex: 0, 'aria-label': 'GTO tip' }, '?');
      return attach(b, keyOrObj);
    }

    return { attach, badge, hide: () => hide(true), show };
  }

  // =====================================================================
  //  CONTEXTUAL STREET TIP (live 1-sentence GTO principle)
  // =====================================================================
  function streetTip(A) {
    if (!A || !A.spot) return null;
    const sp = A.spot;
    if (A.street === 0) {
      if (A.ctx && A.ctx.raises === 0) {
        if (A.ctx.pos === 'BTN' || A.ctx.pos === 'CO') {
          return { title: 'Late Position RFI', body: 'With few players left to act, open wide and raise rather than limp — acting last postflop lets you realize far more equity.' };
        }
        if (A.ctx.pos === 'SB') {
          return { title: 'Small Blind Strategy', body: 'You will be out of position postflop against the BB. Stick to a disciplined raise-or-fold range instead of limping weak hands.' };
        }
        return { title: 'Early Position Discipline', body: 'Many players still act behind you. Keep your opening range tight so you aren’t trapped out of position with dominated hands.' };
      }
      if (A.ctx && A.ctx.raises === 1) {
        return { title: 'Facing an Open Raise', body: 'Consider your position and pot odds. 3-bet your strongest value hands plus select suited blockers (like A5s), and call hands with good playability.' };
      }
      return { title: 'Facing a 3-Bet+', body: 'Ranges are much tighter now. Defend with premium hands and strong suited broadways/pairs; fold easily dominated offsuit hands.' };
    }
    if (sp.toCall > 0) {
      const b = sp.toCall, P0 = Math.max(1, sp.potNow - b);
      const potOdds = Math.round((sp.callAmt / (sp.potNow + sp.callAmt)) * 100);
      const mdf = Math.round((P0 / (P0 + b)) * 100);
      return {
        title: 'Facing a Bet — Pot Odds & MDF',
        body: 'You need ' + potOdds + '% equity to call profitably, and GTO defends ~' + mdf + '% of its range here (MDF) so opponents cannot bluff profitably with any two cards.'
      };
    }
    if (A.street === 3) {
      return { title: 'River Decision — Polarized Play', body: 'No cards left to come! Bet your strong value hands and best bluff candidates (especially those blocking opponent’s calls); check medium bluff-catchers.' };
    }
    if (sp.ip) {
      return { title: 'Checked to You In Position', body: 'Acting last is a huge edge. Bet small & often on dry boards where you have range advantage; check back medium showdown hands to control the pot.' };
    }
    return { title: 'First to Act Out of Position', body: 'Check a large portion of your range out of position to avoid bloating the pot with vulnerable hands, mixing in strong hands to protect your checks.' };
  }

  // =====================================================================
  //  INTERACTIVE GTO TUTORIALS (7 CHAPTERS)
  // =====================================================================
  const TUTORIALS = [
    {
      id: 'ranges',
      icon: '🧩',
      title: '1. Ranges & The 13×13 Grid',
      tag: 'Fundamentals',
      summary: 'Stop putting opponents on one exact hand. Learn to think in ranges and read the 13×13 matrix.',
      lessonId: 'utg-discipline',
      html: `
        <p>Strong Hold'em players never ask <i>"Does he have AK?"</i> — they ask <b>"What is the full range of hands he plays this way, and how does my hand perform against that entire range?"</b></p>
        <div class="hm-tut-box">
          <b>Reading the 13×13 Chart</b>
          <ul>
            <li><b>Diagonal (top-left → bottom-right):</b> Pocket pairs (<code>AA</code> down to <code>22</code>) — <b>6 combos</b> each.</li>
            <li><b>Upper-right triangle:</b> Suited hands (<code>AKs</code>, <code>87s</code>) — <b>4 combos</b> each.</li>
            <li><b>Lower-left triangle:</b> Offsuit hands (<code>AKo</code>, <code>KTo</code>) — <b>12 combos</b> each.</li>
            <li><b>Total starting hands:</b> 1,326 combinations. Notice offsuit hands appear 3× as often as suited hands!</li>
          </ul>
        </div>
        <p><b>Split-colored cells</b> mean a <i>mixed strategy</i> — for example, 60% raise / 40% fold. Solvers mix borderline hands where two actions have virtually identical EV.</p>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> Watch the mini range heat-maps in the Coach panel shrink street by street as opponents bet, call, or check.</div>`
    },
    {
      id: 'position',
      icon: '🧭',
      title: '2. Position & Opening Ranges (RFI)',
      tag: 'Preflop',
      summary: 'Why the Button is the most profitable seat at the table and why open-limping leaks money.',
      lessonId: 'btn-steal',
      html: `
        <p><b>Position is information.</b> Acting last on the flop, turn, and river lets you control the pot size, bluff when opponents show weakness, and realize more of your hand's equity.</p>
        <div class="hm-tut-box">
          <b>GTO 6-Max Raise-First-In (RFI) Widths</b>
          <ul>
            <li><b>UTG:</b> ~14–17% (tight — 5 players still to act behind you)</li>
            <li><b>HJ:</b> ~21% (medium pairs, suited broadways, strong aces)</li>
            <li><b>CO:</b> ~28% (suited connectors, weaker suited kings, small pairs)</li>
            <li><b>BTN:</b> ~45% (wide steals — you act last on every postflop street!)</li>
          </ul>
        </div>
        <p><b>Raise or Fold First In:</b> GTO almost never <i>open-limps</i>. Raising gives you two ways to win (everyone folds, or you win postflop with the initiative), whereas limping invites cheap multi-way pots where your equity shrinks.</p>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> A hand like <code>KTo</code> is a fold from UTG, yet an easy raise from the CO or BTN. Always check your seat before looking at your cards!</div>`
    },
    {
      id: 'potodds',
      icon: '⚖️',
      title: '3. Pot Odds & Equity Realization',
      tag: 'Core Math',
      summary: 'The single most important formula in poker, plus why raw equity isn’t the whole story.',
      lessonId: 'turn-flush-odds',
      html: `
        <p>Whenever you face a bet, compare the <b>price you're paying</b> against your <b>chance to win</b>:</p>
        <div class="hm-tut-formula">Pot Odds = Call ÷ (Pot After Call) = Call ÷ (Current Pot + Call)</div>
        <div class="hm-tut-box">
          <b>Quick Pot-Odds Cheat Sheet</b>
          <ul>
            <li><b>¼ pot bet:</b> You need <b>17%</b> equity to call</li>
            <li><b>⅓ pot bet:</b> You need <b>20%</b> equity to call</li>
            <li><b>½ pot bet:</b> You need <b>25%</b> equity to call</li>
            <li><b>¾ pot bet:</b> You need <b>30%</b> equity to call</li>
            <li><b>Full pot bet:</b> You need <b>33%</b> equity to call</li>
          </ul>
        </div>
        <p><b>Equity Realization (EQR):</b> Having 30% raw equity only pays off if you actually reach showdown. Out of position, you face tough bets on later streets and must fold sometimes, so you realize <i>less</i> than 100% of your raw equity. In position, you realize <i>more</i>.</p>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> Rule of 2 and 4 — multiply your outs by <b>2</b> on the turn (or <b>4</b> on the flop) to estimate your draw equity in seconds.</div>`
    },
    {
      id: 'mdf',
      icon: '🛡️',
      title: '4. MDF, Alpha & Balanced Bluffs',
      tag: 'Game Theory',
      summary: 'How GTO prevents opponents from running you over with bluffs — and how to size your own bluffs.',
      lessonId: 'river-mdf',
      html: `
        <p>In Game Theory Optimal poker, you defend enough of your range that an opponent's pure bluffs break even (0 EV). That threshold is your <b>Minimum Defense Frequency (MDF)</b>:</p>
        <div class="hm-tut-formula">MDF = Pot ÷ (Pot + Bet) &nbsp;·&nbsp; Alpha (bluff break-even) = Bet ÷ (Pot + Bet)</div>
        <div class="hm-tut-box">
          <b>Balanced River Ratios</b>
          <ul>
            <li><b>½ pot bet:</b> Defender must continue <b>67%</b> (MDF). Bettor's range should be <b>75% value / 25% bluffs</b> (3:1).</li>
            <li><b>Full pot bet:</b> Defender must continue <b>50%</b> (MDF). Bettor's range should be <b>67% value / 33% bluffs</b> (2:1).</li>
            <li><b>2× pot overbet:</b> Defender must continue <b>33%</b> (MDF). Bettor's range should be <b>60% value / 40% bluffs</b> (1.5:1).</li>
          </ul>
        </div>
        <p>Notice the beauty of GTO: on the river, the optimal bluff percentage <code>b ÷ (1 + 2b)</code> equals the caller's exact pot odds! That makes the defender's bluff-catchers mathematically indifferent between calling and folding.</p>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> Check your hand's rank inside your own range (shown in the Coach panel). Defend the top MDF% and fold the bottom!</div>`
    },
    {
      id: 'boards',
      icon: '🃏',
      title: '5. Board Texture, Range & Nut Advantage',
      tag: 'Postflop',
      summary: 'When to c-bet small with your whole range, when to check back, and when to go big.',
      lessonId: 'dry-cbet',
      html: `
        <p>Postflop sizing isn't arbitrary — it flows directly from <b>whose range hits the board harder</b>:</p>
        <div class="hm-tut-box">
          <b>Two Kinds of Advantage</b>
          <ul>
            <li><b>Range Advantage</b> (higher average strength): Happens on dry, high-card boards like <code>A♠ 7♦ 2♣</code> or <code>K♣ 8♦ 3♠</code> for the preflop raiser. <b>Strategy:</b> Bet small (¼–⅓ pot) at high frequency.</li>
            <li><b>Nut Advantage</b> (more sets, straights, flushes): Happens when you hold the strongest possible hands. <b>Strategy:</b> Use larger, polarized bets (¾ pot to overbet).</li>
            <li><b>Wet / Low Boards</b> (<code>9♥ 8♥ 6♣</code>): Connect heavily with the Big Blind's calling range. <b>Strategy:</b> Check more often and bet bigger when you do bet.</li>
          </ul>
        </div>
        <p><b>Medium Showdown Value:</b> Hands like second pair or weak top pair prefer <b>checking back</b> to control the pot and keep your checking range protected against turn bluffs.</p>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> Range advantage → small & frequent bets. Nut advantage → big & polarized bets. Medium strength → check for pot control.</div>`
    },
    {
      id: 'threebet',
      icon: '🎯',
      title: '6. 3-Betting, Blockers & Semi-Bluffs',
      tag: 'Aggression',
      summary: 'Why A5s is a solver favorite 3-bet bluff and why semi-bluffing draws prints EV.',
      lessonId: 'blocker-3bet',
      html: `
        <p>If you only 3-bet <code>AA</code>, <code>KK</code>, and <code>QQ</code>, observant opponents will simply fold everything else. GTO balances value raises with carefully chosen bluffs.</p>
        <div class="hm-tut-box">
          <b>What Makes a Great Bluff Candidate?</b>
          <ul>
            <li><b>Blockers:</b> Holding an Ace (like <code>A♠ 5♠</code>) removes 3 of the 6 combinations of <code>AA</code> and 4 of the 16 combinations of <code>AK</code> from your opponent's range!</li>
            <li><b>Playability:</b> When called, suited wheel aces (<code>A5s–A2s</code>) and suited connectors (<code>87s</code>, <code>76s</code>) can flop nut flushes, straights, and strong combo draws.</li>
            <li><b>Semi-Bluffs Postflop:</b> Betting a flush draw or open-ended straight draw wins in <i>two ways</i> — immediate fold equity plus 30–50% equity when called.</li>
          </ul>
        </div>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> Don't bluff with random trash — pick hands that block your opponent's strongest calls and have equity when called.</div>`
    },
    {
      id: 'exploit',
      icon: '🧠',
      title: '7. GTO Baseline vs Exploitative Adjustments',
      tag: 'Strategy',
      summary: 'Learn GTO so you can’t be beaten, then use the HUD to maximally punish opponent leaks.',
      lessonId: 'bb-defense',
      html: `
        <p><b>GTO is your shield; exploitative play is your sword.</b> Playing GTO guarantees no opponent can profit against you over time — even a perfect solver. But against human (and bot) leaks, deviating from GTO earns even more.</p>
        <div class="hm-tut-box">
          <b>Exploiting Common Table Leaks</b>
          <ul>
            <li><b>vs Calling Station</b> (high VPIP, low fold vs bet): Value-bet thinner and larger; stop bluffing!</li>
            <li><b>vs Nit / Rock</b> (very low VPIP/PFR): Steal their blinds relentlessly; respect their raises and fold medium hands.</li>
            <li><b>vs Maniac / LAG</b> (high PFR & AF): Trap with strong hands and call down wider with bluff-catchers.</li>
            <li><b>vs Tilted Opponents (😤 / 🤬):</b> They loosen up and over-bluff — tighten your bluffs and value-bet relentlessly.</li>
          </ul>
        </div>
        <div class="hm-tut-takeaway">💡 <b>Key Takeaway:</b> Master the GTO baseline first so you know <i>what</i> opponents are deviating from — then punish their mistakes!</div>`
    }
  ];

  // =====================================================================
  //  PRESET TRAINING MODE LESSONS (10 CURATED SCENARIOS)
  // =====================================================================
  // Every lesson specifies exact hero cards, board runout, stacks, positions, and setup actions
  // so the player lands directly at the exact GTO teaching moment.
  const LESSONS = [
    {
      id: 'utg-discipline',
      num: 1,
      title: 'Early Position Discipline',
      category: 'Preflop · Position',
      difficulty: 'Beginner',
      concept: 'UTG Tightness & Domination',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero is seat 0. To make seat 0 = UTG (off = 3 in 6-max), button = (0 - 3 + 6) % 6 = 3.
      button: 3,
      heroCards: ['Ks', 'Td'],
      board: ['Kh', '9c', '4s', '2d', '7h'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['Ah', 'Kc'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Qd', 'Js'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['9s', '9d'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Ac', '8c'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Jh', 'Th'] }
      ],
      setupActions: [],
      focusStreet: 0,
      targetTypes: ['fold'],
      brief: 'You are first to act Under the Gun (UTG) in a 6-max 100bb game with K♠ T♦. Five players remain behind you.',
      hint: 'Check the UTG preflop chart — how tight should an opening range be with 5 players left to act?',
      takeaway: 'KTo looks tempting, but from UTG with 5 players behind it is frequently dominated by AK, KQ, KJ, AT, and pocket pairs, and plays poorly out of position. GTO cleanly folds KTo from UTG (save it for CO/BTN!).'
    },
    {
      id: 'btn-steal',
      num: 2,
      title: 'Button Steal (Never Open-Limp)',
      category: 'Preflop · Position',
      difficulty: 'Beginner',
      concept: 'Late Position RFI',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (off = 0) -> button = 0
      button: 0,
      heroCards: ['8h', '7h'],
      board: ['9h', '6c', '2h', 'Kd', '4s'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['Kc', '4d'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Qs', '6d'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Jc', '5s'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Td', '3c'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['9s', '2d'] }
      ],
      // UTG (3), HJ (4), CO (5) fold to Hero on BTN (0)
      setupActions: [
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'fold' }
      ],
      focusStreet: 0,
      targetTypes: ['raise'],
      brief: 'Action folds around to you on the Button with 8♥ 7♥. Only the Small Blind and Big Blind remain.',
      hint: 'You act last on every postflop street. Should you fold, limp, or raise first in?',
      takeaway: 'On the Button, GTO opens ~45% of hands — and suited connectors like 87s are an easy raise-first-in (~2.5bb). Raising puts pressure on the blinds and builds initiative; open-limping sacrifices fold equity.'
    },
    {
      id: 'blocker-3bet',
      num: 3,
      title: 'Polarized 3-Bet with A2s Blocker',
      category: 'Preflop · 3-Betting',
      difficulty: 'Intermediate',
      concept: '3-Bet Bluffs & Ace Blockers',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (button = 0). CO is seat 5.
      button: 0,
      heroCards: ['As', '2s'],
      board: ['Ks', '8s', '3d', '5c', 'Jh'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['9c', '4d'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Tc', '6h'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Jd', '4c'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['8d', '3c'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Kh', 'Qc'] }
      ],
      // UTG(3) folds, HJ(4) folds, CO(5) opens to 2.5bb ($5)
      setupActions: [
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'raise', to: 5 }
      ],
      focusStreet: 0,
      targetTypes: ['raise'],
      brief: 'The Cutoff (Eva) opens to 2.5bb ($5). You are on the Button with A♠ 2♠.',
      hint: 'Notice the Ace blocker and suited wheel playability. Look at how GTO balances value 3-bets with suited wheel Aces.',
      takeaway: 'Suited wheel Aces like A2s are classic solver 3-bet bluffs: your Ace blocks AA and AK (reducing the chance of a 4-bet), and when called in position you have nut-flush and wheel-straight playability.'
    },
    {
      id: 'bb-defense',
      num: 4,
      title: 'Big Blind Defense & Pot Odds',
      category: 'Preflop · Defense',
      difficulty: 'Beginner',
      concept: 'Closing Action & Pot Odds',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BB (off = 2) -> button = (0 - 2 + 6) % 6 = 4. BTN=4, SB=5, BB=0, UTG=1, HJ=2, CO=3
      button: 4,
      heroCards: ['Qd', '9d'],
      board: ['Qs', '7d', '3c', 'Td', '2h'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['8c', '3h'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Jd', '4s'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Tc', '5h'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Ac', '6s'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['9h', '4c'] }
      ],
      // UTG(1), HJ(2), CO(3) fold; BTN(4) opens to $5; SB(5) folds -> Hero in BB(0)
      setupActions: [
        { seat: 1, type: 'fold' },
        { seat: 2, type: 'fold' },
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'raise', to: 5 },
        { seat: 5, type: 'fold' }
      ],
      focusStreet: 0,
      targetTypes: ['call', 'raise'],
      brief: 'Dan opens from the Button to 2.5bb ($5) and the Small Blind folds. You are in the Big Blind with Q♦ 9♦.',
      hint: 'You already have 1bb posted and close the action. Compare the cheap $3 call against Dan’s wide ~45% BTN opening range.',
      takeaway: 'In the Big Blind facing a 2.5bb Button steal, you only need to call 1.5bb to win 4bb (~27% pot odds) and you close the action. Suited broadway-gappers like Q9s easily defend.'
    },
    {
      id: 'dry-cbet',
      num: 5,
      title: 'Dry Board Range-Advantage C-Bet',
      category: 'Flop · C-Betting',
      difficulty: 'Intermediate',
      concept: 'Range Advantage & Small Sizing',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (button = 0), SB = 1, BB = 2
      button: 0,
      heroCards: ['Kc', 'Qs'],
      board: ['As', '7d', '2c', 'Jh', '4s'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['8c', '5d'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['9d', '8d'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Td', '3s'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Jc', '4d'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Qh', '6h'] }
      ],
      // Preflop: UTG(3), HJ(4), CO(5) fold; Hero BTN(0) opens $5; SB(1) folds; BB(2) calls.
      // Flop: BB(2) checks -> Hero(0) to act.
      setupActions: [
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'fold' },
        { seat: 0, type: 'raise', to: 5 },
        { seat: 1, type: 'fold' },
        { seat: 2, type: 'call' },
        { streetAdvance: true },
        { seat: 2, type: 'check' }
      ],
      focusStreet: 1,
      targetTypes: ['raise', 'check'],
      brief: 'You opened K♣ Q♠ on the Button and Ben called in the Big Blind. The flop is A♠ 7♦ 2♣ (rainbow, dry) and Ben checks.',
      hint: 'Who has the range advantage on an Ace-high dry flop? Check the Board & Range Advantage section!',
      takeaway: 'On a dry A-7-2 rainbow board, the preflop raiser holds all the AA, AK, and AQ combos — a massive range advantage. GTO fires a small c-bet (⅓ pot) at high frequency to fold out BB’s air and deny equity.'
    },
    {
      id: 'pot-control',
      num: 6,
      title: 'Pot Control with Medium Showdown Value',
      category: 'Flop · Pot Control',
      difficulty: 'Intermediate',
      concept: 'Medium Showdown Value & Checking Back',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (button = 0), UTG = 3
      button: 0,
      heroCards: ['9s', '9h'],
      board: ['Ad', 'Kc', '7s', '5h', '2d'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['8c', '4s'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Jc', '6s'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Qh', 'Qd'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Qc', '4d'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Ts', '6c'] }
      ],
      // UTG(3) opens $5; HJ(4), CO(5) fold; Hero BTN(0) calls; SB(1), BB(2) fold.
      // Flop: UTG(3) checks -> Hero(0) to act.
      setupActions: [
        { seat: 3, type: 'raise', to: 5 },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'fold' },
        { seat: 0, type: 'call' },
        { seat: 1, type: 'fold' },
        { seat: 2, type: 'fold' },
        { streetAdvance: true },
        { seat: 3, type: 'check' }
      ],
      focusStreet: 1,
      targetTypes: ['check'],
      brief: 'Cleo opened Under the Gun ($5) and you called on the Button with 9♠ 9♥. The flop is A♦ K♣ 7♠ and Cleo checks to you.',
      hint: 'UTG’s range is full of Ax and Kx. Betting 99 mostly folds out worse hands and gets called by better ones.',
      takeaway: 'Pocket Nines on an A-K-7 flop against a tight UTG range is a classic medium-strength bluff-catcher. Checking back controls the pot, realizes your showdown equity cleanly, and protects your checking range.'
    },
    {
      id: 'combo-semibluff',
      num: 7,
      title: 'Semi-Bluffing a Monster Draw',
      category: 'Flop · Semi-Bluff',
      difficulty: 'Intermediate',
      concept: 'Fold Equity + Draw Equity',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      button: 0,
      heroCards: ['9s', '8s'],
      board: ['Qs', '7s', '6d', '2c', 'Ks'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['Jc', '3d'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Qh', 'Td'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Ah', '4c'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Kd', '5h'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Ts', '2h'] }
      ],
      setupActions: [
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'fold' },
        { seat: 0, type: 'raise', to: 5 },
        { seat: 1, type: 'fold' },
        { seat: 2, type: 'call' },
        { streetAdvance: true },
        { seat: 2, type: 'check' }
      ],
      focusStreet: 1,
      targetTypes: ['raise'],
      brief: 'You opened 9♠ 8♠ on the Button and Ben called in the BB. The flop is Q♠ 7♠ 6♦ — you flopped a flush draw + open-ended straight draw (15 outs!). Ben checks.',
      hint: 'Look at your equity (~55%+)! You can win both by folding out worse hands now AND by building a pot for when you hit.',
      takeaway: 'A flush draw + open-ended straight draw (15 outs) is a powerhouse semi-bluff. Betting builds the pot with huge equity when called while winning the pot immediately whenever your opponent folds.'
    },
    {
      id: 'turn-flush-odds',
      num: 8,
      title: 'Pot Odds on a Turn Flush Draw',
      category: 'Turn · Pot Odds',
      difficulty: 'Intermediate',
      concept: 'Pot Odds vs Draw Equity',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (button = 0). CO = 5 opens, Hero calls.
      button: 0,
      heroCards: ['Ah', 'Th'],
      board: ['Kh', '7h', '3c', '4d', 'Qh'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['9c', '2s'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Jd', '5c'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['8s', '2d'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Ts', '6d'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Kd', 'Qc'] }
      ],
      // UTG(3), HJ(4) fold; CO(5) opens $5; Hero BTN(0) calls; SB(1), BB(2) fold.
      // Flop ($13): CO(5) bets $4 (⅓ pot), Hero(0) calls.
      // Turn ($21): CO(5) bets $7 (⅓ pot) -> Hero(0) to act.
      setupActions: [
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'raise', to: 5 },
        { seat: 0, type: 'call' },
        { seat: 1, type: 'fold' },
        { seat: 2, type: 'fold' },
        { streetAdvance: true },
        { seat: 5, type: 'raise', to: 4 },
        { seat: 0, type: 'call' },
        { streetAdvance: true },
        { seat: 5, type: 'raise', to: 7 }
      ],
      focusStreet: 2,
      targetTypes: ['call', 'raise'],
      brief: 'Eva opened from the Cutoff and you called on the Button with A♥ T♥. After calling a flop c-bet on K♥ 7♥ 3♣, the turn is 4♦ and Eva bets ⅓ pot ($7 into $21).',
      hint: 'Compare your pot odds (~20%) against your nut flush draw + Ace overcard equity (~25–30%).',
      takeaway: 'Facing a ⅓-pot turn bet, pot odds only require 20% equity. With 9 nut-flush outs (~20% alone) plus Ace overcard outs and implied odds in position, calling is a clear +EV play.'
    },
    {
      id: 'river-mdf',
      num: 9,
      title: 'River Bluff-Catching & MDF',
      category: 'River · MDF',
      difficulty: 'Advanced',
      concept: 'Minimum Defense Frequency on the River',
      players: 6,
      depth: 100,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (button = 0), UTG = 3
      button: 0,
      heroCards: ['Ad', 'Jc'],
      board: ['As', '9c', '6d', '2s', '4h'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['Kd', '5s'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['8s', '7s'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Ks', 'Qs'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Tc', '5h'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['Kh', '3h'] }
      ],
      // Preflop: UTG(3) opens $5; HJ(4), CO(5) fold; Hero BTN(0) calls; SB(1), BB(2) fold.
      // Flop ($13): UTG bets $6, Hero calls.
      // Turn ($25): UTG bets $12, Hero calls.
      // River ($49): UTG bets $24 (~½ pot) -> Hero(0) to act.
      setupActions: [
        { seat: 3, type: 'raise', to: 5 },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'fold' },
        { seat: 0, type: 'call' },
        { seat: 1, type: 'fold' },
        { seat: 2, type: 'fold' },
        { streetAdvance: true },
        { seat: 3, type: 'raise', to: 6 },
        { seat: 0, type: 'call' },
        { streetAdvance: true },
        { seat: 3, type: 'raise', to: 12 },
        { seat: 0, type: 'call' },
        { streetAdvance: true },
        { seat: 3, type: 'raise', to: 24 }
      ],
      focusStreet: 3,
      targetTypes: ['call'],
      brief: 'Cleo opened UTG and barreled flop and turn on A♠ 9♣ 6♦ 2♠. On the 4♥ river, Cleo fires a third barrel of $24 (~½ pot). You hold A♦ J♣ on the Button.',
      hint: 'Check MDF (~67%) and pot odds (~25%). Raising folds out bluffs and gets called by better — calling catches every bluff!',
      takeaway: 'Facing a ½-pot river barrel, MDF requires defending ~67% of your range and pot odds need just 25% equity. Top pair good kicker (A♦ J♣) is an ideal bluff-catcher: calling beats all busted draws and bluffs while avoiding bloating the pot against AK/sets.'
    },
    {
      id: 'short-stack-push',
      num: 10,
      title: 'Short-Stack Push / Open Discipline (20bb)',
      category: 'Preflop · Stack Depth',
      difficulty: 'Advanced',
      concept: 'Short-Stack SPR & Fold Equity',
      players: 6,
      depth: 20,
      sb: 1,
      bb: 2,
      // Hero seat 0 = BTN (button = 0)
      button: 0,
      heroCards: ['Ac', '8d'],
      board: ['Qs', '8c', '3h', 'Jd', '5s'],
      opponents: [
        { name: 'Ada', style: 'gto', level: 'advanced', cards: ['Kc', '9d'] },
        { name: 'Ben', style: 'gto', level: 'advanced', cards: ['Qd', '7c'] },
        { name: 'Cleo', style: 'gto', level: 'advanced', cards: ['Js', '4h'] },
        { name: 'Dan', style: 'gto', level: 'advanced', cards: ['Td', '6s'] },
        { name: 'Eva', style: 'gto', level: 'advanced', cards: ['9h', '5d'] }
      ],
      setupActions: [
        { seat: 3, type: 'fold' },
        { seat: 4, type: 'fold' },
        { seat: 5, type: 'fold' }
      ],
      focusStreet: 0,
      targetTypes: ['raise'],
      brief: 'Stacks are shallow at 20 big blinds ($40). Action folds to you on the Button with A♣ 8♦.',
      hint: 'With 20bb on the Button and an Ace blocker, folding surrenders too much EV and limping gives the blinds a free flop.',
      takeaway: 'At 20bb on the Button, stealing the blinds (1.5bb = 7.5% of your stack!) is huge. A8o blocks strong Aces and plays profitably as an aggressive open/shove.'
    }
  ];

  function markTutorialRead(id) {
    progress.tutorials[id] = true;
    saveProgress();
  }
  function markLessonDone(id, gradeKey) {
    progress.lessons[id] = { done: true, grade: gradeKey || 'best' };
    saveProgress();
  }
  function isTutorialRead(id) { return !!progress.tutorials[id]; }
  function isLessonDone(id) { return !!(progress.lessons[id] && progress.lessons[id].done); }
  function resetProgress() {
    progress.tutorials = {};
    progress.lessons = {};
    saveProgress();
  }

  // =====================================================================
  //  TUTORIALS MODAL
  // =====================================================================
  function openTutorialsModal(opts) {
    opts = opts || {};
    const U = GS.ui;
    let activeId = opts.startId || TUTORIALS[0].id;
    const nav = h('div', { class: 'hm-tut-nav' });
    const content = h('div', { class: 'hm-tut-content' });
    const layout = h('div', { class: 'hm-tut-layout' }, nav, content);
    let modalRef = null;

    function render() {
      clear(nav); clear(content);
      const readCount = TUTORIALS.filter(t => isTutorialRead(t.id)).length;
      nav.appendChild(h('div', { class: 'hm-tut-prog' }, 'Completed: ', h('b', null, readCount + ' / ' + TUTORIALS.length)));
      TUTORIALS.forEach(t => {
        const done = isTutorialRead(t.id);
        const btn = h('button', {
          class: 'hm-tut-tab' + (t.id === activeId ? ' active' : '') + (done ? ' done' : ''),
          onclick: () => { activeId = t.id; markTutorialRead(t.id); render(); }
        },
          h('span', { class: 'hm-tut-ic' }, t.icon),
          h('span', { class: 'hm-tut-meta' }, h('b', null, t.title), h('small', null, t.tag)),
          done ? h('span', { class: 'hm-tut-chk', title: 'Read' }, '✓') : null);
        nav.appendChild(btn);
      });

      const idx = TUTORIALS.findIndex(t => t.id === activeId);
      const t = TUTORIALS[Math.max(0, idx)];
      markTutorialRead(t.id);

      const lesson = LESSONS.find(l => l.id === t.lessonId);
      const footer = h('div', { class: 'hm-tut-foot' },
        idx > 0 ? h('button', { class: 'btn sm', onclick: () => { activeId = TUTORIALS[idx - 1].id; render(); } }, '← Previous') : h('span'),
        h('div', { class: 'spacer' }),
        lesson && opts.onStartLesson ? h('button', {
          class: 'btn sm green',
          onclick: () => { if (modalRef) modalRef.close(); opts.onStartLesson(lesson.id); }
        }, '🎯 Practice: ' + lesson.title) : null,
        idx < TUTORIALS.length - 1 ? h('button', { class: 'btn sm primary', onclick: () => { activeId = TUTORIALS[idx + 1].id; render(); } }, 'Next chapter →') : null);

      content.append(
        h('div', { class: 'hm-tut-head' },
          h('span', { class: 'tag gold' }, t.tag),
          h('h4', null, t.icon + ' ' + t.title),
          h('p', { class: 'hm-tut-sub' }, t.summary)),
        h('div', { class: 'hm-tut-body', html: t.html }),
        footer);
    }

    markTutorialRead(activeId);
    render();
    modalRef = U.modal("GTO Academy — Hold'em Tutorials", layout, { xwide: true });
    return modalRef;
  }

  // =====================================================================
  //  TRAINING MODE LESSON PICKER MODAL
  // =====================================================================
  function openTrainingModal(opts) {
    opts = opts || {};
    const U = GS.ui;
    let modalRef = null;
    const doneCount = LESSONS.filter(l => isLessonDone(l.id)).length;

    const grid = h('div', { class: 'hm-tr-grid' }, LESSONS.map(l => {
      const done = isLessonDone(l.id);
      const cardsHtml = l.heroCards.map(c => GS.cards.strHtml(GS.cards.parse(c))).join(' ');
      return h('div', {
        class: 'hm-tr-card' + (done ? ' done' : '') + (opts.activeId === l.id ? ' current' : ''),
        onclick: () => { if (modalRef) modalRef.close(); if (opts.onSelect) opts.onSelect(l.id); }
      },
        h('div', { class: 'hm-tr-top' },
          h('span', { class: 'hm-tr-num' }, '#' + l.num),
          h('span', { class: 'tag' + (l.difficulty === 'Beginner' ? ' pos' : l.difficulty === 'Advanced' ? ' neg' : ' gold') }, l.difficulty),
          h('span', { class: 'hm-tr-cards', html: cardsHtml }),
          done ? h('span', { class: 'hm-tr-done', title: 'Completed' }, '✓ Done') : null),
        h('div', { class: 'hm-tr-title' }, l.title),
        h('div', { class: 'hm-tr-cat' }, l.category + ' · ' + l.depth + 'bb'),
        h('div', { class: 'hm-tr-brief' }, l.brief));
    }));

    const headBar = h('div', { class: 'hm-tr-headbar' },
      h('div', null,
        h('b', null, 'Guided GTO Drills (' + doneCount + ' / ' + LESSONS.length + ' completed)'),
        h('div', { class: 'muted-s' }, 'Each lesson deals preset cards and sets up a real GTO spot. Training Mode uses practice chips — your casino balance is never changed.')),
      h('div', { class: 'spacer' }),
      opts.activeId && opts.onExit ? h('button', { class: 'btn sm red', onclick: () => { if (modalRef) modalRef.close(); opts.onExit(); } }, '✕ Exit Training Mode') : null,
      doneCount > 0 ? h('button', { class: 'btn sm ghost', onclick: () => { resetProgress(); if (modalRef) modalRef.close(); openTrainingModal(opts); U.toast('Training progress reset', 'ok'); } }, '↺ Reset progress') : null);

    modalRef = U.modal("GTO Training Mode — Preset Lessons", h('div', { class: 'hm-tr-modal' }, headBar, grid), { xwide: true });
    return modalRef;
  }

  GS.holdemLearn = {
    TIPS,
    TUTORIALS,
    LESSONS,
    createTipController,
    streetTip,
    openTutorialsModal,
    openTrainingModal,
    markTutorialRead,
    markLessonDone,
    isTutorialRead,
    isLessonDone,
    resetProgress
  };
})();
