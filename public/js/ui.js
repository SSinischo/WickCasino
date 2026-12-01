/* Shared UI kit: chips, bet spots, odds-panel widgets, toasts, modals, sound, step-by-step controller, forms */
(function () {
  'use strict';
  const { h, clear, fmtMoney, fmtPct, round2 } = GS.util;

  // ---------- Sound (synthesized with WebAudio, no assets) ----------
  let actx = null;
  function ac() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; } }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, type, vol, when) {
    const a = ac(); if (!a) return;
    const t = a.currentTime + (when || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.15, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq, when) {
    const a = ac(); if (!a) return;
    const t = a.currentTime + (when || 0);
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = a.createBufferSource(); src.buffer = buf;
    const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq || 3000; f.Q.value = 0.8;
    const g = a.createGain(); g.gain.value = vol || 0.2;
    src.connect(f); f.connect(g); g.connect(a.destination);
    src.start(t);
  }
  const sound = {
    play(name) {
      if (!GS.wallet.settings.sound || ui.apQuiet) return;
      try {
        switch (name) {
          case 'chip': tone(2400, 0.05, 'triangle', 0.08); tone(3100, 0.06, 'triangle', 0.06, 0.03); break;
          case 'card': noise(0.09, 0.18, 2500); break;
          case 'flip': noise(0.06, 0.15, 4000); break;
          case 'win': [523, 659, 784, 1047].forEach((f, i) => tone(f, 0.18, 'triangle', 0.1, i * 0.08)); break;
          case 'bigwin': [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => tone(f, 0.25, 'triangle', 0.12, i * 0.07)); break;
          case 'lose': tone(220, 0.3, 'sine', 0.1); tone(165, 0.4, 'sine', 0.08, 0.12); break;
          case 'push': tone(440, 0.15, 'sine', 0.08); break;
          case 'dice': for (let i = 0; i < 6; i++) noise(0.04, 0.25, 1500 + i * 300, i * 0.06); break;
          case 'spin': for (let i = 0; i < 14; i++) tone(1800, 0.02, 'square', 0.02, i * 0.12 + i * i * 0.004); break;
          case 'click': tone(1200, 0.03, 'square', 0.04); break;
          case 'step': tone(880, 0.05, 'triangle', 0.05); break;
          case 'error': tone(180, 0.15, 'sawtooth', 0.06); break;
        }
      } catch (e) { /* ignore audio errors */ }
    }
  };

  // ---------- Chips ----------
  const DENOMS = [1, 5, 25, 100, 500, 1000, 5000];
  const ui = { chip: 25, trays: [] };

  function chipEl(v, extraCls) {
    let cls = 'c' + v;
    if (DENOMS.indexOf(v) < 0) cls = 'cx';
    const label = v >= 1000 ? (v / 1000) + 'K' : String(v);
    return h('div', { class: 'chip ' + cls + (extraCls ? ' ' + extraCls : '') }, h('span', null, label));
  }
  function decompose(amount) {
    const out = [];
    let a = Math.round(amount * 100) / 100;
    for (let i = DENOMS.length - 1; i >= 0 && out.length < 8; i--) {
      while (a + 1e-9 >= DENOMS[i] && out.length < 8) { out.push(DENOMS[i]); a = round2(a - DENOMS[i]); }
    }
    if (a > 0.001 && out.length < 8) out.push(-1);
    return out;
  }
  function chipTray() {
    const el = h('div', { class: 'chip-tray', title: 'Choose a chip, then click (tap) a bet spot to add it · right-click or press and hold removes' });
    DENOMS.forEach(v => {
      const c = chipEl(v, 'tray-chip');
      c.dataset.v = v;
      c.title = 'Select ' + fmtMoney(v) + ' chip';
      c.addEventListener('click', () => { selectChip(v); sound.play('click'); });
      c.addEventListener('pointerdown', (e) => {
        startChipDrag(e, {
          value: v, size: c.getBoundingClientRect().width,
          onDrop(target) { if (target) target.tryAdd(v); }
        });
      });
      el.appendChild(c);
    });
    ui.trays = ui.trays.filter(t => t.isConnected);   // trays of tables that were rebuilt (e.g. a new roulette wheel)
    ui.trays.push(el);
    syncTrays();
    return el;
  }
  function selectChip(v) { ui.chip = v; syncTrays(); }
  function syncTrays() {
    ui.trays.forEach(t => t.querySelectorAll('.tray-chip').forEach(c => c.classList.toggle('sel', +c.dataset.v === ui.chip)));
  }

  // ---------- Chip dragging ----------
  // Drag a chip from a tray or off a bet spot; drop on any bet spot to place it,
  // or on empty space to return it to the stack (refunded to the wallet).
  function startChipDrag(downEvt, o) {
    // o: { value, size, onStart() -> bool, onDrop(spot|null) }
    if (downEvt.button !== undefined && downEvt.button !== 0) return;
    const sx = downEvt.clientX, sy = downEvt.clientY;
    let ghost = null, hover = null, started = false;
    const spotAt = (x, y) => {
      const el = document.elementFromPoint(x, y);
      const sp = el && el.closest ? el.closest('.bet-spot') : null;
      return sp && sp._spot ? sp._spot : null;
    };
    const setHover = (s) => {
      if (hover === s) return;
      if (hover) hover.el.classList.remove('drop-hover');
      hover = s;
      if (hover) hover.el.classList.add('drop-hover');
    };
    const move = (e) => {
      if (!started) {
        if (Math.hypot(e.clientX - sx, e.clientY - sy) < 6) return;
        if (o.onStart && o.onStart() === false) { cleanup(); return; }
        started = true;
        ghost = chipEl(o.value, 'drag-ghost');
        ghost.style.setProperty('--cs', o.size + 'px');
        document.body.appendChild(ghost);
        document.body.classList.add('chip-dragging');
      }
      e.preventDefault();
      ghost.style.left = e.clientX + 'px';
      ghost.style.top = e.clientY + 'px';
      setHover(spotAt(e.clientX, e.clientY));
    };
    const cleanup = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (ghost) ghost.remove();
      setHover(null);
      document.body.classList.remove('chip-dragging');
    };
    const up = (e) => {
      const target = started && e.type === 'pointerup' ? spotAt(e.clientX, e.clientY) : null;
      cleanup();
      if (!started) return;
      // swallow the click that follows a drag release
      const eat = (ev) => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener('click', eat, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', eat, true), 0);
      o.onDrop(target);
    };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }

  // ---------- Bet spots ----------
  class BetSpot {
    constructor(o) {
      this.o = o;
      this.id = o.id;
      this.amount = 0;
      this.group = null;
      this.stackEl = h('div', { class: 'chip-stack' });
      this.amtEl = h('div', { class: 'bs-amt' });
      this.labelEl = o.label ? h('div', { class: 'bs-label', html: o.label }) : null;
      this.subEl = h('div', { class: 'bs-sub', html: o.sub || '' });
      this.el = h('div', { class: 'bet-spot ' + (o.cls || ''), title: o.title || '' }, this.labelEl, this.subEl, this.stackEl, this.amtEl);
      this.el._spot = this;
      this.el.addEventListener('pointerdown', (e) => { this.armLongPress(e); this.beginDrag(e); });
      this.el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (this._lpDone) { this._lpDone = false; return; }   // the tap that ended a long-press does not add a chip
        this.tryAdd(ui.chip);
      });
      this.el.addEventListener('contextmenu', (e) => {
        e.preventDefault(); e.stopPropagation();
        if (this._lpAt && Date.now() - this._lpAt < 900) return;   // Android also fires contextmenu for the long-press
        this.tryRemove();
      });
    }
    // Touch screens have no right-click (iPhone never fires contextmenu): holding a finger on a bet takes it down
    armLongPress(e) {
      if (e.pointerType !== 'touch' || this.amount <= 0) return;
      const x0 = e.clientX, y0 = e.clientY;
      const done = () => { clearTimeout(t); window.removeEventListener('pointermove', mv); window.removeEventListener('pointerup', done); window.removeEventListener('pointercancel', done); };
      const mv = ev => { if (Math.hypot(ev.clientX - x0, ev.clientY - y0) > 8) done(); };
      const t = setTimeout(() => {
        done();
        this._lpAt = Date.now();
        if (this.tryRemove()) { this._lpDone = true; setTimeout(() => { this._lpDone = false; }, 900); if (navigator.vibrate) try { navigator.vibrate(15); } catch (err) { /* ignore */ } }
      }, 550);
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', done);
      window.addEventListener('pointercancel', done);
    }
    setSub(html) { this.subEl.innerHTML = html; }
    open() { return this.o.canBet ? this.o.canBet(this) : true; }
    removable() { return this.o.canRemove ? this.o.canRemove(this) : this.open(); }
    tryAdd(v, silent) {
      if (!this.open()) { if (!silent) { this.shake(); if (this.o.closedMsg) toast(this.o.closedMsg, 'warn'); } return false; }
      if (this.o.max && this.amount + v > this.o.max + 1e-9) { if (!silent) toast('Table max for this bet is ' + fmtMoney(this.o.max), 'warn'); return false; }
      if (this.o.validate) { const msg = this.o.validate(this, v); if (msg) { if (!silent) toast(msg, 'warn'); return false; } }
      if (!GS.wallet.debit(v)) { if (!silent) { toast('Insufficient funds', 'err'); sound.play('error'); } return false; }
      this.amount = round2(this.amount + v);
      this.render();
      if (!silent) sound.play('chip');
      if (this.group) this.group.pushHistory(this, v);
      if (this.o.onChange) this.o.onChange(this, v);
      return true;
    }
    tryRemove() {
      if (this.amount <= 0) return false;
      if (!this.removable()) { this.shake(); toast(this.o.lockedMsg || 'This bet cannot be removed now', 'warn'); return false; }
      GS.wallet.credit(this.amount);
      const v = this.amount;
      this.amount = 0;
      this.render();
      sound.play('chip');
      if (this.o.onChange) this.o.onChange(this, -v);
      return true;
    }
    topChipValue() {
      const chips = decompose(this.amount).slice(0, 6);
      if (!chips.length) return 0;
      const v = chips[chips.length - 1];
      if (v > 0) return Math.min(v, this.amount);
      const rest = this.amount - chips.filter(c => c > 0).reduce((a, c) => a + c, 0);
      return round2(rest > 0.004 ? rest : this.amount);
    }
    beginDrag(e) {
      if (this.amount <= 0) return;
      const v = this.topChipValue();
      if (!(v > 0)) return;
      const top = this.stackEl.lastElementChild;
      const size = top ? top.getBoundingClientRect().width : 48;
      const origin = this;
      startChipDrag(e, {
        value: v, size,
        onStart() {
          if (!origin.removable()) { origin.shake(); toast(origin.o.lockedMsg || 'This bet cannot be removed now', 'warn'); return false; }
          GS.wallet.credit(v);
          origin.amount = round2(origin.amount - v);
          origin.render();
          if (origin.o.onChange) origin.o.onChange(origin, -v);
          return true;
        },
        onDrop(target) {
          if (!target) { sound.play('chip'); return; }           // empty space: back to the stack
          if (target.tryAdd(v)) return;
          if (target !== origin) origin.tryAdd(v, true);          // rejected: return to where it came from
        }
      });
    }
    set(a) { this.amount = round2(a); this.render(); }
    render() {
      clear(this.stackEl);
      const chips = this.amount > 0 ? decompose(this.amount) : [];
      chips.slice(0, 6).forEach((v, i) => {
        const c = chipEl(v > 0 ? v : 1, 'stacked');
        if (v < 0) c.classList.add('cx');
        c.style.transform = 'translateY(' + (-i * 5) + 'px)';
        this.stackEl.appendChild(c);
      });
      this.amtEl.textContent = this.amount > 0 ? fmtMoney(this.amount) : '';
      this.el.classList.toggle('has-bet', this.amount > 0);
    }
    shake() { this.el.classList.remove('shake'); void this.el.offsetWidth; this.el.classList.add('shake'); }
    flash(cls) {
      this.el.classList.remove('win', 'lose', 'push');
      void this.el.offsetWidth;
      this.el.classList.add(cls);
      setTimeout(() => this.el.classList.remove(cls), 2200);
    }
    showResult(ret, stake) {
      stake = stake === undefined ? this.amount : stake;
      const net = round2(ret - stake);
      if (net > 0.004) { this.flash('win'); floatText(this.el, '+' + fmtMoney(net), 'win'); }
      else if (net < -0.004) { this.flash('lose'); floatText(this.el, '−' + fmtMoney(-net), 'lose'); }
      else if (stake > 0) { this.flash('push'); floatText(this.el, 'Push', 'push'); }
    }
  }

  class BetGroup {
    constructor() { this.spots = {}; this.hist = []; this.last = null; }
    add(spot) { this.spots[spot.id] = spot; spot.group = this; return spot; }
    get(id) { return this.spots[id]; }
    list() { return Object.keys(this.spots).map(k => this.spots[k]); }
    total() { return round2(this.list().reduce((a, s) => a + s.amount, 0)); }
    pushHistory(spot, v) { this.hist.push({ id: spot.id, v }); }
    snapshot() { const o = {}; this.list().forEach(s => { if (s.amount > 0) o[s.id] = s.amount; }); return o; }
    remember() { const s = this.snapshot(); if (Object.keys(s).length) this.last = s; }
    undo() {
      while (this.hist.length) {
        const e = this.hist.pop();
        const s = this.spots[e.id];
        if (s && s.amount >= e.v - 1e-9 && s.removable()) {
          GS.wallet.credit(e.v); s.amount = round2(s.amount - e.v); s.render(); sound.play('chip');
          if (s.o.onChange) s.o.onChange(s, -e.v);
          return true;
        }
      }
      return false;
    }
    clearAll() {
      let any = false;
      this.list().forEach(s => { if (s.amount > 0 && s.removable()) { GS.wallet.credit(s.amount); s.amount = 0; s.render(); any = true; if (s.o.onChange) s.o.onChange(s, 0); } });
      this.hist = [];
      if (any) sound.play('chip');
    }
    rebet() {
      if (!this.last) { toast('No previous bet to repeat', 'warn'); return false; }
      const need = Object.keys(this.last).reduce((a, k) => a + this.last[k], 0);
      if (!GS.wallet.canAfford(need)) { toast('Insufficient funds to rebet ' + fmtMoney(need), 'err'); return false; }
      let ok = false;
      Object.keys(this.last).forEach(k => { const s = this.spots[k]; if (s && s.tryAdd(this.last[k], true)) ok = true; });
      if (ok) sound.play('chip');
      return ok;
    }
    double() {
      const snap = this.snapshot();
      const need = Object.keys(snap).reduce((a, k) => a + snap[k], 0);
      if (!need) return false;
      if (!GS.wallet.canAfford(need)) { toast('Insufficient funds to double', 'err'); return false; }
      Object.keys(snap).forEach(k => this.spots[k].tryAdd(snap[k], true));
      sound.play('chip');
      return true;
    }
    reset() { this.list().forEach(s => s.set(0)); this.hist = []; }
  }

  function kbd(k) { return h('kbd', null, k); }

  // Standard bet controls row (Undo / Clear / Rebet / x2)
  function betControls(group, onAfter) {
    const after = () => { if (onAfter) onAfter(); };
    return h('div', { class: 'bet-controls' },
      h('button', { class: 'btn ctl', title: 'Undo last chip', onclick: () => { group.undo(); after(); } }, '↶', h('span', { class: 'bl' }, ' Undo')),
      h('button', { class: 'btn ctl', title: 'Clear all bets', onclick: () => { group.clearAll(); after(); } }, '✕', h('span', { class: 'bl' }, ' Clear')),
      h('button', { class: 'btn ctl', title: 'Repeat last bet', onclick: () => { group.rebet(); after(); } }, '⟳', h('span', { class: 'bl' }, ' Rebet')),
      h('button', { class: 'btn ctl', title: 'Double all bets', onclick: () => { group.double(); after(); } }, '×2'));
  }

  // ---------- Toast / floats / banners ----------
  let toastWrap = null;
  function toast(msg, type) {
    if (!toastWrap) { toastWrap = h('div', { class: 'toast-wrap' }); document.body.appendChild(toastWrap); }
    const t = h('div', { class: 'toast ' + (type || '') }, msg);
    toastWrap.appendChild(t);
    setTimeout(() => t.classList.add('out'), 2300);
    setTimeout(() => t.remove(), 2800);
  }
  function floatText(anchor, text, cls) {
    const r = anchor.getBoundingClientRect();
    if (!r.width) return;
    const f = h('div', { class: 'float-text ' + (cls || '') }, text);
    f.style.left = (r.left + r.width / 2) + 'px';
    f.style.top = (r.top) + 'px';
    document.body.appendChild(f);
    setTimeout(() => f.remove(), 1800);
  }
  function banner(container, html, type, ms) {
    const old = container.querySelector('.result-banner');
    if (old) old.remove();
    const b = h('div', { class: 'result-banner ' + (type || ''), html });
    container.appendChild(b);
    if (ms !== 0) setTimeout(() => b.classList.add('out'), ms || 2600);
    setTimeout(() => b.remove(), (ms || 2600) + 500);
    return b;
  }

  // ---------- Modal ----------
  function modal(title, content, opts) {
    opts = opts || {};
    let closed = false;
    const close = () => { if (closed) return; closed = true; ov.remove(); document.removeEventListener('keydown', onKey); if (opts.onClose) opts.onClose(); };
    // Escape closes only the top-most dialog (a pay-table preview opened from a rules dialog leaves the rules open)
    const onKey = e => { if (e.key !== 'Escape') return; const all = document.querySelectorAll('.modal-overlay'); if (all[all.length - 1] === ov) close(); };
    const box = h('div', { class: 'modal' + (opts.wide ? ' wide' : '') + (opts.xwide ? ' xwide' : '') },
      h('div', { class: 'modal-head' }, h('h3', null, title), h('button', { class: 'icon-btn', onclick: close, title: 'Close (Esc)' }, '✕')),
      h('div', { class: 'modal-body' }, content));
    const ov = h('div', { class: 'modal-overlay', onclick: (e) => { if (e.target === ov) close(); } }, box);
    document.body.appendChild(ov);
    document.addEventListener('keydown', onKey);
    return { close, box };
  }

  // ---------- Form helpers ----------
  function switchEl(label, checked, onChange, title) {
    const inp = h('input', { type: 'checkbox', checked: !!checked });
    inp.addEventListener('change', () => onChange && onChange(inp.checked));
    return h('label', { class: 'switch', title: title || '' }, inp, h('span', { class: 'sw-track' }, h('span', { class: 'sw-knob' })), h('span', { class: 'sw-label' }, label));
  }
  function selectEl(options, value, onChange, cls) {
    const s = h('select', { class: cls || '' }, options.map(o => h('option', { value: o.value, selected: String(o.value) === String(value) }, o.label)));
    if (onChange) s.addEventListener('change', () => onChange(s.value));
    return s;
  }
  // "25 to 1", "3 to 2", "6 to 5", "0.54 to 1" — how a casino prints a payout
  function payLabel(x, sep) {
    sep = sep || ' to ';
    if (!(x > 0)) return '—';
    if (Math.abs(x - Math.round(x)) < 1e-9) return Math.round(x) + sep + '1';
    for (let d = 2; d <= 6; d++) { const n = x * d; if (Math.abs(n - Math.round(n)) < 1e-6) return Math.round(n) + sep + d; }
    return (+x.toFixed(3)) + sep + '1';
  }
  const edgeText = ev => ev > 1e-9 ? 'Player edge +' + fmtPct(ev, 2) : 'House edge ' + fmtPct(-ev, 2);

  // Pay-table editor: preset picker (+ a table calculated from the deck's odds) and one input per outcome, with the live edge.
  // f: { key, type:'paytable', label, rows:[{k,label,unit}], presets:[{name,pays}], unit, ev(pays, formValues), calc(formValues) -> pays, note(formValues) }
  function payField(f, v, ctx) {
    v = v || {};
    const inputs = {};
    const sel = h('select', { class: 'pt-preset' });
    (f.presets || []).forEach((p, i) => sel.appendChild(h('option', { value: 'p' + i }, p.name)));
    if (f.calc) sel.appendChild(h('option', { value: 'calc' }, '⚙ Calculated from the deck’s odds'));
    sel.appendChild(h('option', { value: 'custom' }, '✎ Custom values'));
    const badge = h('span', { class: 'pt-edge' });
    const note = h('div', { class: 'pt-note' });
    const grid = h('div', { class: 'pt-grid' });
    f.rows.forEach(r => {
      const inp = h('input', { type: 'number', min: 0, step: 'any', value: v[r.k] !== undefined ? v[r.k] : 0 });
      inputs[r.k] = inp;
      grid.appendChild(h('label', { class: 'pt-cell', title: r.hint || '' }, h('span', { class: 'pt-l', html: r.label }), h('span', { class: 'pt-in' }, inp, h('i', null, r.unit !== undefined ? r.unit : (f.unit !== undefined ? f.unit : 'to 1')))));
    });
    // 1.1667 is read back as exactly 7/6 (small-denominator fractions are snapped)
    const snap = x => { for (let d = 2; d <= 6; d++) { const n = x * d, r = Math.round(n); if (Math.abs(n - r) > 1e-9 && Math.abs(n - r) < 0.0012 * d) return r / d; } return x; };
    const read = () => { const o = {}; f.rows.forEach(r => { o[r.k] = snap(Math.max(0, +inputs[r.k].value || 0)); }); return o; };
    const fill = pays => f.rows.forEach(r => { if (pays && pays[r.k] !== undefined) inputs[r.k].value = +(+pays[r.k]).toFixed(4); });
    const match = () => { const cur = read(); const i = (f.presets || []).findIndex(p => f.rows.every(r => Math.abs((p.pays[r.k] || 0) - cur[r.k]) < 1e-6)); return i >= 0 ? 'p' + i : null; };
    sel.value = match() || (f.calcSelected ? 'calc' : 'custom');
    const applyCalc = () => { try { const c = f.calc(ctx.read()); if (c) fill(c); } catch (e) { console.error(e); } };
    sel.addEventListener('change', () => { if (sel.value === 'calc') applyCalc(); else if (sel.value[0] === 'p') fill(f.presets[+sel.value.slice(1)].pays); ctx.changed(); });
    grid.addEventListener('input', () => { sel.value = match() || 'custom'; ctx.changed(); });
    const el = h('div', { class: 'rf-pay' },
      h('div', { class: 'pt-head' }, h('span', { class: 'rf-l' }, f.label, f.hint ? h('small', null, f.hint) : null), h('div', { class: 'spacer' }), badge, sel), grid, note);
    return {
      el, read,
      update(vals, fromForm) {
        if (fromForm && sel.value === 'calc') applyCalc();
        if (f.ev) {
          let e = null; try { e = f.ev(read(), vals); } catch (err) { console.error(err); }
          badge.hidden = !(e !== null && isFinite(e));
          if (!badge.hidden) { badge.textContent = edgeText(e); badge.className = 'pt-edge ' + (e > 1e-9 ? 'pos' : ''); }
        } else badge.hidden = true;
        note.innerHTML = f.note ? (f.note(read(), vals) || '') : '';
      }
    };
  }
  // Category ranking editor (lowest first). f: { items:[{k,label}], presets:[{name, order | fn(formValues)}] }
  function orderField(f, v, ctx) {
    let order = (Array.isArray(v) && v.length === f.items.length ? v : f.items.map(i => i.k)).slice();
    const list = h('div', { class: 'ro-list' });
    const sel = h('select', { class: 'pt-preset' });
    (f.presets || []).forEach((p, i) => sel.appendChild(h('option', { value: String(i) }, p.name)));
    sel.appendChild(h('option', { value: 'custom' }, '✎ Custom order'));
    const note = h('div', { class: 'pt-note' });
    const presetOrder = (p, vals) => p.fn ? p.fn(vals) : p.order;
    const label = k => (f.items.find(i => i.k === k) || { label: k }).label;
    function render() {
      clear(list);
      for (let i = order.length - 1; i >= 0; i--) {
        const k = order[i], idx = i;
        list.appendChild(h('div', { class: 'ro-row' }, h('b', null, order.length - i + '.'), h('span', null, label(k)),
          h('button', { class: 'icon-btn', type: 'button', disabled: idx === order.length - 1, title: 'Rank higher', onclick: () => { swap(idx, idx + 1); } }, '▲'),
          h('button', { class: 'icon-btn', type: 'button', disabled: idx === 0, title: 'Rank lower', onclick: () => { swap(idx, idx - 1); } }, '▼')));
      }
    }
    function swap(a, b) { const t = order[a]; order[a] = order[b]; order[b] = t; syncSel(ctx.read()); render(); ctx.changed(); }
    function syncSel(vals) { const i = (f.presets || []).findIndex(p => { const o = presetOrder(p, vals); return o && o.join() === order.join(); }); sel.value = i >= 0 ? String(i) : 'custom'; }
    sel.addEventListener('change', () => { if (sel.value !== 'custom') { const o = presetOrder(f.presets[+sel.value], ctx.read()); if (o) order = o.slice(); render(); } ctx.changed(); });
    render();
    const el = h('div', { class: 'rf-pay' }, h('div', { class: 'pt-head' }, h('span', { class: 'rf-l' }, f.label, f.hint ? h('small', null, f.hint) : null), h('div', { class: 'spacer' }), sel), list, note);
    let first = true;
    return {
      el, read: () => order.slice(),
      update(vals, fromForm) {
        if (first) { syncSel(vals); first = false; }
        else if (fromForm && sel.value !== 'custom') { const p = f.presets[+sel.value]; const o = p && presetOrder(p, vals); if (o && o.join() !== order.join()) { order = o.slice(); render(); } }
        note.innerHTML = f.note ? (f.note(order, vals) || '') : '';
      }
    };
  }
  // Generic rules form. fields: [{key,label,type:'select'|'check'|'range'|'number'|'section'|'note'|'paytable'|'rankorder'|'checks',options,min,max,step,fmt,hint}]
  function rulesForm(fields, values) {
    const inputs = {};
    const el = h('div', { class: 'rules-form' });
    const rich = [];
    const ctx = {
      read: () => read(),
      changed: GS.util.debounce(() => { const vals = read(); rich.forEach(r => r.update(vals, true)); }, 90)
    };
    fields.forEach(f => {
      if (f.type === 'section') { el.appendChild(h('div', { class: 'rf-section' }, f.label)); return; }
      if (f.type === 'note') { el.appendChild(h('div', { class: 'op-note rf-note', html: f.label })); return; }
      if (f.type === 'paytable' || f.type === 'rankorder') {
        const fld = f.type === 'paytable' ? payField(f, values[f.key], ctx) : orderField(f, values[f.key], ctx);
        inputs[f.key] = { f, ctl: fld };
        rich.push(fld);
        el.appendChild(fld.el);
        return;
      }
      if (f.type === 'checks') {
        const cur = new Set(values[f.key] || []);
        const boxes = {};
        const wrap = h('div', { class: 'rf-checks' }, f.items.map(it => {
          const cb = h('input', { type: 'checkbox', checked: cur.has(it.k) });
          boxes[it.k] = cb;
          return h('label', { class: 'chk', title: it.hint || '' }, cb, h('span', { html: it.label }));
        }));
        inputs[f.key] = { f, ctl: { read: () => f.items.filter(it => boxes[it.k].checked).map(it => it.k) } };
        el.appendChild(h('div', { class: 'rf-pay' }, h('div', { class: 'pt-head' }, h('span', { class: 'rf-l' }, f.label, f.hint ? h('small', null, f.hint) : null)), wrap));
        return;
      }
      let ctl;
      const v = values[f.key];
      if (f.type === 'select') ctl = selectEl(f.options, v);
      else if (f.type === 'check') ctl = h('input', { type: 'checkbox', checked: !!v });
      else if (f.type === 'range') {
        const out = h('b', { class: 'rf-val' });
        const r = h('input', { type: 'range', min: f.min, max: f.max, step: f.step || 1, value: v });
        const upd = () => { out.textContent = f.fmt ? f.fmt(+r.value) : r.value; };
        r.addEventListener('input', upd); upd();
        ctl = h('span', { class: 'rf-range' }, r, out); ctl.input = r;
      } else ctl = h('input', { type: 'number', min: f.min, max: f.max, step: f.step || 1, value: v });
      inputs[f.key] = { f, ctl };
      el.appendChild(h('label', { class: 'rf-row' + (f.type === 'check' ? ' chk' : '') },
        h('span', { class: 'rf-l' }, f.label, f.hint ? h('small', null, f.hint) : null), ctl));
    });
    el.addEventListener('change', e => { if (!e.target.closest('.rf-pay')) ctx.changed(); });
    el.addEventListener('input', e => { if (e.target.type === 'range') ctx.changed(); });
    if (rich.length) setTimeout(() => { const vals = read(); rich.forEach(r => r.update(vals, false)); }, 0);
    function read() {
      const out = {};
      Object.keys(inputs).forEach(k => {
        const { f, ctl } = inputs[k];
        if (f.type === 'paytable' || f.type === 'rankorder' || f.type === 'checks') out[k] = ctl.read();
        else if (f.type === 'check') out[k] = ctl.checked;
        else if (f.type === 'range') out[k] = +ctl.input.value;
        else if (f.type === 'number') out[k] = +ctl.value;
        else { const o = f.options.find(o => String(o.value) === ctl.value); out[k] = o ? o.value : ctl.value; }
      });
      return out;
    }
    return { el, read, inputs };
  }
  // Rules modal with Apply. onApply(values) returns optional error string
  function rulesModal(title, fields, values, onApply, opts) {
    const form = rulesForm(fields, values);
    const err = h('div', { class: 'op-note warn' });
    const m = modal(title, h('div', { class: 'rules-modal' }, form.el, err,
      h('div', { class: 'rf-actions' },
        (opts && opts.extra) || null, h('div', { class: 'spacer' }),
        h('button', { class: 'btn', onclick: () => m.close() }, 'Cancel'),
        h('button', { class: 'btn primary', onclick: () => { const e = onApply(form.read()); if (e) err.textContent = e; else m.close(); } }, (opts && opts.applyLabel) || 'Apply'))), { wide: !(opts && opts.xwide), xwide: !!(opts && opts.xwide) });
    return m;
  }

  // Deck picker for a game header; keeps its options in sync with the Workshop
  function deckSelect(getId, onPick, title) {
    const s = selectEl(GS.el.options('decks'), getId(), v => onPick(v), 'head-sel deck-sel');
    s.title = title || 'Deck — design your own in the Workshop';
    GS.el.on(kind => {
      if (kind !== 'decks') return;
      const cur = getId();
      clear(s); GS.el.options('decks').forEach(o => s.appendChild(h('option', { value: o.value, selected: o.value === cur }, '🂠 ' + o.label)));
      s.value = cur;
    });
    [...s.options].forEach(o => { o.textContent = '🂠 ' + o.textContent; });
    s.sync = () => { s.value = getId(); };
    return s;
  }

  // ---------- Autopilot ----------
  // Plays rounds automatically (recommended strategy, last bet) at a chosen speed until stopped.
  // o: { id (view id), round: async () => true to continue | string reason to stop, ready: () => error string | null }
  const AP_SPEEDS = [[1, '1×'], [2, '2×'], [4, '4×'], [10, '10×'], [0, 'Max']];
  function autopilot(o) {
    const KEY = 'edgelab_ap_' + o.id;
    const pref = GS.util.load(KEY, { speed: 2, limit: 0 });
    const st = { running: false, n: 0, speed: pref.speed, limit: pref.limit, bal0: 0 };
    const save = () => GS.util.store(KEY, { speed: st.speed, limit: st.limit });
    const btn = h('button', { class: 'btn head-btn ap-btn', title: 'Autopilot: keeps playing with your last bet and the recommended strategy until you stop it', onclick: () => (st.running ? stop('Autopilot stopped') : start()) }, '▶ Auto');
    const spd = selectEl(AP_SPEEDS.map(([v, l]) => ({ value: v, label: '⏩ ' + l })), st.speed, v => { st.speed = +v; save(); applySpeed(); }, 'ap-sel');
    spd.title = 'Autopilot speed (animations and pauses are sped up; Max skips them)';
    const lim = selectEl([0, 10, 25, 50, 100, 250, 500, 1000].map(n => ({ value: n, label: n ? '× ' + n : '× ∞' })), st.limit, v => { st.limit = +v; save(); }, 'ap-sel');
    lim.title = 'Stop automatically after this many rounds';
    const info = h('span', { class: 'ap-info' });
    const el = h('div', { class: 'ap' }, btn, spd, lim, info);
    function applySpeed() {
      if (!st.running) return;
      GS.util.timeScale = st.speed ? 1 / st.speed : 0;
      ui.apQuiet = st.speed === 0 || st.speed >= 10;
      document.body.classList.toggle('ap-fast', st.speed === 0 || st.speed >= 4);
    }
    function render() {
      btn.textContent = st.running ? '■ Stop' : '▶ Auto';
      btn.classList.toggle('running', st.running);
      el.classList.toggle('running', st.running);
      const net = round2(GS.wallet.balance - st.bal0);
      info.innerHTML = st.n || st.running ? '<b>' + st.n + '</b> round' + (st.n === 1 ? '' : 's') + ' · <span class="' + (net > 0 ? 'pos' : net < 0 ? 'neg' : '') + '">' + fmtMoney(net, { sign: true }) + '</span>' : '';
    }
    async function start() {
      if (ui.apActive && ui.apActive !== st) ui.apActive.stop();
      const msg = o.ready ? o.ready() : null;
      if (msg) { toast(msg, 'warn'); return; }
      st.running = true; st.n = 0; st.bal0 = GS.wallet.balance;
      ui.apActive = st;
      steppers.forEach(s => { if (s.waiting) s.finish(); });
      applySpeed(); render();
      while (st.running) {
        if (GS.app && GS.app.current !== o.id) { stop('Autopilot stopped — you left the table'); break; }
        let r;
        try { r = await o.round(); } catch (e) { console.error(e); r = 'Autopilot stopped: ' + e.message; }
        if (!st.running) break;
        if (r !== true) { stop(typeof r === 'string' ? r : 'Autopilot stopped'); break; }
        st.n++; render();
        if (st.limit && st.n >= st.limit) { stop('Autopilot finished ' + st.n + ' rounds'); break; }
        await GS.util.sleep(o.gap !== undefined ? o.gap : 900);
      }
    }
    function stop(msg) {
      if (!st.running) return;
      st.running = false;
      if (ui.apActive === st) ui.apActive = null;
      GS.util.timeScale = 1; ui.apQuiet = false; document.body.classList.remove('ap-fast');
      render();
      if (msg) toast(msg + ' · ' + st.n + ' round' + (st.n === 1 ? '' : 's') + ', net ' + fmtMoney(round2(GS.wallet.balance - st.bal0), { sign: true }), 'ok');
      if (o.onStop) o.onStop();
    }
    st.stop = () => stop(null);
    render();
    return { el, running: () => st.running, stop: () => stop('Autopilot stopped'), start };
  }

  // ---------- Felt graphics ----------
  let decorN = 0;
  const esc = s => GS.util.escapeHtml(String(s));
  // Watermark emblem printed on the cloth (behind everything on the felt)
  function feltDecor(o) {
    o = o || {};
    const id = 'fdx' + (++decorN);
    const t = esc(o.title || 'The Wick Casino'), s = esc(o.sub || '');
    const svg = '<svg viewBox="0 0 400 400" xmlns="http://www.w3.org/2000/svg">' +
      '<defs><path id="' + id + 'a" d="M 72 200 A 128 128 0 0 1 328 200"/><path id="' + id + 'b" d="M 58 200 A 142 142 0 0 0 342 200"/></defs>' +
      '<g fill="none" stroke="currentColor"><circle cx="200" cy="200" r="188" stroke-width="3"/><circle cx="200" cy="200" r="178" stroke-width="1"/>' +
      '<circle cx="200" cy="200" r="98" stroke-width="2"/><circle cx="200" cy="200" r="90" stroke-width=".8"/></g>' +
      '<g fill="currentColor" font-family="Georgia, \'Times New Roman\', serif" font-weight="700">' +
      '<text font-size="27" letter-spacing="8"><textPath href="#' + id + 'a" startOffset="50%" text-anchor="middle">' + t.toUpperCase() + '</textPath></text>' +
      '<text font-size="19" letter-spacing="7"><textPath href="#' + id + 'b" startOffset="50%" text-anchor="middle">' + s.toUpperCase() + '</textPath></text>' +
      '<text x="200" y="236" font-size="96" text-anchor="middle">' + esc(o.motif || '♠') + '</text>' +
      '<text x="38" y="210" font-size="26" text-anchor="middle">♦</text><text x="362" y="210" font-size="26" text-anchor="middle">♣</text>' +
      '</g></svg>';
    return h('div', { class: 'felt-decor' + (o.cls ? ' ' + o.cls : ''), html: svg, 'aria-hidden': 'true' });
  }
  // Text printed along a curve of the table (like "BLACKJACK PAYS 3 TO 2"). lines: [{text, size, band, cls, inset}]
  function arcText(lines, o) {
    o = o || {};
    const id = 'arx' + (++decorN);
    const bow = o.bow !== undefined ? o.bow : 110;
    let y = 6, defs = '', body = '';
    lines.forEach((ln, i) => {
      if (!ln || !ln.text) return;
      const x0 = ln.inset !== undefined ? ln.inset : 40, pid = id + 'p' + i;
      // shrink to fit the curve (estimated glyph widths: serif capitals ≈ .72em, sans text ≈ .56em)
      let fs = ln.size || 40, ls0 = ln.ls !== undefined ? ln.ls : Math.round(fs / 9);
      const est = ln.text.length * fs * (ln.cls === 'dim' ? 0.56 : 0.72) + ln.text.length * ls0, avail = (1000 - 2 * x0) * 1.02;
      if (est > avail) { const k = avail / est; fs = Math.floor(fs * k); ls0 = Math.round(ls0 * k * 10) / 10; }
      ln = Object.assign({}, ln, { ls: ls0 });
      if (ln.band) { const yb = y + 8; body += '<path d="M ' + x0 + ' ' + yb + ' Q 500 ' + (yb + bow) + ' ' + (1000 - x0) + ' ' + yb + '" class="arc-band"/>'; y += 8; }
      y += fs * 1.08;
      defs += '<path id="' + pid + '" d="M ' + x0 + ' ' + y + ' Q 500 ' + (y + bow) + ' ' + (1000 - x0) + ' ' + y + '"/>';
      body += '<text font-size="' + fs + '" letter-spacing="' + (ln.ls !== undefined ? ln.ls : Math.round(fs / 9)) + '" class="' + (ln.cls || '') + '"><textPath href="#' + pid + '" startOffset="50%" text-anchor="middle">' + esc(ln.text) + '</textPath></text>';
      if (ln.band) { const yb = y + fs * .34; body += '<path d="M ' + x0 + ' ' + yb + ' Q 500 ' + (yb + bow) + ' ' + (1000 - x0) + ' ' + yb + '" class="arc-band"/>'; y += fs * .34; }
      y += fs * (ln.after !== undefined ? ln.after : 0.18);
    });
    const H = Math.ceil(y + bow / 2 + 6);
    return h('div', { class: 'felt-arc' + (o.cls ? ' ' + o.cls : ''), 'aria-hidden': 'true', html: '<svg viewBox="0 0 1000 ' + H + '" preserveAspectRatio="xMidYMin meet"><defs>' + defs + '</defs>' + body + '</svg>' });
  }
  // A pay-table placard printed on the felt. rows: [[label, pays, cls?]]
  function placard(title, rows, o) {
    o = o || {};
    return h('div', { class: 'placard' + (o.cls ? ' ' + o.cls : '') },
      h('div', { class: 'pl-t', html: title }),
      o.sub ? h('div', { class: 'pl-s', html: o.sub }) : null,
      h('div', { class: 'pl-rows' }, rows.map(r => h('div', { class: 'pl-r' + (r[2] ? ' ' + r[2] : '') }, h('span', { html: r[0] }), h('b', { html: r[1] })))));
  }

  // ---------- Step-by-step controller ----------
  // Lets the player pause every animation step (and the odds update attached to it) until they click Next.
  const steppers = [];
  function stepper(viewId) {
    const KEY = 'edgelab_step_' + viewId;
    const st = { viewId, on: GS.util.load(KEY, false), skip: false, waiting: null, n: 0 };
    const num = h('span', { class: 'step-num' });
    st.caption = h('div', { class: 'step-cap' });
    st.bar = h('div', { class: 'step-bar', hidden: true },
      h('div', { class: 'step-txt' }, num, st.caption),
      h('button', { class: 'btn primary step-next', onclick: () => st.next() }, 'Next ▶', kbd('→')),
      h('button', { class: 'btn ctl step-fin', title: 'Play the rest of this round without pausing', onclick: () => st.finish() }, 'Finish ⏩'));
    st.toggle = switchEl('Step-by-step', st.on, v => { st.on = v; GS.util.store(KEY, v); if (!v) st.next(); }, 'Pause after every card/step so you can watch the odds update one step at a time');
    st.begin = () => { st.skip = false; st.n = 0; };
    st.step = async (caption, ms) => {
      st.n++;
      if (!st.on || st.skip || ui.apActive) { if (ms) await GS.util.sleep(ms); return; }
      num.textContent = 'Step ' + st.n;
      st.caption.innerHTML = caption || '';
      st.bar.hidden = false;
      sound.play('step');
      await new Promise(res => { st.waiting = res; });
      st.bar.hidden = true;
    };
    st.next = () => { const w = st.waiting; st.waiting = null; if (w) w(); };
    st.finish = () => { st.skip = true; st.next(); };
    st.active = () => !!st.waiting;
    steppers.push(st);
    return st;
  }
  document.addEventListener('keydown', e => {
    if (!GS.app || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || document.querySelector('.modal-overlay')) return;
    const st = steppers.find(s => s.viewId === GS.app.current && s.waiting);
    if (!st) return;
    if (e.key === 'ArrowRight' || e.key.toLowerCase() === 'n') { e.preventDefault(); e.stopImmediatePropagation(); st.next(); }
    else if (e.key === 'End') { e.preventDefault(); e.stopImmediatePropagation(); st.finish(); }
  }, true);

  // ---------- Odds panel widgets ----------
  const openFormulas = new Set();
  const openDisclosures = new Set();
  // Slot key for the odds panel: the title without markup or numbers, so "Against all 22,100 dealer hands" keeps its place when the deck changes
  const slotKey = title => String(title || '').replace(/<[^>]*>/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim() || 'section';
  // opts: { badge, cls, key (sections sharing a key share one place in the odds panel), hold:false (remove instead of keeping the last content when absent), collapsed:bool, collapsible:bool }
  function section(title, opts) {
    opts = opts || {};
    const collapsible = opts.collapsible !== false;
    const body = h('div', { class: 'op-body' });
    const head = h('div', { class: 'op-title' + (collapsible ? ' can-toggle' : '') },
      h('span', { class: 'op-t-txt', html: title }),
      h('span', { class: 'op-t-right' },
        opts.badge ? h('span', { class: 'op-badge', html: opts.badge }) : null,
        collapsible ? h('span', { class: 'op-chev', 'aria-hidden': 'true' }, '▾') : null));
    const el = h('section', { class: 'op-section' + (opts.cls ? ' ' + opts.cls : '') + (opts.collapsed ? ' collapsed' : '') }, head, body);
    el.dataset.key = opts.key || slotKey(title);
    if (opts.hold === false) el.dataset.hold = '0';
    if (opts.collapsed) el.dataset.defaultCollapsed = '1';
    if (collapsible) {
      el.dataset.collapsible = '1';
      // Fallback toggle for sections rendered outside an oddsPanel
      head.addEventListener('click', e => {
        if (e.target.closest('button, a, input, select, .hm-tip-dot')) return;
        if (el.closest('.op-slot')) return;
        el.classList.toggle('collapsed');
      });
    }
    return { el, body };
  }
  // Lightweight inline disclosure for secondary/in-depth details inside a section
  function disclosure(title, content, opts) {
    opts = opts || {};
    const key = opts.key || title;
    const d = h('details', { class: 'op-more' + (opts.cls ? ' ' + opts.cls : '') });
    if (openDisclosures.has(key) || (opts.open && !openDisclosures.has('!' + key))) d.open = true;
    d.addEventListener('toggle', () => {
      if (d.open) { openDisclosures.add(key); openDisclosures.delete('!' + key); }
      else { openDisclosures.delete(key); openDisclosures.add('!' + key); }
    });
    d.appendChild(h('summary', null, h('span', { html: title }), opts.badge ? h('span', { class: 'op-badge', html: opts.badge }) : null));
    const inner = h('div', { class: 'op-more-body' });
    (Array.isArray(content) ? content : [content]).forEach(c => { if (c) inner.appendChild(typeof c === 'string' ? h('div', { html: c }) : c); });
    d.appendChild(inner);
    return d;
  }
  function statGrid(items) {
    return h('div', { class: 'stat-grid' }, items.map(it => h('div', { class: 'stat' + (it.cls ? ' ' + it.cls : ''), title: it.hint || '' },
      h('div', { class: 'stat-v', html: String(it.value) }), h('div', { class: 'stat-l', html: it.label }))));
  }
  function probBar(label, p, opts) {
    opts = opts || {};
    const pct = Math.max(0, Math.min(1, p));
    return h('div', { class: 'pbar' + (opts.cls ? ' ' + opts.cls : ''), title: opts.title || '' },
      h('div', { class: 'pbar-top' }, h('span', { class: 'pbar-l', html: label }), h('span', { class: 'pbar-v', html: opts.value || fmtPct(p, opts.d === undefined ? 2 : opts.d) })),
      h('div', { class: 'pbar-track' }, h('div', { class: 'pbar-fill', style: { width: (pct * 100) + '%', background: opts.color || '' } })));
  }
  function stackBar(segs) {
    return h('div', { class: 'stackbar' }, segs.map(s => h('div', {
      class: 'sb-seg', style: { width: (Math.max(0, s.p) * 100) + '%', background: s.color }, title: s.label + ': ' + fmtPct(s.p)
    }, s.p > 0.09 ? h('span', null, (s.short || '') + ' ' + fmtPct(s.p, 1)) : null)));
  }
  function evClass(ev) { return ev > 0.00005 ? 'pos' : ev < -0.00005 ? 'neg' : 'zero'; }
  function evSpan(ev, unit) {
    return '<span class="ev ' + evClass(ev) + '">' + GS.util.fmtEV(ev, 4) + (unit || '') + '</span>';
  }
  function formula(title, lines) {
    const d = h('details', { class: 'formula' });
    if (openFormulas.has(title)) d.open = true;
    d.addEventListener('toggle', () => { if (d.open) openFormulas.add(title); else openFormulas.delete(title); });
    d.appendChild(h('summary', null, h('span', { class: 'fx' }, 'ƒ'), ' ', title));
    const body = h('div', { class: 'f-body' });
    (Array.isArray(lines) ? lines : [lines]).forEach(l => { if (l) body.appendChild(h('div', { class: 'f-line', html: l })); });
    d.appendChild(body);
    return d;
  }
  function recommend(action, detail, cls) {
    let detNode = null;
    if (detail) {
      const parts = String(detail).split(/<br\s*\/?>/i).filter(Boolean);
      if (parts.length > 2) {
        const lead = parts.slice(0, 1).join('<br>');
        const rest = parts.slice(1).join('<br>');
        const d = h('details', { class: 'rec-more' });
        if (openDisclosures.has('rec-more')) d.open = true;
        d.addEventListener('toggle', () => { if (d.open) openDisclosures.add('rec-more'); else openDisclosures.delete('rec-more'); });
        d.append(h('summary', null, 'Why?'), h('div', { class: 'rec-detail', html: rest }));
        detNode = h('div', { class: 'rec-detail-wrap' }, h('div', { class: 'rec-detail', html: lead }), d);
      } else {
        detNode = h('div', { class: 'rec-detail', html: detail });
      }
    }
    return h('div', { class: 'recommend ' + (cls || ''), dataset: { key: 'rec' } },
      h('div', { class: 'rec-top' }, h('div', { class: 'rec-label' }, 'Best move'), h('div', { class: 'rec-action', html: action })),
      detNode);
  }
  function columnChart(items, opts) {
    opts = opts || {};
    const max = opts.max || Math.max.apply(null, items.map(i => i.p).concat([1e-9]));
    return h('div', { class: 'colchart' + (opts.cls ? ' ' + opts.cls : '') }, items.map(it => h('div', { class: 'cc-col ' + (it.cls || ''), title: it.title || (it.label + ': ' + fmtPct(it.p)) },
      h('div', { class: 'cc-v' }, opts.noValues ? '' : (it.vlabel !== undefined ? it.vlabel : fmtPct(it.p, opts.d === undefined ? 1 : opts.d))),
      h('div', { class: 'cc-bar-wrap' }, h('div', { class: 'cc-bar', style: { height: (Math.max(0, it.p) / max * 100) + '%' } })),
      h('div', { class: 'cc-l', html: String(it.label) }))));
  }
  function table(head, rows, opts) {
    opts = opts || {};
    return h('table', { class: 'otable' + (opts.cls ? ' ' + opts.cls : '') },
      head ? h('thead', null, h('tr', null, head.map(c => h('th', { html: c })))) : null,
      h('tbody', null, rows.map(r => {
        const cls = r.cls; const cells = r.cells || r;
        return h('tr', { class: cls || '' }, cells.map(c => h('td', { html: c === undefined ? '' : String(c) })));
      })));
  }
  function note(html, cls) { return h('div', { class: 'op-note' + (cls ? ' ' + cls : ''), html }); }
  function gauge(value, min, max, label, fmt) {
    const p = Math.max(0, Math.min(1, (value - min) / (max - min)));
    return h('div', { class: 'gauge' },
      h('div', { class: 'gauge-track' }, h('div', { class: 'gauge-mid' }), h('div', { class: 'gauge-needle', style: { left: (p * 100) + '%' } })),
      h('div', { class: 'gauge-labels' }, h('span', null, fmt ? fmt(min) : min), h('b', { html: label }), h('span', null, fmt ? fmt(max) : max)));
  }
  function progress(label) {
    const bar = h('div', { style: { width: '0%' } });
    const txt = h('span', { class: 'pg-txt' }, label || '');
    const el = h('div', { class: 'pg' }, h('div', { class: 'pg-top' }, h('span', { class: 'spin-loader' }), txt), h('div', { class: 'progress' }, bar));
    return { el, set(p, t) { bar.style.width = (Math.max(0, Math.min(1, p)) * 100) + '%'; if (t !== undefined) txt.innerHTML = t; } };
  }

  function helpButton(title, html) {
    return h('button', { class: 'btn head-btn', onclick: () => modal(title, h('div', { class: 'rules', html }), { wide: true }) }, '? Rules & Payouts');
  }
  function rulesButton(onclick, label) {
    return h('button', { class: 'btn head-btn accent', onclick }, '⚙ ' + (label || 'Table rules'));
  }

  // Width of the odds panels (drag the left edge; persisted)
  const ODDS_MIN = 300;
  const oddsMax = () => Math.max(ODDS_MIN, Math.min(1100, window.innerWidth - 560));
  function applyOddsWidth(w) {
    if (w === undefined) w = GS.wallet.settings.oddsW;
    if (!w && GS.wallet.settings.oddsWide) w = 560;
    if (w) document.documentElement.style.setProperty('--odds-w', Math.round(GS.util.clamp(w, ODDS_MIN, oddsMax())) + 'px');
    else document.documentElement.style.removeProperty('--odds-w');
  }
  function curOddsWidth() { const p = document.querySelector('.view:not([hidden]) .odds-panel'); return p ? p.getBoundingClientRect().width : 420; }
  function startOddsDrag(e, handle) {
    if (e.button !== 0) return;
    e.preventDefault();
    const x0 = e.clientX, w0 = curOddsWidth();
    let w = w0;
    try { handle.setPointerCapture(e.pointerId); } catch (err) { /* synthetic events */ }
    document.body.classList.add('odds-dragging');
    const move = ev => { w = GS.util.clamp(w0 + (x0 - ev.clientX), ODDS_MIN, oddsMax()); applyOddsWidth(w); };
    const up = () => {
      handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', up); handle.removeEventListener('pointercancel', up);
      document.body.classList.remove('odds-dragging');
      GS.wallet.setSetting('oddsW', Math.round(w)); GS.wallet.setSetting('oddsWide', false);
      window.dispatchEvent(new Event('resize'));
    };
    handle.addEventListener('pointermove', move); handle.addEventListener('pointerup', up); handle.addEventListener('pointercancel', up);
  }
  window.addEventListener('resize', GS.util.debounce(() => applyOddsWidth(), 150));
  function oddsPanel(title, opts) {
    opts = opts || {};
    const defaultHold = opts.hold !== false;
    const content = h('div', { class: 'op-content' });
    const handle = h('div', { class: 'op-resize', title: 'Drag to resize the odds panel · double-click to reset' });
    handle.addEventListener('pointerdown', e => startOddsDrag(e, handle));
    handle.addEventListener('dblclick', () => { GS.wallet.setSetting('oddsW', null); GS.wallet.setSetting('oddsWide', false); applyOddsWidth(); });

    const slots = new Map();   // key -> { key, el, child, hold }
    const userCollapsed = new Map(); // key -> bool (explicit user choice)
    let allExpanded = false;
    let allCollapsed = false;

    function activeCollapsibleSlots() {
      return [...slots.values()].filter(s =>
        s.child && !s.el.classList.contains('idle') &&
        s.child.classList && s.child.classList.contains('op-section') &&
        s.child.dataset.collapsible === '1');
    }

    function syncExpBtn() {
      const list = activeCollapsibleSlots();
      const anyCollapsed = list.some(s => s.child.classList.contains('collapsed'));
      const anyDefaultCollapsed = list.some(s => s.child.dataset.defaultCollapsed === '1');
      if (anyCollapsed) {
        expBtn.textContent = '⊞';
        expBtn.title = 'Expand all sections';
      } else {
        expBtn.textContent = '⊟';
        expBtn.title = anyDefaultCollapsed ? 'Compact overview (collapse secondary sections)' : 'Collapse all sections';
      }
    }

    const expBtn = h('button', {
      class: 'icon-btn op-exp',
      title: 'Expand all sections / return to compact overview',
      onclick: () => {
        const list = activeCollapsibleSlots();
        const anyCollapsed = list.some(s => s.child.classList.contains('collapsed'));
        const anyDefaultCollapsed = list.some(s => s.child.dataset.defaultCollapsed === '1');
        userCollapsed.clear();
        if (anyCollapsed) {
          allExpanded = true;
          allCollapsed = false;
        } else if (anyDefaultCollapsed) {
          allExpanded = false;
          allCollapsed = false;
        } else {
          allExpanded = false;
          allCollapsed = true;
        }
        slots.forEach(s => applyCollapse(s));
        syncExpBtn();
      }
    }, '⊞');

    const titleEl = h('span', { class: 'op-h-title' }, title || 'Live Odds');
    const el = h('aside', { class: 'odds-panel' + (opts.cls ? ' ' + opts.cls : '') }, handle,
      h('div', { class: 'op-header' }, h('span', { class: 'op-dot' }), titleEl, h('div', { class: 'spacer' }),
        expBtn,
        h('button', { class: 'icon-btn op-wide', title: 'Toggle a wide 2-column odds panel (or drag the panel’s left edge to any width)', onclick: () => { const wide = curOddsWidth() >= 540; GS.wallet.setSetting('oddsW', wide ? null : 680); GS.wallet.setSetting('oddsWide', false); applyOddsWidth(); } }, '⇔')),
      content);
    applyOddsWidth();

    function applyCollapse(s) {
      if (!s || !s.child) return;
      const isSection = s.child.classList && s.child.classList.contains('op-section');
      if (!isSection || s.child.dataset.collapsible !== '1') return;
      const def = s.child.dataset.defaultCollapsed === '1';
      const want = userCollapsed.has(s.key) ? userCollapsed.get(s.key) : (allExpanded ? false : (allCollapsed ? true : def));
      s.child.classList.toggle('collapsed', want);
    }

    // Click any section header to expand/collapse (also lets you peek at idle "last round" slots)
    content.addEventListener('click', e => {
      if (e.target.closest('button, a, input, select, .hm-tip-dot')) return;
      const head = e.target.closest('.op-title.can-toggle');
      if (!head) return;
      const slotEl = head.closest('.op-slot');
      if (!slotEl) return;
      const s = [...slots.values()].find(x => x.el === slotEl);
      if (!s) return;
      if (s.el.classList.contains('idle')) {
        const open = s.el.classList.toggle('idle-open');
        if (s.child && s.child.classList && s.child.classList.contains('op-section')) {
          s.child.classList.toggle('collapsed', !open);
        }
        return;
      }
      const next = !s.child.classList.contains('collapsed');
      userCollapsed.set(s.key, next);
      s.child.classList.toggle('collapsed', next);
      syncExpBtn();
    });

    // Scroll keeper: while the panel is refreshed a section can briefly get shorter (e.g. "analysing…" between deals).
    // If the reader has scrolled down, that shrink would clamp the scroll position and the page jumps up (on phones
    // the whole page scrolls, so it can land on the top). A spacer at the end holds the old height; it melts away
    // as soon as it is off-screen.
    const floor = h('div', { class: 'op-floor', 'aria-hidden': 'true' });
    content.appendChild(floor);
    let floorPx = 0;
    const setFloor = px => { px = Math.max(0, Math.round(px)); if (px !== floorPx) { floorPx = px; floor.style.height = px ? px + 'px' : ''; } };
    const floorTop = () => floor.getBoundingClientRect().top - content.getBoundingClientRect().top + content.scrollTop;   // height above the spacer
    function scroller() {
      for (let e = content; e && e !== document.body; e = e.parentElement) {
        const oy = getComputedStyle(e).overflowY;
        if ((oy === 'auto' || oy === 'scroll') && e.scrollHeight > e.clientHeight) return e;
      }
      const d = document.scrollingElement;   // sideways phones scroll the page itself
      return d && d.scrollHeight > d.clientHeight ? d : null;
    }
    function meltFloor() {
      if (!floorPx || !el.isConnected) return;
      const sc = scroller();
      const visBottom = sc && sc !== document.scrollingElement ? sc.getBoundingClientRect().bottom : window.innerHeight;
      setFloor(Math.min(floorPx, visBottom - floor.getBoundingClientRect().top));
    }
    document.addEventListener('scroll', meltFloor, { passive: true, capture: true });

    return {
      el, content,
      setTitle(t) { titleEl.textContent = t; },
      set(nodes) {
        const st = content.scrollTop;
        const sc = scroller(), sTop = sc ? sc.scrollTop : 0;
        const shownH = sTop > 0 ? floorTop() + floorPx : 0;
        const seen = new Set();
        let prev = null;
        (Array.isArray(nodes) ? nodes : [nodes]).forEach(n => {
          if (!n) return;
          const base = (n.dataset && n.dataset.key) || ('n:' + (n.className || n.tagName));
          let key = base;
          for (let i = 2; seen.has(key); i++) key = base + '#' + i;
          seen.add(key);
          let s = slots.get(key);
          if (!s) {
            s = { key, el: h('div', { class: 'op-slot' }), child: null, hold: defaultHold };
            slots.set(key, s);
            if (prev) prev.el.after(s.el); else content.insertBefore(s.el, content.firstChild);
          }
          if (s.child !== n) { if (s.child) s.child.replaceWith(n); else s.el.appendChild(n); s.child = n; }
          s.el.classList.remove('idle', 'idle-open');
          s.el.classList.toggle('is-rec', n.classList && n.classList.contains('recommend'));
          s.hold = defaultHold && !(n.dataset && n.dataset.hold === '0');
          applyCollapse(s);
          prev = s;
        });
        slots.forEach((s, key) => {
          if (seen.has(key)) return;
          if (s.hold) {
            s.el.classList.add('idle');
            s.el.classList.remove('idle-open');
          } else {
            s.el.remove();
            slots.delete(key);
          }
        });
        syncExpBtn();
        if (sTop > 0) {
          setFloor(shownH - floorTop());
          if (sc.scrollTop !== sTop) sc.scrollTop = sTop;
        } else setFloor(0);
        if (content.scrollTop !== st) content.scrollTop = st;
      },
      reset() {
        slots.forEach((s, key) => { if (s.el.classList.contains('idle')) { s.el.remove(); slots.delete(key); } });
        syncExpBtn();
      }
    };
  }

  function msgLine() { return h('div', { class: 'table-msg' }); }
  // Should a game's keyboard shortcut act on this key press? Not on another screen, not while a dialog is open, not
  // while typing in a field, and not for Space / Enter on a focused button or menu (the browser already presses it).
  function hotkey(e, viewId) {
    if (!GS.app || GS.app.current !== viewId || document.querySelector('.modal-overlay') || e.ctrlKey || e.metaKey || e.altKey) return false;
    const t = e.target, tag = t && t.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || (t && t.isContentEditable)) return false;
    if ((e.key === ' ' || e.key === 'Enter') && t && t.closest && t.closest('button, summary, a[href], [tabindex]')) return false;
    return true;
  }

  Object.assign(ui, {
    DENOMS, chipEl, chipTray, selectChip, BetSpot, BetGroup, betControls, toast, floatText, banner, modal,
    section, disclosure, statGrid, probBar, stackBar, evClass, evSpan, formula, recommend, columnChart, table, note, gauge, progress,
    helpButton, rulesButton, oddsPanel, msgLine, hotkey, decompose, kbd, switchEl, selectEl, rulesForm, rulesModal, stepper, applyOddsWidth,
    payLabel, edgeText, deckSelect, autopilot, feltDecor, arcText, placard, apActive: null, apQuiet: false
  });
  GS.ui = ui;
  GS.sound = sound;
})();
