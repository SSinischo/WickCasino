/* The Wick Casino — shared utilities */
window.GS = window.GS || {};

(function () {
  'use strict';

  // ---------- Random numbers ----------
  // Game dealing uses crypto-grade randomness; simulations use a fast xoshiro128** PRNG.
  const cryptoBuf = new Uint32Array(256);
  let cryptoIdx = 256;
  function cryptoRand() {
    if (cryptoIdx >= 256) {
      (window.crypto || window.msCrypto).getRandomValues(cryptoBuf);
      cryptoIdx = 0;
    }
    return cryptoBuf[cryptoIdx++] / 4294967296;
  }

  let s0 = (Math.random() * 4294967296) >>> 0 || 1;
  let s1 = (Math.random() * 4294967296) >>> 0 || 2;
  let s2 = (Math.random() * 4294967296) >>> 0 || 3;
  let s3 = (Math.random() * 4294967296) >>> 0 || 4;
  function fastRand() {
    const r = Math.imul(rotl(Math.imul(s1, 5), 7), 9);
    const t = s1 << 9;
    s2 ^= s0; s3 ^= s1; s1 ^= s2; s0 ^= s3; s2 ^= t; s3 = rotl(s3, 11);
    return (r >>> 0) / 4294967296;
  }
  function rotl(x, k) { return (x << k) | (x >>> (32 - k)); }

  function randInt(n, rng) { return Math.floor((rng || cryptoRand)() * n); }
  // Pick an index with probability proportional to weights[i]
  function weightedIndex(weights, rng) {
    let tot = 0; for (let i = 0; i < weights.length; i++) tot += Math.max(0, weights[i]);
    let x = (rng || cryptoRand)() * tot;
    for (let i = 0; i < weights.length; i++) { x -= Math.max(0, weights[i]); if (x < 0) return i; }
    for (let i = weights.length - 1; i >= 0; i--) if (weights[i] > 0) return i;
    return 0;
  }

  function shuffle(arr, rng) {
    rng = rng || cryptoRand;
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    return arr;
  }

  // ---------- Combinatorics ----------
  const nCrCache = {};
  function nCr(n, k) {
    if (k < 0 || k > n) return 0;
    if (k === 0 || k === n) return 1;
    k = Math.min(k, n - k);
    const key = n + ',' + k;
    if (nCrCache[key] !== undefined) return nCrCache[key];
    let r = 1;
    for (let i = 1; i <= k; i++) r = r * (n - k + i) / i;
    r = Math.round(r);
    nCrCache[key] = r;
    return r;
  }
  // Fast binomial table for small k (used in hot loops: unranking combinations)
  const BIN = [];
  for (let n = 0; n <= 160; n++) {
    const row = new Float64Array(9);
    for (let k = 0; k <= 8; k++) row[k] = k > n ? 0 : (k === 0 ? 1 : BIN[n - 1][k - 1] + (k <= n - 1 ? BIN[n - 1][k] : 0));
    BIN.push(row);
  }
  function binom(n, k) { if (k < 0 || n < 0 || k > n) return 0; return (n <= 160 && k <= 8) ? BIN[n][k] : nCr(n, k); }
  // k-combination of {0..m-1} with lexicographic rank b -> out[0..k-1]
  function unrankComb(b, m, k, out) {
    let x = 0;
    for (let i = 0; i < k; i++) {
      for (; ;) { const c = binom(m - x - 1, k - i - 1); if (b < c) break; b -= c; x++; }
      out[i] = x; x++;
    }
    return out;
  }

  // ---------- Formatting ----------
  function fmtMoney(x, opts) {
    opts = opts || {};
    const neg = x < 0;
    const a = Math.abs(x);
    const cents = Math.abs(a - Math.round(a)) > 1e-9;
    let s = a.toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: 2 });
    s = '$' + s;
    if (opts.sign) return (neg ? '−' : '+') + s;
    return (neg ? '−' : '') + s;
  }
  function fmtPct(p, d) {
    if (d === undefined) d = 2;
    if (!isFinite(p)) return '—';
    return (p * 100).toFixed(d) + '%';
  }
  function fmtSignedPct(p, d) {
    if (d === undefined) d = 2;
    const s = (p * 100).toFixed(d) + '%';
    return p > 0 ? '+' + s : s.replace('-', '−');
  }
  function fmtOneIn(p) {
    if (!(p > 0)) return 'never';
    if (p >= 1) return 'certain';
    const x = 1 / p;
    if (x < 10) return '1 in ' + x.toFixed(2);
    if (x < 1000) return '1 in ' + x.toFixed(1);
    return '1 in ' + Math.round(x).toLocaleString();
  }
  function fmtNum(x, d) {
    if (d === undefined) d = 4;
    return Number(x).toLocaleString('en-US', { maximumFractionDigits: d });
  }
  function fmtEV(ev, d) {
    if (d === undefined) d = 3;
    const s = Math.abs(ev).toFixed(d);
    return (ev > 0.0000005 ? '+' : ev < -0.0000005 ? '−' : '') + s;
  }
  function fmtBig(n) {
    if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (n >= 1e4) return (n / 1e3).toFixed(1) + 'k';
    return Math.round(n).toLocaleString();
  }
  function round2(x) { return Math.round(x * 100 + (x >= 0 ? 1e-9 : -1e-9)) / 100; }
  function clamp(x, a, b) { return x < a ? a : x > b ? b : x; }

  function gcd(a, b) { a = Math.abs(a); b = Math.abs(b); while (b) { const t = b; b = a % b; a = t; } return a; }
  function frac(n, d) {
    if (!Number.isInteger(n) || !Number.isInteger(d)) return n + '/' + d;
    const g = gcd(n, d) || 1;
    return (n / g) + '/' + (d / g);
  }
  function hashStr(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }

  // ---------- DOM ----------
  function h(tag, attrs) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k in attrs) {
        const v = attrs[k];
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
        else if (k === 'html') el.innerHTML = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
        else if (k === 'dataset') Object.assign(el.dataset, v);
        else if (k === 'value' && (tag === 'input' || tag === 'select' || tag === 'textarea')) { el.value = v; el.setAttribute('value', v); }
        else el.setAttribute(k, v === true ? '' : v);
      }
    }
    for (let i = 2; i < arguments.length; i++) append(el, arguments[i]);
    return el;
  }
  function append(el, c) {
    if (c === undefined || c === null || c === false) return;
    if (Array.isArray(c)) { c.forEach(x => append(el, x)); return; }
    if (c instanceof Node) el.appendChild(c);
    else el.appendChild(document.createTextNode(String(c)));
  }
  function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
  function escapeHtml(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

  // Animation/pacing delays are multiplied by timeScale (autopilot speeds them up; 0 = as fast as possible)
  const sleep = ms => new Promise(r => setTimeout(r, Math.max(0, (ms || 0) * GS.util.timeScale)));
  // Resolve when pred() becomes true (polls on the scaled clock); false on timeout (real ms)
  async function until(pred, timeoutMs) {
    const t0 = performance.now();
    while (!pred()) {
      if (timeoutMs && performance.now() - t0 > timeoutMs) return false;
      await new Promise(r => setTimeout(r, GS.util.timeScale ? 25 : 0));
    }
    return true;
  }

  // ---------- Pay tables derived from the odds ----------
  // "Return-share" scaling: keep each outcome's share of the total return from a reference table, then solve
  // pay_i = share_i · (1 − edge) / p_i − 1 for the new probabilities, round to casino-style values and
  // fine-tune the most common winning outcome so the edge lands as close as possible to the target.
  function roundPay(x) {
    if (!(x > 0)) return 0;
    if (x >= 200) return Math.round(x / 10) * 10;
    if (x >= 50) return Math.round(x / 5) * 5;
    if (x >= 10) return Math.round(x);
    if (x >= 2) return Math.round(x * 2) / 2;
    return Math.round(x * 20) / 20;
  }
  function payStep(x) { return x >= 200 ? 10 : x >= 50 ? 5 : x >= 10 ? 1 : x >= 2 ? 0.5 : 0.05; }
  const roundPayDefault = roundPay, payStepDefault = payStep;
  // o.round / o.step optionally replace the casino-style rounding (e.g. whole-number pays for video poker)
  function scalePays(o) {
    const keys = o.keys, ref = o.refPays, pr = o.refP, pn = o.newP;
    const roundPay = o.round || roundPayDefault, payStep = o.step || payStepDefault;
    const evOf = pays => keys.reduce((a, k) => a + (pn[k] || 0) * (pays[k] + 1), 0) - 1;
    let R = 0; keys.forEach(k => { R += (pr[k] || 0) * (ref[k] + 1); });
    const target = o.targetEdge !== undefined ? o.targetEdge : 1 - R;
    const out = {};
    keys.forEach(k => {
      const share = R > 0 ? (pr[k] || 0) * (ref[k] + 1) / R : 0;
      out[k] = (pn[k] || 0) > 0 && share > 0 ? roundPay(share * (1 - target) / pn[k] - 1) : ref[k];
    });
    // greedy fine-tuning: step whichever outcome's pay brings the edge closest to the target (one casino step at a time)
    const live = keys.filter(k => (pn[k] || 0) > 0);
    for (let it = 0; it < 400 && live.length; it++) {
      const cur = Math.abs(evOf(out) + target);
      let bestK = null, bestV = 0, bestE = cur - 1e-12;
      live.forEach(k => {
        const st = payStep(out[k] || 0.05);
        [round2(out[k] + st), Math.max(0, round2(out[k] - st))].forEach(v => {
          const e = Math.abs(evOf(Object.assign({}, out, { [k]: v })) + target);
          if (e < bestE) { bestE = e; bestK = k; bestV = v; }
        });
      });
      if (bestK === null) break;
      out[bestK] = bestV;
    }
    return { pays: out, ev: evOf(out), target };
  }

  // Macrotask scheduling that is not clamped to 4 ms like nested setTimeout(0).
  const tickQ = [];
  let mch = null;
  try { mch = new MessageChannel(); mch.port1.onmessage = () => { const f = tickQ.shift(); if (f) f(); }; } catch (e) { mch = null; }
  function nextTick(fn) { if (mch) { tickQ.push(fn); mch.port2.postMessage(0); } else setTimeout(fn, 0); }

  // Run a long computation in chunks so the UI stays responsive.
  function runChunked(total, chunk, work, onProgress, token) {
    return new Promise((resolve) => {
      let i = 0;
      function step() {
        if (token && token.cancelled) { resolve(false); return; }
        const t0 = performance.now();
        while (i < total && performance.now() - t0 < 24) {
          const end = Math.min(total, i + chunk);
          work(i, end);
          i = end;
        }
        if (onProgress) onProgress(i / total);
        if (i < total) setTimeout(step, 0);
        else resolve(true);
      }
      step();
    });
  }

  // Drive a generator in time slices (each gen.next() must be short, i.e. the generator yields often).
  // opts: { token: {cancelled, paused}, slice (ms), onTick(done), onError(e) } -> Promise<boolean finished>
  function runGen(gen, opts) {
    opts = opts || {};
    const slice = opts.slice || 20;
    return new Promise(resolve => {
      function step() {
        const tk = opts.token;
        if (tk && tk.cancelled) { resolve(false); return; }
        if (tk && tk.paused) { tk.resume = () => { tk.resume = null; nextTick(step); }; return; }
        const end = performance.now() + slice;
        let r, k = 0;
        const maxSteps = opts.maxSteps || 120;   // safety cap in case the clock does not advance (e.g. headless virtual time)
        try { do { r = gen.next(); } while (!r.done && performance.now() < end && ++k < maxSteps); }
        catch (e) { if (opts.onError) opts.onError(e); else console.error(e); resolve(false); return; }
        if (opts.onTick) { try { opts.onTick(r.done); } catch (e) { console.error(e); } }
        if (r.done) resolve(true);
        else setTimeout(step, opts.breathe || 0);   // yields to rendering and input between slices
      }
      step();
    });
  }

  function debounce(fn, ms) {
    let t;
    return function () { clearTimeout(t); const a = arguments; t = setTimeout(() => fn.apply(this, a), ms); };
  }
  function throttle(fn, ms) {
    let last = 0;
    return function () { const now = performance.now(); if (now - last >= ms) { last = now; fn.apply(this, arguments); } };
  }

  function store(key, val) { try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { } }
  function load(key, dflt) { try { const v = JSON.parse(localStorage.getItem(key)); return v === null || v === undefined ? dflt : v; } catch (e) { return dflt; } }

  function se(p, n) { return Math.sqrt(Math.max(p * (1 - p), 0) / Math.max(n, 1)); }

  // Chi-square survival function (upper tail) using the regularized gamma function
  function chiSquareP(x, k) {
    if (x <= 0) return 1;
    return 1 - lowerGammaReg(k / 2, x / 2);
  }
  function lowerGammaReg(s, x) {
    if (x < s + 1) {
      let sum = 1 / s, term = 1 / s;
      for (let n = 1; n < 500; n++) {
        term *= x / (s + n); sum += term;
        if (Math.abs(term) < Math.abs(sum) * 1e-12) break;
      }
      return sum * Math.exp(-x + s * Math.log(x) - lnGamma(s));
    } else {
      let b = x + 1 - s, c = 1 / 1e-300, d = 1 / b, hh = d;
      for (let i = 1; i < 500; i++) {
        const an = -i * (i - s);
        b += 2;
        d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
        c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
        d = 1 / d;
        const del = d * c; hh *= del;
        if (Math.abs(del - 1) < 1e-12) break;
      }
      return 1 - Math.exp(-x + s * Math.log(x) - lnGamma(s)) * hh;
    }
  }
  function lnGamma(z) {
    const g = 7;
    const c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313,
      -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
    if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lnGamma(1 - z);
    z -= 1;
    let x = c[0];
    for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
    const t = z + g + 0.5;
    return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
  }

  GS.util = {
    cryptoRand, fastRand, randInt, weightedIndex, shuffle, nCr, binom, unrankComb, fmtMoney, fmtPct, fmtSignedPct, fmtOneIn, fmtNum, fmtEV, fmtBig,
    round2, clamp, frac, gcd, hashStr, h, clear, append, escapeHtml, sleep, until, nextTick, runChunked, runGen, debounce, throttle, store, load, se, chiSquareP,
    scalePays, roundPay, timeScale: 1
  };
})();
