import { readHistory, HISTORY_KEY, latestRound, roundStats, getSettings, wireTabs } from './shared.js';

// Deletes go through background rather than straight to storage, so open tabs
// showing the same squint drop it too.
const forget = (id) => chrome.runtime.sendMessage({ type: 'forgetHistory', id });

const listEl = document.getElementById('list');
const emptyEl = document.getElementById('empty');
const tallyEl = document.getElementById('tally');
const qEl = document.getElementById('q');

let runs = [];
let hideAnswers = false; // Settings -> History -> Hide past quiz answers
const EMPTY_HTML = document.getElementById('empty').innerHTML;

// --- Markdown ----------------------------------------------------------
// A copy of `md2html` from content.js, which cannot be imported: content
// scripts and extension pages are separate module worlds. Same subset the
// cards render, so a result looks the same here as it did in the page. Keep
// the two in sync — FORMAT_INSTRUCTION in shared.js documents that subset.

const escHtml = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(s) {
  return s
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|\s)\*([^*\n]+)\*(?=\s|$|[.,;:!?])/g, '$1<em>$2</em>');
}

function md2html(src) {
  const lines = escHtml(src || '').split('\n');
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

// --- Numbers -----------------------------------------------------------

// Dollars, with enough places that a fraction of a cent is not shown as $0.00.
function money(c) {
  if (c === 0) return '$0';
  // Under a cent: two significant figures ($0.0035). Under a dollar: cents,
  // plus a third place only when it carries something ($0.035, not $0.500).
  if (c < 0.01) return `$${Number(c.toPrecision(2))}`;
  if (c < 1) return `$${c.toFixed(3).replace(/0$/, '')}`;
  return `$${c.toFixed(2)}`;
}

// 1,284 · 12.9K · 3.4M — for standalone figures.
function compact(n) {
  if (n < 10000) return n.toLocaleString();
  if (n < 1e6) return `${(n / 1e3).toFixed(n < 1e5 ? 1 : 0)}K`;
  return `${(n / 1e6).toFixed(1)}M`;
}

// --- Rendering ---------------------------------------------------------

function when(ts) {
  const d = new Date(ts || 0);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return sameDay ? time : `${d.toLocaleDateString([], { month: 'short', day: 'numeric' })} · ${time}`;
}

function host(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

// Newest page first, judged by that page's most recent run.
function groupByPage(list) {
  const groups = new Map();
  for (const r of list) {
    const key = r.urlKey || r.url || '';
    if (!groups.has(key)) groups.set(key, { key, url: r.url, title: r.pageTitle, at: r.at, runs: [] });
    const g = groups.get(key);
    g.runs.push(r);
    if ((r.at || 0) > (g.at || 0)) { g.at = r.at; g.title = r.pageTitle || g.title; g.url = r.url || g.url; }
  }
  return [...groups.values()].sort((a, b) => (b.at || 0) - (a.at || 0));
}

function matches(r, needle) {
  if (!needle) return true;
  // The excerpt is the page's own words, which is usually what you remember.
  const quiz = (r.questions || []).map((q) => q.q).join(' ')
    + (hideAnswers ? '' : (r.rounds || []).map((x) => x.transcript || '').join(' '));
  return [r.pageTitle, r.url, r.modeTitle, r.title, r.result, r.excerpt, quiz]
    .some((f) => String(f || '').toLowerCase().includes(needle));
}

const TRASH_ICON = '<svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.5 6.5v4.5M9.5 6.5v4.5"/></svg>';
const PAGE_ICON = '<svg viewBox="0 0 16 16" width="14" height="14" role="img" aria-label="Whole page"><path d="M3.5 1.5h6l3 3v10h-9z M9.5 1.5v3h3 M5.5 8h5 M5.5 10.5h5 M5.5 13h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round" stroke-linecap="round"/></svg>';

// Same two-group footer the card shows (renderStats in content.js): what the
// run cost on the left, what produced it and when on the right.
function footerEl(r) {
  const cost = [];
  const st = r.stats;
  if (st) {
    if (st.inputTokens != null) cost.push(`↑ ${st.inputTokens.toLocaleString()} in`);
    if (st.outputTokens != null) cost.push(`↓ ${st.outputTokens.toLocaleString()} out`);
    if (st.reasoningTokens) cost.push(`∴ ${st.reasoningTokens.toLocaleString()} thinking`);
    if (st.ms) cost.push(`${(st.ms / 1000).toFixed(1)}s`);
    if (st.cost != null) cost.push(money(st.cost));
  }
  const who = [];
  if (st?.model) who.push(st.model);
  if (r.at) who.push(new Date(r.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }));
  if (r.note) who.push(r.note);
  if (!cost.length && !who.length) return null;
  const ft = document.createElement('div');
  ft.className = 'ft';
  for (const [cls, parts] of [['ft-cost', cost], ['ft-who', who]]) {
    if (!parts.length) continue;
    const span = document.createElement('span');
    span.className = cls;
    span.textContent = parts.join('  ·  ');
    ft.appendChild(span);
  }
  return ft;
}

// An unanswered quiz still has its questions; show those rather than nothing.
function questionList(r) {
  return (r.questions || [])
    .map((q, i) => {
      const lines = [`${i + 1}. ${q.q}`];
      if (q.type === 'mc') lines.push(...q.choices.map((c) => `   - ${c}`));
      return lines.join('\n');
    })
    .join('\n\n') || '_(no questions stored)_';
}

const VERDICT_LABEL = { correct: '✓ correct', partial: '~ partial', incorrect: '✗ incorrect' };

// Quiz content is structured, not prose: rendering it as markdown flattens the
// choices into sibling lists, which restarts the question numbering and makes
// every choice look like a statement. Build the real thing instead.
function quizEl(r, round) {
  const wrap = document.createElement('div');
  wrap.className = 'quiz-view';
  (r.questions || []).forEach((q, i) => {
    // With answers hidden the questions still show, but nothing that gives
    // them away does: no picked choice, no right answer, no verdict.
    const item = hideAnswers ? null : round?.items?.[i];
    const verdict = hideAnswers ? null : round?.results?.[i];
    const block = document.createElement('div');
    block.className = 'qv';

    const head = document.createElement('div');
    head.className = 'qv-q';
    const n = document.createElement('span');
    n.className = 'qv-n';
    n.textContent = `${i + 1}`;
    head.append(n, document.createTextNode(q.q));
    block.appendChild(head);

    if (q.type === 'mc' && q.choices?.length) {
      const list = document.createElement('ul');
      list.className = 'qv-choices';
      q.choices.forEach((c, ci) => {
        const li = document.createElement('li');
        li.textContent = c;
        if (item && item.answer === c) li.classList.add('is-picked');
        // The correct choice is only worth revealing once it has been answered.
        if (round && !hideAnswers && q.answer === ci) li.classList.add('is-right');
        list.appendChild(li);
      });
      block.appendChild(list);
    } else if (!item && q.type !== 'mc') {
      const blank = document.createElement('div');
      blank.className = 'qv-blank';
      blank.textContent = hideAnswers && round ? 'answer hidden' : 'open-ended';
      block.appendChild(blank);
    } else if (item) {
      const ans = document.createElement('div');
      ans.className = 'qv-ans';
      const lab = document.createElement('b');
      lab.textContent = 'your answer';
      ans.append(lab, document.createTextNode(item.answer || '(no answer)'));
      block.appendChild(ans);
    }

    if (verdict) {
      const v = document.createElement('div');
      v.className = `verdict v-${verdict.verdict}`;
      const vb = document.createElement('b');
      vb.className = 'vb';
      vb.textContent = VERDICT_LABEL[verdict.verdict] || verdict.verdict;
      v.append(vb, document.createTextNode(verdict.comment || ''));
      block.appendChild(v);
    }
    wrap.appendChild(block);
  });
  if (!wrap.children.length) wrap.textContent = 'No questions stored.';
  return wrap;
}

// Attempts and average are shown whether or not the answers are hidden —
// they are the part worth keeping in view when you come back to a quiz.
function quizStatsLine(r) {
  const { attempts, average, best } = roundStats(r);
  const parts = [`${attempts} attempt${attempts === 1 ? '' : 's'}`];
  if (average != null) parts.push(`${Math.round(average * 100)}% average`);
  if (attempts > 1 && best != null) parts.push(`best ${Math.round(best * 100)}%`);
  if (!hideAnswers) {
    const scores = (r.rounds || []).map((x) => x.score).filter(Boolean);
    if (scores.length > 1) parts.push(scores.join(', '));
  }
  return parts.join(' · ');
}

function runEl(r) {
  const d = document.createElement('details');
  d.className = 'run';
  if (r.color) d.style.setProperty('--hl', r.color);

  const sum = document.createElement('summary');
  const chev = document.createElement('span');
  chev.className = 'chev';
  chev.textContent = '▾';
  sum.appendChild(chev);
  if (r.isPage) {
    const pg = document.createElement('span');
    pg.className = 'pg';
    pg.title = 'Whole page';
    pg.innerHTML = PAGE_ICON;
    sum.appendChild(pg);
  }
  const mark = document.createElement('span');
  mark.className = 'mark';
  mark.textContent = `${r.emoji || '🔍'} ${r.modeTitle || r.mode || 'Squint'}`;
  const title = document.createElement('span');
  title.className = 'ttl';
  title.textContent = r.title || '(untitled)';
  title.title = r.title || '';
  const round = latestRound(r);
  const ts = document.createElement('span');
  ts.className = 'when';
  ts.textContent = r.status === 'pending' ? `unfinished · ${when(r.at)}`
    : round?.score && !hideAnswers ? `${round.score} · ${when(r.at)}` : when(r.at);
  sum.append(mark, title, ts);
  d.appendChild(sum);

  const body = document.createElement('div');
  body.className = 'body';
  // A quiz keeps its questions once and an attempt per round, so show the
  // latest attempt — or just the questions, if it was never answered.
  if (r.status === 'pending') {
    // Either still running in an open tab, or its page closed first. Both
    // read the same from here.
    const p = document.createElement('p');
    p.className = 'pending-note';
    p.textContent = 'Not finished yet. If its page was closed before the answer came back, Squint sends it again the next time you open that page.';
    body.appendChild(p);
  } else if (r.kind === 'quiz') body.appendChild(quizEl(r, round));
  else body.innerHTML = md2html(r.result || '');
  d.appendChild(body);

  if (r.kind === 'quiz' && r.rounds?.length) {
    const score = document.createElement('div');
    score.className = 'score';
    score.textContent = quizStatsLine(r);
    d.appendChild(score);
  }

  // The input, in the same "sent text" dropdown the card uses.
  if (r.excerpt) {
    const sent = document.createElement('details');
    sent.className = 'sent';
    const ss = document.createElement('summary');
    ss.textContent = `sent text · ${r.excerpt.length.toLocaleString()} chars${r.note ? ' (truncated)' : ''}`;
    const sb = document.createElement('div');
    sb.className = 'sent-body';
    sb.textContent = r.excerpt;
    sent.append(ss, sb);
    d.appendChild(sent);
  }

  const ft = footerEl(r);
  if (ft) d.appendChild(ft);

  // In the summary row, not the body: right-aligned and revealed on hover.
  // Clicks must not reach the <summary>, or every action would also toggle
  // the row open or shut.
  const acts = document.createElement('div');
  acts.className = 'acts';
  const act = (label, title, fn, cls) => {
    const b = document.createElement('button');
    if (cls) b.className = cls;
    if (label.startsWith('<')) b.innerHTML = label;
    else b.textContent = label;
    b.title = title;
    b.setAttribute('aria-label', title);
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      fn(b);
    });
    acts.appendChild(b);
    return b;
  };
  act('↗', 'Open the page', () => window.open(r.url, '_blank', 'noreferrer'));
  act('⧉', 'Copy result', async (b) => {
    await navigator.clipboard.writeText((r.kind === 'quiz' ? round?.transcript || questionList(r) : r.result) || '');
    b.textContent = '✓';
    setTimeout(() => { b.textContent = '⧉'; }, 1200);
  });
  act(TRASH_ICON, 'Delete this squint', () => forget(r.id), 'del');
  sum.appendChild(acts);

  return d;
}

function render() {
  const needle = qEl.value.trim().toLowerCase();
  const shown = runs.filter((r) => matches(r, needle));
  listEl.textContent = '';

  const pages = groupByPage(runs).length;
  tallyEl.textContent = runs.length
    ? `${shown.length} of ${runs.length} squint${runs.length === 1 ? '' : 's'} · ${pages} page${pages === 1 ? '' : 's'}`
    : '';

  // Three states, not two: nothing recorded, nothing matching, or results.
  emptyEl.hidden = runs.length > 0 && shown.length > 0;
  if (!shown.length) {
    emptyEl.hidden = false;
    emptyEl.textContent = runs.length
      ? `Nothing matches “${qEl.value.trim()}”.`
      : '';
    if (!runs.length) emptyEl.innerHTML = EMPTY_HTML;
    return;
  }

  for (const g of groupByPage(shown)) {
    const page = document.createElement('section');
    page.className = 'page';

    const hd = document.createElement('div');
    hd.className = 'page-hd';
    const h2 = document.createElement('h2');
    const a = document.createElement('a');
    a.href = g.url || '#';
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = g.title || g.url || '(untitled page)';
    a.title = g.url || '';
    h2.appendChild(a);
    const hostEl = document.createElement('span');
    hostEl.className = 'host';
    hostEl.textContent = host(g.url);
    const count = document.createElement('span');
    count.className = 'count';
    count.textContent = `${g.runs.length} squint${g.runs.length === 1 ? '' : 's'}`;
    hd.append(h2, hostEl, count);
    page.appendChild(hd);

    for (const r of g.runs.sort((x, y) => (y.at || 0) - (x.at || 0))) page.appendChild(runEl(r));
    listEl.appendChild(page);
  }
}

qEl.addEventListener('input', render);

document.getElementById('expand-all').addEventListener('click', (e) => {
  const details = [...listEl.querySelectorAll('details')];
  const open = details.some((d) => !d.open);
  for (const d of details) d.open = open;
  e.target.textContent = open ? 'Collapse all' : 'Expand all';
});

document.getElementById('clear').addEventListener('click', async () => {
  if (!runs.length) return;
  if (!confirm(`Delete all ${runs.length} recorded squints? This cannot be undone.`)) return;
  await forget();
  runs = [];
  render();
});

// Stay in step with the rest of the extension: a squint run in a tab appears
// here without a reload, and one deleted from a card disappears.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.hideQuizAnswers) hideAnswers = changes.hideQuizAnswers.newValue === true;
  if (changes[HISTORY_KEY]) runs = changes[HISTORY_KEY].newValue || [];
  if (changes.hideQuizAnswers || changes[HISTORY_KEY]) render();
  if (changes[HISTORY_KEY]) renderUsage();
  if (changes.providers) orKey = changes.providers.newValue?.openrouter?.apiKey || '';
});

// --- Usage -------------------------------------------------------------
// Totals come from the history already stored — nothing is fetched for them.
// Each squint counts its generation call plus, for quizzes, each attempt's
// grading call. Cost is summed only where the backend reported it: OpenRouter
// and LiteLLM do; Anthropic, OpenAI, and Ollama report tokens only, and an
// estimate from a price list would drift, so those stay unpriced.

const usageEls = {
  kpis: document.getElementById('kpis'),
  coverage: document.getElementById('coverage'),
  byModel: document.getElementById('byModel'),
  byMode: document.getElementById('byMode'),
  empty: document.getElementById('usageEmpty')
};
let periodDays = 30;
let usageShown = false;

function usageTotals(list, days) {
  const since = days ? Date.now() - days * 86400000 : 0;
  const t = { squints: 0, priced: 0, calls: 0, inTok: 0, outTok: 0, thinkTok: 0, ms: 0, cost: 0, models: new Map(), modes: new Map() };
  for (const r of list) {
    if (r.status === 'pending' || (r.at || 0) < since) continue;
    const calls = [r.stats, ...(r.rounds || []).map((x) => x.stats)].filter(Boolean);
    t.squints++;
    if (calls.some((c) => c.cost != null)) t.priced++;
    const modeKey = r.modeTitle || r.mode || 'Squint';
    const mode = t.modes.get(modeKey) || { label: `${r.emoji || ''} ${modeKey}`.trim(), squints: 0, inTok: 0, outTok: 0, cost: 0, priced: 0 };
    mode.squints++;
    for (const c of calls) {
      const inTok = c.inputTokens || 0, outTok = c.outputTokens || 0;
      t.calls++;
      t.inTok += inTok; t.outTok += outTok; t.thinkTok += c.reasoningTokens || 0; t.ms += c.ms || 0;
      mode.inTok += inTok; mode.outTok += outTok;
      const modelKey = `${c.provider || ''}|${c.model || 'unknown'}`;
      const model = t.models.get(modelKey) || { model: c.model || 'unknown', provider: c.provider || '', calls: 0, inTok: 0, outTok: 0, cost: 0, priced: 0 };
      model.calls++; model.inTok += inTok; model.outTok += outTok;
      if (c.cost != null) {
        t.cost += c.cost; mode.cost += c.cost; mode.priced++; model.cost += c.cost; model.priced++;
      }
      t.models.set(modelKey, model);
    }
    t.modes.set(modeKey, mode);
  }
  return t;
}

function tile(label, value, note) {
  const el = document.createElement('div');
  el.className = 'kpi';
  el.innerHTML = '<div class="label"></div><div class="value"></div>' + (note ? '<div class="note"></div>' : '');
  el.querySelector('.label').textContent = label;
  el.querySelector('.value').textContent = value;
  if (note) el.querySelector('.note').textContent = note;
  return el;
}

function fillTable(table, head, rows) {
  table.textContent = '';
  if (!rows.length) return;
  const thead = table.createTHead().insertRow();
  for (const [text, num] of head) {
    const th = document.createElement('th');
    th.textContent = text;
    if (num) th.className = 'num';
    thead.appendChild(th);
  }
  const body = table.createTBody();
  for (const cells of rows) {
    const tr = body.insertRow();
    for (const cell of cells) {
      const td = tr.insertCell();
      if (cell.num) td.className = 'num';
      if (cell.unknown) td.classList.add('unknown');
      if (cell.node) td.appendChild(cell.node);
      else td.textContent = cell.text;
    }
  }
}

// A cost cell: the sum where every call was priced, a partial sum marked as
// such, or a dash when none were.
const costCell = (cost, priced, total) => priced === 0 ? { text: '—', num: true, unknown: true }
  : { text: priced < total ? `${money(cost)}+` : money(cost), num: true };

function renderUsage() {
  if (!usageShown) return;
  for (const b of document.querySelectorAll('.period')) b.setAttribute('aria-pressed', String(Number(b.dataset.days) === periodDays));
  const t = usageTotals(runs, periodDays);
  usageEls.empty.hidden = t.squints > 0;
  usageEls.kpis.textContent = '';
  usageEls.kpis.append(
    tile('Squints', compact(t.squints), t.calls > t.squints ? `${compact(t.calls)} model calls` : null),
    tile('Cost reported', t.priced ? money(t.cost) : '—', t.priced && t.priced < t.squints ? `for ${t.priced} of ${t.squints}` : null),
    tile('Tokens in', compact(t.inTok)),
    tile('Tokens out', compact(t.outTok), t.thinkTok ? `${compact(t.thinkTok)} thinking` : null),
    tile('Average time', t.calls ? `${(t.ms / t.calls / 1000).toFixed(1)}s` : '—', 'per model call')
  );
  usageEls.coverage.textContent = t.squints === 0 ? ''
    : t.priced === t.squints ? 'Every squint in this period has a reported cost.'
    : `Cost is reported for ${t.priced} of ${t.squints} squints. OpenRouter and LiteLLM report what each call costs; Anthropic, OpenAI, and Ollama report tokens only.`;

  const models = [...t.models.values()].sort((a, b) => b.cost - a.cost || b.calls - a.calls);
  fillTable(usageEls.byModel, [['Model'], ['Calls', true], ['Tokens in', true], ['Tokens out', true], ['Cost', true]],
    models.map((m) => {
      const name = document.createElement('span');
      name.textContent = m.model;
      if (m.provider) {
        const p = document.createElement('span');
        p.className = 'dim';
        p.textContent = ` · ${m.provider}`;
        name.appendChild(p);
      }
      return [{ node: name }, { text: m.calls.toLocaleString(), num: true }, { text: m.inTok.toLocaleString(), num: true },
        { text: m.outTok.toLocaleString(), num: true }, costCell(m.cost, m.priced, m.calls)];
    }));
  const modes = [...t.modes.values()].sort((a, b) => b.squints - a.squints);
  fillTable(usageEls.byMode, [['Mode'], ['Squints', true], ['Tokens in', true], ['Tokens out', true], ['Cost', true]],
    modes.map((m) => [{ text: m.label }, { text: m.squints.toLocaleString(), num: true }, { text: m.inTok.toLocaleString(), num: true },
      { text: m.outTok.toLocaleString(), num: true }, costCell(m.cost, m.priced, m.squints)]));
}

for (const b of document.querySelectorAll('.period')) {
  b.addEventListener('click', () => { periodDays = Number(b.dataset.days); renderUsage(); });
}

// --- OpenRouter account ------------------------------------------------
// With an OpenRouter key saved, its own usage and limit come from
// GET /api/v1/key — the one provider whose ordinary key can see its spend.
// Anthropic's and OpenAI's usage APIs need an organisation admin key, which
// Squint deliberately does not ask for. Fetched only when this tab is opened
// or Refresh is pressed. OpenRouter credits are dollars.

let orKey = '';
let orFetched = false;

async function loadOpenRouter() {
  const box = document.getElementById('openrouter');
  const body = document.getElementById('orBody');
  box.hidden = !orKey;
  if (!orKey) return;
  body.textContent = 'Loading…';
  try {
    const res = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${orKey}` } });
    if (!res.ok) throw new Error(res.status === 401 ? 'OpenRouter did not accept the saved key' : `${res.status} ${res.statusText}`);
    const json = await res.json();
    const k = json.data || json;
    body.textContent = '';
    const figs = document.createElement('div');
    figs.className = 'figs';
    for (const [label, v] of [['Today', k.usage_daily], ['This week', k.usage_weekly], ['This month', k.usage_monthly], ['All time', k.usage]]) {
      if (v == null) continue;
      const f = document.createElement('span');
      f.innerHTML = '<span></span> <b></b>';
      f.firstChild.textContent = label;
      f.lastChild.textContent = money(v);
      figs.appendChild(f);
    }
    body.appendChild(figs);
    if (k.limit != null && k.limit > 0) {
      const used = Math.max(0, k.limit - (k.limit_remaining ?? k.limit - (k.usage || 0)));
      const share = Math.min(1, used / k.limit);
      const meter = document.createElement('div');
      meter.className = `meter${share > 0.8 ? ' low' : ''}`;
      meter.setAttribute('role', 'meter');
      meter.setAttribute('aria-valuemin', '0');
      meter.setAttribute('aria-valuemax', String(k.limit));
      meter.setAttribute('aria-valuenow', String(used));
      meter.setAttribute('aria-label', 'Credit limit used');
      meter.innerHTML = '<span></span>';
      meter.firstChild.style.width = `${(share * 100).toFixed(1)}%`;
      const cap = document.createElement('div');
      cap.className = 'meter-cap';
      cap.textContent = `${money(used)} of ${money(k.limit)} limit used · ${money(k.limit_remaining ?? k.limit - used)} left${k.limit_reset ? ` · resets ${k.limit_reset}` : ''}`;
      body.append(meter, cap);
    } else {
      const cap = document.createElement('div');
      cap.className = 'meter-cap';
      // Not is_free_tier: that only says no credits were ever bought, and the
      // key can still be spending — a "free tier" label would be wrong.
      cap.textContent = 'No spending limit is set on this key.';
      body.appendChild(cap);
    }
  } catch (e) {
    body.innerHTML = '<div class="err"></div>';
    body.firstChild.textContent = `Could not load OpenRouter usage: ${e.message}`;
  }
}

document.getElementById('orRefresh').addEventListener('click', loadOpenRouter);

hideAnswers = (await getSettings()).hideQuizAnswers === true;
runs = await readHistory();
orKey = (await getSettings()).providers?.openrouter?.apiKey || '';
render();
wireTabs({
  onShow: (key) => {
    usageShown = key === 'usage';
    if (!usageShown) return;
    renderUsage();
    if (!orFetched) { orFetched = true; loadOpenRouter(); }
  }
});
