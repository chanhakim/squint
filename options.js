import { MODES, DEFAULTS, PROVIDERS, providerById, getSettings, listModels, makeChip, normalizeBaseUrl, wireTabs } from './shared.js';

const settings = await getSettings();

const $ = (id) => document.getElementById(id);
// Per-model token limits from the last Detect, so Max output tokens can say
// what the model actually allows instead of leaving you to guess.
const limits = new Map();
// Declared up here, not beside the functions that use it: showLimits() runs
// during initial population, well above them, and a `let` read before its
// declaration throws — which aborted the module and left the prompt boxes
// empty.
let autoFilled = false;
// Each provider remembers its own key and model — and Custom its URL — so
// switching provider never throws away what was entered for another. Kept in
// memory while the page is open; written on Save (and at once for an
// OpenRouter key, which cannot be fetched a second time).
const profiles = structuredClone(settings.providers || {});
let current = settings.provider;
// Models from the last Detect, for the model picker, and its keyboard cursor.
let models = [];
let comboShown = [];
let comboActive = -1;
let comboChoosing = false;
// Filter only once the user types; opened by Detect, focus, or the arrow, it lists everything.
let comboFiltering = false;
// OpenRouter with a saved key shows "Connected"; Replace or "paste a key"
// reveals the key field instead.
let keyFieldForced = false;
// Models are detected on their own once a key (or Custom's URL) is in place;
// the counter drops an answer that arrives after the provider changed, and the
// timer waits for typing to stop.
let detectSeq = 0;
let detectTimer = 0;
// What to do for each provider, shown under the select. Links come from
// PROVIDERS in shared.js; this is the prose around them. Up here for the same
// reason as autoFilled: showProvider() reads it during initial population.
const GUIDES = {
  custom: ['Any OpenAI-compatible server: LiteLLM, vLLM, LM Studio, llama.cpp, or Ollama on another machine.',
    'Enter its base URL — usually ending in <code>/v1</code> — and a key only if the server asks for one.'],
  ollama: ['Install Ollama and pull a model, for example <code>ollama pull llama3.2</code>. No API key needed.',
    'If requests fail with <code>403</code>, restart Ollama with <code>OLLAMA_ORIGINS=chrome-extension://*</code> so it accepts extensions.'],
  openrouter: ['<b>Connect with OpenRouter</b> signs you in and creates a key for Squint, or paste a key you already have.'],
  anthropic: ['Create an API key in the Claude Console and paste it below. Squint uses Anthropic\'s OpenAI-compatible endpoint.'],
  openai: ['Create an API key on the OpenAI platform and paste it below.']
};
const status = $('status');

function setStatus(text, isError = false) {
  status.textContent = text;
  status.classList.toggle('error', isError);
}

// Build one textarea per mode.
const promptsDiv = $('prompts');
for (const m of MODES) {
  const head = document.createElement('div');
  head.className = 'prompt-head';
  const chip = makeChip(m);
  chip.classList.add('on');
  head.appendChild(chip);
  const reset = document.createElement('button');
  reset.className = 'small';
  reset.textContent = 'Reset to default';
  head.appendChild(reset);
  const ta = document.createElement('textarea');
  ta.id = `prompt-${m.id}`;
  ta.rows = 8;
  reset.addEventListener('click', () => { ta.value = m.prompt; });
  promptsDiv.append(head, ta);
}

// Custom modes editor.
function addCustomRow(m = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'custom-mode';
  wrap.dataset.id = m.id || '';
  wrap.innerHTML = `
    <div class="prompt-head">
      <input class="c-emoji" maxlength="4" placeholder="🔬" title="Emoji">
      <input class="c-title" placeholder="Mode name" title="Name">
      <input class="c-color" type="color" title="Highlighter color">
      <button class="small c-del">Delete</button>
    </div>
    <textarea class="c-prompt" rows="6" placeholder="System prompt for this mode…"></textarea>`;
  wrap.querySelector('.c-emoji').value = m.emoji || '';
  wrap.querySelector('.c-title').value = m.title || '';
  wrap.querySelector('.c-color').value = m.color || MODES[0].color;
  wrap.querySelector('.c-prompt').value = m.prompt || '';
  wrap.querySelector('.c-del').addEventListener('click', () => wrap.remove());
  $('custom').appendChild(wrap);
}
$('add-mode').addEventListener('click', () => addCustomRow());

// Load current settings.
for (const p of PROVIDERS) $('provider').add(new Option(p.name, p.id));
renderPills();
// Anything saved before a profile existed for it is the active provider's.
if (!profiles[current] && (settings.baseUrl || settings.apiKey || settings.model)) {
  profiles[current] = { baseUrl: settings.baseUrl, apiKey: settings.apiKey, model: settings.model };
}
showProvider(current);
$('temperature').value = settings.temperature;
$('maxChars').value = settings.maxChars;
$('maxTokens').value = settings.maxTokens;
$('animationSpeed').value = settings.animationSpeed;
$('reduceMotion').checked = settings.reduceMotion;
$('keepHistory').checked = settings.keepHistory !== false;
$('restoreSquints').checked = settings.restoreSquints !== false;
$('hideQuizAnswers').checked = settings.hideQuizAnswers === true;
$('restoreQuizAnswers').checked = settings.restoreQuizAnswers !== false;
// Refilling a quiz is a kind of restoring, so it cannot be on by itself.
const syncQuizToggle = () => {
  const on = $('restoreSquints').checked;
  $('restoreQuizAnswers').disabled = !on;
  $('restoreQuizAnswers').closest('.toggle').classList.toggle('off', !on);
};
$('restoreSquints').addEventListener('change', syncQuizToggle);
syncQuizToggle();
$('historyMax').value = settings.historyMax;
showLimits();
$('open-history').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
});
const showSpeed = () => { $('animationSpeedValue').value = `${Number($('animationSpeed').value)}×`; };
$('animationSpeed').addEventListener('input', showSpeed);
showSpeed();
for (const m of MODES) $(`prompt-${m.id}`).value = settings.prompts[m.id];
settings.customModes.forEach(addCustomRow);

// Enough for the longest thing Squint asks for (a 12-question quiz, or a
// Simplify of a long page) and far below the six-figure ceilings big models
// report — filling in the model's own maximum would sail straight back into
// the 402 that made this necessary.
const SENSIBLE_MAX_TOKENS = 8192;

// fill: take a value from the model when the field is empty. Either way, a
// value above what the model accepts is pulled back down to its limit.
function applyModelLimits({ fill = false } = {}) {
  const m = limits.get($('model').value.trim());
  const want = parseInt($('maxTokens').value, 10) || 0;
  if (fill && want === 0 && $('model').value.trim()) {
    // Filled even when the backend reports no limit of its own. 0 is the
    // dangerous value here: it omits max_tokens, and a metered backend then
    // reserves everything left in the context window — which is how a model
    // with no stated output cap produces "requested up to 942984 tokens".
    $('maxTokens').value = m?.maxOutput ? Math.min(m.maxOutput, SENSIBLE_MAX_TOKENS) : SENSIBLE_MAX_TOKENS;
    autoFilled = true;
  } else if (m?.maxOutput && want > m.maxOutput) {
    $('maxTokens').value = m.maxOutput;
    autoFilled = true;
  }
  showLimits();
}


function showLimits() {
  const hint = $('maxTokensHint');
  const m = limits.get($('model').value.trim());
  const want = parseInt($('maxTokens').value, 10) || 0;
  const parts = [];
  if (m?.maxOutput) parts.push(`This model allows up to ${m.maxOutput.toLocaleString()} output tokens`);
  if (m?.context) parts.push(`${m.context.toLocaleString()} context`);
  if (!parts.length) parts.push('This backend does not report the model limits');

  // 0 means "omit max_tokens", which some backends read as "reserve the
  // model's entire output budget" and refuse on credit grounds.
  if (want === 0) {
    parts.push('At 0 the field is left out of the request entirely, and a metered backend such as OpenRouter then reserves the model\'s whole limit against your balance and answers 402');
  } else if (autoFilled) {
    parts.push('set for you — change it freely');
  }
  hint.textContent = parts.join(' · ');
  hint.classList.toggle('warn', want === 0);
}
$('model').addEventListener('input', () => applyModelLimits({ fill: true }));
$('maxTokens').addEventListener('input', () => { autoFilled = false; showLimits(); });

function renderGuide(p) {
  const box = $('providerGuide');
  box.innerHTML = (GUIDES[p.id] || []).map((t) => `<p>${t}</p>`).join('');
  if (p.links?.length) {
    const row = document.createElement('div');
    row.className = 'links';
    for (const [label, href] of p.links) {
      const a = document.createElement('a');
      a.href = href;
      a.target = '_blank';
      a.rel = 'noreferrer';
      a.textContent = `${label} ↗`;
      row.appendChild(a);
    }
    box.appendChild(row);
  }
}

// Form → the current provider's profile.
function stash() {
  const p = providerById(current);
  profiles[current] = {
    ...(profiles[current] || {}),
    ...(p.baseUrl ? {} : { baseUrl: $('baseUrl').value.trim() }),
    apiKey: p.noKey ? '' : $('apiKey').value.trim(),
    model: $('model').value.trim()
  };
}

// A provider's profile → the form. A preset owns its URL, so the field is
// read-only for one — an "OpenAI" pointing elsewhere would be a preset in
// name only. Custom is the one editable URL.
function showProvider(id) {
  const p = providerById(id);
  if (p.id !== current) keyFieldForced = false;
  current = p.id;
  const prof = profiles[p.id] || {};
  $('provider').value = p.id;
  syncPills();
  // A preset's URL is fixed, so it is stated rather than shown as a field
  // nobody can edit. Custom is the one editable URL.
  $('baseUrl').value = p.baseUrl || prof.baseUrl || '';
  $('baseUrl').readOnly = !!p.baseUrl;
  $('baseUrlRow').hidden = !!p.baseUrl;
  $('baseUrlHint').textContent = 'OpenAI-compatible, usually ends in /v1';
  $('endpointLine').hidden = !p.baseUrl;
  $('endpointLine').innerHTML = p.baseUrl ? `Sends requests to <code></code>` : '';
  if (p.baseUrl) $('endpointLine').querySelector('code').textContent = p.baseUrl;
  $('keyRow').hidden = !!p.noKey;
  $('apiKeyHint').textContent = p.id === 'custom' ? 'optional — only if your server needs one' : '';
  $('apiKey').value = p.noKey ? '' : prof.apiKey || '';
  $('model').value = prof.model || '';
  // Detected models and their limits belong to the provider they came from.
  limits.clear();
  models = [];
  closeCombo();
  renderKeyState();
  renderGuide(p);
  showLimits();
  autoDetect('quiet');
}

// OpenRouter: connected (a key is saved), connect (none yet), or the key
// field itself once the user chose to paste or replace one. Everyone else
// just gets the key field.
function renderKeyState() {
  const p = providerById(current);
  const key = $('apiKey').value.trim();
  const oauth = !!p.oauth;
  const connected = oauth && !!key && !keyFieldForced;
  $('orConnected').hidden = !connected;
  $('orKeyTail').textContent = key ? `· key ending ${key.slice(-4)}` : '';
  $('orConnect').hidden = !oauth || !!key || keyFieldForced;
  $('connectOpenRouter').hidden = !oauth || !!key;
  $('keyInput').hidden = oauth && !keyFieldForced;
}

// --- Provider pills ----------------------------------------------------
// The highlighter chips from theme.css, as a radio group over the hidden
// #provider select, which stays the one source of truth.

function renderPills() {
  const box = $('providerPills');
  box.textContent = '';
  for (const p of PROVIDERS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip pick';
    b.setAttribute('role', 'radio');
    b.dataset.id = p.id;
    b.textContent = p.name;
    b.addEventListener('click', () => pickProvider(p.id));
    box.appendChild(b);
  }
  box.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = PROVIDERS.findIndex((p) => p.id === current);
    const next = PROVIDERS[(i + step + PROVIDERS.length) % PROVIDERS.length].id;
    pickProvider(next);
    box.querySelector(`[data-id="${next}"]`).focus();
  });
}

function syncPills() {
  for (const b of $('providerPills').children) {
    const on = b.dataset.id === current;
    b.classList.toggle('on', on);
    b.setAttribute('aria-checked', String(on));
    b.tabIndex = on ? 0 : -1;
  }
}

function pickProvider(id) {
  if (id === current) return;
  $('provider').value = id;
  $('provider').dispatchEvent(new Event('change'));
}

// --- OpenRouter key states ---------------------------------------------

$('orPaste').addEventListener('click', () => {
  keyFieldForced = true;
  renderKeyState();
  $('apiKey').focus();
});
$('orReplace').addEventListener('click', () => {
  keyFieldForced = true;
  renderKeyState();
  $('apiKey').select();
});
$('orDisconnect').addEventListener('click', async () => {
  if (!confirm('Forget the saved OpenRouter key?\n\nIt still exists on your OpenRouter account — revoke it there if you no longer need it.')) return;
  $('apiKey').value = '';
  keyFieldForced = false;
  models = [];
  detectSeq++;
  stash();
  const patch = { providers: profiles };
  if (settings.provider === 'openrouter') patch.apiKey = '';
  await chrome.storage.local.set(patch);
  renderKeyState();
  setStatus('Disconnected — the key is no longer stored here.');
});
$('showKey').addEventListener('click', () => {
  const show = $('apiKey').type === 'password';
  $('apiKey').type = show ? 'text' : 'password';
  $('showKey').textContent = show ? 'Hide' : 'Show';
  $('showKey').setAttribute('aria-pressed', String(show));
});

// --- Model picker ------------------------------------------------------
// A searchable list in place of the browser's datalist: grouped by vendor,
// the matching part highlighted, each model's limits on the right. Typing a
// name that is not listed is fine — it is used as typed.

const shortNum = (n) => (n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${Math.round(n / 1e3)}K` : String(n));
const vendorOf = (id) => (id.includes('/') ? id.slice(0, id.indexOf('/')) : '');

function highlighted(text, q) {
  const span = document.createElement('span');
  span.className = 'name';
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) { span.textContent = text; return span; }
  const mark = document.createElement('mark');
  mark.textContent = text.slice(i, i + q.length);
  span.append(text.slice(0, i), mark, text.slice(i + q.length));
  return span;
}

function renderCombo() {
  const list = $('modelList');
  const typed = $('model').value.trim();
  const q = comboFiltering ? typed.toLowerCase() : '';
  comboShown = q ? models.filter((m) => m.id.toLowerCase().includes(q)) : models;
  list.textContent = '';
  if (!comboShown.length) {
    const li = document.createElement('li');
    li.className = 'empty';
    li.textContent = models.length ? `No model matches “${typed}” — it will be used as typed.` : 'Models are listed once a key is in — or press Detect models.';
    list.appendChild(li);
    return;
  }
  const grouped = new Set(comboShown.map((m) => vendorOf(m.id))).size > 1;
  let group = null;
  comboShown.forEach((m, i) => {
    if (grouped && vendorOf(m.id) !== group) {
      group = vendorOf(m.id);
      const g = document.createElement('li');
      g.className = 'group';
      g.setAttribute('role', 'presentation');
      g.textContent = group || 'other';
      list.appendChild(g);
    }
    const li = document.createElement('li');
    li.id = `model-opt-${i}`;
    li.setAttribute('role', 'option');
    li.setAttribute('aria-selected', String(i === comboActive));
    if (m.id === typed) li.classList.add('current');
    li.appendChild(highlighted(grouped ? m.id.slice(group ? group.length + 1 : 0) : m.id, grouped && group ? q.replace(`${group}/`, '') : q));
    const meta = [m.maxOutput && `${shortNum(m.maxOutput)} out`, m.context && `${shortNum(m.context)} ctx`].filter(Boolean).join(' · ');
    if (meta) {
      const span = document.createElement('span');
      span.className = 'meta';
      span.textContent = meta;
      li.appendChild(span);
    }
    li.title = m.id;
    li.addEventListener('mousedown', (e) => { e.preventDefault(); chooseModel(m.id); });
    list.appendChild(li);
  });
}

function openCombo() {
  renderCombo();
  $('modelList').hidden = false;
  $('model').setAttribute('aria-expanded', 'true');
}

function closeCombo() {
  comboFiltering = false;
  $('modelList').hidden = true;
  $('model').setAttribute('aria-expanded', 'false');
  $('model').removeAttribute('aria-activedescendant');
  comboActive = -1;
}

function moveActive(step) {
  if ($('modelList').hidden) openCombo();
  if (!comboShown.length) return;
  comboActive = (comboActive + step + comboShown.length) % comboShown.length;
  renderCombo();
  const el = $(`model-opt-${comboActive}`);
  $('model').setAttribute('aria-activedescendant', el.id);
  el.scrollIntoView({ block: 'nearest' });
}

function chooseModel(id) {
  comboChoosing = true;
  $('model').value = id;
  $('model').dispatchEvent(new Event('input')); // fills Max output tokens from its limits
  comboChoosing = false;
  closeCombo();
}

$('model').addEventListener('input', () => {
  if (comboChoosing) return;
  comboActive = -1;
  comboFiltering = true;
  if (models.length) openCombo();
});
$('model').addEventListener('focus', () => { if (models.length) openCombo(); });
$('model').addEventListener('blur', () => closeCombo());
$('model').addEventListener('keydown', (e) => {
  if (e.key === 'ArrowDown') { e.preventDefault(); moveActive(1); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); moveActive(-1); }
  else if (e.key === 'Enter' && !$('modelList').hidden && comboActive >= 0) { e.preventDefault(); chooseModel(comboShown[comboActive].id); }
  else if (e.key === 'Escape' && !$('modelList').hidden) { e.preventDefault(); closeCombo(); }
});
$('modelToggle').addEventListener('mousedown', (e) => {
  e.preventDefault();
  if ($('modelList').hidden) { $('model').focus(); openCombo(); } else closeCombo();
});

$('apiKey').addEventListener('input', () => { if (providerById(current).oauth) keyFieldForced = true; });

$('provider').addEventListener('change', (e) => {
  stash();
  showProvider(e.target.value);
  if (e.target.value === 'custom') $('baseUrl').focus();
});

// --- OpenRouter sign-in (OAuth PKCE) -----------------------------------
// OpenRouter mints a key for Squint after the user signs in; no secret is
// ever held by the extension. chrome.identity drives the login window and
// catches the redirect to https://<extension-id>.chromiumapp.org/, which
// OpenRouter accepts as a public HTTPS callback. `identity` is an optional
// permission, requested on this click, so installing Squint never asks for it.

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

$('connectOpenRouter').addEventListener('click', async () => {
  // Called before any await: permissions.request must run inside the click.
  // Firefox cannot make `identity` optional, so its build declares it outright.
  const asked = chrome.runtime.getManifest().optional_permissions?.includes('identity')
    ? chrome.permissions.request({ permissions: ['identity'] })
    : Promise.resolve(true);
  let granted = false;
  try {
    granted = await asked;
  } catch {
    granted = false;
  }
  if (!granted) {
    setStatus('OpenRouter sign-in needs permission to open its login window.', true);
    return;
  }
  setStatus('Waiting for OpenRouter…');
  try {
    const verifier = b64url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    const url = 'https://openrouter.ai/auth?' + new URLSearchParams({
      callback_url: chrome.identity.getRedirectURL(),
      code_challenge: b64url(new Uint8Array(digest)),
      code_challenge_method: 'S256',
      key_label: 'Squint'
    });
    const back = await chrome.identity.launchWebAuthFlow({ url, interactive: true });
    const code = back ? new URL(back).searchParams.get('code') : null;
    if (!code) throw new Error('OpenRouter did not return an authorization code');
    const res = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, code_verifier: verifier, code_challenge_method: 'S256' })
    });
    if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 200)}`);
    const { key } = await res.json();
    if (!key) throw new Error('OpenRouter returned no key');
    stash();
    profiles.openrouter = { ...(profiles.openrouter || {}), apiKey: key };
    if (current === 'openrouter') $('apiKey').value = key;
    keyFieldForced = false;
    renderKeyState();
    // Kept at once: the key cannot be fetched again, and leaving the page
    // unsaved would mean minting another. Save still decides what is active.
    await chrome.storage.local.set({ providers: profiles });
    setStatus('Connected to OpenRouter — key saved.');
    if (current === 'openrouter') await detectModels('open');
  } catch (e) {
    setStatus(`OpenRouter sign-in failed: ${e.message}`, true);
  }
});

// --- Saved data --------------------------------------------------------

$('purge').addEventListener('click', async () => {
  if (!confirm('Remove every saved API key, your custom modes, and your prompt edits?\n\n'
    + 'History, motion settings, and each provider\'s URL and model are kept.\n\n'
    + 'A key made with "Connect with OpenRouter" still exists on your OpenRouter account — revoke it there if you no longer need it.')) return;
  stash();
  for (const prof of Object.values(profiles)) if (prof) prof.apiKey = '';
  await chrome.storage.local.set({ apiKey: '', providers: profiles, customModes: [], prompts: {} });
  // The sign-in permission goes too; it is asked for again if needed.
  chrome.permissions?.remove?.({ permissions: ['identity'] })?.catch?.(() => {});
  $('apiKey').value = '';
  keyFieldForced = false;
  renderKeyState();
  for (const m of MODES) $(`prompt-${m.id}`).value = m.prompt;
  for (const row of document.querySelectorAll('.custom-mode')) row.remove();
  setStatus('Removed saved keys, custom modes, and prompt edits.');
});

// how: 'open' (Detect, or just connected) reports and opens the picker;
// 'report' (a key was just typed) says what it found or why it failed;
// 'quiet' (page load, switching provider) only fills the list.
async function detectModels(how) {
  clearTimeout(detectTimer);
  const seq = ++detectSeq;
  const baseUrl = $('baseUrl').value.trim();
  if (how !== 'quiet') setStatus('Detecting models…');
  try {
    const found = await listModels({ baseUrl, apiKey: $('apiKey').value.trim() });
    if (seq !== detectSeq) return; // the provider, key, or URL changed meanwhile
    models = found;
    limits.clear();
    for (const m of models) limits.set(m.id, m);
    if (!$('model').value && models.length) $('model').value = models[0].id;
    applyModelLimits({ fill: true });
    if (how === 'open') {
      $('model').focus();
      openCombo(); // explicitly: focusing a field that already has focus fires nothing
    }
    if (how !== 'quiet') setStatus(`Connected — ${models.length} models found. Pick one in the Model field.`);
  } catch (e) {
    if (seq === detectSeq && how !== 'quiet') setStatus(`Connection failed: ${e.message}`, true);
  }
}

// Detect without a click once there is something to connect with: a key, or
// for Ollama nothing at all, or for Custom (key optional) its URL.
function autoDetect(how, delay = 0) {
  clearTimeout(detectTimer);
  detectSeq++; // whatever was in flight is for a form that no longer exists
  const p = providerById(current);
  const ready = p.noKey || $('apiKey').value.trim() || (p.id === 'custom' && $('baseUrl').value.trim());
  if (!ready) return;
  detectTimer = setTimeout(() => detectModels(how), delay);
}

$('detect').addEventListener('click', () => detectModels('open'));
$('apiKey').addEventListener('input', () => autoDetect('report', 700));
$('baseUrl').addEventListener('input', () => autoDetect('report', 700));

// Plain http to anything but this machine sends the API key and page text unencrypted.
function isInsecureRemote(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) && !u.hostname.endsWith('.localhost');
  } catch {
    return false;
  }
}

$('save').addEventListener('click', async () => {
  stash();
  const provider = providerById(current);
  const active = profiles[current] || {};
  const baseUrl = normalizeBaseUrl(provider.baseUrl || active.baseUrl || '');
  if (isInsecureRemote(baseUrl) && !confirm(`"${baseUrl}" uses plain http, so your API key and the page text you send travel unencrypted. Save anyway?`)) {
    setStatus('Not saved — use an https:// base URL, or confirm the warning.', true);
    return;
  }
  const prompts = {};
  for (const m of MODES) {
    const v = $(`prompt-${m.id}`).value.trim();
    if (v && v !== m.prompt) prompts[m.id] = v; // store only overrides so defaults can improve later
  }
  const customModes = [];
  let skipped = 0;
  for (const wrap of document.querySelectorAll('.custom-mode')) {
    const title = wrap.querySelector('.c-title').value.trim();
    const prompt = wrap.querySelector('.c-prompt').value.trim();
    if (!title || !prompt) {
      skipped++;
      continue;
    }
    if (!wrap.dataset.id) wrap.dataset.id = 'custom-' + crypto.randomUUID().slice(0, 8);
    customModes.push({
      id: wrap.dataset.id,
      title,
      emoji: wrap.querySelector('.c-emoji').value.trim() || '📝',
      color: wrap.querySelector('.c-color').value,
      prompt
    });
  }
  await chrome.storage.local.set({
    baseUrl,
    animationSpeed: Number($('animationSpeed').value),
    reduceMotion: $('reduceMotion').checked,
    keepHistory: $('keepHistory').checked,
    restoreSquints: $('restoreSquints').checked,
    restoreQuizAnswers: $('restoreQuizAnswers').checked,
    hideQuizAnswers: $('hideQuizAnswers').checked,
    historyMax: Math.max(0, parseInt($('historyMax').value, 10) || 0),
    provider: current,
    providers: profiles,
    apiKey: provider.noKey ? '' : active.apiKey || '',
    model: active.model || '',
    temperature: parseFloat($('temperature').value) || DEFAULTS.temperature,
    maxChars: Math.max(0, parseInt($('maxChars').value, 10) || 0),
    maxTokens: Math.max(0, parseInt($('maxTokens').value, 10) || 0),
    prompts,
    customModes
  });
  const notes = [];
  if (!baseUrl) notes.push('no base URL yet — Squint cannot run until you add one');
  if (skipped) notes.push(`${skipped} custom mode${skipped > 1 ? 's' : ''} skipped — needs both a name and a prompt`);
  setStatus(notes.length ? `Saved (${notes.join('; ')}).` : 'Saved.', !baseUrl);
});

// --- Tabs --------------------------------------------------------------
// Shared with the history page; the selected tab lives in the URL hash, so
// Save (which does not navigate) and a reload both leave you where you were.
wireTabs();
