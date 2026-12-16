import { getSettings, allModes, makeChip } from './shared.js';

const chipsDiv = document.getElementById('chips');
const status = document.getElementById('status');
const [settings, [tab]] = await Promise.all([
  getSettings(),
  chrome.tabs.query({ active: true, currentWindow: true })
]);
const modes = allModes(settings);

// Each mode is a button that squints at once — your selection, or the whole
// page if nothing is selected.
for (const m of modes) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chip pick';
  btn.style.setProperty('--hl-c', m.color);
  btn.textContent = makeChip(m).textContent;
  btn.title = `${m.title} — your selection, or the whole page if nothing is selected`;
  btn.addEventListener('click', () => squint(m.id, btn));
  chipsDiv.appendChild(btn);
}
const buttons = [...chipsDiv.children];
const disableAll = (why) => { for (const b of buttons) { b.disabled = true; b.title = why; } };

const modelEl = document.getElementById('model');
if (settings.model && settings.baseUrl) {
  modelEl.textContent = settings.model;
} else {
  // Without a backend and a model every run fails, so offer the fix rather than the button.
  modelEl.textContent = '';
  const setup = document.createElement('a');
  setup.textContent = 'Set up a backend →';
  setup.addEventListener('click', () => {
    chrome.tabs.create({ url: chrome.runtime.getURL('options.html#api') });
    window.close();
  });
  modelEl.appendChild(setup);
  disableAll('Choose a backend and model in Settings first');
}
document.getElementById('settings').addEventListener('click', () => chrome.runtime.openOptionsPage());
document.getElementById('history').addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('history.html') });
  window.close();
});

async function squint(mode, btn) {
  status.textContent = '';
  if (!tab?.id) return;
  for (const b of buttons) b.disabled = true;
  btn.classList.add('busy');
  const resp = await chrome.runtime.sendMessage({ type: 'run', tabId: tab.id, mode, source: 'auto' });
  if (resp?.ok) { window.close(); return; }
  btn.classList.remove('busy');
  for (const b of buttons) b.disabled = false;
  if (resp?.restricted) status.textContent = 'Chrome blocks extensions on this page.';
  else status.textContent = "Can't squint at this page (try reloading it first).";
}

// Input line: what would be sent right now (selection, else whole page).
// Injection failure (surfaced as restricted:true by background) is the
// authoritative restricted-page detector — no URL sniffing.
const preview = document.getElementById('preview');
try {
  const prev = tab?.id ? await chrome.runtime.sendMessage({ type: 'preview', tabId: tab.id }) : null;
  if (prev?.ok) {
    preview.textContent = `input · ${prev.source === 'selection' ? 'selection' : 'whole page'} · ${prev.chars.toLocaleString()} chars`;
  } else if (!tab?.id || prev?.restricted) {
    preview.textContent = 'browser page — Chrome blocks extensions here';
    disableAll('Chrome blocks extensions on this page');
  } else {
    preview.textContent = 'input unavailable — try reloading the page';
  }
} catch {
  preview.textContent = 'input unavailable — try reloading the page';
}
