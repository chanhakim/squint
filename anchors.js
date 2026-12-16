window.SquintAnchors = window.SquintAnchors || (() => {
  const INK = '#2a2622';
  const REST_MIX = 0.24;
  const HOT_MIX = 0.55;
  const MARGIN = 12;
  const GAP = 8;
  const BASE_SPEED = .9;
  let animationSpeed = 1;
  let motionReduced = false;
  let centeredModal = false;
  const motionClock = duration => {
    const scale = 1 / (BASE_SPEED * animationSpeed);
    return { at: performance.now(), duration: duration * scale, scale };
  };
  const GLIDE_MIN_MS = 100;
  const GLIDE_PER_PX_MS = 0.06;
  const GLIDE_MAX_PX = 700;
  const clamp = t => Math.max(0, Math.min(1, t));
  const smooth = t => { t = clamp(t); return t * t * t * (10 + t * (-15 + 6 * t)); };
  const mix = (a, b, t) => a + (b - a) * t;
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
  const reduceMotion = () => motionReduced || motionPreference.matches;

  const items = new Map(); // id -> { id, color, range, isPage, emoji, mode, cb, chip, tt, st, copyBtn, cardEl, ro, rank, w, h, loc, acArmed, acFired, state }
  let openId = null;
  let hoverId = null;
  let host = null;
  let chipsEl = null;
  let sheet = null;
  let styleEl = null;
  let listening = false;
  let frame = 0;
  let lastScrollAt = -Infinity;
  let scrollJourney = null;

  // Same swatch shape as the panel header's mode label (.mark in content.js). Rest is a light wash;
  // .hot (hover, or the open card) is the fuller, saturated color — no separate popover to reveal.
  const OVERLAY_CSS = `
    .chip {
      all: unset; position: fixed; left: 0; top: 0; z-index: 0; display: block;
      font: 12.5px/1 system-ui, -apple-system, sans-serif; color: ${INK}; pointer-events: auto;
    }
    .chip[hidden] { display: none; }
    .chip.tossing { z-index: 3; }
    .chip.tossing .face { cursor: grabbing; }
    .card { position: relative; display: flex; align-items: center; }
    .face {
      all: unset; box-sizing: border-box; position: relative; z-index: 0;
      display: flex; align-items: center; gap: 6px;
      height: 30px; max-width: 260px; padding: 2px 10px;
      cursor: pointer; user-select: none;
      touch-action: none; /* a touch drag grabs the chip instead of scrolling */
    }
    .face::before {
      content: ''; position: absolute; inset: 0; z-index: -1; box-sizing: border-box; pointer-events: none;
      border-radius: .5em 1em .4em .9em / .9em .4em 1em .5em;
      transform: skewX(-9deg) rotate(-.7deg);
      background: var(--rest-color); border: 1px solid var(--e);
      transition: background-color .12s ease;
    }
    .chip.hot .face::before, .face:focus-visible::before { background: var(--hot-color); }
    .face:focus-visible { outline: 2px solid ${INK}; outline-offset: 2px; border-radius: 6px; }
    .mi { font-size: 14px; flex: none; }
    .pg { flex: none; display: inline-flex; }
    .md { flex: none; font-weight: 700; letter-spacing: .02em; white-space: nowrap; }
    .tt { min-width: 64px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: #5b5246; }
    .tt:not(:empty)::before { content: '· '; }
    .tt.ph { font-style: italic; }
    .st { flex: none; display: none; width: 6px; height: 6px; border-radius: 50%; margin-left: 1px; }
    .st.running { display: block; background: var(--e); animation: pulse 1.1s ease-in-out infinite; }
    .st.error { display: block; background: #e0607a; }
    @keyframes pulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
    /* Finished while folded away: a notification badge on the chip's corner.
       Ink with a paper ring rather than red — the red dot inside means error. */
    .badge {
      position: absolute; top: -4px; right: -4px; z-index: 2;
      width: 10px; height: 10px; border-radius: 50%; box-sizing: border-box;
      background: ${INK}; box-shadow: 0 0 0 2px #fffdf6;
      display: none; pointer-events: none;
    }
    .chip.unread .badge { display: block; animation: badgein .24s cubic-bezier(.2,.8,.2,1.4); }
    @keyframes badgein { from { transform: scale(0); } to { transform: scale(1); } }
    @media (prefers-reduced-motion: reduce) { .chip.unread .badge { animation: none; } }
    .reduced .chip.unread .badge { animation: none; }
    .btns {
      position: absolute; right: 5px; top: 4px; bottom: 4px;
      display: flex; align-items: center; gap: 1px; padding-left: 3px;
      background: var(--hot-color); border-radius: 3px;
      visibility: hidden; pointer-events: none;
    }
    .chip:hover .btns, .chip:focus-within .btns {
      visibility: visible; pointer-events: auto;
    }
    .ic {
      all: unset; cursor: pointer; width: 20px; height: 20px; box-sizing: border-box;
      display: flex; align-items: center; justify-content: center; border-radius: 5px;
      font-size: 11.5px; line-height: 1; color: #6b6357;
    }
    .ic:hover, .ic:focus-visible { background: rgba(62,46,20,.1); color: ${INK}; }
    .ic[disabled] { opacity: .35; cursor: default; pointer-events: none; }`;
  const PAGE_ICON = '<svg viewBox="0 0 16 16" width="13" height="13" role="img" aria-label="Whole page"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5 M5.5 13h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"/></svg>';

  const channels = (hex) => {
    const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
    const n = parseInt(m ? m[1] : 'ffe86b', 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  // Mix pigment with white into an opaque RGB color; never fade the page through a chip.
  const tint = (hex, amount) => `rgb(${channels(hex).map((v) => Math.round(v * amount + 255 * (1 - amount))).join(',')})`;
  const shade = (hex) => {
    const [r, g, b] = channels(hex);
    return `rgb(${Math.round(r * 0.62)},${Math.round(g * 0.55)},${Math.round(b * 0.35)})`;
  };

  const live = (it) => !!it.range && !it.range.collapsed && it.range.commonAncestorContainer.isConnected;

  // The area the page actually shows, in viewport coordinates. innerWidth and
  // innerHeight include classic (non-overlay) scrollbars, so anything aligned
  // to them — the right-hand chip rail above all — sat underneath the page's
  // scrollbar on Windows, Linux, and macOS set to always show scroll bars.
  // The overlay host is `position: fixed; inset: 0`, and a fixed box's
  // containing block excludes scrollbars on whichever side they are (an RTL
  // page can put the vertical one on the left), so its rect is exactly the
  // usable area — no guessing at scrollbar widths.
  function visibleArea() {
    const r = host?.isConnected ? host.getBoundingClientRect() : null;
    if (r && r.width > 0 && r.height > 0) return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    return { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
  }

  function ensureOverlay() {
    if (!host) {
      host = document.createElement('div');
      // One below the panel stack (2147483647) so the open card always sits above chips.
      host.style.cssText = 'all:initial; position:fixed; inset:0; z-index:2147483646; pointer-events:none;';
      const root = host.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>${OVERLAY_CSS}</style><div class="chips"></div>`;
      chipsEl = root.querySelector('.chips');
      chipsEl.classList.toggle('reduced', motionReduced);
    }
    if (!host.isConnected) (document.body || document.documentElement).appendChild(host);
  }

  // --- Toss (easter egg) ------------------------------------------------
  // Grab a chip and throw it: it stays right side up, leaning into sideways
  // motion like something held by where it was grabbed, flies, bounces off
  // the edges of the visible page, slides to a stop, and only then springs
  // back to its own slot. A card thrown by its header slides, bounces, and
  // swings on the spot until it comes to rest, then stays there. Stepped
  // inside render(), so the item's layout slot keeps being solved and nothing
  // else shifts. Never in the centred overlay, never under reduced motion.
  const TOSS = {
    threshold: 6,         // px of movement before a press on a chip becomes a grab
    sampleMs: 70,         // release velocity is taken from the last ~70ms of motion
    throwSpeed: 150,      // px/s: slower than this is a drop, not a throw
    throwBoost: 1.3,      // throws carry a little more than the hand gave them
    maxSpeed: 6000,       // px/s
    restitution: 0.72,    // share of speed kept off a wall
    wallSpin: 0.05,       // deg/s of wobble per px/s of glancing speed at a wall
    chipFriction: 1.0,    // 1/s — a chip skates...
    chipSlide: 900,       // ...and px/s² of sliding friction, so it actually stops
    cardFriction: 2.6,    // a card is heavier
    restMs: 220,          // a chip lies where it stopped this long before heading home
    lean: 0.013,          // deg of lean per px/s of sideways speed
    maxLean: 24,          // and never further: it never turns over
    swingK: 140,          // angle spring stiffness...
    swingC: 8,            // ...and damping: underdamped, so it swings
    homeK: 90,            // a chip's spring back to its slot...
    homeC: 13             // ...with a little overshoot
  };

  function tossEl(it) { return it.toss?.kind === 'card' ? it.cardEl : it.chip; }

  // grab: the pointer's offset from the item's top-left, which it leans from.
  function startToss(it, kind, grab) {
    const shown = it.state.shown || { x: it.layout?.x || 0, y: it.layout?.y || 0 };
    it.state.move = null;
    it.toss = { kind, phase: 'held', x: shown.x, y: shown.y, vx: 0, vy: 0, a: 0, av: 0, grab, samples: [], last: performance.now() };
    tossEl(it).classList.add('tossing');
    refresh();
  }

  // (x, y): where the item's top-left now is.
  function holdAt(it, x, y) {
    const T = it.toss;
    if (T?.phase !== 'held') return; // once let go, the pointer no longer steers it
    const now = performance.now();
    T.x = x;
    T.y = y;
    T.samples.push({ x, y, t: now });
    while (T.samples.length > 2 && now - T.samples[0].t > 200) T.samples.shift();
    refresh();
  }

  // Velocity over the last sampleMs; a pointer held still has none.
  function sampleVelocity(T, now) {
    const recent = T.samples.filter((p) => now - p.t <= TOSS.sampleMs);
    if (recent.length < 2) return { vx: 0, vy: 0 };
    const a = recent[0], b = recent[recent.length - 1];
    const dt = (b.t - a.t) / 1000;
    return dt > 0 ? { vx: (b.x - a.x) / dt, vy: (b.y - a.y) / dt } : { vx: 0, vy: 0 };
  }

  function releaseToss(it) {
    const T = it.toss;
    if (T?.phase !== 'held') return;
    const now = performance.now();
    const pv = sampleVelocity(T, now);
    let vx = pv.vx * TOSS.throwBoost;
    let vy = pv.vy * TOSS.throwBoost;
    const speed = Math.hypot(vx, vy);
    if (speed > TOSS.maxSpeed) { vx *= TOSS.maxSpeed / speed; vy *= TOSS.maxSpeed / speed; }
    Object.assign(T, { vx, vy, releasedAt: now, restAt: now });
    // A drop is a throw that has already stopped: a chip lies there a moment too.
    T.phase = speed >= TOSS.throwSpeed ? 'flying' : T.kind === 'chip' ? 'resting' : 'settling';
    refresh();
  }

  // Stop at once, wherever it is: a chip goes back to normal placement, a card
  // keeps the spot it reached.
  function endToss(it) {
    const T = it?.toss;
    if (!T) return;
    const el = tossEl(it);
    el.classList.remove('tossing');
    el.style.rotate = '';
    el.style.transformOrigin = '';
    if (T.kind === 'card') it.manualPosition = { x: T.x, y: T.y };
    it.state.shown = { x: T.x, y: T.y };
    it.state.move = null;
    it.toss = null;
  }

  // One frame. home is the chip's live slot; view the visible area.
  function stepToss(it, home, now, view) {
    const T = it.toss;
    const el = tossEl(it);
    const dt = Math.min(0.04, Math.max(0, (now - T.last) / 1000));
    T.last = now;
    const w = el.offsetWidth, h = el.offsetHeight; // unrotated size
    let lean = 0;
    if (T.phase === 'held') {
      lean = sampleVelocity(T, now).vx;
    } else if (T.phase === 'flying') {
      const f = Math.exp(-(T.kind === 'chip' ? TOSS.chipFriction : TOSS.cardFriction) * dt);
      T.vx *= f;
      T.vy *= f;
      let speed = Math.hypot(T.vx, T.vy);
      if (T.kind === 'chip' && speed > 0) {
        // Drag alone only ever slows it; sliding friction brings it to rest.
        const k = Math.max(0, speed - TOSS.chipSlide * dt) / speed;
        T.vx *= k;
        T.vy *= k;
        speed *= k;
      }
      T.x += T.vx * dt;
      T.y += T.vy * dt;
      const L = view.left + 2, R = Math.max(L, view.right - w - 2);
      const top = view.top + 2, B = Math.max(top, view.bottom - h - 2);
      // Off a wall: reverse, lose some speed, and wobble from the speed along it.
      if (T.x < L) { T.x = L; T.vx = Math.abs(T.vx) * TOSS.restitution; T.av += T.vy * TOSS.wallSpin; }
      else if (T.x > R) { T.x = R; T.vx = -Math.abs(T.vx) * TOSS.restitution; T.av -= T.vy * TOSS.wallSpin; }
      if (T.y < top) { T.y = top; T.vy = Math.abs(T.vy) * TOSS.restitution; T.av -= T.vx * TOSS.wallSpin; }
      else if (T.y > B) { T.y = B; T.vy = -Math.abs(T.vy) * TOSS.restitution; T.av += T.vx * TOSS.wallSpin; }
      lean = T.vx;
      if (T.kind === 'chip' && speed < 12) { T.vx = 0; T.vy = 0; T.phase = 'resting'; T.restAt = now; }
      if (T.kind === 'card' && speed < 25) { T.vx = 0; T.vy = 0; T.phase = 'settling'; }
    } else if (T.phase === 'resting') {
      // Where it stopped, swinging upright; then home.
      if (now - T.restAt >= TOSS.restMs) T.phase = 'returning';
    } else if (T.phase === 'returning') {
      T.vx += (TOSS.homeK * (home.x - T.x) - TOSS.homeC * T.vx) * dt;
      T.vy += (TOSS.homeK * (home.y - T.y) - TOSS.homeC * T.vy) * dt;
      T.x += T.vx * dt;
      T.y += T.vy * dt;
    }
    // Lean into sideways motion, then swing back through upright — never
    // past maxLean, so it stays right side up however hard it hits a wall.
    // (Not clamp(): that one pins to 0..1, and would erase every leftward lean.)
    const target = Math.max(-TOSS.maxLean, Math.min(TOSS.maxLean, lean * TOSS.lean));
    T.av += (TOSS.swingK * (target - T.a) - TOSS.swingC * T.av) * dt;
    T.a += T.av * dt;
    if (Math.abs(T.a) > TOSS.maxLean) {
      T.a = Math.sign(T.a) * TOSS.maxLean;
      if (T.av * T.a > 0) T.av = 0;
    }

    el.style.transformOrigin = `${T.grab.x}px ${T.grab.y}px`;
    el.style.translate = `${T.x}px ${T.y}px`;
    el.style.rotate = `${T.a.toFixed(2)}deg`;
    it.state.shown = { x: T.x, y: T.y };

    const still = Math.abs(T.a) < 0.3 && Math.abs(T.av) < 3;
    if (T.phase === 'returning' && still && Math.hypot(home.x - T.x, home.y - T.y) < 0.6 && Math.hypot(T.vx, T.vy) < 8) {
      T.x = home.x;
      T.y = home.y;
      endToss(it);
      el.style.translate = `${home.x}px ${home.y}px`;
    } else if (T.phase === 'settling' && still) {
      endToss(it);
    }
  }

  function markUnread(it, on) {
    it.unread = !!on;
    it.chip.classList.toggle('unread', it.unread);
    it.face.title = it.unread ? 'Finished — expand' : 'Expand';
    it.face.setAttribute('aria-label', `${it.mode || 'Squint'}${it.unread ? ', finished' : ''}`);
  }

  function makeChip(it) {
    ensureOverlay();
    const el = (tag, cls, text) => {
      const e = document.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    };
    const noSteal = (e) => e.preventDefault(); // keep the page's text selection/focus untouched by chip clicks

    const chip = el('div', 'chip');
    chip.hidden = true;
    chip.style.setProperty('--rest-color', tint(it.color, REST_MIX));
    chip.style.setProperty('--hot-color', tint(it.color, HOT_MIX));
    chip.style.setProperty('--e', shade(it.color));

    const card = el('div', 'card');
    card.appendChild(el('span', 'badge'));
    const face = el('button', 'face');
    face.type = 'button';
    face.title = 'Expand';
    face.addEventListener('mousedown', noSteal);
    face.addEventListener('click', (e) => {
      e.preventDefault();
      if (it.suppressClick) { it.suppressClick = false; return; } // that was a throw
      it.cb.onExpand?.();
    });
    let press = null;
    face.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !e.isPrimary || centeredModal || reduceMotion() || it.motion || it.toss) return;
      const at = it.state.shown || { x: 0, y: 0 };
      press = { id: e.pointerId, x: e.clientX, y: e.clientY, gx: e.clientX - at.x, gy: e.clientY - at.y, grabbed: false };
      // Until the throw starts nothing is captured, so a quick flick can leave
      // the chip and let go elsewhere. Listen on the window so every release
      // ends the press — a missed one left the chip following a bare cursor.
      addEventListener('pointerup', letGo, true);
      addEventListener('pointercancel', letGo, true);
      addEventListener('blur', letGo);
    });
    face.addEventListener('pointermove', (e) => {
      if (!press || e.pointerId !== press.id) return;
      if (!(e.buttons & 1)) { letGo(e); return; } // released where we could not see it
      if (!press.grabbed) {
        if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < TOSS.threshold) return;
        press.grabbed = true;
        try { face.setPointerCapture(e.pointerId); } catch { /* pointer already gone; the throw still works */ }
        startToss(it, 'chip', { x: press.gx, y: press.gy });
      }
      holdAt(it, e.clientX - press.gx, e.clientY - press.gy);
    });
    const letGo = (e) => {
      if (!press || (e.pointerId !== undefined && e.pointerId !== press.id)) return;
      const grabbed = press.grabbed;
      press = null;
      removeEventListener('pointerup', letGo, true);
      removeEventListener('pointercancel', letGo, true);
      removeEventListener('blur', letGo);
      if (!grabbed) return;
      it.suppressClick = true;
      releaseToss(it);
    };
    face.addEventListener('lostpointercapture', letGo);
    if (it.isPage) {
      const pg = el('span', 'pg');
      pg.title = 'Whole page';
      pg.innerHTML = PAGE_ICON;
      face.appendChild(pg);
    }
    it.st = el('span', 'st');
    it.tt = el('span', 'tt');
    face.append(el('span', 'mi', it.emoji || ''), el('span', 'md', it.mode || ''), it.tt, it.st);
    it.face = face;

    const icon = (cls, glyph, title, fn) => {
      const b = el('button', `ic ${cls}`, glyph);
      if (cls === 'del') b.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v4.5M9.5 6.5v4.5"/></svg>';
      b.type = 'button';
      b.title = title;
      b.setAttribute('aria-label', title);
      b.addEventListener('mousedown', noSteal);
      b.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        fn(b);
      });
      return b;
    };
    const btns = el('div', 'btns');
    it.copyBtn = icon('cpy', '⧉', 'Copy result', () => it.cb.onCopy?.());
    it.copyBtn.disabled = true;
    btns.append(
      icon('exp', '⤢', 'Expand to large view', () => it.cb.onExpandView?.()),
      it.copyBtn,
      icon('del', '', 'Delete squint', () => it.cb.onDelete?.())
    );
    card.append(face, btns);
    chip.appendChild(card);

    const hover = (on) => {
      if (on) hoverId = it.id;
      else if (hoverId === it.id) hoverId = null;
      syncHot();
    };
    chip.addEventListener('mouseenter', () => hover(true));
    chip.addEventListener('mouseleave', () => hover(false));
    chip.addEventListener('focusin', () => hover(true));
    chip.addEventListener('focusout', () => hover(false));
    chipsEl.appendChild(chip);
    return chip;
  }

  // Rare event (hover/open change), not per-frame: toggle the chip's saturated look and regenerate
  // the highlight stylesheet with the right color for every item's current hot/rest state.
  function syncHot() {
    for (const it of items.values()) it.chip.classList.toggle('hot', it.id === hoverId || it.id === openId);
    if (!('highlights' in CSS)) return;
    const css = [...items.values()]
      .filter((it) => it.range)
      .map((it) => `::highlight(squint-${it.id}) { background-color: ${tint(it.color, it.id === hoverId || it.id === openId ? HOT_MIX : REST_MIX)}; }`)
      .join('\n');
    try {
      if (!sheet) {
        sheet = new CSSStyleSheet();
        document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
      }
      sheet.replaceSync(css);
    } catch {
      // adoptedStyleSheets unavailable in this world — fall back to a <style> tag
      // (a strict page CSP may drop it, which just loses the tint).
      if (!styleEl) {
        styleEl = document.createElement('style');
        (document.head || document.documentElement).appendChild(styleEl);
      }
      styleEl.textContent = css;
    }
  }

  // Where a squint's passage is: 'near' (on screen, with its vertical midpoint) | 'above' | 'below' | 'none'.
  function locate(it, scrollDelta = 0, vh = window.innerHeight) {
    if (it.isPage || !live(it)) return { kind: 'none' };
    let top = Infinity;
    let bottom = -Infinity;
    let left = Infinity;
    let right = -Infinity;
    for (const r of it.range.getClientRects()) {
      if (r.width < 1 || r.height < 1) continue;
      top = Math.min(top, r.top - scrollDelta);
      bottom = Math.max(bottom, r.bottom - scrollDelta);
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
    }
    if (top === Infinity) return { kind: 'none' };
    if (bottom < 0) return { kind: 'above', top, bottom, left, right };
    if (top > vh) return { kind: 'below', top, bottom, left, right };
    return { kind: 'near', top, bottom, left, right, mid: (Math.max(top, 0) + Math.min(bottom, vh)) / 2 };
  }

  function autoCollapse(it) {
    it.acFired = true;
    // Defer the state change until this layout pass ends; recursive layout used to
    // overwrite the collapse destination with stale card coordinates.
    queueMicrotask(() => {
      if (!centeredModal && items.get(it.id) === it && openId === it.id && !it.motion) it.cb.onAutoCollapse?.();
    });
  }

  function render() {
    frame = 0;
    if (!host && !items.size) return false;
    ensureOverlay();
    const now = performance.now();
    let animating = false;
    let scrolled = false;
    const reduced = reduceMotion();
    if (reduced) {
      scrollJourney = null;
      for (const it of items.values()) it.motion?.finish();
    }
    let remainingScroll = 0;
    if (scrollJourney) {
      const j = scrollJourney;
      const t = (now - j.clock.at) / j.clock.duration;
      const top = mix(j.from, j.top, smooth(t / .78));
      (j.scroller || window).scrollTo({ top, behavior: 'instant' });
      remainingScroll = j.top - (j.scroller ? j.scroller.scrollTop : window.scrollY);
      if (t >= 1) scrollJourney = null;
      else animating = true;
    }

    // Cards prioritize clear space around the passage; they may overlap the chip rail.
    // Update visibility together before measuring; avoid alternating DOM writes
    // and geometry reads for every chip in an animated stack.
    const all = [...items.values()];
    for (const it of all) {
      it.chip.hidden = it.id === openId;
      const el = it.id === openId ? it.cardEl : it.chip;
      if (el) el.style.visibility = it.motion ? 'hidden' : '';
      if (reduced) it.cardEl?.classList.remove('in');
    }
    // Read with the chip geometry, after the visibility writes above, so the
    // frame keeps one layout pass. vw/vh are the visible right and bottom
    // edges; L is the left bound, which moves off 0 when a scrollbar is there.
    const view = visibleArea();
    const vw = view.right;
    const vh = view.bottom;
    const L = view.left + MARGIN;
    const slots = [];
    let floating = null;
    const clampY = (y, h) => Math.max(MARGIN, Math.min(y, vh - MARGIN - h));

    for (const it of all) {
      const isOpen = it.id === openId;
      const el = isOpen ? it.cardEl : it.chip;
      if (!el) continue;
      if (it.toss) {
        // A tilted box's bounding rect is bigger than the item; its slot
        // must not grow while it swings.
        it.w = el.offsetWidth;
        it.h = el.offsetHeight;
      } else {
        const bounds = el.getBoundingClientRect();
        it.w = bounds.width;
        it.h = bounds.height;
      }
      if (reduced) {
        slots.push({ it, x: vw - MARGIN - it.w, desired: MARGIN, y: MARGIN, sig: 'ordered' });
        continue;
      }
      if (isOpen && it.manualPosition) {
        it.manualPosition.x = Math.max(L, Math.min(it.manualPosition.x, vw - MARGIN - it.w));
        it.manualPosition.y = clampY(it.manualPosition.y, it.h);
        it.state.move = null;
        // A moved card is pinned to the screen, so scrolling never carries it
        // across an edge. It closes instead when the reader scrolls its passage
        // fully out of view — then it points at nothing they can see.
        if (!it.isPage && !centeredModal) {
          const loc = locate(it, 0, vh);
          if (loc.kind === 'near') it.acArmed = true;
          else if ((loc.kind === 'above' || loc.kind === 'below') && it.acArmed && !it.acFired
            && !it.toss && !it.dragging && !it.motion && !scrollJourney && now - lastScrollAt < 160) autoCollapse(it);
        }
        floating = { it, ...it.manualPosition, sig: 'manual' };
        continue;
      }
      // Closing cards and their neighbors must target the stack AFTER the reveal
      // scroll, rather than morph to the nearest current slot and travel again.
      if (isOpen && it.isPage) {
        slots.push({ it, x: vw - MARGIN - it.w, desired: MARGIN, y: MARGIN, sig: 'in-place' });
        continue;
      }
      const projects = scrollJourney && (!scrollJourney.scroller
        || scrollJourney.scroller.contains(it.range?.startContainer));
      let loc = locate(it, projects ? remainingScroll : 0, vh);
      // Read actual geometry: scroll events can arrive a frame after layout moves.
      if (it.location && Number.isFinite(loc.top)
        && (loc.top !== it.location.top || loc.left !== it.location.left)) scrolled = true;
      it.location = loc;

      // During user scrolling, follow the passage directly until the card itself
      // crosses the viewport. Chip overlap never participates in this decision.
      if (isOpen && !centeredModal && !it.isPage && !scrollJourney && !it.motion) {
        const sample = it.passageSample;
        let edge = null, following = null;
        if (sample && Number.isFinite(loc.top) && it.state.shown && now - lastScrollAt < 160) {
          const dy = loc.top - sample.top, dx = loc.left - sample.left;
          const p = it.state.shown;
          following = { x: p.x + dx, y: p.y + dy };
          if (dy < 0 && following.y < 0) edge = 'above';
          else if (dy > 0 && following.y + it.h > vh) edge = 'below';
          else if (dx && (following.x < view.left || following.x + it.w > vw)) edge = dy < 0 ? 'above' : 'below';
        }
        if (Number.isFinite(loc.top)) it.passageSample = { top: loc.top, left: loc.left };
        if (loc.kind === 'near') it.acArmed = true;
        if (edge && it.acArmed && !it.acFired) autoCollapse(it);
        if (following || (it.acFired && it.state.shown)) {
          floating = { it, ...(it.acFired ? it.state.shown : following), sig: it.state.sig };
          continue;
        }
      }

      let desired = loc.kind === 'near' ? clampY(loc.mid - it.h / 2, it.h)
        : loc.kind === 'below' ? vh - MARGIN - it.h : MARGIN;
      let x = vw - MARGIN - it.w;
      let sig = loc.kind;
      if (isOpen) {
        const maxX = Math.max(L, vw - MARGIN - it.w);
        const clampX = (v) => Math.max(L, Math.min(v, maxX));
        x = maxX;
        if (loc.kind === 'near') {
          if (loc.right + GAP + it.w <= vw - MARGIN) {
            x = loc.right + GAP;
            sig += ':right';
          } else if (loc.bottom + GAP + it.h <= vh - MARGIN) {
            x = clampX(loc.right - it.w);
            desired = loc.bottom + GAP;
            sig += ':below';
          } else if (loc.top - GAP - it.h >= MARGIN) {
            x = clampX(loc.right - it.w);
            desired = loc.top - GAP - it.h;
            sig += ':above';
          } else if (loc.left - GAP - it.w >= L) {
            x = loc.left - GAP - it.w;
            sig += ':left';
          } else {
            // No clear slot fits: choose the candidate with the least passage overlap.
            const candidates = [
              { x: maxX, y: desired },
              { x: clampX(loc.right - it.w), y: MARGIN },
              { x: clampX(loc.right - it.w), y: vh - MARGIN - it.h },
              { x: L, y: desired }
            ];
            const area = (p) => Math.max(0, Math.min(p.x + it.w, loc.right) - Math.max(p.x, loc.left))
              * Math.max(0, Math.min(p.y + it.h, loc.bottom) - Math.max(p.y, loc.top));
            candidates.sort((a, b) => area(a) - area(b));
            ({ x, y: desired } = candidates[0]);
            sig += ':fallback';
          }
        }
        floating = { it, x, desired, y: desired, sig };
      } else {
        slots.push({ it, x, desired, y: desired, sig });
      }
    }

    slots.sort((a, b) => reduced ? a.it.rank - b.it.rank : a.desired - b.desired || a.it.rank - b.it.rank);

    // Pack in page order, then make room from the bottom. Clamping each item independently
    // would put every crowded bottom-edge chip in the very same position.
    for (let i = 1; i < slots.length; i++) {
      const slot = slots[i];
      const prev = slots[i - 1];
      const floor = prev.y + prev.it.h + GAP;
      if (slot.y < floor) {
        slot.y = floor;
        slot.sig += `:after:${prev.it.id}`;
      }
    }
    for (let i = slots.length - 1; !reduced && i >= 0; i--) {
      const slot = slots[i];
      const ceiling = i === slots.length - 1 ? vh - MARGIN - slot.it.h
        : slots[i + 1].y - GAP - slot.it.h;
      if (slot.y > ceiling) {
        slot.y = ceiling;
        slot.sig += `:before:${slots[i + 1]?.it.id ?? 'edge'}`;
      }
    }
    for (const { it, x, y, sig } of floating ? [...slots, floating] : slots) {
      // The signature describes a slot, never its pixel position: ordinary scrolling
      // must track text directly instead of restarting a glide on every scroll event.
      if (scrolled && it.layout) {
        const dx = x - it.layout.x, dy = y - it.layout.y;
        // Scroll translates the animation's origin and destination together;
        // interpolating from a stale screen origin otherwise creates counter-motion.
        const move = it.state.move;
        if (move) { move.from.x += dx; move.from.y += dy; }
        if (it.motion?.draw) { it.motion.scrollShift.x += dx; it.motion.scrollShift.y += dy; }
      }
      it.layout = { x, y, width: it.w, height: it.h, sig };
      if (it.toss) {
        stepToss(it, { x, y }, now, view);
        if (it.toss) animating = true;
        continue;
      }
      place(it, x, y, sig, now, reduced);
      if (it.motion?.draw) it.motion.draw(now);
      if (it.state.move || it.motion) animating = true;
    }
    return animating;
  }

  // Slot changes ease; normal scrolling follows the passage without lag.
  function place(it, x, y, sig, now, reduced = reduceMotion()) {
    const st = it.state;
    if (reduced || it.motion) st.move = null;
    if (!reduced && !it.motion && !st.move?.coordinated && st.shown && st.sig !== sig) {
      const distance = Math.hypot(st.shown.x - x, st.shown.y - y);
      if (distance > 1) st.move = {
        from: st.shown, clock: motionClock(GLIDE_MIN_MS + Math.min(distance, GLIDE_MAX_PX) * GLIDE_PER_PX_MS)
      };
    }
    const move = st.move;
    const to = { x, y }; // reflow and morph share the live, packed destination
    const t = move ? clamp((now - move.clock.at) / move.clock.duration) : 1;
    const u = smooth(t);
    st.shown = move ? { x: mix(move.from.x, to.x, u), y: mix(move.from.y, to.y, u) } : to;
    st.sig = sig;
    (it.id === openId ? it.cardEl : it.chip).style.translate = `${st.shown.x}px ${st.shown.y}px`;
    if (t === 1) st.move = null;
  }

  function tick() {
    frame = 0;
    const animating = render();
    if (animating) refresh();
  }

  // Active motion schedules its next frame; idle layout only runs on events.
  function refresh() {
    if (!frame) frame = requestAnimationFrame(tick);
  }

  function ensureListeners() {
    if (listening) return;
    listening = true;
    window.addEventListener('scroll', () => { lastScrollAt = performance.now(); refresh(); }, { capture: true, passive: true });
    motionPreference.addEventListener('change', () => refresh());
    window.addEventListener('resize', () => { for (const it of items.values()) it.motion?.finish(); refresh(); });
    // User input takes back control of scrolling immediately.
    for (const type of ['wheel', 'touchstart', 'keydown']) window.addEventListener(type, e => {
      if (type === 'keydown' && !['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', 'Escape'].includes(e.key)) return;
      scrollJourney = null;
    }, { passive: true });
  }

  function scrollParent(node) {
    let el = node.nodeType === 1 ? node : node.parentElement;
    for (; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const oy = getComputedStyle(el).overflowY;
      if ((oy === 'auto' || oy === 'scroll') && el.scrollHeight > el.clientHeight + 1) return el;
    }
    return null;
  }

  function snapshot(el, rect) {
    const layer = document.createElement('div');
    layer.style.cssText = 'position:absolute;left:50%;top:50%;translate:-50% -50%;pointer-events:none;';
    layer.style.width = `${rect.width}px`;
    layer.style.height = `${rect.height}px`;
    const root = layer.attachShadow({ mode: 'open' });
    for (const style of el.getRootNode().querySelectorAll('style')) root.appendChild(style.cloneNode(true));
    const clone = el.cloneNode(true);
    clone.hidden = false;
    clone.classList.remove('collapsed', 'in');
    clone.style.cssText += `;position:relative;left:0;top:0;translate:none;transform:none;scale:1;visibility:visible;opacity:1;animation:none;box-sizing:border-box;width:${rect.width}px;height:${rect.height}px;max-width:none;max-height:none;`;
    if (clone.querySelector('.btns')) clone.querySelector('.btns').style.visibility = getComputedStyle(el.querySelector('.btns')).visibility;
    root.appendChild(clone);
    return layer;
  }

  // One surface carries shape and color continuously from source to destination.
  // Only its bounds, radius, fill and inner content change; no visible object is swapped mid-flight.
  function morph(id, toOpen, change, timing) {
    const it = items.get(id);
    endToss(it);
    if (!it || reduceMotion() || centeredModal) { it?.motion?.finish(); change(); return Promise.resolve(); }
    const previous = it.motion;
    const source = previous?.surface || (toOpen ? it.chip : it.cardEl);
    const start = source.getBoundingClientRect();
    const sourceLayer = previous ? source : snapshot(source, start);
    const sourceColor = previous?.color || (toOpen ? tint(it.color, it.id === hoverId ? HOT_MIX : REST_MIX)
      : getComputedStyle(source).backgroundColor);
    previous?.finish();
    if (previous) Object.assign(sourceLayer.style, {
      position: 'absolute', left: '50%', top: '50%', translate: '-50% -50%',
      transform: 'none', width: `${start.width}px`, height: `${start.height}px`
    });
    const surface = document.createElement('div');
    surface.className = 'morph';
    surface.style.cssText = 'position:fixed;z-index:1;box-sizing:border-box;overflow:hidden;pointer-events:none;';
    let resolve;
    const done = new Promise(r => { resolve = r; });
    const motion = { surface, toOpen, scrollShift: { x: 0, y: 0 }, finished: false, finish: () => {
      if (motion.finished) return;
      motion.finished = true;
      surface.remove();
      if (it.motion === motion) it.motion = null;
      it.chip.style.visibility = '';
      it.cardEl.style.visibility = '';
      refresh();
      resolve();
    } };
    // Capture every existing chip before solving the new stack. Earlier chips may
    // need to move upward when a later item returns to a bottom-packed stack.
    const neighbors = [...items.values()].filter(peer => peer !== it && !peer.chip.hidden
      && !peer.motion && getComputedStyle(peer.chip).visibility !== 'hidden')
      .map(peer => ({ peer, from: peer.chip.getBoundingClientRect() }));
    for (const { peer, from } of neighbors) {
      peer.state.move = null;
      peer.state.shown = { x: from.x, y: from.y };
    }
    it.state.move = null;
    it.motion = motion;
    change();
    // State changes first so the real destination can be measured, but stays hidden.
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    render();
    const target = toOpen ? it.cardEl : it.chip;
    // Use the solved destination, never an intermediate animated chip rectangle.
    // Closing uses only chip packing; card-side placement cannot add a waypoint.
    const end = { ...it.layout };
    const targetLayer = snapshot(target, end);
    const skin = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    skin.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;overflow:visible';
    const outline = document.createElementNS(skin.namespaceURI, 'path');
    outline.setAttribute('stroke', shade(it.color));
    skin.appendChild(outline);
    surface.append(skin, sourceLayer, targetLayer);
    chipsEl.appendChild(surface);
    const targetColor = toOpen ? getComputedStyle(target).backgroundColor : tint(it.color, REST_MIX);
    const sx = start.x + start.width / 2, sy = start.y + start.height / 2;
    const ex = end.x + end.width / 2, ey = end.y + end.height / 2;
    const distance = Math.hypot(ex - sx, ey - sy);
    const now = performance.now();
    if (!timing) {
      timing = motionClock(Math.min(300, 200 + distance * .1));
      if (scrollJourney) {
        scrollJourney.from = scrollJourney.scroller ? scrollJourney.scroller.scrollTop : window.scrollY;
        scrollJourney.clock = timing;
      }
    }
    const moves = neighbors.filter(({ peer, from }) => peer.id !== openId && !peer.motion && peer.layout
      && Math.hypot(peer.layout.x - from.x, peer.layout.y - from.y) >= 1);
    // Lead with the chip moving out of the way: top first upward, bottom first
    // downward. A short ripple opens gaps rather than pushing chips together.
    for (const direction of [-1, 1]) {
      const wave = moves.filter(({ peer, from }) => (peer.layout.y > from.y ? 1 : -1) === direction)
        .sort((a, b) => direction * (b.from.y - a.from.y));
      wave.forEach(({ peer, from }, index) => {
        const delay = it.isPage ? 0 : Math.min(index * 12, 36) * timing.scale;
        peer.state.move = { coordinated: true, from: { x: from.x, y: from.y },
          clock: { at: timing.at + delay, duration: timing.duration - delay } };
        place(peer, peer.layout.x, peer.layout.y, peer.layout.sig, now);
      });
    }
    const colors = [sourceColor, tint(it.color, HOT_MIX), targetColor]
      .map(color => color.match(/[\d.]+/g).slice(0, 3).map(Number));
    const compactTravel = toOpen && !it.isPage;
    const ux = distance ? (ex - sx) / distance : 1, uy = distance ? (ey - sy) / distance : 0;
    motion.draw = now => {
      const t = clamp((now - timing.at) / timing.duration);
      const travel = smooth(t);
      const destination = it.layout || end;
      const ex = destination.x + destination.width / 2, ey = destination.y + destination.height / 2;
      const leaving = compactTravel ? 1 - smooth(t / .5) : 1 - travel;
      const arriving = compactTravel ? smooth((t - .5) / .5) : travel;
      const compact = 1 - leaving - arriving;
      // Closing converges directly to chip dimensions, never undershooting and
      // growing again. Opening retains the compact middle of the genie effect.
      const width = compactTravel ? 36 + (start.width - 36) * leaving + (destination.width - 36) * arriving
        : mix(start.width, destination.width, travel);
      const height = compactTravel ? 36 + (start.height - 36) * leaving + (destination.height - 36) * arriving
        : mix(start.height, destination.height, travel);
      // Stretch along velocity without rotating the object. Reciprocal compression
      // preserves area; both velocity and deformation reach zero at the endpoints.
      const speed = distance / (timing.duration / timing.scale) * 30 * t * t * (1 - t) * (1 - t);
      const stretch = 1 + (compactTravel ? Math.min(.18, speed * .06) * compact : 0);
      const a = stretch * ux * ux + uy * uy / stretch;
      const b = (stretch - 1 / stretch) * ux * uy;
      const d = stretch * uy * uy + ux * ux / stretch;
      // One taper pulse, with no mid-flight reversal or second squeeze.
      const pinch = it.isPage ? 0 : .45 * 16 * t * t * (1 - t) * (1 - t);
      const radius = mix(10, Math.min(width, height) / 2, compact);
      const point = (x, y) => {
        const dx = x - width / 2, dy = y - height / 2;
        const along = (dx * ux + dy * uy) / (Math.abs(ux) * width / 2 + Math.abs(uy) * height / 2);
        const neck = pinch * smooth(((toOpen ? -along : along) + 1) / 2);
        const across = -dx * uy + dy * ux;
        return `${x + uy * across * neck},${y - ux * across * neck}`;
      };
      const r = radius, w = width, h = height, c = r * .55228475;
      const path = `M${point(r, 0)} L${point(w-r, 0)} C${point(w-r+c, 0)} ${point(w, r-c)} ${point(w, r)}
        L${point(w, h-r)} C${point(w, h-r+c)} ${point(w-r+c, h)} ${point(w-r, h)}
        L${point(r, h)} C${point(r-c, h)} ${point(0, h-r+c)} ${point(0, h-r)}
        L${point(0, r)} C${point(0, r-c)} ${point(r-c, 0)} ${point(r, 0)} Z`;
      motion.color = `rgb(${colors[0].map((v, i) => v * leaving + colors[1][i] * compact + colors[2][i] * arriving).join(',')})`;
      outline.setAttribute('d', path);
      outline.setAttribute('fill', motion.color);
      Object.assign(surface.style, {
        left: `${it.isPage ? mix(start.right, destination.x + destination.width, travel) - width
          : mix(sx + motion.scrollShift.x, ex, travel) - width / 2}px`,
        top: `${it.isPage ? mix(start.y, destination.y, travel)
          : mix(sy + motion.scrollShift.y, ey, travel) - height / 2}px`,
        width: `${width}px`, height: `${height}px`,
        clipPath: `path('${path.replace(/\s+/g, ' ')}')`,
        transform: `matrix(${a},${b},${b},${d},0,0)`
      });
      sourceLayer.style.opacity = 1 - smooth(t / .3);
      targetLayer.style.opacity = smooth((t - .7) / .3);
      // Paint the exact endpoint for a frame before exposing the real element.
      if (t === 1) {
        if (motion.landed) motion.finish();
        else motion.landed = true;
      }
    };
    motion.draw(now);
    refresh();
    return done;
  }

  return {
    setCardElement(id, element) {
      const it = items.get(id);
      if (!it) return;
      it.ro?.disconnect();
      it.cardEl = element;
      it.ro?.observe(element);
      refresh();
    },

    setCenteredModal(value) {
      if (centeredModal === value) return;
      centeredModal = value === true;
      scrollJourney = null;
      for (const it of items.values()) it.motion?.finish();
      refresh();
    },

    canDrag: () => !centeredModal && !reduceMotion(),

    setReducedMotion(value) {
      motionReduced = value === true;
      chipsEl?.classList.toggle('reduced', motionReduced); // the saved toggle, for CSS
      if (reduceMotion()) {
        scrollJourney = null;
        for (const it of items.values()) it.motion?.finish();
      }
      refresh();
    },

    setSpeed(value) {
      animationSpeed = Number.isFinite(value) ? Math.max(.5, Math.min(1.5, value)) : 1;
    },

    // range is null for whole-page squints. cb: { onExpand, onCopy, onDelete, onAutoCollapse }.
    add({ id, color, range, isPage, emoji, mode, title, placeholder, cb, cardEl }) {
      const it = {
        id, color, range, isPage: !!isPage, emoji, mode, cb, cardEl: cardEl || null, ro: null,
        chip: null, tt: null, st: null, copyBtn: null, rank: id, w: 0, h: 0,
        acArmed: false, acFired: false, state: { shown: null, sig: null, move: null }
      };
      it.chip = makeChip(it);
      if (cardEl && typeof ResizeObserver !== 'undefined') {
        let lastW = 0;
        let lastH = 0;
        it.ro = new ResizeObserver(() => {
          const w = it.cardEl.offsetWidth;
          const h = it.cardEl.offsetHeight;
          if (Math.abs(w - lastW) < 1 && Math.abs(h - lastH) < 1) return; // ignore sub-pixel noise — avoids a refresh feedback loop
          lastW = w;
          lastH = h;
          refresh();
        });
        it.ro.observe(cardEl);
      }
      items.set(id, it);
      if (range && 'highlights' in CSS && typeof Highlight !== 'undefined') CSS.highlights.set(`squint-${id}`, new Highlight(range));
      syncHot();
      ensureListeners();
      this.update(id, { title: title || '', ph: !!placeholder, state: 'running' });
      refresh();
    },

    // Chip text/state: { title, ph, state: 'running' | 'error' | other, canCopy }.
    // unread: finished while folded away as a chip; cleared by setOpen().
    update(id, { title, ph, state, canCopy, unread }) {
      const it = items.get(id);
      if (!it) return;
      if (unread !== undefined) markUnread(it, unread);
      if (title !== undefined) {
        it.tt.textContent = title;
        it.tt.title = title;
      }
      if (ph !== undefined) it.tt.classList.toggle('ph', ph);
      if (state !== undefined) it.st.className = `st${state === 'running' ? ' running' : state === 'error' ? ' error' : ''}`;
      if (canCopy !== undefined) it.copyBtn.disabled = !canCopy;
      refresh();
    },

    // The page's visible area, scrollbars excluded, for other UI that positions
    // itself in the viewport (the selection palette). Creates the overlay host
    // if needed — an empty, click-through box — so the answer is always exact.
    visibleArea() {
      ensureOverlay();
      return visibleArea();
    },

    // Re-point a squint at its passage after the page moved the text under it
    // (lazy loading, hydration). Passing null drops the highlight and leaves
    // the chip as a page-level one.
    setRange(id, range) {
      const it = items.get(id);
      if (!it) return;
      it.range = range || null;
      if ('highlights' in CSS && typeof Highlight !== 'undefined') {
        if (range) CSS.highlights.set(`squint-${id}`, new Highlight(range));
        else CSS.highlights.delete(`squint-${id}`);
      }
      it.state.sig = null; // force a re-solve: the chip belongs beside new text
      syncHot();
      refresh();
    },

    // Is this squint's passage still in the document? A Range whose nodes were
    // replaced renders nothing, silently losing the highlight.
    anchored(id) {
      const r = items.get(id)?.range;
      return !!(r && r.startContainer?.isConnected && r.endContainer?.isConnected && r.toString().trim());
    },

    remove(id) {
      if ('highlights' in CSS) CSS.highlights.delete(`squint-${id}`);
      const it = items.get(id);
      it?.motion?.finish();
      it?.chip.remove();
      it?.ro?.disconnect();
      items.delete(id);
      if (openId === id) openId = null;
      if (hoverId === id) hoverId = null;
      syncHot();
      refresh();
    },

    // The open squint shows as its card (growing out of its chip's spot); the one that was open
    // becomes a chip (flying out of the card's last spot). At most one is open; null closes all.
    setOpen(id) {
      endToss(items.get(openId));
      endToss(items.get(id));
      // Opening a squint is reading it, however it was opened.
      if (items.get(id)?.unread) markUnread(items.get(id), false);
      if (openId === id) return;
      const changed = [items.get(openId), items.get(id)];
      openId = id;
      for (const it of changed) {
        if (!it) continue;
        if (it.id !== id) it.manualPosition = null;
        it.state = { shown: null, sig: null, move: null };
        it.passageSample = null;
        it.acArmed = false;
        it.acFired = false;
        if (it.id === id && it.cardEl) it.cardEl.style.visibility = 'hidden'; // wait for its first placement
      }
      syncHot();
      refresh();
    },

    // Lay chips out in this id order (the cards' display order) when several crowd one spot.
    setOrder(ids) {
      ids.forEach((id, i) => {
        const it = items.get(id);
        if (it) it.rank = i;
      });
      refresh();
    },

    // grab: the pointer's offset inside the card, which it swings from.
    beginDrag(id, grab) {
      const it = items.get(id);
      if (!it || openId !== id || centeredModal || reduceMotion()) return false;
      it.motion?.finish();
      endToss(it); // caught mid-flight
      it.dragPrevious = it.manualPosition ? { ...it.manualPosition } : null;
      it.dragging = true;
      it.cardEl.classList.add('dragging');
      startToss(it, 'card', grab || { x: (it.w || 0) / 2, y: 16 });
      it.manualPosition = { x: it.toss.x, y: it.toss.y };
      return true;
    },

    moveCard(id, x, y) {
      const it = items.get(id);
      if (!it || openId !== id) return;
      const view = visibleArea();
      const position = {
        x: Math.max(view.left + MARGIN, Math.min(x, view.right - MARGIN - it.cardEl.offsetWidth)),
        y: Math.max(MARGIN, Math.min(y, view.bottom - MARGIN - it.cardEl.offsetHeight))
      };
      it.manualPosition = position;
      it.state.move = null;
      it.state.shown = { ...position };
      it.state.sig = 'manual';
      it.cardEl.style.translate = `${position.x}px ${position.y}px`;
      holdAt(it, position.x, position.y);
      refresh();
    },

    endDrag(id, cancelled = false) {
      const it = items.get(id);
      if (!it || !it.dragging) return;
      it.dragging = false;
      it.cardEl.classList.remove('dragging');
      if (cancelled) {
        endToss(it);
        it.manualPosition = it.dragPrevious;
      } else {
        releaseToss(it); // thrown, or just set down
      }
      it.dragPrevious = null;
      refresh();
    },

    morph,

    finishMorph(id) { items.get(id)?.motion?.finish(); },

    refresh,

    owns: (node) => !!host && host.contains(node),

    // Return the same clock to both morphs so a switch is one transaction.
    reveal(id) {
      const timing = motionClock(260);
      scrollJourney = null;
      const it = items.get(id);
      if (!it || !live(it) || it.isPage || reduceMotion() || centeredModal) return timing;
      const r = it.range.getBoundingClientRect();
      const vh = visibleArea().bottom;
      if (r.top >= vh * 0.1 && r.bottom <= vh * 0.9) return timing;
      const scroller = scrollParent(it.range.startContainer);
      const box = scroller ? scroller.getBoundingClientRect() : { top: 0, height: vh };
      const delta = r.height > box.height * 0.8
        ? r.top - (box.top + box.height * 0.2)
        : r.top + r.height / 2 - (box.top + box.height / 2);
      const scrollEl = scroller || document.scrollingElement || document.documentElement;
      const current = scroller ? scroller.scrollTop : window.scrollY;
      const top = Math.max(0, Math.min(current + delta, scrollEl.scrollHeight - scrollEl.clientHeight));
      const distance = top - current;
      if (Math.abs(distance) < 1) return timing;
      timing.duration = Math.min(420, 260 + Math.sqrt(Math.abs(distance)) * 2) * timing.scale;
      scrollJourney = { scroller, from: current, top, clock: timing };
      refresh();
      return timing;
    }
  };
})();
