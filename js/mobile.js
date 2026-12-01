/* Mobile / full-screen helpers: full screen when a phone turns sideways (Fullscreen API where the browser has it;
   on iPhone, where Safari and Chrome have none, the page scrolls so a swipe hides the browser bars), the phone
   table layouts, and blocking of pinch-zoom / double-tap-zoom / pull-to-refresh so the table behaves like an app. */
(function () {
  'use strict';
  const standalone = () => window.navigator.standalone === true || matchMedia('(display-mode: fullscreen)').matches || matchMedia('(display-mode: standalone)').matches;
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const touch = matchMedia('(pointer: coarse)').matches;
  const store = (k, v) => { try { if (v === undefined) return localStorage.getItem(k); localStorage.setItem(k, v); } catch (e) { } return null; };

  ['gesturestart', 'gesturechange', 'gestureend'].forEach(ev => document.addEventListener(ev, e => e.preventDefault()));
  document.addEventListener('contextmenu', e => { if (touch) e.preventDefault(); });

  // ---------- Full screen ----------
  const PHONE_Q = matchMedia('(max-width: 700px), (max-height: 500px) and (pointer: coarse)');
  const LAND_Q = matchMedia('(max-height: 500px) and (pointer: coarse)');   // a phone held sideways
  const root = document.documentElement;
  const fsReq = root.requestFullscreen || root.webkitRequestFullscreen;
  const isFs = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const enterFs = () => {
    if (!fsReq) return Promise.resolve(false);
    try { const p = fsReq.call(root, { navigationUI: 'hide' }); return p && p.then ? p.then(() => true, () => false) : Promise.resolve(true); } catch (e) { return Promise.resolve(false); }
  };
  const exitFs = () => { const f = document.exitFullscreen || document.webkitExitFullscreen; if (f) { const p = f.call(document); if (p && p.catch) p.catch(() => { }); } };
  let fsFailed = false;   // the API exists but refused (iPhone only allows video full screen)

  // a small note at the top of the screen that never covers the controls
  let hintEl = null, hintTimer = 0;
  function hint(html, ms, onClose) {
    hideHint();
    hintEl = document.createElement('div');
    hintEl.className = 'm-fs-hint';
    hintEl.innerHTML = '<div class="m-fs-hint-t">' + html + '</div><button class="m-fs-hint-x" aria-label="Close">✕</button>';
    hintEl.querySelector('button').addEventListener('click', e => { e.stopPropagation(); hideHint(); if (onClose) onClose(); });
    document.body.appendChild(hintEl);
    if (ms) hintTimer = setTimeout(hideHint, ms);
  }
  function hideHint() { clearTimeout(hintTimer); if (hintEl) { hintEl.remove(); hintEl = null; } }

  const barsHidden = () => window.innerHeight >= Math.min(screen.width, screen.height) - 24;
  function iosBarsHint(force) {
    if (standalone() || (!force && (store('wick-fs-hint') === 'done' || +(store('wick-fs-hint') || 0) >= 3 || barsHidden()))) return;
    if (!force) store('wick-fs-hint', String(+(store('wick-fs-hint') || 0) + 1));
    hint('<b>Swipe up on the table</b> to hide the browser bars.<small>For a true full-screen app: <b>Share ⎋</b> → <b>Add to Home Screen</b>.</small>', 8000);
  }
  function homeScreenHint() {
    if (!isIOS || standalone() || !touch || store('wick-ios-hint') === '1') return;
    hint('For full screen: tap <b>Share ⎋</b> then <b>Add to Home Screen</b>, and open the app from the new icon.', 10000, () => store('wick-ios-hint', '1'));
  }

  // Turning a phone sideways arms full screen: the browser only allows it from a tap, so the next tap enters it
  let armed = false;
  function onArmedTap(e) {
    disarm();
    if (e.target.closest && e.target.closest('.m-fs-hint-x')) return;
    if (!LAND_Q.matches || isFs()) return;
    enterFs().then(ok => { if (ok) hideHint(); else { fsFailed = true; if (isIOS) iosBarsHint(); } });
  }
  function disarm() { if (armed) { armed = false; document.removeEventListener('click', onArmedTap, true); } }
  function onOrientation() {
    if (!touch || standalone()) return;
    if (!LAND_Q.matches) { disarm(); hideHint(); return; }
    if (isFs()) return;
    if (fsReq && !fsFailed) {
      if (!armed) { armed = true; document.addEventListener('click', onArmedTap, true); }
      hint('<b>Tap anywhere</b> for full screen', 4000);
    } else if (isIOS) iosBarsHint();
  }
  if (LAND_Q.addEventListener) LAND_Q.addEventListener('change', onOrientation); else LAND_Q.addListener(onOrientation);
  ['fullscreenchange', 'webkitfullscreenchange'].forEach(ev => document.addEventListener(ev, () => { if (isFs()) { disarm(); hideHint(); } syncFsBtn(); }));
  // once the bars have been hidden by a swipe the iPhone hint has done its job
  window.addEventListener('resize', () => { if (isIOS && LAND_Q.matches && window.scrollY > 0 && barsHidden()) { store('wick-fs-hint', 'done'); hideHint(); } }, { passive: true });

  function toggleFs() {
    if (isFs()) { exitFs(); return; }
    enterFs().then(ok => {
      if (ok) return;
      fsFailed = true;
      if (isIOS) { if (LAND_Q.matches) iosBarsHint(true); else hint('iPhone browsers have no full screen. Tap <b>Share ⎋</b> → <b>Add to Home Screen</b> and open the app from the new icon (or turn the phone sideways and swipe up on the table to hide the bars).', 10000); }
    });
  }
  const fsBtns = [];
  function syncFsBtn() { fsBtns.forEach(b => { b.classList.toggle('on', isFs()); }); }
  const fsOffered = () => !standalone() && !!(fsReq || (isIOS && touch));
  function fullscreenToggle() {
    const btn = document.getElementById('fs-toggle');
    if (!btn || !fsOffered()) return;
    btn.hidden = false;
    btn.addEventListener('click', toggleFs);
    fsBtns.push(btn);
    onOrientation();
    if (!LAND_Q.matches) setTimeout(homeScreenHint, 1500);
  }
  document.addEventListener('DOMContentLoaded', fullscreenToggle);

  // ---------- Phone layout for game views ----------
  // On phones the table must fit the screen with nothing critical scrolled away, so the header row (autopilot, rules,
  // help, set-outcome …) and the setting dropdowns of the controls bar move into an ⚙ Options drawer that opens over
  // the table. Informational strips (baccarat roads) move below the table, next to the odds. With the phone held
  // sideways the header bar goes too: the balance sits at the top of the chip rack beside the table, and sound and
  // full screen are in the drawer. On a desktop-sized window every element goes back where the game put it.
  const LANDSCAPE_ONLY = { craps: 'Craps', roulette: 'Roulette' };
  const enhanced = [];
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
  let currentView = null;

  function enhance(view, id) {
    currentView = view;
    setup(view, id);
    syncShell();
  }

  function setup(view, id) {
    const main = view && view.querySelector('.game-main');
    if (!main || main.dataset.mobile) return;
    const head = main.querySelector(':scope > .game-head'), controls = main.querySelector(':scope > .controls');
    if (!head || !controls) return;
    main.dataset.mobile = '1';
    main.classList.add('m-game');
    const title = head.querySelector('.game-title');

    // the drawer
    const drawer = el('div', 'm-drawer'), body = el('div', 'm-drawer-body'), sys = el('div', 'm-drawer-body m-drawer-sys');
    const close = el('button', 'btn ctl m-drawer-x', 'Done');
    const dHead = el('div', 'm-drawer-h');
    dHead.append(el('b', null, title ? title.firstChild.textContent : 'Options'), close);
    drawer.append(dHead, body, sys);
    main.appendChild(drawer);
    // sound and full screen live in the header bar, which is hidden on a sideways phone
    const sndSrc = document.getElementById('sound-toggle'), fsSrc = document.getElementById('fs-toggle');
    const snd = el('button', 'btn m-sys-snd');
    const syncSnd = () => { snd.textContent = sndSrc.textContent + ' Sound ' + (sndSrc.textContent === '🔇' ? 'off' : 'on'); };
    snd.addEventListener('click', () => { sndSrc.click(); syncSnd(); });
    syncSnd();
    sys.appendChild(snd);
    if (fsOffered()) {
      const fs = el('button', 'btn m-sys-fs', '⛶ Full screen');
      fs.addEventListener('click', () => { setOpen(false); toggleFs(); });
      fsBtns.push(fs);
      sys.appendChild(fs);
    }
    // ⚙ joins the bet tools (Undo / Clear / Rebet …) so they share one row or block
    const optBtn = el('button', 'btn ctl m-opt', '⚙');
    optBtn.title = 'Options: game settings, autopilot, rules, help, sound and full screen';
    const tools = controls.querySelector(':scope > .bet-controls');
    if (tools) tools.insertBefore(optBtn, tools.firstChild); else controls.insertBefore(optBtn, controls.firstChild);
    const setOpen = open => { main.classList.toggle('m-open', open); optBtn.classList.toggle('on', open); if (open) syncSnd(); };
    optBtn.addEventListener('click', () => setOpen(!main.classList.contains('m-open')));
    close.addEventListener('click', () => setOpen(false));
    main.addEventListener('pointerdown', e => {   // tapping the table closes the drawer
      if (main.classList.contains('m-open') && !drawer.contains(e.target) && !optBtn.contains(e.target)) setOpen(false);
    });

    // autopilot: while it runs a Stop pill stays on the controls bar
    const ap = head.querySelector('.ap'), apBtn = ap && ap.querySelector('.ap-btn');
    if (ap && apBtn) {
      const pill = el('button', 'btn ctl m-ap', '■ Auto');
      pill.title = 'Stop autopilot';
      pill.addEventListener('click', () => apBtn.click());
      controls.insertBefore(pill, tools || optBtn.nextSibling);
      const sync = () => { const on = ap.classList.contains('running'); main.classList.toggle('m-ap-on', on); if (on) setOpen(false); };
      new MutationObserver(sync).observe(ap, { attributes: true, attributeFilter: ['class'] });
      sync();
    }
    // set-outcome armed: a dot on the ⚙ button
    const rigBtn = head.querySelector('.rig-btn');
    if (rigBtn) {
      const sync = () => optBtn.classList.toggle('armed', rigBtn.classList.contains('armed'));
      new MutationObserver(sync).observe(rigBtn, { attributes: true, attributeFilter: ['class'] });
      sync();
    }

    // elements that move on phones: [element, destination]
    const moves = [];
    [...controls.children].filter(e => e.matches('select, .switch, .roll-hist, .m-opt-item')).forEach(e => moves.push([e, body]));
    [...head.children].filter(e => !e.matches('.game-title, .spacer, .rule-chips')).forEach(e => moves.push([e, body]));
    const odds = view.querySelector('.odds-panel'), oddsHead = odds && odds.querySelector('.op-header');
    // portrait phones: the odds header peeks below the table; tapping it brings the odds up (tapping again goes back)
    if (oddsHead) oddsHead.addEventListener('click', e => {
      if (!PHONE_Q.matches || LAND_Q.matches || e.target.closest('button')) return;
      const sc = view.scrollTop > 8 ? 0 : odds.offsetTop - 4;
      view.scrollTo({ top: sc, behavior: 'smooth' });
    });
    main.querySelectorAll(':scope > .roads').forEach(e => { if (oddsHead) moves.push([e, null, () => oddsHead.after(e)]); });
    moves.forEach(m => { m.mark = document.createComment('m'); });

    // portrait-only "rotate" screen for tables that need a landscape screen
    if (LANDSCAPE_ONLY[id]) {
      const rot = el('div', 'm-rotate');
      rot.append(el('div', 'm-rotate-ico', '📱'), el('b', null, 'Turn your phone sideways'),
        el('span', null, LANDSCAPE_ONLY[id] + ' needs the full width of the table. Rotate to landscape (turn off Portrait Orientation Lock if the screen does not turn). The live odds are below.'));
      main.appendChild(rot);
    }

    function place(phone) {
      moves.forEach(m => {
        const [e, dest, put] = m;
        if (phone) {
          if (!m.mark.parentNode && e.parentNode) { e.replaceWith(m.mark); if (put) put(); else dest.appendChild(e); }
        } else if (m.mark.parentNode) m.mark.replaceWith(e);
      });
      if (!phone) setOpen(false);
    }
    enhanced.push({ main, place });
    place(PHONE_Q.matches);
  }
  const onMedia = () => { for (let i = enhanced.length - 1; i >= 0; i--) { if (!enhanced[i].main.isConnected) enhanced.splice(i, 1); else enhanced[i].place(PHONE_Q.matches); } syncShell(); };
  if (PHONE_Q.addEventListener) PHONE_Q.addEventListener('change', onMedia); else PHONE_Q.addListener(onMedia);

  // Sideways phone at a table: the wallet moves from the (hidden) header bar to the top of the chip rack
  const wallet = document.querySelector('.topbar .wallet-box'), walletMark = document.createComment('wallet');
  function syncShell() {
    const main = currentView && currentView.isConnected && !currentView.hidden ? currentView.querySelector('.game-main.m-game') : null;
    document.body.classList.toggle('m-ingame', !!main);
    if (!wallet) return;
    const rack = main && LAND_Q.matches ? main.querySelector(':scope > .controls') : null;
    if (rack) {
      if (!walletMark.parentNode) wallet.replaceWith(walletMark);
      if (wallet.parentNode !== rack) rack.insertBefore(wallet, rack.firstChild);
    } else if (walletMark.parentNode) walletMark.replaceWith(wallet);
  }
  if (LAND_Q.addEventListener) LAND_Q.addEventListener('change', syncShell); else LAND_Q.addListener(syncShell);

  window.WickMobile = { enhance, isPhone: () => PHONE_Q.matches };
})();
