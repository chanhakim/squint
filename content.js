(() => {
  if (window.__squintLoaded) return;
  window.__squintLoaded = true;

  let stackHost = null;
  let stackEls = {};
  let runs = []; // run panels in display order (see compareRuns)
  let paletteHost = null;
  let paletteEls = {};
  let modesPromise = null;
  let anchorSeq = 0; // ids for anchored (selection) runs; never reused
  let reducedMotionSetting = false, animationSpeed = 1;
  let overlay = null; // Active run, layout stand-in, disclosure state, and animation.
  let runSeq = 0; // creation order of every run, the last tie-break when sorting cards
  const anchors = window.SquintAnchors; // collapsed-squint chips + passage tint (anchors.js); optional

  // Design tokens shared by both shadow roots (panel stack + palette) so the
  // two can't drift. --hl stays per-panel (set inline per run's mode color).
  const TOKEN_CSS = `
        :host {
          --paper: #f7f2e7;
          --paper-deep: #efe7d6;
          --field: #fffdf6;
          --edge: #d9cfba;
          --ink: #2a2622;
          --muted: #6b6357;
          --faint: #a89b85;
          --danger: #e0607a;
          --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
          --serif: Charter, "Iowan Old Style", Georgia, serif;
        }`;

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (msg.type === 'ping') {
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'start') {
      applyPresentation(msg);
      run(msg);
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'settingsChanged') {
      applyPresentation(msg);
      modesPromise = null; // custom mode added, maxChars edited, … — refetch next time
      return;
    }
    if (msg.type === 'historyRemoved') {
      // Deleted from the history page (or another tab) — drop the card here too.
      for (const gone of runs.filter((r) => msg.all || r.historyId === msg.id)) closeRun(gone, false);
      return;
    }
    if (msg.type === 'preview') {
      const md = selectionMarkdown();
      const chars = md ? md.length : pageText().length;
      sendResponse({ ok: true, source: md ? 'selection' : 'page', chars });
    }
  });

  function applyPresentation(settings) {
    reducedMotionSetting = settings.reduceMotion === true;
    animationSpeed = Math.max(.5, Math.min(1.5, Number(settings.animationSpeed) || 1));
    anchors?.setSpeed(settings.animationSpeed);
    anchors?.setReducedMotion(reducedMotionSetting);
    stackEls.stack?.classList.toggle('reduced-motion', reducedMotionSetting);
    syncDialog();
  }

  function overlayDuration() {
    return reducedMotionSetting || matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 180 / (.9 * animationSpeed);
  }

  function openLargeView(runObj) {
    if (!runs.includes(runObj) || overlay) return;
    // Keep the original layout and state behind the overlay. Move the live panel
    // (including quiz controls and streaming updates), leaving a layout stand-in.
    anchors?.finishMorph(runObj.aid);
    const panel = runObj.els.panel;
    const standIn = panel.cloneNode(true);
    // Cloning an input copies its checkedness, and same-name radios sharing a
    // root form one group — inserting the copies would clear the live quiz
    // answers. Re-scope the stand-in's radios into a group of their own.
    for (const r of standIn.querySelectorAll('input[type="radio"]')) r.name = `standin-${r.name}`;
    standIn.setAttribute('aria-hidden', 'true');
    standIn.inert = true;
    panel.before(standIn);
    overlay = { run: runObj, standIn, sentOpen: runObj.els.sent.open };
    panel.classList.remove('in');
    runObj.els.sent.open = !runObj.isQuiz;
    anchors?.setCardElement(runObj.aid, standIn);
    anchors?.setCenteredModal(true);
    stackEls.dialog.appendChild(panel);
    syncDialog();
    stackEls.dialog.showModal();
    runObj.els.x.focus({ preventScroll: true });
    overlay.animation = panel.animate([
      { opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'scale(1)' }
    ], { duration: overlayDuration(), easing: 'cubic-bezier(.2,.8,.2,1)' });
  }

  function closeOverlay(immediate = false) {
    if (!overlay || (overlay.closing && !immediate)) return;
    const current = overlay;
    current.closing = true;
    current.animation?.cancel();
    const finish = () => {
      if (overlay !== current) return;
      const { run, standIn } = current;
      run.els.sent.open = current.sentOpen;
      standIn.replaceWith(run.els.panel);
      overlay = null;
      stackEls.dialog.close();
      anchors?.setCardElement(run.aid, run.els.panel);
      anchors?.setCenteredModal(false);
      syncDialog();
    };
    const duration = immediate ? 0 : overlayDuration();
    if (!duration) { finish(); return; }
    current.animation = current.run.els.panel.animate([
      { opacity: 1, transform: 'scale(1)' }, { opacity: 0, transform: 'scale(.96)' }
    ], { duration, easing: 'ease-out', fill: 'forwards' });
    current.animation.onfinish = () => { current.animation.cancel(); finish(); };
  }

  function syncDialog() {
    if (!stackEls.dialog) return;
    for (const r of runs) {
      const active = overlay?.run === r;
      r.els.hd.title = active ? 'Expanded view' : 'Drag to move · click to collapse';
      r.els.expand.title = active ? 'Close overlay (Escape)' : 'Expand to large view';
      r.els.expand.setAttribute('aria-label', r.els.expand.title);
      r.els.expand.setAttribute('aria-expanded', String(active));
      r.els.x.title = active ? 'Close overlay (Escape)' : 'Close card';
      r.els.x.setAttribute('aria-label', r.els.x.title);
    }
    if (overlay) stackEls.dialog.setAttribute('aria-label', `${overlay.run.els.mark.textContent}: ${overlay.run.els.ttl.textContent || 'Squint result'}`);
  }

  function getText(source) {
    const sel = selectionMarkdown();
    if (source === 'selection') return sel;
    if (source === 'auto' && sel) return sel;
    return pageText();
  }

  // --- HTML → Markdown -------------------------------------------------
  // The model gets markdown, not flattened text — headings, lists, tables,
  // and emphasis survive. Falls back to plain text if turndown.js is absent
  // or throws.

  let turndown = null;
  function toMarkdown(input) {
    try {
      if (typeof TurndownService === 'undefined') return null;
      if (!turndown) {
        turndown = new TurndownService({
          headingStyle: 'atx',
          codeBlockStyle: 'fenced',
          bulletListMarker: '-'
        });
        if (typeof turndownPluginGfm !== 'undefined') turndown.use(turndownPluginGfm.gfm);
        turndown.remove(['script', 'style', 'noscript']);
        // Keep anchor text but drop hrefs — URLs are token-heavy and rarely
        // aid comprehension. Images reduce to their alt text.
        turndown.addRule('linkTextOnly', {
          filter: 'a',
          replacement: (content) => content
        });
        turndown.addRule('imgAltOnly', {
          filter: 'img',
          replacement: (_content, node) => node.getAttribute('alt') || ''
        });
      }
      const md = turndown.turndown(input).replace(/\n{3,}/g, '\n\n').trim();
      return md || null;
    } catch {
      return null;
    }
  }

  // Markdown for the current selection ('' if none). Cloned range contents
  // keep the selected fragment's markup (headings, bold, list items).
  function selectionMarkdown() {
    const sel = window.getSelection();
    const raw = sel ? String(sel).trim() : '';
    if (!raw) return '';
    const div = document.createElement('div');
    for (let i = 0; i < sel.rangeCount; i++) div.appendChild(sel.getRangeAt(i).cloneContents());
    return toMarkdown(div) || raw;
  }

  // Cloning + parsing the whole document is expensive, and the popup preview
  // followed by an actual run does it twice within seconds — cache briefly.
  let pageTextCache = null; // { text, at }

  function pageText() {
    if (pageTextCache && Date.now() - pageTextCache.at < 5000) return pageTextCache.text;
    let text = '';
    // Readability mutates its input, so give it a clone. Fall back to the
    // tag heuristic when it fails or finds too little (e.g. web apps).
    try {
      if (typeof Readability !== 'undefined') {
        const article = new Readability(document.cloneNode(true)).parse();
        const plain = article?.textContent?.trim();
        if (plain && plain.length >= 250) {
          const md = toMarkdown(article.content);
          const body = md || plain.replace(/[ \t]{2,}/g, ' ');
          const head = [
            article.title && (md ? `# ${article.title}` : article.title),
            article.byline
          ].filter(Boolean).join('\n');
          text = `${head}\n\n${body}`.replace(/\n{3,}/g, '\n\n').trim();
        }
      }
    } catch {
      // fall through to heuristic
    }
    if (!text) {
      const root = document.querySelector('article') || document.querySelector('main') || document.body;
      text = (root?.innerText || '').replace(/\n{3,}/g, '\n\n').trim();
    }
    pageTextCache = { text, at: Date.now() };
    return text;
  }

  function inOwnUi(node) {
    return !!(node && ((stackHost && stackHost.contains(node)) || (paletteHost && paletteHost.contains(node)) || anchors?.owns(node)));
  }

  // After the extension is reloaded or updated, an already-open tab keeps this
  // script but chrome.runtime becomes undefined — every chrome.* call throws.
  const contextAlive = () => !!chrome.runtime?.id;

  // The visible area with scrollbars excluded. anchors.js measures it exactly
  // from its fixed, inset-0 overlay; without anchors, the root element's
  // client box is the same thing for the usual scrollbar-on-the-right page.
  function visibleArea() {
    if (anchors?.visibleArea) return anchors.visibleArea();
    const root = document.compatMode === 'BackCompat' ? document.body : document.documentElement;
    return {
      left: 0,
      right: Math.min(root?.clientWidth || window.innerWidth, window.innerWidth),
      bottom: Math.min(root?.clientHeight || window.innerHeight, window.innerHeight)
    };
  }

  // Mirrors latestRound in shared.js, which a content script cannot import.
  const latestRound = (rec) => (rec?.rounds?.length ? rec.rounds[rec.rounds.length - 1] : null);
  // Set from the settings that come back with a restore request.
  let quizAnswersRestore = true;

  function fetchModes() {
    if (!modesPromise) {
      modesPromise = (async () => {
        try {
          return await chrome.runtime.sendMessage({ type: 'modes' });
        } catch {
          return null;
        }
      })().then((info) => {
        if (info) applyPresentation(info);
        if (!info) modesPromise = null; // don't cache a failure; retry on the next selection
        return info;
      });
    }
    return modesPromise;
  }
  async function onSelectionSettle(mouse) {
    const sel = window.getSelection();
    const text = sel ? String(sel).trim() : '';
    if (!text || sel.isCollapsed || inOwnUi(sel.anchorNode) || inOwnUi(sel.focusNode)) {
      hidePalette();
      return;
    }
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hidePalette();
      return;
    }
    // Same selection as what's already showing — reposition/rebuild is a
    // waste (this fires per keystroke during shift+arrow selection).
    if (paletteHost?.style.display === 'block' && paletteEls.text === text) return;
    const info = await fetchModes();
    if (!info?.ok || String(window.getSelection()).trim() !== text) return; // selection moved on while we waited
    showPalette(rect, info.modes, info.maxChars, mouse, text);
  }

  function hidePalette() {
    if (!paletteHost) return;
    paletteHost.style.display = 'none';
    paletteEls.wrap.innerHTML = ''; // release the button closures (they hold the selection text)
    paletteEls.text = '';
  }

  function showPalette(rect, modes, maxChars, mouse, text) {
    if (!paletteHost) buildPalette();
    paletteEls.text = text;
    paletteEls.wrap.innerHTML = '';
    // Convert once while the selection is still live; the raw string stays
    // the identity key, the markdown is what a click actually sends.
    const md = selectionMarkdown() || text;
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.className = 'pal-btn';
      btn.textContent = m.emoji;
      btn.dataset.title = m.title;
      btn.title = m.title; // native fallback, e.g. for screen readers
      // Without this, mousedown collapses the page's text selection (default
      // browser behavior for clicking anything else), which fires our own
      // selectionchange/mouseup listeners and hides the palette BEFORE the
      // click event fires — hiding an element mid-click cancels the click.
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        run({ mode: m, source: 'selection', maxChars, text: md });
      });
      paletteEls.wrap.appendChild(btn);
    }
    paletteHost.style.display = 'block';
    const margin = 8;
    const pw = paletteEls.wrap.offsetWidth;
    const ph = paletteEls.wrap.offsetHeight;

    // Hug the selection's perimeter, but bias toward wherever the mouse
    // ended up (e.g. the bottom-right end of a multi-line drag) rather than
    // always centering over the whole selection.
    const anchorX = mouse ? Math.max(rect.left, Math.min(mouse.x, rect.right)) : rect.left + rect.width / 2;
    const anchorY = mouse ? mouse.y : rect.top;
    const preferAbove = anchorY - rect.top <= rect.bottom - anchorY;

    // Keep clear of the page's scrollbars: innerWidth/innerHeight include
    // them, so a palette near the right or bottom edge landed underneath.
    const view = visibleArea();
    let top = preferAbove ? rect.top - ph - margin : rect.bottom + margin;
    if (top < 4 || top + ph > view.bottom - 4) {
      top = preferAbove ? rect.bottom + margin : rect.top - ph - margin;
    }
    top = Math.max(4, Math.min(top, view.bottom - ph - 4));

    let left = anchorX - pw / 2;
    left = Math.max(view.left + 4, Math.min(left, view.right - pw - 4));

    paletteHost.style.top = `${top}px`;
    paletteHost.style.left = `${left}px`;
  }

  function buildPalette() {
    paletteHost = document.createElement('div');
    paletteHost.style.cssText = 'all:initial; position:fixed; z-index:2147483647; display:none;';
    const shadow = paletteHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${TOKEN_CSS}
        .wrap {
          display: flex; gap: 2px; padding: 4px;
          background: var(--paper); border: 1px solid var(--edge); border-radius: 10px;
          box-shadow: 0 2px 6px rgba(62,46,20,.16);
        }
        .pal-btn {
          all: unset; position: relative; cursor: pointer; box-sizing: border-box;
          width: 30px; height: 30px; display: flex; align-items: center; justify-content: center;
          font-size: 16px; line-height: 1; border-radius: 7px;
        }
        .pal-btn:hover { background: rgba(42,38,34,.09); }
        .pal-btn::after {
          content: attr(data-title);
          position: absolute; bottom: 100%; left: 50%;
          transform: translateX(-50%) translateY(-6px);
          background: var(--ink); color: var(--paper);
          padding: 4px 9px; border-radius: 6px; white-space: nowrap;
          font: 600 11px/1.3 var(--sans);
          opacity: 0; pointer-events: none;
          transition: opacity .12s ease, transform .12s ease;
        }
        .pal-btn:hover::after { opacity: 1; transform: translateX(-50%) translateY(-10px); }
      </style>
      <div class="wrap"></div>`;
    paletteEls = { wrap: shadow.querySelector('.wrap') };
    document.documentElement.appendChild(paletteHost);
  }

  document.addEventListener('mouseup', (e) => {
    if (inOwnUi(e.target)) return;
    onSelectionSettle({ x: e.clientX, y: e.clientY });
  });
  document.addEventListener('keyup', () => onSelectionSettle(null));
  document.addEventListener('mousedown', (e) => {
    if (inOwnUi(e.target)) return;
    hidePalette();
  });
  document.addEventListener('selectionchange', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) hidePalette();
  });
  window.addEventListener('scroll', hidePalette, true);
  window.addEventListener('resize', hidePalette);
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    hidePalette();
    if (overlay) { closeOverlay(); return; }
    const expanded = runs.find((r) => !r.collapsed);
    if (expanded) collapse(expanded);
    else for (const r of runs) anchors?.finishMorph(r.aid);
  });

  // --- Run panel stack -------------------------------------------------

  function ensureStack() {
    if (stackHost) return;
    stackHost = document.createElement('div');
    stackHost.style.cssText = 'all:initial; position:fixed; z-index:2147483647;';
    const shadow = stackHost.attachShadow({ mode: 'open' });
    shadow.innerHTML = `
      <style>${TOKEN_CSS}
        .stack {
          position: fixed; top: 16px; right: 16px;
          display: flex; flex-direction: column; gap: 18px;
          max-height: calc(100vh - 32px); overflow-y: auto; overflow-x: hidden;
          padding: 2px; /* keeps each card's own shadow from clipping at the scroll edge */
        }
        /* With anchors.js the stack is just a click-through layer: it positions the open card itself. */
        .stack.chips { inset: 0; display: block; max-height: none; overflow: visible; padding: 0; pointer-events: none; }
        .stack.chips .panel { position: fixed; left: 0; top: 0; pointer-events: auto; }
        .panel {
          position: relative;
          --hl: #ffe86b;
          width: min(408px, calc(100vw - 36px)); flex: none;
          max-height: min(70vh, 560px); display: flex; flex-direction: column;
          background:
            radial-gradient(ellipse at 18% -4%, rgba(255,255,255,.55), transparent 55%),
            var(--paper);
          color: var(--ink);
          font: 15.5px/1.65 var(--serif);
          border: 1px solid var(--edge); border-radius: 10px;
          box-shadow: 0 2px 6px rgba(62,46,20,.16);
        }
        .modal-shell {
          position: fixed; inset: 0; margin: auto; padding: 0; border: 0;
          width: min(900px, calc(100vw - 32px)); height: min(78vh, 800px);
          max-width: none; max-height: none; background: transparent; overflow: visible;
          pointer-events: auto;
        }
        .modal-shell::backdrop {
          background: rgb(0 0 0 / .22);
          backdrop-filter: blur(4px);
        }
        .stack.chips .modal-shell .panel {
          position: relative; inset: auto; translate: none !important;
          width: 100%; height: 100%; max-height: none; box-sizing: border-box;
        }
        .modal-shell .chev, .modal-shell .expand { display: none; }
        /* The card wraps its title onto its own line because it is only ~408px
           wide. The overlay has the room, so icon, mode and title share one
           line and the buttons stay at the right. */
        .modal-shell .hd { flex-wrap: nowrap; gap: 6px; }
        .modal-shell .pg { order: 1; }
        .modal-shell .mark { order: 2; flex: none; }
        .modal-shell .ttl {
          order: 3; flex: 1 1 auto; min-width: 0; padding-left: 2px;
          font-size: 14px;
        }
        .modal-shell .hd button { order: 4; }
        .modal-shell .body { flex: 1; min-height: 0; overscroll-behavior: contain; }
        .panel.in { animation: squint-in .22s ease-out; }
        @keyframes squint-in {
          from { opacity: 0; }
          to   { opacity: 1; }
        }
        .stack.chips:not(.reduced-motion) > .panel:not(.collapsed) .hd { cursor: grab; touch-action: none; }
        @media (prefers-reduced-motion: reduce) { .stack.chips > .panel:not(.collapsed) .hd { cursor: pointer; } }
        .modal-shell .hd { cursor: default; }
        .stack.chips .panel.dragging .hd { cursor: grabbing; }
        .hd {
          display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; cursor: pointer;
          padding: 10px 12px; min-width: 0; user-select: none;
          border-bottom: 1px solid var(--edge);
        }
        .pg {
          display: none; flex: none; width: 22px; height: 20px; box-sizing: border-box;
          align-items: center; justify-content: center; border-radius: 5px;
          background: color-mix(in srgb, var(--hl) 62%, transparent); color: var(--ink);
        }
        .panel.is-page .pg { display: flex; }
        .ttl {
          order: 20; flex: 1 0 100%; min-width: 0; padding-left: 1px;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          font: 600 13px/1.5 var(--sans); color: var(--ink);
        }
        .ttl:empty { display: none; }
        .ttl.ph { color: var(--muted); font-weight: 500; font-style: italic; }
        .stack > .panel.collapsed .hd { border-bottom: none; }
        .stack.chips > .panel.collapsed { display: none; }
        .chev {
          font-size: 9px; color: var(--faint); transition: transform .15s ease; flex: none;
        }
        .panel.collapsed .chev { transform: rotate(-90deg); }
        .mark {
          position: relative; z-index: 0; min-width: 0;
          white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
          font: 700 12px/1.6 var(--sans); letter-spacing: .13em; text-transform: uppercase;
          padding: 2px 10px;
        }
        .mark::before {
          content: ''; position: absolute; inset: 0; z-index: -1;
          background: var(--hl); opacity: .62;
          border-radius: .5em 1em .4em .9em / .9em .4em 1em .5em;
          transform: skewX(-9deg) rotate(-.7deg);
        }
        .dot { width: 7px; height: 7px; border-radius: 50%; flex: none; display: none; }
        .dot.running { display: block; background: var(--hl); animation: dotpulse 1.1s ease-in-out infinite; }
        .dot.error { display: block; background: var(--danger); }
        @keyframes dotpulse { 0%, 100% { opacity: .35; } 50% { opacity: 1; } }
        .hd button {
          all: unset; cursor: pointer; padding: 3px 8px; border-radius: 6px;
          margin-left: auto; font: 500 12px/1.4 var(--sans); color: var(--muted);
          flex: none; display: inline-flex; align-items: center; justify-content: center;
          min-height: 17px;
        }
        .hd button svg { display: block; }
        .hd button.x, .hd button.delete, .hd button.copy { margin-left: 0; }
        .modal-shell .hd button.copy { margin-left: auto; }
        .modal-shell .panel:not(.done) .hd button.delete { margin-left: auto; }
        .hd .copy { display: none; }
        .panel.done .hd .copy { display: inline-flex; }
        .hd button:hover { background: rgba(62,46,20,.09); color: var(--ink); }
        .stack > .panel.collapsed .status,
        .stack > .panel.collapsed .body,
        .stack > .panel.collapsed .sent,
        .stack > .panel.collapsed .ft { display: none !important; }
        .sent { display: none; padding: 0 16px; flex: none; }
        .sent summary {
          cursor: pointer; padding: 7px 0;
          font: 600 10.5px/1.6 var(--sans); letter-spacing: .12em; text-transform: uppercase;
          color: var(--faint);
        }
        .sent summary:hover { color: var(--ink); }
        .sent summary::marker { color: var(--faint); }
        .sent-body {
          max-height: 180px; overflow-y: auto; margin: 0 0 10px;
          padding: 8px 10px; white-space: pre-wrap;
          background: var(--paper-deep); border: 1px solid #e2d7bf; border-radius: 8px;
          font: 12px/1.5 var(--serif); color: var(--muted);
        }
        .sent-body::-webkit-scrollbar { width: 10px; }
        .sent-body::-webkit-scrollbar-track { background: transparent; }
        .sent-body::-webkit-scrollbar-thumb {
          background: #cbbfa5; border-radius: 6px;
          border: 3px solid transparent; background-clip: padding-box;
        }
        .status { padding: 14px 16px; }
        .skel { position: relative; overflow: hidden; padding: 2px 0; margin-bottom: 12px; }
        .skel i { display: block; height: 10px; margin: 9px 0; border-radius: 5px; background: #e6dcc8; }
        .skel i:nth-child(2) { width: 92%; }
        .skel i:nth-child(3) { width: 68%; }
        .sweep {
          position: absolute; top: 0; bottom: 0; left: -45%; width: 40%;
          background: var(--hl); opacity: .5;
          border-radius: .6em; transform: skewX(-12deg);
          animation: sweep 1.35s ease-in-out infinite;
        }
        @keyframes sweep { from { left: -45%; } to { left: 108%; } }
        .msg {
          font: 600 10.5px/1.5 var(--sans); letter-spacing: .12em; text-transform: uppercase;
          color: var(--muted); white-space: pre-wrap;
        }
        .msg.error {
          font: italic 14px/1.55 var(--serif);
          letter-spacing: 0; text-transform: none; color: var(--ink);
        }
        .err {
          font: 700 12px/1.6 var(--sans); letter-spacing: .1em; text-transform: uppercase;
          background: rgba(255,157,176,.65); padding: 1px 7px; margin-right: 4px;
          border-radius: .5em .9em .4em .8em;
        }
        /* Deliberately no scrollbar-width/scrollbar-color: setting either puts
           Chrome on the standard path, where these ::-webkit-scrollbar rules
           are ignored and macOS's overlay scrollbar hides itself until you
           scroll — leaving no sign that there is more to read. */
        .body { padding: 4px 16px 16px; overflow-y: auto; }
        .body::-webkit-scrollbar { width: 10px; }
        .body::-webkit-scrollbar-track { background: transparent; }
        .body::-webkit-scrollbar-thumb {
          background: #cbbfa5; border-radius: 6px;
          border: 3px solid transparent; background-clip: padding-box;
        }
        .body::-webkit-scrollbar-thumb:hover { background: #b3a488; background-clip: padding-box; }
        .body p { margin: 9px 0; }
        .body strong {
          font-weight: 600;
          background: color-mix(in srgb, var(--hl) 55%, transparent);
          padding: 0 .18em; margin: 0 -.04em;
          border-radius: .35em .6em .3em .55em;
          -webkit-box-decoration-break: clone; box-decoration-break: clone;
        }
        .body h3 {
          display: table; margin: 16px 0 6px; padding-bottom: 2px;
          font: 700 11.5px/1.6 var(--sans); letter-spacing: .12em; text-transform: uppercase;
          border-bottom: 3px solid color-mix(in srgb, var(--hl) 75%, transparent);
        }
        .body ul, .body ol { margin: 6px 0; padding-left: 4px; list-style: none; }
        .body li { position: relative; padding-left: 18px; margin: 4px 0; }
        .body ul li::before {
          content: ''; position: absolute; left: 1px; top: .5em;
          width: 10px; height: 7px; background: var(--hl);
          border-radius: 2px 5px 3px 5px; transform: skewX(-14deg);
        }
        .body ol { counter-reset: n; }
        .body ol li { counter-increment: n; padding-left: 22px; }
        .body ol li::before {
          content: counter(n) '.'; position: absolute; left: 0; top: .18em;
          font: 700 11px/1.6 var(--sans); color: var(--muted);
        }
        .body code {
          background: var(--paper-deep); border: 1px solid #e2d7bf;
          padding: 1px 5px; border-radius: 4px;
          font: 12.5px/1.5 ui-monospace, SFMono-Regular, Menlo, monospace;
        }
        .body pre {
          background: var(--paper-deep); border: 1px solid #e2d7bf;
          padding: 10px; border-radius: 8px; overflow-x: auto; margin: 9px 0;
        }
        .body pre code { background: none; border: none; padding: 0; }
        .q { margin: 12px 0 16px; }
        .q-text { font: 600 14.5px/1.5 var(--serif); margin-bottom: 7px; }
        .choices { display: flex; flex-direction: column; gap: 3px; }
        .choices label {
          display: flex; align-items: baseline; gap: 8px; cursor: pointer;
          padding: 4px 8px; border-radius: 7px;
          font: 14px/1.45 var(--serif);
        }
        .choices label:hover { background: rgba(62,46,20,.06); }
        .choices input {
          accent-color: var(--ink); flex: none; cursor: pointer;
          margin: 0; transform: translateY(1px);
        }
        .q textarea {
          width: 100%; box-sizing: border-box; resize: vertical; min-height: 46px;
          padding: 7px 9px; background: var(--field); color: var(--ink);
          border: 1px solid var(--edge); border-radius: 8px;
          font: 13.5px/1.5 var(--serif);
        }
        .q textarea:focus { outline: 2px solid color-mix(in srgb, var(--hl) 70%, transparent); outline-offset: 1px; }
        .quiz :disabled { opacity: .6; cursor: default; }
        .verdict { display: none; margin-top: 7px; font: 13.5px/1.5 var(--serif); }
        .verdict.on { display: block; }
        .vb {
          font: 700 11px/1.6 var(--sans); letter-spacing: .08em; text-transform: uppercase;
          padding: 1px 7px; margin-right: 4px; border-radius: .5em .9em .4em .8em;
          white-space: nowrap;
        }
        .v-correct .vb { background: rgba(168,230,161,.7); }
        .v-partial .vb { background: rgba(255,232,107,.75); }
        .v-incorrect .vb { background: rgba(255,157,176,.65); }
        .check {
          all: unset; cursor: pointer; display: block; margin: 4px 0 2px;
          padding: 7px 16px; border-radius: 8px;
          background: var(--ink); color: var(--paper);
          font: 600 13px/1.5 var(--sans);
        }
        .check:hover { background: #443d35; }
        .check:disabled { opacity: .5; cursor: default; }
        .check.again { background: transparent; border: 1.5px solid var(--ink); color: var(--ink); }
        .check.again:hover { background: rgba(62,46,20,.08); }
        .score {
          margin-top: 14px; padding-top: 8px; border-top: 1px dashed var(--edge);
          font: 700 12px/1.6 var(--sans); letter-spacing: .1em; text-transform: uppercase;
        }
        .ft {
          display: none; padding: 9px 16px; flex: none; /* symmetric, and never
          squeezed: as a flex item in the fixed-height overlay it would
          otherwise shrink and lose its top padding */
          flex-wrap: wrap; align-items: baseline; gap: 1px 14px;
          justify-content: space-between;
          border-top: 1px dashed var(--edge);
          font: 500 10.5px/1.6 ui-monospace, SFMono-Regular, Menlo, monospace;
          color: var(--faint);
        }
        .ft-cost, .ft-who { white-space: nowrap; }
        .ft-who { color: var(--faint); opacity: .85; }
      </style>
      <div class="stack"><dialog class="modal-shell"></dialog></div>`;
    stackEls = { stack: shadow.querySelector('.stack'), dialog: shadow.querySelector('.modal-shell') };
    stackEls.stack.classList.toggle('reduced-motion', reducedMotionSetting);
    const dismiss = () => closeOverlay();
    stackEls.dialog.addEventListener('cancel', e => { e.preventDefault(); dismiss(); });
    stackEls.dialog.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); dismiss(); }
    });
    stackEls.dialog.addEventListener('click', e => { if (e.target === stackEls.dialog) dismiss(); });
    // Collapsed squints live as chips; anchors.js places both the chips and the one open card.
    if (anchors) stackEls.stack.classList.add('chips');
    document.documentElement.appendChild(stackHost);
  }

  function createPanel(runObj, mode, beforeEl) {
    ensureStack();
    const panel = document.createElement('div');
    panel.className = 'panel in';
    panel.style.setProperty('--hl', mode.color || '#ffe86b');
    panel.innerHTML = `
      <div class="hd">
        <span class="chev">▾</span>
        <span class="pg" title="Whole page"><svg viewBox="0 0 16 16" width="14" height="14" role="img" aria-label="Whole page"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5 M5.5 13h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"/></svg></span>
        <span class="mark"></span>
        <span class="dot"></span>
        <button class="expand" title="Expand to large view" aria-label="Expand to large view" aria-expanded="false">⤢</button>
        <button class="copy" title="Copy result" aria-label="Copy result">⧉</button>
        <button class="delete" title="Delete squint" aria-label="Delete squint"><svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v4.5M9.5 6.5v4.5"/></svg></button>
        <button class="x" title="Close card" aria-label="Close card">✕</button>
        <span class="ttl"></span>
      </div>
      <div class="status">
        <div class="skel"><i></i><i></i><i></i><span class="sweep"></span></div>
        <div class="msg"></div>
      </div>
      <div class="body"></div>
      <details class="sent">
        <summary></summary>
        <div class="sent-body"></div>
      </details>
      <div class="ft"></div>`;
    const els = {
      panel,
      hd: panel.querySelector('.hd'),
      mark: panel.querySelector('.mark'),
      ttl: panel.querySelector('.ttl'),
      dot: panel.querySelector('.dot'),
      sent: panel.querySelector('.sent'),
      sentSum: panel.querySelector('.sent summary'),
      sentBody: panel.querySelector('.sent-body'),
      status: panel.querySelector('.status'),
      skel: panel.querySelector('.skel'),
      msg: panel.querySelector('.msg'),
      body: panel.querySelector('.body'),
      ft: panel.querySelector('.ft'),
      copy: panel.querySelector('.copy'),
      expand: panel.querySelector('.expand'),
      x: panel.querySelector('.x')
    };
    els.mark.textContent = `${mode.emoji} ${mode.title}`;
    let drag = null;
    let suppressClick = false;
    els.hd.title = 'Drag to move · click to collapse';
    els.hd.addEventListener('pointerdown', (e) => {
      if (!anchors || !anchors.canDrag() || runObj.collapsed || e.button !== 0 || !e.isPrimary || e.target.closest('button')) return;
      suppressClick = false;
      const rect = panel.getBoundingClientRect();
      drag = { pointer: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, moved: false };
      els.hd.setPointerCapture(e.pointerId);
    });
    els.hd.addEventListener('pointermove', (e) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      if (!(e.buttons & 1)) { finishDrag(e); return; } // released where we could not see it
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 5 || !anchors.beginDrag(runObj.aid, { x: drag.x - drag.left, y: drag.y - drag.top })) return;
        drag.moved = true;
      }
      e.preventDefault();
      anchors.moveCard(runObj.aid, drag.left + dx, drag.top + dy);
    });
    const finishDrag = (e) => {
      if (!drag || e.pointerId !== drag.pointer) return;
      const finished = drag;
      drag = null;
      if (finished.moved) {
        suppressClick = true;
        anchors.endDrag(runObj.aid, e.type === 'pointercancel');
      }
      if (els.hd.hasPointerCapture(e.pointerId)) els.hd.releasePointerCapture(e.pointerId);
    };
    els.hd.addEventListener('pointerup', finishDrag);
    els.hd.addEventListener('pointercancel', finishDrag);
    els.hd.addEventListener('lostpointercapture', finishDrag);
    els.hd.addEventListener('click', (e) => {
      if (suppressClick) { suppressClick = false; e.preventDefault(); return; }
      if (e.target.closest('button')) return;
      if (overlay?.run === runObj) return;
      if (runObj.collapsed) openSquint(runObj);
      else collapse(runObj);
    });
    els.expand.addEventListener('click', () => openLargeView(runObj));
    els.copy.addEventListener('click', () => {
      if (!copyResult(runObj)) return;
      els.copy.textContent = '✓';
      els.copy.setAttribute('aria-label', 'Copied');
      setTimeout(() => { els.copy.textContent = '⧉'; els.copy.setAttribute('aria-label', 'Copy result'); }, 1200);
    });
    els.x.addEventListener('click', () => overlay?.run === runObj ? closeOverlay() : collapse(runObj));
    panel.querySelector('.delete').addEventListener('click', () => closeRun(runObj));
    stackEls.stack.insertBefore(panel, beforeEl?.parentElement === stackEls.stack ? beforeEl : stackEls.dialog);
    return els;
  }

  // Every write to the result area goes through here, so a new result always
  // starts at the top rather than inheriting the last one's scroll position.
  function showBody(runObj, html, node) {
    if (node) {
      runObj.els.body.textContent = '';
      runObj.els.body.appendChild(node);
    } else {
      runObj.els.body.innerHTML = html;
    }
    runObj.els.body.scrollTop = 0;
  }

  function copyResult(runObj) {
    if (!runObj.lastRaw) return false;
    navigator.clipboard.writeText(runObj.lastRaw);
    return true;
  }

  function setCollapsed(runObj, collapsed) {
    runObj.collapsed = collapsed;
    runObj.els.panel.classList.toggle('collapsed', collapsed);
  }

  // At most one squint is open: its card shows and its passage is tinted; every other squint is a chip.
  function syncOpen() {
    anchors?.setOrder(runs.map((r) => r.aid));
    anchors?.setOpen(runs.find((r) => !r.collapsed)?.aid || null);
    syncDialog();
  }

  // Finish the previous close before choosing the active card, so two open states
  // cannot make syncOpen pick the wrong run during a rapid switch.
  function expandOnly(runObj) {
    closeOverlay(true);
    for (const r of runs) if (r !== runObj) {
      if (!r.closing) anchors?.finishMorph(r.aid);
      setCollapsed(r, true);
    }
    setCollapsed(runObj, false);
    syncOpen();
  }

  // Scroll, returning card, opening card, and stack share the anchors timeline.
  function openSquint(runObj) {
    if (!runs.includes(runObj)) return;
    const timing = anchors?.reveal(runObj.aid);
    const previous = runs.find(r => r !== runObj && !r.collapsed);
    if (previous) collapse(previous, timing);
    if (anchors) return anchors.morph(runObj.aid, true, () => expandOnly(runObj), timing);
    else expandOnly(runObj);
  }

  function collapse(runObj, timing) {
    closeOverlay(true);
    if (runObj.closing) return runObj.closing;
    const change = () => {
      setCollapsed(runObj, true);
      syncOpen();
    };
    if (!anchors) { change(); return Promise.resolve(); }
    runObj.closing = anchors.morph(runObj.aid, false, change, timing).finally(() => { runObj.closing = null; });
    return runObj.closing;
  }

  function setTitle(runObj, title, placeholder = false) {
    runObj.els.ttl.textContent = title;
    runObj.els.ttl.title = title;
    runObj.els.ttl.classList.toggle('ph', placeholder);
    anchors?.update(runObj.aid, { title, ph: placeholder });
  }

  // Instant stand-in until the model's title arrives: first words of the input.
  function placeholderTitle(text) {
    const words = text.replace(/[#>*_`|[\]]/g, ' ').split(/\s+/).filter(Boolean);
    return words.slice(0, 5).join(' ') + (words.length > 5 ? '…' : '');
  }

  function updateDot(runObj) {
    runObj.els.dot.className = `dot${runObj.state === 'running' ? ' running' : runObj.state === 'error' ? ' error' : ''}`;
    anchors?.update(runObj.aid, { state: runObj.state });
  }

  // `forget` is false only when the deletion came FROM the history page, so
  // the broadcast that removed the card does not bounce back as another write.
  function closeRun(runObj, forget = true) {
    if (overlay?.run === runObj) closeOverlay(true);
    settle(runObj);
    runObj.els.panel.remove();
    runs = runs.filter((r) => r !== runObj);
    anchors?.remove(runObj.aid);
    syncOpen();
    // The card and its history entry are one object to the user: trashing a
    // squint forgets it everywhere, not just in this tab.
    if (forget && runObj.historyId && contextAlive()) {
      chrome.runtime.sendMessage({ type: 'forgetHistory', id: runObj.historyId }).catch(() => {});
    }
  }

  // Card order: whole-page runs first; then by where the passage starts, then
  // where it ends (document order); identical passages by the mode's position
  // in settings; identical mode and passage newest first.
  function compareRuns(a, b) {
    if (a.isPage !== b.isPage) return a.isPage ? -1 : 1;
    if (!a.isPage) {
      const c = comparePlace(a.range, b.range);
      if (c) return c;
    }
    if (a.order !== b.order) return a.order - b.order;
    return b.seq - a.seq;
  }

  function comparePlace(x, y) {
    if (!x || !y) return x ? -1 : y ? 1 : 0; // a selection we lost track of sorts last
    try {
      return x.compareBoundaryPoints(Range.START_TO_START, y) || x.compareBoundaryPoints(Range.END_TO_END, y);
    } catch {
      return 0; // ranges in different trees — fall through to the next tie-break
    }
  }

  // The port's reply handler. Shared, because a restored run needs one too:
  // it was created with onMsg null, so re-answering its quiz hit
  // addListener(null) and threw before anything was sent — the run sat in
  // "grading answers" with no request ever made.
  function portHandler(runObj) {
    return (m) => {
      if (m.t === 'error') {
        runObj.inflight = false;
        settle(runObj);
        setError(runObj, m.error);
        markUnreadIfHidden(runObj);
        if (runObj.recordPending) dropPending(runObj);
        if (runObj.quiz) reviveQuiz(runObj); // grading failed — let the user retry
      } else if (m.t === 'retrying') {
        // The worker hit a retryable error and is waiting before the next try.
        const secs = Math.max(1, Math.round(m.delayMs / 1000));
        startWait(runObj, `${m.reason} — retrying in ${secs}s (${m.attempt}/${m.max})`);
      } else if (m.t === 'done') {
        runObj.inflight = false;
        settle(runObj);
        markDone(runObj);
        markUnreadIfHidden(runObj);
        runObj.lastRaw = m.text;
        anchors?.update(runObj.aid, { canCopy: true });
        if (m.title) setTitle(runObj, m.title);
        runObj.els.status.style.display = 'none';
        showBody(runObj, md2html(m.text));
        addStats(runObj, m.stats);
        finishRecord(runObj, { result: m.text });
      } else if (m.t === 'questions') {
        // Quiz phase one done. Keep the port open for the grading phase —
        // but stop heartbeating; no reason to pin the worker alive while
        // the user thinks about their answers.
        runObj.inflight = false;
        stopTimer(runObj);
        stopHb(runObj);
        runObj.state = 'ready';
        updateDot(runObj);
        markUnreadIfHidden(runObj);
        if (m.title) setTitle(runObj, m.title);
        addStats(runObj, m.stats);
        runObj.els.status.style.display = 'none';
        renderQuizForm(runObj, m.questions);
        // Recorded before it is answered: an unanswered quiz is still
        // something you pulled off this page, and the questions are the part
        // worth keeping. Attempts are appended to it as rounds.
        finishRecord(runObj, { questions: m.questions, rounds: [] });
      } else if (m.t === 'graded') {
        runObj.lastCallStats = m.stats || null; // this attempt's grading call, for its round
        runObj.inflight = false;
        settle(runObj);
        markDone(runObj);
        markUnreadIfHidden(runObj);
        addStats(runObj, m.stats);
        renderGrades(runObj, mergeGrades(runObj, m.results));
      }
  };
  }

  // resume: a history record left pending when its page closed mid-request.
  // It is re-sent with its stored input, under the same record, as a chip.
  async function run({ mode, source, maxChars, text: providedText, resume = null }) {
    // Grab the passage while the selection is still live: it's what the page marks point at.
    // A resumed run has no live selection; its passage comes back from the record.
    const sel = resume ? null : window.getSelection();
    const selRange = resume
      ? (resume.isPage ? null : findRange(resume.anchorText))
      : sel && sel.rangeCount && !sel.isCollapsed && !inOwnUi(sel.anchorNode) && !inOwnUi(sel.focusNode)
        ? sel.getRangeAt(0).cloneRange()
        : null;
    const isSelection = resume ? !resume.isPage
      : providedText != null || source === 'selection' || (source === 'auto' && !!selRange);
    hidePalette();

    const runObj = {
      port: null, timer: null, hbTimer: null, lastRaw: '',
      collapsed: false, state: 'running', inflight: false, isQuiz: mode.kind === 'quiz' || mode.id === 'quiz',
      statsAcc: null, note: '', text: '', quiz: null, onMsg: null, aid: 0,
      isPage: !isSelection, range: selRange, order: mode.order ?? Number.MAX_SAFE_INTEGER, seq: ++runSeq,
      // Plain text of the passage, not the markdown that goes to the model:
      // re-anchoring on a later visit searches the DOM, which has neither
      // markdown syntax nor Turndown's transformations.
      anchorText: resume ? resume.anchorText || '' : selRange ? selRange.toString().trim() : '',
      mode, restored: false, historyId: resume?.id || null, recordPending: !!resume
    };
    const at = runs.findIndex((r) => compareRuns(runObj, r) < 0);
    runs.splice(at < 0 ? runs.length : at, 0, runObj);
    runObj.els = createPanel(runObj, mode, runs[runs.indexOf(runObj) + 1]?.els.panel);
    if (!isSelection) runObj.els.panel.classList.add('is-page');
    runObj.aid = ++anchorSeq;
    anchors?.add({
      id: runObj.aid, color: mode.color, range: selRange, isPage: !isSelection, emoji: mode.emoji, mode: mode.title,
      cardEl: runObj.els.panel,
      cb: {
        onExpand: () => openSquint(runObj),
        onExpandView: () => openLargeView(runObj),
        onCopy: () => copyResult(runObj),
        onDelete: () => closeRun(runObj),
        onAutoCollapse: () => collapse(runObj)
      }
    });
    // A resumed run arrives on page load, possibly several at once: it waits as
    // a chip rather than opening over the page.
    if (resume) setCollapsed(runObj, true);
    else expandOnly(runObj);
    updateDot(runObj);

    let text = providedText != null ? providedText : getText(source);
    if (!text) {
      setError(runObj, 'Nothing to read on this page.');
      return;
    }
    setTitle(runObj, resume?.title || placeholderTitle(isSelection ? text : (document.title || location.hostname)), true);
    if (resume) {
      runObj.note = resume.note || ''; // already truncated when it was first sent
    } else if (maxChars > 0 && text.length > maxChars) {
      text = text.slice(0, maxChars);
      runObj.note = `truncated to ${maxChars.toLocaleString()} characters`;
    }
    runObj.text = text;

    runObj.els.sent.style.display = 'block';
    runObj.els.sent.open = false;
    runObj.els.sentSum.textContent = `sent text · ${text.length.toLocaleString()} chars${runObj.note ? ' (truncated)' : ''}`;
    runObj.els.sentBody.textContent = text;

    runObj.onMsg = portHandler(runObj);

    // Recorded as the request goes out, not when it comes back: if the page
    // closes first, the next visit finds this pending record and sends it again.
    if (!resume) {
      recordRun(runObj, runObj.isQuiz ? { status: 'pending', questions: [], rounds: [] } : { status: 'pending' });
      runObj.recordPending = true;
    }

    // A fresh panel is already in the waiting state (skeleton visible, body
    // empty) — only the live elapsed-time label needs driving.
    startWait(runObj, 'waiting for response');
    sendRequest(runObj, { type: 'llm', mode: mode.id, text });
  }

  // Connect the run's port if needed (MV3 may have idle-killed the worker
  // between quiz phases) and send one request, heartbeating while it is in
  // flight so the worker survives slow local models.
  function connect(runObj) {
    const port = chrome.runtime.connect({ name: 'squint' });
    runObj.port = port;
    port.onMessage.addListener(runObj.onMsg);
    port.onDisconnect.addListener(() => {
      if (runObj.port !== port) return; // we disconnected it ourselves
      runObj.port = null;
      stopHb(runObj);
      if (!runObj.inflight) return; // idle disconnect between quiz phases — harmless
      runObj.inflight = false;
      stopTimer(runObj);
      setError(runObj, 'The extension background worker went away mid-request — try again. If it repeats, the extension was reloaded or updated; reload this page once.');
      if (runObj.quiz) reviveQuiz(runObj);
    });
    return port;
  }

  function sendRequest(runObj, msg) {
    if (!contextAlive()) {
      settle(runObj);
      setError(runObj, 'Squint was reloaded or updated — reload this page to use it here.');
      return;
    }
    if (!runObj.port) {
      try {
        connect(runObj);
      } catch (e) {
        runObj.inflight = false;
        settle(runObj);
        setError(runObj, `Could not open a channel to the extension worker (${e.message || e}) — reload this page.`);
        if (runObj.quiz) reviveQuiz(runObj);
        return;
      }
    }
    runObj.inflight = true;
    startHb(runObj);
    // The worker is idle-killed between quiz phases while you answer, so the
    // port we are holding may already be dead — and onDisconnect does not
    // always land before the next send. An unguarded postMessage would throw
    // here, leaving the run marked in-flight with nothing actually sent and
    // the elapsed timer counting up forever. One reconnect, then give up
    // loudly rather than silently.
    try {
      runObj.port.postMessage(msg);
      return;
    } catch {
      console.warn('[Squint] port was dead on send — reconnecting');
    }
    runObj.port = null;
    try {
      connect(runObj).postMessage(msg);
    } catch (e) {
      runObj.inflight = false;
      settle(runObj);
      setError(runObj, `Could not reach the extension background worker (${e.message || e}) — try again, or reload this page.`);
      if (runObj.quiz) reviveQuiz(runObj);
    }
  }

  function settle(runObj) {
    stopTimer(runObj);
    stopHb(runObj);
    const port = runObj.port;
    if (port) {
      runObj.port = null;
      try { port.disconnect(); } catch { /* already gone */ }
    }
  }

  function markDone(runObj) {
    runObj.state = 'done';
    updateDot(runObj);
    runObj.els.panel.classList.add('done');
  }

  function startWait(runObj, label) {
    stopTimer(runObj);
    const t0 = Date.now();
    const paint = () => {
      const s = ((Date.now() - t0) / 1000).toFixed(1);
      runObj.els.msg.textContent = `${label} · ${s}s${runObj.note ? ` (${runObj.note})` : ''}`;
    };
    paint();
    runObj.timer = setInterval(paint, 100);
  }

  function startHb(runObj) {
    stopHb(runObj);
    runObj.hbTimer = setInterval(() => {
      try {
        runObj.port.postMessage({ type: 'hb' });
      } catch {
        stopHb(runObj);
      }
    }, 20000);
  }

  function stopTimer(runObj) {
    if (runObj.timer) {
      clearInterval(runObj.timer);
      runObj.timer = null;
    }
  }

  function stopHb(runObj) {
    if (runObj.hbTimer) {
      clearInterval(runObj.hbTimer);
      runObj.hbTimer = null;
    }
  }

  // --- Quiz mode (interactive two-phase run) ---------------------------

  function renderQuizForm(runObj, questions) {
    const form = document.createElement('div');
    form.className = 'quiz';
    // Keep keystrokes in the answer boxes away from the page's hotkey
    // handlers (and our own Escape/selection listeners).
    form.addEventListener('keydown', (e) => e.stopPropagation());
    form.addEventListener('keyup', (e) => e.stopPropagation());

    questions.forEach((q, i) => {
      const block = document.createElement('div');
      block.className = 'q';
      const label = document.createElement('div');
      label.className = 'q-text';
      label.textContent = `${i + 1}. ${q.q}`;
      block.appendChild(label);
      if (q.type === 'mc') {
        const choices = document.createElement('div');
        choices.className = 'choices';
        for (const c of q.choices) {
          const row = document.createElement('label');
          const radio = document.createElement('input');
          radio.type = 'radio';
          // Per-run group name: every panel shares one shadow root, so plain
          // `q0` would tie two concurrent quizzes into one radio group.
          radio.name = `sq${runObj.aid}q${i}`;
          radio.value = c;
          row.appendChild(radio);
          row.appendChild(document.createTextNode(c));
          choices.appendChild(row);
        }
        block.appendChild(choices);
      } else {
        const ta = document.createElement('textarea');
        ta.rows = 2;
        ta.placeholder = 'your answer…';
        block.appendChild(ta);
      }
      const verdict = document.createElement('div');
      verdict.className = 'verdict';
      block.appendChild(verdict);
      form.appendChild(block);
    });

    const check = document.createElement('button');
    check.className = 'check';
    check.textContent = 'Check answers';
    check.addEventListener('click', () => submitQuiz(runObj));
    form.appendChild(check);

    runObj.quiz = { questions, form, check, items: null, graded: null, asked: null };
    showBody(runObj, null, form);
  }

  function submitQuiz(runObj) {
    const { questions, form, check } = runObj.quiz;
    const blocks = form.querySelectorAll('.q');
    const items = questions.map((q, i) => {
      const answer = q.type === 'mc'
        ? blocks[i].querySelector('input:checked')?.value || ''
        : blocks[i].querySelector('textarea').value.trim();
      return { q: q.q, type: q.type, choices: q.choices, answer };
    });
    runObj.quiz.items = items;
    runObj.lastCallStats = null; // an all-multiple-choice attempt makes no call to cost anything
    check.disabled = true;
    for (const el of form.querySelectorAll('input, textarea')) el.disabled = true;

    // Multiple choice came with its correct choice, so it is graded here.
    // Only the open-ended answers (and any mc the model left unmarked) go to
    // the model.
    const asked = [];
    runObj.quiz.graded = questions.map((q, i) => {
      const local = gradeChoice(q, items[i].answer);
      if (!local) asked.push(i);
      return local;
    });
    runObj.quiz.asked = asked;
    if (!asked.length) {
      settle(runObj); // nothing left to ask the model — release the idle port
      markDone(runObj);
      renderGrades(runObj, runObj.quiz.graded);
      return;
    }

    runObj.state = 'running';
    updateDot(runObj);
    runObj.els.skel.style.display = 'none';
    runObj.els.msg.classList.remove('error');
    runObj.els.status.style.display = 'block';
    startWait(runObj, 'grading answers');
    sendRequest(runObj, { type: 'grade', text: runObj.text, items: asked.map((i) => items[i]) });
  }

  // null means "the model has to judge this one": open-ended, or an mc the
  // question-generation call didn't mark an answer for.
  function gradeChoice(q, answer) {
    if (q.type !== 'mc' || q.answer == null) return null;
    const correct = q.choices[q.answer];
    if (answer === correct) return { verdict: 'correct', comment: '' };
    return { verdict: 'incorrect', comment: `The answer is “${correct}”.` };
  }

  // Slot the model's verdicts back into the questions it was asked about.
  function mergeGrades(runObj, results) {
    const merged = runObj.quiz.graded.slice();
    runObj.quiz.asked.forEach((qi, i) => { merged[qi] = results[i]; });
    return merged;
  }

  // Grading failed — bring the form back to life so Check answers can retry.
  function reviveQuiz(runObj) {
    const { form, check } = runObj.quiz;
    check.disabled = false;
    for (const el of form.querySelectorAll('input, textarea')) el.disabled = false;
  }

  const VERDICT_LABEL = { correct: '✓ correct', partial: '~ partial', incorrect: '✗ incorrect' };

  function renderGrades(runObj, results) {
    const { questions, form, check, items } = runObj.quiz;
    runObj.els.status.style.display = 'none';
    check.style.display = 'none';
    const blocks = form.querySelectorAll('.q');
    let right = 0;
    results.forEach((r, i) => {
      if (r.verdict === 'correct') right++;
      const v = blocks[i].querySelector('.verdict');
      v.className = `verdict on v-${r.verdict}`;
      v.innerHTML = `<b class="vb">${VERDICT_LABEL[r.verdict]}</b> ${escHtml(r.comment)}`;
    });
    const score = document.createElement('div');
    score.className = 'score';
    score.textContent = `${right}/${results.length} correct`;
    form.appendChild(score);
    runObj.lastRaw = questions
      .map((q, i) => {
        const lines = [`${i + 1}. ${q.q}`];
        if (q.type === 'mc') lines.push(...q.choices.map((c) => `   - ${c}`));
        lines.push(`   your answer: ${items[i].answer || '(no answer)'}`);
        lines.push(`   ${results[i].verdict}${results[i].comment ? ` — ${results[i].comment}` : ''}`);
        return lines.join('\n');
      })
      .join('\n\n');
    // A quiz is recorded once it has been answered: an ungraded form is not
    // yet a thing you read, and the graded transcript is what is worth keeping.
    // `replaying` is a restored round being redrawn, not a new attempt.
    if (!runObj.replaying) {
      recordRound(runObj, {
        at: Date.now(),
        items,
        results,
        score: `${right}/${results.length}`,
        transcript: runObj.lastRaw,
        stats: runObj.lastCallStats || null
      });
    }
  }

  // Quiz runs make two LLM calls — accumulate so the footer shows totals.
  function addStats(runObj, stats) {
    if (!stats) return;
    const a = runObj.statsAcc ||= { model: null, provider: null, ms: 0, inputTokens: null, outputTokens: null, reasoningTokens: null, cost: null };
    a.model = stats.model || a.model;
    a.provider = stats.provider || a.provider;
    a.ms += stats.ms || 0;
    if (stats.cost != null) a.cost = (a.cost || 0) + stats.cost;
    for (const k of ['inputTokens', 'outputTokens', 'reasoningTokens']) {
      if (stats[k] != null) a[k] = (a[k] || 0) + stats[k];
    }
    renderStats(runObj, a, runObj.note);
  }

  // Two groups, not one run-on line: what the run cost on the left, what
  // produced it on the right. A long model id then wraps as its own unit
  // instead of dragging the numbers around with it.
  // Dollars, with enough places that a fraction of a cent is not shown as $0.00.
  function formatCost(c) {
    if (c === 0) return '$0';
    // Under a cent: two significant figures ($0.0035). Under a dollar: cents,
    // plus a third place only when it carries something ($0.035, not $0.500).
    if (c < 0.01) return `$${Number(c.toPrecision(2))}`;
    if (c < 1) return `$${c.toFixed(3).replace(/0$/, '')}`;
    return `$${c.toFixed(2)}`;
  }

  function renderStats(runObj, stats, note, stamp) {
    const cost = [];
    if (stats) {
      if (stats.inputTokens != null) cost.push(`↑ ${stats.inputTokens.toLocaleString()} in`);
      if (stats.outputTokens != null) cost.push(`↓ ${stats.outputTokens.toLocaleString()} out`);
      if (stats.reasoningTokens) cost.push(`∴ ${stats.reasoningTokens.toLocaleString()} thinking`);
      if (stats.ms) cost.push(`${(stats.ms / 1000).toFixed(1)}s`);
      if (stats.cost != null) cost.push(formatCost(stats.cost));
    }
    const who = [];
    if (stats?.model) who.push(stats.model);
    if (stamp) who.push(stamp);
    if (note) who.push(note);
    if (!cost.length && !who.length) return;
    runObj.els.ft.textContent = '';
    for (const [cls, parts] of [['ft-cost', cost], ['ft-who', who]]) {
      if (!parts.length) continue;
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = parts.join('  ·  ');
      runObj.els.ft.appendChild(span);
    }
    runObj.els.ft.style.display = 'flex';
  }

  function setError(runObj, text) {
    stopTimer(runObj);
    runObj.state = 'error';
    updateDot(runObj);
    runObj.els.skel.style.display = 'none';
    runObj.els.msg.classList.add('error');
    runObj.els.msg.innerHTML = `<b class="err">Error</b> ${escHtml(text)}`;
  }

  function escHtml(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  // Minimal markdown → HTML (escaped first, so model output can't inject markup).
  // --- Local history ---------------------------------------------------
  // Runs are kept on-device so the history page can list them and so
  // revisiting a page can bring its squints back. The content script cannot
  // reach storage (it is restricted to TRUSTED_CONTEXTS), so background writes.

  function recordRun(runObj, extra) {
    if (runObj.restored) return; // came from history; do not write it back
    const mode = runObj.mode || {};
    // Held on the run so deleting the card can delete the same record.
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    runObj.historyId = id;
    chrome.runtime.sendMessage({
      type: 'record',
      url: location.href,
      run: {
        id,
        at: Date.now(),
        pageTitle: document.title || location.hostname,
        mode: mode.id,
        modeTitle: mode.title,
        emoji: mode.emoji,
        color: mode.color,
        kind: mode.kind || null,
        isPage: runObj.isPage,
        title: runObj.els.ttl.textContent || '',
        excerpt: runObj.text,
        anchorText: runObj.anchorText,
        note: runObj.note,
        // Accumulated, so a quiz records the total across both of its calls.
        stats: runObj.statsAcc,
        ...extra
      }
    }).catch(() => {}); // history is best-effort; never break a run over it
  }

  // Finished while folded away as a chip: badge it, so a result the user did
  // not watch arrive is not missed. Watching the open card or the large
  // overlay needs no badge. Opening the squint clears it (anchors.setOpen).
  function markUnreadIfHidden(runObj) {
    if (runObj.collapsed && overlay?.run !== runObj) anchors?.update(runObj.aid, { unread: true });
  }

  // A pending record becomes the finished one — same id, so history and other
  // tabs see one squint rather than a placeholder plus a result.
  function finishRecord(runObj, patch) {
    runObj.recordPending = false;
    if (!runObj.historyId || !contextAlive()) return;
    chrome.runtime.sendMessage({
      type: 'updateRecord',
      id: runObj.historyId,
      patch: { ...patch, status: 'done', title: runObj.els.ttl.textContent || '', stats: runObj.statsAcc }
    }).catch(() => {});
  }

  // A run the backend refused even after retries leaves no pending record:
  // resuming it on every visit would only repeat the failure (a bad key, a
  // model that no longer exists). A page closing mid-request never gets here —
  // no error arrives — so that record stays pending and is resumed.
  function dropPending(runObj) {
    runObj.recordPending = false;
    const id = runObj.historyId;
    if (!id || !contextAlive()) return;
    runObj.historyId = null; // or the delete broadcast would close this very card
    chrome.runtime.sendMessage({ type: 'forgetHistory', id }).catch(() => {});
  }

  // One attempt at an already-recorded quiz. Restored quizzes record rounds
  // too — that is the point of re-answering one — so this deliberately does
  // not skip `restored` runs the way recordRun does.
  function recordRound(runObj, round) {
    if (!runObj.historyId || !contextAlive()) return;
    chrome.runtime.sendMessage({ type: 'recordRound', id: runObj.historyId, round }).catch(() => {});
  }

  // Re-anchor a stored passage by its text. Whitespace is ignored on both
  // sides, not merely collapsed: Range.toString() inserts line breaks at block
  // boundaries that do not exist when the page's text nodes are read in order,
  // so a selection spanning more than one paragraph could never match. Every
  // kept character carries the node and offset it came from, so a hit maps
  // straight back to a Range. Returns null when the passage is gone — the
  // squint still comes back, just anchored to the page instead.
  const ANCHOR_SCAN_MAX = 600000; // stop walking absurdly large pages
  const isSpace = (c) => c === ' ' || c === '\n' || c === '\t' || c === '\r' || c === '\f' || c === '\v' || c === '\u00a0';

  function findRange(needle) {
    let want = '';
    for (const c of needle || '') if (!isSpace(c)) want += c;
    if (want.length < 8) return null; // too short to land on a unique spot

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, {
      acceptNode: (n) => {
        if (!n.nodeValue.trim() || inOwnUi(n)) return NodeFilter.FILTER_REJECT;
        const p = n.parentElement;
        if (!p || ['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA'].includes(p.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    let flat = '';
    const nodes = [];
    const offsets = [];
    for (let n = walker.nextNode(); n && flat.length < ANCHOR_SCAN_MAX; n = walker.nextNode()) {
      const v = n.nodeValue;
      for (let i = 0; i < v.length; i++) {
        if (isSpace(v[i])) continue;
        flat += v[i];
        nodes.push(n);
        offsets.push(i);
      }
    }
    const at = flat.indexOf(want);
    if (at < 0) return null;
    const last = at + want.length - 1;
    try {
      const range = document.createRange();
      range.setStart(nodes[at], offsets[at]);
      range.setEnd(nodes[last], offsets[last] + 1);
      return range.toString().trim() ? range : null;
    } catch {
      return null;
    }
  }

  // Rebuild a finished squint from a history record: a panel with its result
  // already in it, collapsed to a chip, and no LLM call.
  function restoreRun(rec) {
    const mode = {
      id: rec.mode, emoji: rec.emoji || '🔍', title: rec.modeTitle || rec.mode || 'Squint',
      color: rec.color, kind: rec.kind, order: Number.MAX_SAFE_INTEGER
    };
    const range = rec.isPage ? null : findRange(rec.anchorText);
    const isQuiz = rec.kind === 'quiz' && Array.isArray(rec.questions) && rec.questions.length > 0;
    const round = isQuiz ? latestRound(rec) : null;
    const runObj = {
      port: null, timer: null, hbTimer: null, lastRaw: (isQuiz ? round?.transcript : rec.result) || '',
      collapsed: true, state: 'done', inflight: false, isQuiz,
      statsAcc: null, note: rec.note || '', text: rec.excerpt || '', quiz: null, onMsg: null, aid: 0,
      isPage: !!rec.isPage, range, order: mode.order, seq: ++runSeq,
      anchorText: rec.anchorText || '', mode, restored: true, historyId: rec.id
    };
    runObj.onMsg = portHandler(runObj); // re-answering a restored quiz needs it
    const at = runs.findIndex((r) => compareRuns(runObj, r) < 0);
    runs.splice(at < 0 ? runs.length : at, 0, runObj);
    runObj.els = createPanel(runObj, mode, runs[runs.indexOf(runObj) + 1]?.els.panel);
    if (runObj.isPage) runObj.els.panel.classList.add('is-page');
    runObj.aid = ++anchorSeq;
    anchors?.add({
      id: runObj.aid, color: mode.color, range, isPage: runObj.isPage, emoji: mode.emoji, mode: mode.title,
      cardEl: runObj.els.panel,
      cb: {
        onExpand: () => openSquint(runObj),
        onExpandView: () => openLargeView(runObj),
        onCopy: () => copyResult(runObj),
        onDelete: () => closeRun(runObj),
        onAutoCollapse: () => collapse(runObj)
      }
    });
    setCollapsed(runObj, true);
    setTitle(runObj, rec.title || placeholderTitle(rec.excerpt || rec.pageTitle || ''));
    markDone(runObj);
    anchors?.update(runObj.aid, { canCopy: !!runObj.lastRaw });
    runObj.els.status.style.display = 'none';
    if (isQuiz) restoreQuiz(runObj, rec, round);
    else showBody(runObj, md2html(rec.result || ''));
    if (rec.excerpt) {
      runObj.els.sent.style.display = 'block';
      runObj.els.sent.open = false;
      runObj.els.sentSum.textContent = `sent text · ${rec.excerpt.length.toLocaleString()} chars${rec.note ? ' (truncated)' : ''}`;
      runObj.els.sentBody.textContent = rec.excerpt;
    }
    renderRestoredFooter(runObj, rec);
    return runObj;
  }

  // A restored quiz is a live form again: leaving it blank lets you re-answer,
  // which appends another round to the same record. With restoreQuizAnswers on
  // (and something to replay), the last attempt is filled back in and graded
  // instead, and `replaying` keeps that redraw from being recorded as a new
  // attempt.
  function restoreQuiz(runObj, rec, round) {
    renderQuizForm(runObj, rec.questions);
    if (!round || !quizAnswersRestore) return;
    const { form, check } = runObj.quiz;
    const blocks = form.querySelectorAll('.q');
    rec.questions.forEach((q, i) => {
      const given = round.items?.[i]?.answer || '';
      if (!given) return;
      if (q.type === 'mc') {
        for (const input of blocks[i].querySelectorAll('input')) input.checked = input.value === given;
      } else {
        const ta = blocks[i].querySelector('textarea');
        if (ta) ta.value = given;
      }
    });
    runObj.quiz.items = round.items || [];
    check.disabled = true;
    for (const el of form.querySelectorAll('input, textarea')) el.disabled = true;
    runObj.replaying = true;
    try {
      renderGrades(runObj, round.results || []);
    } finally {
      runObj.replaying = false;
    }
    addRetry(runObj, rec);
  }

  // Answer it again — a fresh form on the same record, so the new attempt
  // lands as another round beside the old ones.
  function addRetry(runObj, rec) {
    const again = document.createElement('button');
    again.className = 'check again';
    again.textContent = `Answer again (attempt ${(rec.rounds?.length || 0) + 1})`;
    again.addEventListener('click', () => {
      restoreQuiz(runObj, rec, null);
    });
    runObj.quiz.form.appendChild(again);
  }

  function renderRestoredFooter(runObj, rec) {
    const when = new Date(rec.at || Date.now());
    const stamp = `${when.toLocaleDateString()} ${when.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
    if (rec.stats) runObj.statsAcc = rec.stats;
    renderStats(runObj, rec.stats, rec.note, stamp);
  }

  // A passage may not exist yet at load: pages lazy-load, hydrate, and replace
  // text nodes well after the load event, which silently leaves a squint with
  // no highlight — the inconsistent case, since it depends on how fast the
  // page settled. Watch for DOM changes and re-anchor anything still missing
  // its passage, bounded in both time and attempts so an animated page cannot
  // keep this running.
  const REANCHOR_WINDOW_MS = 10000;
  const REANCHOR_MAX_TRIES = 12;

  function watchForPassages(pending) {
    if (!pending.length || typeof MutationObserver === 'undefined') return;
    let tries = 0;
    let scheduled = false;
    const stop = () => {
      observer.disconnect();
      clearTimeout(timer);
    };
    const attempt = () => {
      scheduled = false;
      tries++;
      for (const runObj of pending.slice()) {
        if (!runs.includes(runObj)) {
          pending.splice(pending.indexOf(runObj), 1);
          continue;
        }
        if (anchors?.anchored(runObj.aid)) {
          pending.splice(pending.indexOf(runObj), 1);
          continue;
        }
        const range = findRange(runObj.anchorText);
        if (!range) continue;
        runObj.range = range;
        anchors?.setRange(runObj.aid, range);
        pending.splice(pending.indexOf(runObj), 1);
      }
      if (!pending.length || tries >= REANCHOR_MAX_TRIES) stop();
    };
    const observer = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(attempt, 250); // let a burst of mutations finish first
    });
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    const timer = setTimeout(stop, REANCHOR_WINDOW_MS);
  }

  // Quiz runs are recorded but not restored: their value is answering them,
  // and a re-rendered form with no grading state would be a worse artifact
  // than a fresh run.
  async function restoreForThisPage() {
    if (!contextAlive()) return;
    let resp;
    try {
      resp = await chrome.runtime.sendMessage({ type: 'historyFor', url: location.href });
    } catch {
      return; // worker asleep or extension reloaded — nothing to restore
    }
    quizAnswersRestore = resp?.restoreQuizAnswers !== false;
    const all = resp?.runs || [];
    const runsToRestore = all.filter((r) => r.status !== 'pending' && (r.kind === 'quiz' ? r.questions?.length : r.result));
    const toResume = all.filter((r) => r.status === 'pending');
    if (!runsToRestore.length && !toResume.length) return;
    const info = await fetchModes(); // presentation settings, so restored chips animate correctly
    const pending = [];
    for (const rec of runsToRestore.slice().reverse()) {
      try {
        const runObj = restoreRun(rec);
        // Wanted a passage but could not find one yet — keep looking.
        if (runObj && !runObj.isPage && runObj.anchorText && !runObj.range) pending.push(runObj);
      } catch (e) {
        console.warn('[Squint] could not restore a squint', e);
      }
    }
    // Interrupted runs go out again, as chips, under their existing records.
    // One whose mode has since been deleted, or that has no stored input,
    // cannot be re-run, so its record is dropped rather than left pending.
    for (const rec of toResume) {
      const mode = info?.modes?.find((m) => m.id === rec.mode);
      if (!mode || !rec.excerpt) {
        chrome.runtime.sendMessage({ type: 'forgetHistory', id: rec.id }).catch(() => {});
        continue;
      }
      try {
        run({ mode, text: rec.excerpt, resume: rec }).then(() => {
          const runObj = runs.find((r) => r.historyId === rec.id);
          if (runObj && !runObj.isPage && runObj.anchorText && !runObj.range) watchForPassages([runObj]);
        });
      } catch (e) {
        console.warn('[Squint] could not resume a squint', e);
      }
    }
    syncOpen();
    watchForPassages(pending);
  }

  // Content scripts run at document_idle, but a page that is still laying out
  // will move the text the passages anchor to. One frame after load is enough
  // for the common case, and re-anchoring is best-effort anyway.
  if (document.readyState === 'complete') requestAnimationFrame(() => restoreForThisPage());
  else window.addEventListener('load', () => requestAnimationFrame(() => restoreForThisPage()), { once: true });

  function inline(s) {
    return s
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, '$1<em>$2</em>');
  }
  function md2html(src) {
    const lines = escHtml(src).split('\n');
    const out = [];
    let list = null;
    let inCode = false;
    const closeList = () => {
      if (list) { out.push(`</${list}>`); list = null; }
    };
    for (const line of lines) {
      if (/^```/.test(line.trim())) {
        if (inCode) { out.push('</code></pre>'); inCode = false; }
        else { closeList(); out.push('<pre><code>'); inCode = true; }
        continue;
      }
      if (inCode) { out.push(line); continue; }
      const t = line.trim();
      if (!t) { closeList(); continue; }
      let m;
      if ((m = t.match(/^#{1,6}\s+(.*)/))) {
        closeList();
        out.push(`<h3>${inline(m[1])}</h3>`);
      } else if ((m = t.match(/^[-*•]\s+(.*)/))) {
        if (list !== 'ul') { closeList(); out.push('<ul>'); list = 'ul'; }
        out.push(`<li>${inline(m[1])}</li>`);
      } else if ((m = t.match(/^\d+[.)]\s+(.*)/))) {
        if (list !== 'ol') { closeList(); out.push('<ol>'); list = 'ol'; }
        out.push(`<li>${inline(m[1])}</li>`);
      } else {
        closeList();
        out.push(`<p>${inline(t)}</p>`);
      }
    }
    if (inCode) out.push('</code></pre>');
    closeList();
    return out.join('\n');
  }
})();
