/* Cards, shoes and card rendering.
   A card is an integer id = rank * 8 + suit:  rank = c >> 3 (0 = deuce ... 12 = ace), suit = c & 7.
   Suits 0-3 are the standard ♠ ♥ ♦ ♣; suits 4-7 are optional extra suits for custom decks.
   Decks are multisets of ids (see elements.js), so duplicates (multi-deck / pinochle) are allowed. */
(function () {
  'use strict';
  const { h } = GS.util;

  const RANKS = '23456789TJQKA';
  const RANK_LABEL = ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A'];
  const RANK_NAME = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
  const RANK_PLURAL = ['Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
  const SUIT_DEFS = [
    { key: 's', sym: '♠', name: 'Spades', color: 'black' },
    { key: 'h', sym: '♥', name: 'Hearts', color: 'red' },
    { key: 'd', sym: '♦', name: 'Diamonds', color: 'red' },
    { key: 'c', sym: '♣', name: 'Clubs', color: 'black' },
    { key: 'w', sym: '★', name: 'Stars', color: 'blue' },
    { key: 'x', sym: '✚', name: 'Crosses', color: 'green' },
    { key: 'm', sym: '☾', name: 'Moons', color: 'purple' },
    { key: 'f', sym: '✿', name: 'Flowers', color: 'orange' }];
  const NSUIT = 8, NID = 13 * 8;
  const SUITS = SUIT_DEFS.map(s => s.key).join('');
  const SUIT_SYM = SUIT_DEFS.map(s => s.sym);
  const SUIT_NAME = SUIT_DEFS.map(s => s.name);
  const SUIT_COLOR = SUIT_DEFS.map(s => s.color);

  const rankOf = c => c >> 3;
  const suitOf = c => c & 7;
  const make = (r, s) => (r << 3) | s;
  const colorOf = c => SUIT_COLOR[c & 7];
  const isRed = c => SUIT_COLOR[c & 7] === 'red';

  const STD52 = [];
  for (let r = 0; r < 13; r++) for (let s = 0; s < 4; s++) STD52.push(make(r, s));
  const STD_COUNTS = new Int16Array(NID);
  STD52.forEach(c => { STD_COUNTS[c] = 1; });

  function parse(str) {
    str = String(str).trim();
    if (str.length < 2) return -1;
    let rs = str.slice(0, -1).toUpperCase();
    const last = str.slice(-1);
    if (rs === '10') rs = 'T';
    const r = RANKS.indexOf(rs);
    let s = SUITS.indexOf(last.toLowerCase());
    if (s < 0) s = SUIT_SYM.indexOf(last);
    if (r < 0 || s < 0) return -1;
    return make(r, s);
  }
  function str(c) { return RANK_LABEL[rankOf(c)] + SUIT_SYM[suitOf(c)]; }
  function code(c) { return RANKS[rankOf(c)] + SUITS[suitOf(c)]; }
  function colorCls(c) { const k = colorOf(c); return k === 'black' ? 'blk' : k; }
  function strHtml(c) { return '<span class="cs ' + colorCls(c) + '">' + str(c) + '</span>'; }

  // Blackjack value: A = 1 (soft handled separately), T..K = 10
  function bjVal(c) { const r = c >> 3; return r === 12 ? 1 : r >= 8 ? 10 : r + 2; }
  // Baccarat value
  function bacVal(c) { const r = c >> 3; return r === 12 ? 1 : r >= 8 ? 0 : r + 2; }

  function cardsFromCounts(counts, mult) {
    const out = [];
    for (let id = 0; id < NID; id++) { const n = (counts[id] || 0) * (mult || 1); for (let k = 0; k < n; k++) out.push(id); }
    return out;
  }

  // ---------- Shoe ----------
  // new Shoe({ counts: Int16Array(NID) for ONE deck, decks, pen })   (legacy: new Shoe(decks, pen))
  class Shoe {
    constructor(opts, pen) {
      if (typeof opts === 'number' || opts === undefined) opts = { decks: opts || 1, pen };
      this.base = opts.counts || STD_COUNTS;
      this.decks = opts.decks || 1;
      this.penetration = opts.pen || 0.75;
      this.deckSize = 0; for (let i = 0; i < NID; i++) this.deckSize += this.base[i] || 0;
      this.reset();
    }
    reset() {
      this.cards = cardsFromCounts(this.base, this.decks);
      GS.util.shuffle(this.cards);
      this.pos = 0;
      this.counts = new Int16Array(NID);
      for (let i = 0; i < NID; i++) this.counts[i] = (this.base[i] || 0) * this.decks;
      this.total = this.cards.length;
      this.cutPos = Math.floor(this.total * this.penetration);
      this.shuffles = (this.shuffles || 0) + 1;
    }
    draw() {
      if (this.pos >= this.cards.length) this.reset();
      const c = this.cards[this.pos++];
      this.counts[c]--;
      return c;
    }
    get remaining() { return this.cards.length - this.pos; }
    get needsShuffle() { return this.pos >= this.cutPos; }
    // Counts of unseen cards by id. extra: cards to add back (e.g. the unseen hole card)
    unseenCounts(extra) {
      const c = Int16Array.from(this.counts);
      if (extra) extra.forEach(x => { if (x !== undefined && x !== null && x >= 0) c[x]++; });
      return c;
    }
  }

  function freshDeck() { return STD52.slice(); }

  // ---------- Rendering ----------
  function renderCard(c, opts) {
    opts = opts || {};
    const faceDown = !!opts.faceDown || c === undefined || c === null || c < 0;
    const el = h('div', { class: 'card' + (opts.small ? ' small' : '') + (opts.tiny ? ' tiny' : '') + (opts.noAnim ? '' : ' deal-in') });
    if (opts.delay) el.style.animationDelay = opts.delay + 'ms';
    const inner = h('div', { class: 'card-inner' });
    inner.appendChild(h('div', { class: 'card-face front' }));
    inner.appendChild(h('div', { class: 'card-face back' }));
    el.appendChild(inner);
    if (c !== undefined && c !== null && c >= 0) setFace(el, c);
    if (faceDown) el.classList.add('facedown');
    return el;
  }
  function setFace(el, c) {
    if (c === undefined || c === null || c < 0) return;
    const front = el.querySelector('.front');
    const r = rankOf(c), s = suitOf(c);
    ['red', 'blue', 'green', 'purple', 'orange'].forEach(k => el.classList.remove(k));
    const col = colorOf(c);
    if (col !== 'black') el.classList.add(col);
    el.dataset.card = code(c);
    front.innerHTML =
      '<div class="c-corner tl"><b>' + RANK_LABEL[r] + '</b><i>' + SUIT_SYM[s] + '</i></div>' +
      '<div class="c-mid">' + (r >= 9 && r <= 11 ? '<span class="c-face">' + RANK_LABEL[r] + '</span>' : '') + '<span class="c-pip">' + SUIT_SYM[s] + '</span></div>' +
      '<div class="c-corner br"><b>' + RANK_LABEL[r] + '</b><i>' + SUIT_SYM[s] + '</i></div>';
  }
  function reveal(el, c) {
    setFace(el, c);
    void el.offsetWidth;
    el.classList.remove('facedown');
  }

  GS.cards = {
    RANKS, RANK_LABEL, RANK_NAME, RANK_PLURAL, SUITS, SUIT_DEFS, SUIT_SYM, SUIT_NAME, SUIT_COLOR, NSUIT, NID, STD52, STD_COUNTS,
    rankOf, suitOf, make, colorOf, colorCls, isRed, parse, str, code, strHtml, bjVal, bacVal,
    Shoe, freshDeck, cardsFromCounts, renderCard, reveal, setFace
  };
})();
