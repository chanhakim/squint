import {
  getSettings, chatCompletion, allModes, modeLabel, HttpError, QUIZ_GRADE_PROMPT, extractJson,
  TITLE_INSTRUCTION_TEXT, TITLE_INSTRUCTION_JSON, FORMAT_INSTRUCTION, splitTitle, cleanTitle,
  addHistory, addRound, updateHistory, readHistory, historyForUrl, removeHistory, historyUrlKey, onlyHistoryChanged, trimHistory
} from './shared.js';

async function rebuildMenus() {
  const settings = await getSettings();
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: 'sel', title: 'Squint at selection', contexts: ['selection'] });
    chrome.contextMenus.create({ id: 'page', title: 'Squint at page', contexts: ['page'] });
    for (const m of allModes(settings)) {
      chrome.contextMenus.create({ id: `sel:${m.id}`, parentId: 'sel', title: modeLabel(m), contexts: ['selection'] });
      chrome.contextMenus.create({ id: `page:${m.id}`, parentId: 'page', title: modeLabel(m), contexts: ['page'] });
    }
  });
}

// Keep the API key out of reach of content scripts, which run on every page
// and parse hostile HTML. Only extension pages (background, popup, options)
// can read storage; content.js gets settings changes via messages instead.
// Firefox has no setAccessLevel, and calling it unguarded would throw and take
// the whole worker down; there content scripts can read storage regardless.
if (chrome.storage.local.setAccessLevel) {
  chrome.storage.local
    .setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' })
    .catch((e) => console.warn('[Squint] could not restrict storage access level', e));
} else {
  console.warn('[Squint] this browser cannot restrict storage to extension pages');
}

// A squint deleted anywhere disappears everywhere: open tabs showing that card
// drop it, so the page and the history page never disagree. Omitting the id
// means everything was cleared.
async function broadcastHistoryRemoved(id) {
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  const m = { type: 'historyRemoved', id: id ?? null, all: id == null };
  for (const t of tabs) chrome.tabs.sendMessage(t.id, m).catch(() => {});
}

async function notifyTabsSettingsChanged() {
  const { animationSpeed, reduceMotion } = await getSettings();
  const tabs = await chrome.tabs.query({ url: ['http://*/*', 'https://*/*'] });
  for (const t of tabs) chrome.tabs.sendMessage(t.id, { type: 'settingsChanged', animationSpeed, reduceMotion }).catch(() => {});
}

chrome.runtime.onInstalled.addListener(({ reason }) => {
  rebuildMenus();
  // Nothing works until a backend and model are chosen, so a fresh install
  // lands on that tab rather than leaving the first squint to fail.
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('options.html#api') });
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (onlyHistoryChanged(changes)) return; // a run was recorded, not a setting
  if (changes.historyMax) trimHistory().catch((e) => console.warn('[Squint] could not trim history', e));
  if (changes.customModes) rebuildMenus();
  notifyTabsSettingsChanged();
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const [parent, modeId] = String(info.menuItemId).split(':');
  if (!modeId || !tab?.id) return;
  start(tab.id, modeId, parent === 'sel' ? 'selection' : 'page');
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'run-default') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) start(tab.id, 'simplify', 'auto');
});

// The subset of a mode record that crosses into page contexts (palette
// buttons, run panels). One projection so the 'start' and 'modes' message
// shapes can't drift.
// `order` is the mode's position in the settings list; the content script uses it to order stacked squints.
const publicMode = (m, order) => ({ id: m.id, emoji: m.emoji, title: m.title, color: m.color, kind: m.kind, order });

// Content scripts only auto-inject into pages loaded after install; inject on demand otherwise.
async function ensureContent(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'ping' });
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: chrome.runtime.getManifest().content_scripts[0].js
      });
    } catch (e) {
      // Injection is the authoritative restricted-page detector (chrome://,
      // web store, blocked file: URLs, ...) — no URL sniffing needed.
      const err = new Error(`Chrome blocks extensions on this page (${e.message})`);
      err.restricted = true;
      throw err;
    }
  }
}

async function start(tabId, modeId, source) {
  const settings = await getSettings();
  const modes = allModes(settings);
  const order = modes.findIndex((m) => m.id === modeId);
  if (order < 0) return;
  await ensureContent(tabId);
  await chrome.tabs.sendMessage(tabId, {
    type: 'start',
    mode: publicMode(modes[order], order),
    maxChars: settings.maxChars,
    reduceMotion: settings.reduceMotion,
    animationSpeed: settings.animationSpeed,
    source
  });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const fail = (e) => sendResponse({ ok: false, restricted: !!e.restricted, error: String(e.message || e) });
  if (msg.type === 'record') {
    // The content script owns the page context (selection text, live title),
    // but cannot reach storage — it is restricted to TRUSTED_CONTEXTS.
    const url = sender?.tab?.url || msg.url || '';
    getSettings()
      .then((settings) => settings.keepHistory && addHistory({ ...msg.run, url, urlKey: historyUrlKey(url) }))
      .then(() => sendResponse({ ok: true }))
      .catch(fail);
    return true;
  }
  if (msg.type === 'run') {
    start(msg.tabId, msg.mode, msg.source)
      .then(() => sendResponse({ ok: true }))
      .catch(fail);
    return true;
  }
  if (msg.type === 'preview') {
    (async () => {
      await ensureContent(msg.tabId);
      return chrome.tabs.sendMessage(msg.tabId, { type: 'preview' });
    })()
      .then(sendResponse)
      .catch(fail);
    return true;
  }
  if (msg.type === 'updateRecord') {
    getSettings()
      .then((settings) => (settings.keepHistory ? updateHistory(msg.id, msg.patch) : false))
      .then((ok) => sendResponse({ ok }))
      .catch(fail);
    return true;
  }
  if (msg.type === 'recordRound') {
    getSettings()
      .then((settings) => (settings.keepHistory ? addRound(msg.id, msg.round) : 0))
      .then((rounds) => sendResponse({ ok: true, rounds }))
      .catch(fail);
    return true;
  }
  if (msg.type === 'history') {
    readHistory().then((runs) => sendResponse({ ok: true, runs })).catch(fail);
    return true;
  }
  if (msg.type === 'historyFor') {
    getSettings()
      .then(async (settings) => ({
        ok: true,
        runs: settings.restoreSquints ? await historyForUrl(msg.url) : [],
        // Refilling a quiz is a kind of restoring, so it cannot outlive it.
        restoreQuizAnswers: settings.restoreSquints && settings.restoreQuizAnswers
      }))
      .then(sendResponse)
      .catch(fail);
    return true;
  }
  if (msg.type === 'forgetHistory') {
    removeHistory(msg.id)
      .then(() => broadcastHistoryRemoved(msg.id))
      .then(() => sendResponse({ ok: true }))
      .catch(fail);
    return true;
  }
  if (msg.type === 'modes') {
    getSettings()
      .then((settings) => sendResponse({
        ok: true,
        maxChars: settings.maxChars,
        reduceMotion: settings.reduceMotion,
        animationSpeed: settings.animationSpeed,
        modes: allModes(settings).map(publicMode)
      }))
      .catch(fail);
    return true;
  }
});

// --- Quiz JSON parsing -------------------------------------------------

// Which choice the model marked correct, as an index. Tolerant of the shapes
// models reach for: the choice's own text, a 0- or 1-based number, a letter.
// -1 means "unusable" — that question falls back to model grading.
function answerIndex(raw, choices) {
  if (typeof raw === 'number' || typeof raw === 'string') {
    const s = String(raw).trim();
    if (!s) return -1;
    const exact = choices.findIndex((c) => c.toLowerCase() === s.toLowerCase());
    if (exact >= 0) return exact;
    const letter = /^\(?([a-z])[).:]?$/i.exec(s);
    if (letter) {
      const i = letter[1].toLowerCase().charCodeAt(0) - 97;
      if (i < choices.length) return i;
    }
    const n = Number(s);
    if (Number.isInteger(n)) {
      if (n >= 0 && n < choices.length) return n;
      if (n >= 1 && n <= choices.length) return n - 1;
    }
  }
  return -1;
}

// Tolerant of partial garbage: drops malformed questions, downgrades an mc
// question with too few usable choices to free-form, caps at 12. An mc
// question keeps the correct choice's index so the page can grade it without
// a model call; an unusable or missing answer just omits the field.
function parseQuestions(content) {
  const raw = extractJson(content)?.questions;
  const qs = (Array.isArray(raw) ? raw : [])
    .filter((q) => q && typeof q.q === 'string' && q.q.trim())
    .map((q) => {
      const choices = q.type === 'mc' && Array.isArray(q.choices)
        ? q.choices.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())
        : [];
      if (choices.length < 2) return { q: q.q.trim(), type: 'free' };
      const answer = answerIndex(q.answer, choices);
      return answer < 0
        ? { q: q.q.trim(), type: 'mc', choices }
        : { q: q.q.trim(), type: 'mc', choices, answer };
    })
    .slice(0, 12);
  if (!qs.length) throw new Error("The model didn't return valid quiz JSON — try again, or reset the Quiz prompt in Settings.");
  return qs;
}

function parseResults(content, n) {
  const raw = extractJson(content)?.results;
  if (!Array.isArray(raw) || raw.length !== n) {
    throw new Error("The model didn't return valid grading JSON — hit Check answers again.");
  }
  return raw.map((r) => ({
    verdict: ['correct', 'partial', 'incorrect'].includes(r?.verdict) ? r.verdict : 'partial',
    comment: typeof r?.comment === 'string' ? r.comment : ''
  }));
}

function gradeUser(text, items) {
  const qa = items
    .map((it, i) => {
      const choices = it.type === 'mc' && it.choices?.length ? `\nChoices: ${it.choices.join(' | ')}` : '';
      return `Q${i + 1}: ${it.q}${choices}\nAnswer: ${it.answer || '(no answer)'}`;
    })
    .join('\n\n');
  return `Here is the text:\n\n"""\n${text}\n"""\n\nGrade these answers:\n\n${qa}`;
}

// LLM request channel. The content script connects, sends a request, and
// receives done | questions | graded | error. Closing the panel disconnects
// the port, which aborts the in-flight fetch. A long-lived port (rather than
// one-shot sendMessage) lets the content script heartbeat it — MV3 idle-kills
// the service worker after ~30s otherwise, which local models can easily
// exceed. Quiz runs send two requests on the port: llm (generate questions),
// then grade (check the user's answers).
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== 'squint') return;
  const ctrl = new AbortController();
  const post = (m) => {
    try {
      port.postMessage(m);
    } catch {
      // port gone (panel closed) — abort handles the rest
    }
  };
  port.onDisconnect.addListener(() => ctrl.abort());
  port.onMessage.addListener(async (msg) => {
    if (msg.type !== 'llm' && msg.type !== 'grade') return;
    try {
      const settings = await getSettings();
      // Tell the card about each retry, so a slow recovery reads as one.
      const retry = { onRetry: (r) => post({ t: 'retrying', ...r }) };
      let out;
      if (msg.type === 'grade') {
        const { content, stats } = await chatCompletion(settings, QUIZ_GRADE_PROMPT, gradeUser(msg.text, msg.items), ctrl.signal, retry);
        out = { t: 'graded', results: parseResults(content, msg.items.length), stats };
      } else {
        const mode = allModes(settings).find((m) => m.id === msg.mode);
        if (!mode) throw new Error(`Unknown mode: ${msg.mode}`);
        const user = `Here is the text:\n\n"""\n${msg.text}\n"""`;
        const isQuiz = mode.kind === 'quiz';
        // Quiz output is parsed as JSON, so it skips the renderer rules.
        const system = isQuiz
          ? `${mode.prompt}\n\n${TITLE_INSTRUCTION_JSON}`
          : `${mode.prompt}\n\n${FORMAT_INSTRUCTION}\n\n${TITLE_INSTRUCTION_TEXT}`;
        const { content, stats } = await chatCompletion(settings, system, user, ctrl.signal, retry);
        if (isQuiz) {
          out = { t: 'questions', questions: parseQuestions(content), title: cleanTitle(extractJson(content)?.title), stats };
        } else {
          const { title, body } = splitTitle(content);
          out = { t: 'done', text: body, title, stats };
        }
      }
      post(out);
    } catch (e) {
      if (e?.name === 'AbortError') return; // panel closed mid-request
      let error;
      if (e instanceof HttpError) error = `Backend answered ${e.message}`;
      else if (e instanceof TypeError) error = `Could not reach the backend — is it running? (${e.message})`;
      else error = String(e.message || e);
      post({ t: 'error', error });
    }
  });
});
