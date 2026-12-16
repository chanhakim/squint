// Shared between background, popup, and options (all ES modules).

export const MODES = [
  {
    id: 'simplify',
    emoji: '✨',
    color: '#ffe86b',
    title: 'Simplify',
    prompt: `You rewrite text so a reader with ADHD can get through it easily. You restructure it; you do not summarize it.
Rules:
- Keep every fact, number, name, and caveat. When the source hedges, keep the hedge. Add no opinions or filler.
- Mirror the source's structure. If it has sections, keep them in the same order under headings. If it is one continuous passage, return one continuous passage.
- Write short, complete sentences. One idea each. Split long sentences at natural joins — never leave a fragment.
- Plain, common words. Active voice. Explain unavoidable jargon in the same sentence.
- Use a list only where the source is genuinely list-like: steps, options, criteria, examples. Keep prose as prose, in short paragraphs of two or three sentences.
- Bold only the few words a skimmer must land on.
- Stay at or under the length of the source. You are trading long sentences for short ones, not adding.
Output only the rewritten text.`
  },
  {
    id: 'tldr',
    emoji: '⚡',
    color: '#ffc46b',
    title: 'TL;DR',
    prompt: `Compress the text into a summary. Drop detail on purpose — this is not a rewrite at comparable length; most of the input should not survive.
Before writing, judge how much the text actually contains, and from its length and density decide how many key points it deserves. Commit to that number, then write exactly that many. Never pad to reach a count.
Scale to the input: a long, dense report earns many points; a couple of paragraphs may earn one or two. If the text is already short and clear, say so in one sentence and stop.
Format — each label starts its own line:
**TL;DR** — one sentence.
**Key points** — one bullet per point, most important first, each under 20 words.
**Why it matters** — one sentence, only if the text supports it.
No fluff, no introductions, no preamble about what the text is. Keep numbers and names exact.`
  },
  {
    id: 'bullshit',
    emoji: '🚩',
    color: '#ff9db0',
    title: 'BS detector',
    prompt: `You are a plain-language translator and bullshit detector for corporate, marketing, and bureaucratic text.
Most text is not bullshit. Plain technical writing, news reporting, and research papers usually have nothing to flag. Never manufacture a flag to fill the section: if the text is straightforward, write "Nothing evasive — the text says what it means." as the single line under **Flagged** and stop there.
Output two sections. Each label starts its own line.
**Translation** — the text rewritten in blunt, plain English. Say what is actually being stated or promised. If a sentence says nothing, write "(says nothing)".
**Flagged** — a bullet list of jargon, buzzwords, euphemisms, weasel words, and vague or unverifiable claims. Order by how much each one misleads, worst first. Include only the ones that change what a reader takes away; drop the rest rather than pad the list.
For each item: the phrase in quotes, then what it leaves unspecified, omits, or lets the writer avoid committing to. Stick to what the text itself shows — do not speculate about motives or hidden agendas.
Be direct and specific. Do not soften.`
  },
  {
    id: 'explain',
    emoji: '🧒',
    color: '#a8e6a1',
    title: 'ELI5',
    prompt: `Explain the text in the plainest language that still gets it right.
ELI5 is a style, not an audience. Write for a curious adult who is new to the topic: no baby talk, no "imagine you're a kid", no cutesy props, no talking down.
Simplify the explanation, never the truth. Dropping detail and nuance is fine; leaving the reader believing something false is not. When a simplification would mislead, use the harder version and explain it.
- Define any hard term the moment you use it.
- Give one concrete analogy or example for the central idea, and only if it actually holds. A vivid analogy that breaks is worse than none; if it stops working somewhere, say where.
- Short paragraphs, max 3 sentences each.
- Scale to the input: a couple of sentences for a short passage, a few short paragraphs for a long one. No padding, no restating what you just said.
End with "The one thing to remember:" and a single sentence.`
  },
  {
    id: 'jargon',
    emoji: '📖',
    color: '#a3d5ff',
    title: 'Jargon glossary',
    prompt: `Explain the jargon a reader must understand to follow this text.
First decide how many terms the text genuinely requires — often three to eight, sometimes one, sometimes none. Commit to that number and never pad it. Skip any term the text already defines itself; if the text half-defines one, add only what it leaves implicit.
# Terms
In order of appearance, one bullet per term, each on a single line, in this exact shape:
- **Term** — one plain sentence defining it as it is used here.
Expand acronyms in parentheses before the dash:
- **API** (application programming interface) — the set of calls one program exposes to another.
# In plain words
One sentence: the text's single central claim, restated using none of those terms. This is a translation, not a summary — do not cover the rest of the text.
If there is no jargon, say so in one line and stop.`
  },
  {
    id: 'quiz',
    emoji: '🎓',
    color: '#d9b8f5',
    title: 'Quiz',
    kind: 'quiz',
    prompt: `Write a comprehension quiz for the text: between 2 and 12 questions, a mix of multiple-choice and open-ended.
First decide how many questions the text deserves, based on its length and complexity — a short or simple passage gets 2 or 3 questions; a long, dense document gets more. Commit to that count, then write exactly that many questions. Never pad with filler questions. Lean multiple-choice, and include at least one open-ended question whenever the count allows.
Rules:
- Cover the text's most important ideas, not trivia.
- Every question must be answerable from the text alone, and unanswerable without it — if general knowledge or common sense gets a reader to the answer, rewrite the question around what this text specifically says.
- Multiple-choice questions get exactly 4 choices with one clearly best answer. Do not label the choices. Write all four alike: same rough length, same specificity, same hedging, same grammatical form. The correct one must never be the longest, most precise, or most qualified.
- Build distractors from what a skimming reader would actually believe: a common misreading of the passage, a real detail from the text attached to the wrong subject, or a plausible-sounding claim the text never makes. No joke options, no obviously wrong options.
- Keep choices short and self-contained: no trailing punctuation, no restating the question, no "all of the above".
- Give the correct choice in an "answer" field, copied character-for-character from the choices — it is compared exactly in the page and never shown before the reader answers.
- Open-ended questions should take one or two sentences to answer.
Output ONLY a JSON object, no code fences, no commentary, in exactly this shape — "count" first, then exactly count questions:
{"count":2,"questions":[{"q":"...","type":"mc","choices":["...","...","...","..."],"answer":"..."},{"q":"...","type":"free"}]}`
  }
];

// Grading rubric for quiz mode (second LLM call). Not user-editable — the
// quiz mode's editable prompt slot is the question-generation prompt above.
export const QUIZ_GRADE_PROMPT = `You grade a reader's answers to open-ended comprehension questions about a text.
Judge each answer ONLY against the text provided. Verdicts:
- "correct" — captures the substance, wording need not match.
- "partial" — right direction but missing a key part, or half wrong.
- "incorrect" — wrong, contradicts the text, or empty ("(no answer)").
For each answer write one short comment: what was missed or wrong, or for correct answers a reinforcing detail from the text. If the answer is empty or wrong, state the expected answer.
Output ONLY a JSON object, no code fences, no commentary, with one result per question in the same order:
{"results":[{"verdict":"correct","comment":"..."}]}`;

// Every run also asks for a 3-5 word title describing the INPUT (not the
// reply), appended at request time so user-edited prompts don't need to carry
// it. Text modes get it as a leading line, quiz mode as a JSON field.
export const TITLE_INSTRUCTION_TEXT = `Before your reply, write one line in exactly this form: "Title: <3 to 5 words describing what the input text is about>". Then a blank line, then your reply as instructed above.`;
export const TITLE_INSTRUCTION_JSON = `Also include a top-level "title" field in the JSON: 3 to 5 words describing what the input text is about.`;

// What every text mode's output has to survive: the card's `md2html` renderer
// (content.js) and a ~360px column. Appended at request time like the title
// instruction, so user-edited prompts never have to carry it. Quiz mode is
// exempt — its output is parsed as JSON, not rendered.
export const FORMAT_INSTRUCTION = `Reply in the language of the source text.
Your reply is shown in a narrow card by a minimal Markdown renderer. Use only: headings, bold, italic, inline code, fenced code blocks, and flat bullet or numbered lists. Tables, blockquotes, links, images, and indented sub-lists are NOT supported and render as broken literal text. All heading levels render identically, so never rely on # versus ## for hierarchy. Never let bold span a line break.`;

const TITLE_QUOTES = `"'“”‘’*_\`#>`;

// Trim decoration off a model-written title; '' if it isn't a plausible 3-5
// word label (too long means the model wrote a sentence, not a title).
export function cleanTitle(s) {
  if (typeof s !== 'string') return '';
  let t = s.replace(/\s+/g, ' ').trim();
  while (t && TITLE_QUOTES.includes(t[0])) t = t.slice(1).trim();
  while (t && (TITLE_QUOTES.includes(t.at(-1)) || '.:;,-–—'.includes(t.at(-1)))) t = t.slice(0, -1).trim();
  return t && t.length <= 60 && t.split(' ').length <= 8 ? t : '';
}

// Split a leading "Title: …" line off a text reply. The line is stripped even
// when the title itself is unusable, but if that would leave nothing, the
// original content is kept so the empty-response hint still applies.
export function splitTitle(content) {
  const m = content.match(/^\s*[#>*_\s]*title\s*[*_]*\s*:\s*[*_]*\s*([^\n]*)\n?/i);
  if (!m) return { title: '', body: content };
  const body = content.slice(m[0].length).trim();
  return body ? { title: cleanTitle(m[1]), body } : { title: '', body: content };
}

// Models often wrap JSON in code fences or preamble prose — dig the object out.
export function extractJson(s) {
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start === -1 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

// Where requests go. `custom` — any OpenAI-compatible endpoint, key optional —
// is the default, so nothing is assumed about what the user runs. The others
// fix their base URL and link to the provider's own setup and key pages.
export const PROVIDERS = [
  { id: 'custom', name: 'Custom endpoint', baseUrl: '' },
  { id: 'ollama', name: 'Ollama', baseUrl: 'http://localhost:11434/v1', noKey: true,
    links: [['Download Ollama', 'https://ollama.com/download'], ['Ollama FAQ', 'https://docs.ollama.com/faq']] },
  { id: 'openrouter', name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1', oauth: true,
    links: [['Quickstart', 'https://openrouter.ai/docs/quickstart'], ['Your API keys', 'https://openrouter.ai/settings/keys']] },
  { id: 'anthropic', name: 'Anthropic', baseUrl: 'https://api.anthropic.com/v1',
    links: [['OpenAI-compatible API', 'https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk'], ['Your API keys', 'https://platform.claude.com/settings/keys']] },
  { id: 'openai', name: 'OpenAI', baseUrl: 'https://api.openai.com/v1',
    links: [['Quickstart', 'https://developers.openai.com/api/docs/quickstart'], ['Your API keys', 'https://platform.openai.com/api-keys']] }
];

export const providerById = (id) => PROVIDERS.find((p) => p.id === id) || PROVIDERS[0];

// The provider a bare base URL belongs to: how settings saved before
// providers existed are read.
export function providerForUrl(url) {
  const norm = normalizeBaseUrl(String(url || '').trim());
  return PROVIDERS.find((p) => p.baseUrl && normalizeBaseUrl(p.baseUrl) === norm)?.id || 'custom';
}

export const DEFAULTS = {
  // Nothing until the user picks a provider — see PROVIDERS.
  baseUrl: '',
  provider: 'custom',
  // Per-provider { apiKey, model } — plus baseUrl for custom — so switching
  // provider never discards what was entered for another. The top-level
  // baseUrl/apiKey/model are the active provider's values, written on Save;
  // they are what every request reads.
  providers: {},
  apiKey: '',
  model: '',
  temperature: 0.3,
  reduceMotion: false,
  animationSpeed: 1, // multiplier relative to the default motion timing
  maxChars: 0, // input cap in characters; 0 = no limit
  maxTokens: 0, // output cap; 0 = omit max_tokens, let the backend/model default apply
  keepHistory: true, // record each run locally so the history page and revisit-restore work
  restoreSquints: true, // re-open past squints as chips when you revisit their page
  // Quiz only: refill the latest attempt's answers and grades instead of a
  // blank form. Meaningless without restoreSquints, so it is gated on it.
  restoreQuizAnswers: true,
  // History page only: show a quiz's questions without giving away how you
  // answered them last time. Attempts and average score are still shown.
  hideQuizAnswers: false,
  historyMax: 1000 // squints to keep; 0 = keep everything, same as maxChars/maxTokens
};

// --- Local run history -------------------------------------------------
// Every completed run is kept on-device under one storage key, newest first.
// Nothing here is ever sent anywhere: it exists so the history page can show
// what you have read, and so revisiting a page can bring its squints back.
export const HISTORY_KEY = 'history';
export const HISTORY_MAX = DEFAULTS.historyMax; // the default cap; settings.historyMax overrides it

// Same page, ignoring the fragment: #section links should not split a page's
// squints into unrelated groups.
export function historyUrlKey(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    return u.toString();
  } catch {
    return String(url || '');
  }
}

export async function readHistory() {
  const stored = await chrome.storage.local.get(HISTORY_KEY);
  const list = stored[HISTORY_KEY];
  return Array.isArray(list) ? list : [];
}

// The whole input is kept, not an excerpt: a truncated passage re-anchors to
// a truncated highlight, and half a highlight is worse than none. Storage is
// `unlimitedStorage`, but a browser can still refuse a write, so a failure
// drops the oldest entries and retries once rather than losing the run.
// 0 keeps everything, matching maxChars/maxTokens.
export function capHistory(list, max) {
  return max > 0 ? list.slice(0, max) : list;
}

export async function addHistory(record) {
  const { historyMax } = await getSettings();
  const list = await readHistory();
  list.unshift(record);
  const capped = capHistory(list, historyMax);
  try {
    await chrome.storage.local.set({ [HISTORY_KEY]: capped });
  } catch (e) {
    warn('history write failed, dropping the oldest entries', e);
    await chrome.storage.local.set({ [HISTORY_KEY]: capped.slice(0, Math.ceil(capped.length / 2)) });
  }
}

// A quiz keeps its questions once and a round per attempt, so re-answering the
// same quiz adds to it rather than replacing it. Returns the new round count,
// or 0 if the record is gone (deleted from the history page mid-quiz).
export async function addRound(id, round) {
  const list = await readHistory();
  const rec = list.find((r) => r.id === id);
  if (!rec) return 0;
  rec.rounds = [...(rec.rounds || []), round];
  rec.at = round.at || Date.now(); // a re-answer is fresh activity on this page
  await chrome.storage.local.set({ [HISTORY_KEY]: list });
  return rec.rounds.length;
}

// Merge fields into an existing record: how a pending run becomes a finished
// one. Returns false if the record is gone (deleted while it was running).
export async function updateHistory(id, patch) {
  const list = await readHistory();
  const rec = list.find((r) => r.id === id);
  if (!rec) return false;
  Object.assign(rec, patch);
  await chrome.storage.local.set({ [HISTORY_KEY]: list });
  return true;
}

export const latestRound = (rec) => rec?.rounds?.length ? rec.rounds[rec.rounds.length - 1] : null;

// How a quiz has gone over all its attempts. `average` is the mean fraction
// correct across rounds, or null when nothing has been scored — scores are
// stored as "3/4" strings, and a round with an unparseable one is skipped
// rather than counted as zero.
export function roundStats(rec) {
  const rounds = rec?.rounds || [];
  const fractions = rounds
    .map((r) => /^(\d+)\s*\/\s*(\d+)$/.exec(String(r?.score ?? '').trim()))
    .filter((m) => m && Number(m[2]) > 0)
    .map((m) => Number(m[1]) / Number(m[2]));
  return {
    attempts: rounds.length,
    average: fractions.length ? fractions.reduce((a, b) => a + b, 0) / fractions.length : null,
    best: fractions.length ? Math.max(...fractions) : null
  };
}

// Lowering the limit has to bite now, not on the next run, or the setting
// looks broken. Returns how many were dropped.
export async function trimHistory() {
  const { historyMax } = await getSettings();
  const list = await readHistory();
  const capped = capHistory(list, historyMax);
  if (capped.length === list.length) return 0;
  await chrome.storage.local.set({ [HISTORY_KEY]: capped });
  return list.length - capped.length;
}

export async function historyForUrl(url) {
  const key = historyUrlKey(url);
  return (await readHistory()).filter((r) => r.urlKey === key);
}

// id omitted clears everything.
export async function removeHistory(id) {
  if (id == null) return chrome.storage.local.set({ [HISTORY_KEY]: [] });
  const list = await readHistory();
  return chrome.storage.local.set({ [HISTORY_KEY]: list.filter((r) => r.id !== id) });
}

const log = (...a) => console.log('[Squint]', ...a);
const warn = (...a) => console.warn('[Squint]', ...a);

function defaultPrompts() {
  return Object.fromEntries(MODES.map((m) => [m.id, m.prompt]));
}

let settingsCache = null;
chrome.storage.onChanged.addListener((changes, area) => {
  // History is written on every run; it is not a setting, so it must not
  // invalidate the cache (or, in background.js, fan out to every tab).
  if (area === 'local' && onlyHistoryChanged(changes)) return;
  if (area === 'local') settingsCache = null;
});

export function onlyHistoryChanged(changes) {
  const keys = Object.keys(changes || {});
  return keys.length > 0 && keys.every((k) => k === HISTORY_KEY);
}

// Settings from before providers existed had one baseUrl/apiKey/model.
// Filed under whichever provider that URL belongs to; the next Save writes
// the new shape.
function legacyProfiles(stored) {
  if (!stored.baseUrl && !stored.apiKey && !stored.model) return {};
  return { [providerForUrl(stored.baseUrl)]: { baseUrl: stored.baseUrl || '', apiKey: stored.apiKey || '', model: stored.model || '' } };
}

export async function getSettings() {
  if (settingsCache) return settingsCache;
  const stored = await chrome.storage.local.get(null);
  settingsCache = {
    ...DEFAULTS,
    ...stored,
    reduceMotion: stored.reduceMotion === true,
    animationSpeed: Number.isFinite(stored.animationSpeed) ? Math.max(.5, Math.min(1.5, stored.animationSpeed)) : DEFAULTS.animationSpeed,
    historyMax: Number.isFinite(stored.historyMax) ? Math.max(0, Math.floor(stored.historyMax)) : DEFAULTS.historyMax,
    provider: stored.provider || providerForUrl(stored.baseUrl),
    providers: stored.providers || legacyProfiles(stored),
    customModes: stored.customModes || [],
    prompts: { ...defaultPrompts(), ...(stored.prompts || {}) }
  };
  delete settingsCache[HISTORY_KEY]; // stored alongside settings, but not one
  return settingsCache;
}

// Built-in modes plus the user's custom modes, in display order. Each record
// is fully resolved — built-ins get their effective (possibly overridden)
// prompt merged in, so callers never need to consult settings.prompts.
export function allModes(settings) {
  return [
    ...MODES.map((m) => ({ ...m, prompt: settings.prompts[m.id] })),
    ...settings.customModes
  ];
}

export function modeLabel(m) {
  return `${m.emoji} ${m.title}`;
}

// Tabs for extension pages (settings, history): a .tabs row of .tab buttons,
// each aria-controls its panel. The selected tab is kept in the URL hash, so
// a save or a reload leaves you where you were; arrow keys, Home and End move
// between tabs. onShow(key) runs whenever a tab is shown. Returns showTab.
export function wireTabs({ onShow } = {}) {
  const tabs = [...document.querySelectorAll('.tab')];
  function showTab(key, { focus = false } = {}) {
    const match = tabs.find((t) => t.id === `t-${key}`) || tabs[0];
    for (const t of tabs) {
      const on = t === match;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      document.getElementById(t.getAttribute('aria-controls')).hidden = !on;
    }
    if (focus) match.focus();
    const shown = match.id.slice(2);
    if (location.hash.slice(1) !== shown) window.history.replaceState(null, '', `#${shown}`);
    onShow?.(shown);
  }
  for (const t of tabs) t.addEventListener('click', () => showTab(t.id.slice(2)));
  document.querySelector('.tabs')?.addEventListener('keydown', (e) => {
    const step = { ArrowRight: 1, ArrowLeft: -1, Home: -Infinity, End: Infinity }[e.key];
    if (step === undefined) return;
    e.preventDefault();
    const i = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true');
    const next = step === -Infinity ? 0 : step === Infinity ? tabs.length - 1 : (i + step + tabs.length) % tabs.length;
    showTab(tabs[next].id.slice(2), { focus: true });
  });
  window.addEventListener('hashchange', () => showTab(location.hash.slice(1)));
  showTab(location.hash.slice(1));
  return showTab;
}

// Highlighter-swatch chip (popup mode picker, options custom-mode headers).
export function makeChip(m) {
  const chip = document.createElement('span');
  chip.className = 'chip';
  chip.style.setProperty('--hl-c', m.color);
  chip.textContent = modeLabel(m);
  return chip;
}

export function normalizeBaseUrl(url) {
  return url.replace(/\/+$/, '');
}

function headers(settings) {
  const h = { 'Content-Type': 'application/json' };
  if (settings.apiKey) {
    h['Authorization'] = `Bearer ${settings.apiKey}`;
    if (settings.baseUrl.includes('api.anthropic.com')) {
      h['x-api-key'] = settings.apiKey;
      h['anthropic-version'] = '2023-06-01';
    }
  }
  return h;
}

function base(settings) {
  return normalizeBaseUrl(settings.baseUrl);
}

// Token limits, if the backend reports them. Every OpenAI-compatible server
// names these differently — OpenRouter nests the output cap under
// top_provider, others put it at the top level, Ollama reports neither — so
// take the first field that looks right and treat a miss as "unknown".
const pick = (...vals) => {
  for (const v of vals) if (Number.isFinite(v) && v > 0) return v;
  return null;
};

function modelLimits(m) {
  return {
    maxOutput: pick(m.max_tokens, m.max_output_tokens, m.max_completion_tokens,
                    m.top_provider?.max_completion_tokens),
    context: pick(m.context_length, m.max_input_tokens, m.context_window,
                  m.top_provider?.context_length)
  };
}

// Returns [{ id, maxOutput, context }], sorted by id. maxOutput/context are
// null when the backend does not say.
export async function listModels(settings) {
  if (!settings.baseUrl) throw new Error('No base URL — choose a provider, or enter your endpoint');
  const res = await fetch(`${base(settings)}/models`, { headers: headers(settings) });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}: ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const seen = new Map();
  for (const m of data.data || data.models || []) {
    const id = m?.id || m?.name;
    if (id && !seen.has(id)) seen.set(id, { id, ...modelLimits(m) });
  }
  return [...seen.values()].sort((a, b) => a.id.localeCompare(b.id));
}

export class HttpError extends Error {
  constructor(status, statusText, body, retryAfterMs = null) {
    super(`${status} ${statusText}: ${String(body).slice(0, 300)}`);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

// --- Retries -----------------------------------------------------------
// Worth another attempt: rate limits, overloads, gateway failures, timeouts,
// and dropped connections. Not worth one: 402 (credits), 400/401/403/404/422
// (the request or key is wrong) — retrying those only delays the real error.
const RETRY_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529]);
const RETRY_DELAYS = [1000, 3000, 8000]; // before attempts 2, 3, 4
const RETRY_AFTER_MAX = 30000; // honour a server's Retry-After, but not forever

export function isRetryable(e) {
  if (e?.name === 'AbortError') return false; // the user closed the card
  if (e instanceof HttpError) return RETRY_STATUS.has(e.status);
  return e instanceof TypeError; // fetch's network failure
}

// Retry-After is either seconds or an HTTP date.
function retryAfterMs(res) {
  const v = res.headers.get('retry-after');
  if (!v) return null;
  const secs = Number(v);
  const ms = Number.isFinite(secs) ? secs * 1000 : Date.parse(v) - Date.now();
  return Number.isFinite(ms) && ms > 0 ? Math.min(ms, RETRY_AFTER_MAX) : null;
}

export function retryDelay(e, attempt) {
  if (e?.retryAfterMs) return e.retryAfterMs;
  const base = RETRY_DELAYS[Math.min(attempt, RETRY_DELAYS.length - 1)];
  return Math.round(base * (0.8 + Math.random() * 0.4)); // jitter: don't stampede a recovering server
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    const abort = () => reject(new DOMException('Aborted', 'AbortError'));
    if (signal?.aborted) return abort();
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); abort(); }, { once: true });
  });
}

// Short, human reason for the card's "retrying" line.
function retryReason(e) {
  if (e instanceof HttpError) return e.status === 429 ? 'rate limited' : `server answered ${e.status}`;
  return 'connection dropped';
}

function chatBody(settings, system, user) {
  const body = {
    model: settings.model,
    temperature: settings.temperature,
    messages: [
      { role: 'system', content: system },
      { role: 'user', content: user }
    ]
  };
  if (settings.maxTokens > 0) body.max_tokens = settings.maxTokens;
  return body;
}

function emptyResponseHint(finishReason, sawReasoning) {
  if (sawReasoning) return ' (model spent the whole output budget on reasoning/thinking tokens — raise Max output tokens in Settings)';
  if (finishReason === 'length') return ' (hit the output token limit before producing text — raise Max output tokens in Settings)';
  if (finishReason) return ` (finish_reason: ${finishReason})`;
  return '';
}

// onRetry({ attempt, max, delayMs, reason }) is called before each retry, so
// the card can say what is happening instead of an elapsed count that just
// keeps climbing. Elapsed time in the returned stats covers every attempt.
export async function chatCompletion(settings, system, user, signal, { onRetry } = {}) {
  if (!settings.baseUrl) throw new Error('No backend configured — open Settings and choose a provider');
  if (!settings.model) throw new Error('No model configured — open Settings and detect models');
  const t0 = Date.now();
  const reqBody = chatBody(settings, system, user);
  const maxRetries = RETRY_DELAYS.length;
  let data;
  let headerCost = null;
  for (let attempt = 0; ; attempt++) {
    try {
      log('request', { model: reqBody.model, maxTokens: reqBody.max_tokens ?? '(unset)', systemLen: system.length, userLen: user.length, attempt: attempt + 1 });
      const res = await fetch(`${base(settings)}/chat/completions`, {
        method: 'POST',
        headers: headers(settings),
        signal,
        body: JSON.stringify(reqBody)
      });
      if (!res.ok) {
        const bodyText = await res.text();
        warn('HTTP error', res.status, res.statusText, bodyText);
        throw new HttpError(res.status, res.statusText, bodyText, retryAfterMs(res));
      }
      data = await res.json();
      // LiteLLM reports what the call cost in a header, in USD.
      headerCost = Number.parseFloat(res.headers.get('x-litellm-response-cost'));
      break;
    } catch (e) {
      if (attempt >= maxRetries || !isRetryable(e)) throw e;
      const delayMs = retryDelay(e, attempt);
      warn(`retrying in ${delayMs}ms (${attempt + 1}/${maxRetries})`, e.message);
      onRetry?.({ attempt: attempt + 1, max: maxRetries, delayMs, reason: retryReason(e) });
      await sleep(delayMs, signal);
    }
  }
  const choice = data.choices?.[0];
  const content = choice?.message?.content;
  const sawReasoning = !!(choice?.message?.reasoning_content || choice?.message?.reasoning);
  log('response', { model: data.model, ms: Date.now() - t0, finish_reason: choice?.finish_reason, usage: data.usage, contentLen: content?.length ?? 0, sawReasoning });
  if (!content) throw new Error(`Empty response from model${emptyResponseHint(choice?.finish_reason, sawReasoning)}`);
  const usage = data.usage || {};
  // What the call cost, where the backend says: OpenRouter puts it in
  // usage.cost (credits, which are dollars), LiteLLM in a header. Anthropic,
  // OpenAI, and Ollama report tokens only, so this stays null for them rather
  // than being estimated from a price list that would drift out of date.
  const cost = Number.isFinite(usage.cost) ? usage.cost : Number.isFinite(headerCost) ? headerCost : null;
  return {
    content: content.trim(),
    stats: {
      model: data.model || settings.model,
      provider: settings.provider || null,
      cost,
      ms: Date.now() - t0,
      inputTokens: usage.prompt_tokens ?? null,
      outputTokens: usage.completion_tokens ?? null,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? null
    }
  };
}
