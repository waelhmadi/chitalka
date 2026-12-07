// popup.js — 3-tab popup UI: reading settings, translation, OCR results.
'use strict';

const synth = window.speechSynthesis;
const $ = id => document.getElementById(id);

/* Voice ranking mirrors content.js so the popup marks the same voice
   that the on-page pill will automatically pick for Russian. */
const QUALITY_HINTS = [
  /neural/i,
  /natural/i,
  /online/i,
  /google/i,
  /microsoft.*(natural|online)/i,
  /wavenet/i,
  /studio/i,
  /premium/i,
  /enhanced/i,
];

const norm = l => (l || '').replace('_', '-').toLowerCase();

function scoreVoice(voice, targetLang) {
  const n = norm(voice.lang);
  const t = norm(targetLang);
  let score = 0;

  if (n === t) score += 100;
  else if (n.startsWith(t.slice(0, 2))) score += 60;
  else return -1;

  if (QUALITY_HINTS.some(re => re.test(voice.name))) score += 50;
  if (voice.localService === false) score += 20;
  if (voice.default) score += 5;
  return score;
}

let voices = [];
let voicesSignature = '';
let preferredVoice = '';
let rate = 1;
let theme = 'dark';
let target = 'ru';
let manualTarget = false;
let ruTarget = 'en';          // 'en' | 'zh-CN'
let enabled = true;           // master switch, chrome.storage.sync
let speakSeq = 0;

/* ───────────────────────── storage helpers ───────────────────────── */

function syncGet(defaults) {
  return new Promise(resolve => {
    try {
      chrome.storage.sync.get(defaults, result => resolve(result || defaults));
    } catch (err) {
      resolve(defaults);
    }
  });
}

function syncSet(values) {
  return new Promise(resolve => {
    try {
      chrome.storage.sync.set(values, () => resolve());
    } catch (err) {
      resolve();
    }
  });
}

function localGet(defaults) {
  return new Promise(resolve => {
    try {
      chrome.storage.local.get(defaults, result => resolve(result || defaults));
    } catch (err) {
      resolve(defaults);
    }
  });
}

function localSet(values) {
  return new Promise(resolve => {
    try {
      chrome.storage.local.set(values, () => resolve());
    } catch (err) {
      resolve();
    }
  });
}

function localRemove(keys) {
  return new Promise(resolve => {
    try {
      chrome.storage.local.remove(keys, () => resolve());
    } catch (err) {
      resolve();
    }
  });
}

/* ───────────────────────── misc helpers ───────────────────────── */

function sendMessage(message) {
  return new Promise((resolve, reject) => {
    try {
      chrome.runtime.sendMessage(message, response => {
        const error = chrome.runtime.lastError;
        if (error) reject(new Error(error.message));
        else resolve(response);
      });
    } catch (err) {
      reject(err);
    }
  });
}

function humanError(err) {
  const raw = String((err && err.message) || err || '').trim();
  if (!raw) return 'Unknown error.';
  if (/receiving end does not exist|could not establish connection|message port closed/i.test(raw)) {
    return 'The background script is not responding. Reload the extension on chrome://extensions.';
  }
  return 'Error: ' + raw;
}

function setStatus(element, message, isError) {
  if (!element) return;
  element.textContent = message || '';
  element.classList.toggle('is-error', Boolean(isError));
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (err) {
    // Fall through to the legacy path (clipboard can be denied in popups on
    // some platforms, especially when the document just gained focus).
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

function detectTarget(text) {
  if (!/[а-яё]/i.test(text)) return 'ru';
  return ruTarget === 'zh-CN' ? 'zh-CN' : 'en';
}

function targetLabel(value) {
  if (value === 'zh-CN') return 'ZH';
  if (value === 'en') return 'EN';
  return 'RU';
}

function targetBadge(value) {
  if (value === 'zh-CN') return 'RU → ZH';
  return value === 'en' ? 'RU → EN' : 'EN → RU';
}

/* ───────────────────────── speech ───────────────────────── */

function bestVoiceFor(lang) {
  const ranked = voices
    .map(voice => ({ voice, score: scoreVoice(voice, lang) }))
    .filter(item => item.score >= 0)
    .sort((a, b) => b.score - a.score);
  return ranked.length ? ranked[0].voice : null;
}

function chosenVoice(lang) {
  if (preferredVoice) {
    const preferred = voices.find(voice => voice.name === preferredVoice);
    if (preferred && norm(preferred.lang).slice(0, 2) === norm(lang).slice(0, 2)) {
      return preferred;
    }
  }
  return bestVoiceFor(lang);
}

function stopSpeaking() {
  speakSeq++;
  try {
    synth.cancel();
  } catch (err) {
    // Nothing to stop.
  }
}

function speakText(text, lang) {
  const value = String(text || '').trim();
  if (!value || !synth) return false;

  const my = ++speakSeq;
  try {
    synth.cancel();
  } catch (err) {
    // Continue; speak() may still work.
  }

  const utterance = new SpeechSynthesisUtterance(value);
  const voice = chosenVoice(lang);
  utterance.lang = voice ? voice.lang : lang;
  if (voice) utterance.voice = voice;
  utterance.rate = rate;
  utterance.pitch = 1;

  setTimeout(() => {
    if (my !== speakSeq) return;
    try {
      synth.speak(utterance);
    } catch (err) {
      // The popup is about to close or speech is unavailable.
    }
  }, 60);

  return true;
}

/* ───────────────────────── theme ───────────────────────── */

function applyTheme(next, persist) {
  theme = next === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  if (persist) syncSet({ theme });
}

$('themeBtn').addEventListener('click', () => {
  applyTheme(theme === 'dark' ? 'light' : 'dark', true);
});

/* ───────────────────────── master switch ───────────────────────── */

function applyEnabled(next, persist) {
  enabled = next !== false;

  $('powerToggle').setAttribute('aria-checked', String(enabled));
  $('powerToggle').setAttribute('aria-label', enabled ? 'Disable Chitalka' : 'Enable Chitalka');
  $('powerText').textContent = enabled ? 'Chitalka is on' : 'Chitalka is off';
  document.body.classList.toggle('is-off', !enabled);

  // `inert` blocks clicks, keyboard focus, and form controls in the panels.
  $('tabs').inert = !enabled;
  $('panels').inert = !enabled;

  if (!enabled) stopSpeaking();
  if (persist) syncSet({ enabled });
}

$('powerToggle').addEventListener('click', () => {
  applyEnabled(!enabled, true);
});

/* ───────────────────────── tabs ───────────────────────── */

const tabButtons = Array.from(document.querySelectorAll('.tab'));
const panels = {
  read: $('panel-read'),
  translate: $('panel-translate'),
  ocr: $('panel-ocr'),
};

function showTab(name) {
  tabButtons.forEach(button => {
    const active = button.dataset.tab === name;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });

  Object.keys(panels).forEach(key => {
    const active = key === name;
    panels[key].classList.toggle('is-active', active);
    panels[key].setAttribute('aria-hidden', String(!active));
  });

  if (name === 'ocr') loadOcr();
}

tabButtons.forEach(button => {
  button.addEventListener('click', () => showTab(button.dataset.tab));
  button.addEventListener('keydown', event => {
    const index = tabButtons.indexOf(button);
    let nextIndex = null;

    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabButtons.length;
    else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + tabButtons.length) % tabButtons.length;
    else if (event.key === 'Home') nextIndex = 0;
    else if (event.key === 'End') nextIndex = tabButtons.length - 1;

    if (nextIndex === null) return;
    event.preventDefault();
    const nextTab = tabButtons[nextIndex];
    nextTab.focus();
    showTab(nextTab.dataset.tab);
  });
});

/* ───────────────────────── voices ───────────────────────── */

function loadVoices() {
  const list = synth ? synth.getVoices() || [] : [];
  if (!list.length) return;

  const signature = list.map(voice => voice.name + '|' + voice.lang).join(',');
  if (signature === voicesSignature) return;
  voicesSignature = signature;
  voices = list;
  renderVoices();
}

function renderVoices() {
  const select = $('voiceSelect');
  const hint = $('voiceHint');
  select.innerHTML = '';

  const auto = document.createElement('option');
  auto.value = '';
  auto.textContent = 'Auto — best available voice';
  select.appendChild(auto);

  if (!voices.length) {
    hint.textContent = 'Loading voices…';
    updateFooter();
    return;
  }

  const best = bestVoiceFor('ru-RU');
  const groups = new Map();

  voices.forEach(voice => {
    const lang = norm(voice.lang) || 'unknown';
    if (!groups.has(lang)) groups.set(lang, []);
    groups.get(lang).push(voice);
  });

  Array.from(groups.keys())
    .sort((a, b) => {
      if (a === 'ru-ru') return -1;
      if (b === 'ru-ru') return 1;
      return a.localeCompare(b);
    })
    .forEach(lang => {
      const group = document.createElement('optgroup');
      group.label = lang.toUpperCase();

      groups.get(lang)
        .sort((a, b) => scoreVoice(b, lang) - scoreVoice(a, lang) || a.name.localeCompare(b.name))
        .forEach(voice => {
          const option = document.createElement('option');
          option.value = voice.name;
          const star = best && voice.name === best.name ? '★ ' : '  ';
          const where = voice.localService === false ? 'online' : 'local';
          option.textContent = `${star}${voice.lang} · ${voice.name} (${where})`;
          group.appendChild(option);
        });

      select.appendChild(group);
    });

  const preferredExists = preferredVoice && voices.some(voice => voice.name === preferredVoice);
  select.value = preferredExists ? preferredVoice : '';

  const russianCount = voices.filter(voice => norm(voice.lang).startsWith('ru')).length;
  if (!russianCount) {
    hint.textContent = 'No Russian voice found. Install one in your system — see README.';
  } else {
    hint.textContent = `Voices available: ${voices.length} · Russian: ${russianCount}`;
  }

  updateFooter();
}

function updateFooter() {
  const element = $('status');
  let voice = null;

  if (preferredVoice) voice = voices.find(item => item.name === preferredVoice);
  if (!voice) voice = bestVoiceFor('ru-RU');
  if (!voice) voice = bestVoiceFor('en-US');

  if (!voice) {
    element.textContent = 'No voice selected';
    return;
  }

  element.textContent = `${voice.name} · ${voice.localService === false ? 'online' : 'local'}`;
}

loadVoices();
if (synth && synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices);
else if (synth) synth.onvoiceschanged = loadVoices;
setTimeout(loadVoices, 300);
setTimeout(loadVoices, 900);

$('voiceSelect').addEventListener('change', event => {
  preferredVoice = event.target.value || '';
  syncSet({ preferredVoice });
  updateFooter();
  setStatus(
    $('readStatus'),
    preferredVoice ? 'Voice saved and will be used on pages.' : 'Using automatic voice selection.'
  );
});

/* ───────────────────────── rate ───────────────────────── */

function setRate(value) {
  rate = Math.min(2, Math.max(0.5, parseFloat(value) || 1));
  $('rate').value = String(rate);
  $('rateValue').textContent = rate.toFixed(1) + '×';
}

let rateTimer = 0;

$('rate').addEventListener('input', event => {
  const value = Math.min(2, Math.max(0.5, parseFloat(event.target.value) || 1));
  rate = value;
  $('rateValue').textContent = value.toFixed(1) + '×';
  clearTimeout(rateTimer);
  // Debounced: chrome.storage.sync has a write-per-minute quota.
  rateTimer = setTimeout(() => syncSet({ rate }), 220);
});

// Persist on release too, so closing the popup immediately after a drag
// cannot lose the value while the debounce timer is still pending.
$('rate').addEventListener('change', () => {
  clearTimeout(rateTimer);
  syncSet({ rate });
});

/* ───────────────────────── preview ───────────────────────── */

$('previewBtn').addEventListener('click', () => {
  const text = $('previewText').value.trim();
  if (!text) {
    setStatus($('readStatus'), 'Type text to test.', true);
    return;
  }

  const lang = /[а-яё]/i.test(text) ? 'ru-RU' : 'en-US';
  const voice = chosenVoice(lang);
  if (!voice) {
    setStatus(
      $('readStatus'),
      'No suitable voice found. Install a Russian voice in your system — see README.',
      true
    );
    return;
  }

  speakText(text, lang);
  setStatus($('readStatus'), `Reading: ${voice.name}`);
});

$('previewStopBtn').addEventListener('click', () => {
  stopSpeaking();
  setStatus($('readStatus'), 'Stopped.');
});

/* ───────────────────────── translation tab ───────────────────────── */

const srcText = $('srcText');
const dstText = $('dstText');
const transStatus = $('transStatus');

function updateChip() {
  $('dirChip').textContent = 'Auto → ' + targetLabel(target);
}

function renderRuTargetButtons() {
  const en = $('ruTargetEn');
  const zh = $('ruTargetZh');
  const isZh = ruTarget === 'zh-CN';
  en.classList.toggle('is-active', !isZh);
  zh.classList.toggle('is-active', isZh);
  en.setAttribute('aria-pressed', String(!isZh));
  zh.setAttribute('aria-pressed', String(isZh));
}

function setRuTarget(value) {
  ruTarget = value === 'zh-CN' ? 'zh-CN' : 'en';
  manualTarget = false;
  renderRuTargetButtons();
  syncSet({ ruTarget });
  target = detectTarget(srcText.value);
  updateChip();
  setStatus(
    transStatus,
    ruTarget === 'zh-CN'
      ? 'Russian text will be translated to Chinese (Simplified).'
      : 'Russian text will be translated to English.'
  );
}

$('ruTargetEn').addEventListener('click', () => setRuTarget('en'));
$('ruTargetZh').addEventListener('click', () => setRuTarget('zh-CN'));

srcText.addEventListener('input', () => {
  if (!manualTarget) {
    target = detectTarget(srcText.value);
    updateChip();
  }
  // chrome.storage.local has no meaningful write-rate quota, so persist at
  // once — closing the popup right after typing must not lose the text.
  localSet({ lastSource: srcText.value, lastTarget: target });
});

async function translateCurrent() {
  const text = srcText.value.trim();
  if (!text) {
    setStatus(transStatus, 'Type text to translate.', true);
    return;
  }

  const button = $('translateBtn');
  button.disabled = true;
  setStatus(transStatus, 'Translating…');

  try {
    const response = await sendMessage({
      type: 'translate',
      text,
      targetLang: manualTarget ? target : detectTarget(text),
    });
    if (!response || !response.ok) {
      throw new Error((response && response.error) || 'Translation failed.');
    }

    dstText.value = response.text;
    target = response.target === 'zh-CN' ? 'zh-CN' : response.target === 'en' ? 'en' : 'ru';
    updateChip();

    await localSet({
      lastSource: text,
      lastTranslation: response.text,
      lastTarget: target,
    });

    setStatus(transStatus, `Done · ${targetBadge(target)}`);
  } catch (err) {
    setStatus(transStatus, humanError(err), true);
  } finally {
    button.disabled = false;
  }
}

$('translateBtn').addEventListener('click', translateCurrent);

$('swapBtn').addEventListener('click', () => {
  const source = srcText.value;
  const result = dstText.value;

  srcText.value = result;
  dstText.value = source;

  const current = manualTarget ? target : detectTarget(source);
  target = current === 'ru' ? 'en' : 'ru';
  manualTarget = true;
  updateChip();
  setStatus(transStatus, 'Translation direction changed.');
  localSet({ lastSource: srcText.value, lastTranslation: dstText.value, lastTarget: target });
});

$('speakTransBtn').addEventListener('click', () => {
  const text = dstText.value.trim();
  if (!text) {
    setStatus(transStatus, 'Translate some text first.', true);
    return;
  }

  const lang = target === 'zh-CN' ? 'zh-CN' : target === 'en' ? 'en-US' : 'ru-RU';
  if (!chosenVoice(lang)) {
    setStatus(transStatus, 'No voice is installed for this language.', true);
    return;
  }
  if (!speakText(text, lang)) {
    setStatus(transStatus, 'Speech is unavailable.', true);
    return;
  }
  setStatus(transStatus, 'Reading the translation…');
});

$('copyTransBtn').addEventListener('click', async () => {
  const text = dstText.value.trim();
  if (!text) {
    setStatus(transStatus, 'There is nothing to copy.', true);
    return;
  }
  const ok = await copyText(text);
  setStatus(transStatus, ok ? 'Copied to clipboard.' : 'Could not copy.', !ok);
});

$('clearTransBtn').addEventListener('click', () => {
  srcText.value = '';
  dstText.value = '';
  manualTarget = false;
  target = 'ru';
  updateChip();
  setStatus(transStatus, '');
  localRemove(['lastSource', 'lastTranslation', 'lastTarget']);
});

/* ───────────────────────── OCR tab ───────────────────────── */

const ocrText = $('ocrText');
const ocrStatus = $('ocrStatus');

async function loadOcr() {
  const data = await localGet({ lastOcr: '' });
  if (document.activeElement !== ocrText) {
    ocrText.value = typeof data.lastOcr === 'string' ? data.lastOcr : '';
  }
}

ocrText.addEventListener('input', () => {
  localSet({ lastOcr: ocrText.value });
});

$('ocrBtn').addEventListener('click', async () => {
  const button = $('ocrBtn');
  button.disabled = true;
  setStatus(ocrStatus, 'Taking a screenshot…');

  try {
    const response = await sendMessage({ type: 'ocr:begin' });
    if (!response || !response.ok) {
      throw new Error((response && response.error) || 'Could not start OCR.');
    }
    window.close();
  } catch (err) {
    setStatus(ocrStatus, humanError(err), true);
    button.disabled = false;
  }
});

$('ocrTranslateBtn').addEventListener('click', async () => {
  const text = ocrText.value.trim();
  if (!text) {
    setStatus(ocrStatus, 'There is no text to translate.', true);
    return;
  }

  srcText.value = text;
  manualTarget = false;
  target = detectTarget(text);
  updateChip();
  showTab('translate');
  await translateCurrent();
});

$('ocrSpeakBtn').addEventListener('click', () => {
  const text = ocrText.value.trim();
  if (!text) {
    setStatus(ocrStatus, 'There is no text to read.', true);
    return;
  }

  const lang = /[а-яё]/i.test(text) ? 'ru-RU' : 'en-US';
  if (!speakText(text, lang)) {
    setStatus(ocrStatus, 'Speech is unavailable.', true);
    return;
  }
  setStatus(ocrStatus, 'Reading the recognized text…');
});

$('ocrCopyBtn').addEventListener('click', async () => {
  const text = ocrText.value.trim();
  if (!text) {
    setStatus(ocrStatus, 'There is nothing to copy.', true);
    return;
  }
  const ok = await copyText(text);
  setStatus(ocrStatus, ok ? 'Copied to clipboard.' : 'Could not copy.', !ok);
});

/* ───────────────────────── PDF ───────────────────────── */

const CHROME_PDF_VIEWER_PREFIX = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/';
let detectedPdfUrl = '';

// Chrome's built-in PDF viewer is a chrome-extension page: content scripts
// cannot run there. We detect its `file=` parameter (or a direct *.pdf URL)
// and reopen the document in our own PDF.js reader.
function extractPdfUrl(url) {
  if (!url) return '';

  if (url.startsWith(CHROME_PDF_VIEWER_PREFIX)) {
    try {
      return new URL(url).searchParams.get('file') || '';
    } catch (err) {
      return '';
    }
  }

  try {
    const parsed = new URL(url);
    const file = parsed.searchParams.get('file');
    if (file && /^(https?|file):/i.test(file)) return file;
  } catch (err) {
    // Not a URL we can parse; fall through to the extension checks.
  }

  if (/^https?:\/\/[^?#]+\.pdf(?:[?#].*)?$/i.test(url)) return url;
  if (/^file:\/\/.+\.pdf$/i.test(url)) return url;
  return '';
}

function normalizePdfUrl(raw) {
  let value = String(raw || '').trim();
  if (!value) return '';
  if (!/^[a-z][a-z0-9+.-]*:/i.test(value)) value = 'https://' + value;
  try {
    const parsed = new URL(value);
    if (!/^(https?|file):$/i.test(parsed.protocol)) return '';
    return parsed.href;
  } catch (err) {
    return '';
  }
}

function shortenPdfUrl(url) {
  try {
    const parsed = new URL(url);
    const name = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || 'PDF');
    return parsed.hostname ? `${name} · ${parsed.hostname}` : name;
  } catch (err) {
    return url;
  }
}

async function openPdfInReader(fileUrl) {
  try {
    const viewerUrl = chrome.runtime.getURL('pdf.html') + '?file=' + encodeURIComponent(fileUrl);
    await chrome.tabs.create({ url: viewerUrl });
    window.close();
  } catch (err) {
    setStatus($('pdfStatus'), humanError(err), true);
  }
}

async function initPdfCard() {
  const badge = $('pdfBadge');
  const hint = $('pdfHint');
  const button = $('openPdfBtn');
  const status = $('pdfStatus');

  detectedPdfUrl = '';
  button.disabled = true;
  setStatus(status, '');

  let url = '';
  try {
    const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const tab = tabs && tabs[0];
    url = (tab && tab.url) || '';
  } catch (err) {
    url = '';
  }

  if (!url) {
    badge.textContent = 'no data';
    hint.textContent = 'Paste a PDF link below or open a PDF in Chrome.';
    return;
  }

  if (url.startsWith(chrome.runtime.getURL('pdf.html'))) {
    badge.textContent = 'open';
    hint.textContent = 'The PDF is already open in Chitalka. Select text on the pages.';
    return;
  }

  const pdfUrl = extractPdfUrl(url);
  if (!pdfUrl) {
    badge.textContent = 'not found';
    hint.textContent = 'This is not a PDF. Open a PDF in Chrome or paste a link below.';
    return;
  }

  detectedPdfUrl = pdfUrl;
  badge.textContent = 'found';
  hint.textContent = 'File: ' + shortenPdfUrl(pdfUrl);
  button.disabled = false;
}

$('openPdfBtn').addEventListener('click', () => {
  if (detectedPdfUrl) openPdfInReader(detectedPdfUrl);
});

$('openPdfUrlBtn').addEventListener('click', () => {
  const url = normalizePdfUrl($('pdfUrlInput').value);
  if (!url) {
    setStatus($('pdfStatus'), 'Enter an http(s)://… or file:///…pdf link', true);
    return;
  }
  openPdfInReader(url);
});

$('pdfUrlInput').addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  $('openPdfUrlBtn').click();
});

/* ───────────────────────── live sync with storage ───────────────────────── */

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'sync') {
    if (changes.rate) {
      const value = Math.min(2, Math.max(0.5, parseFloat(changes.rate.newValue) || 1));
      rate = value;
      $('rate').value = String(value);
      $('rateValue').textContent = value.toFixed(1) + '×';
    }
    if (changes.theme) applyTheme(changes.theme.newValue, false);
    if (changes.preferredVoice) {
      preferredVoice = changes.preferredVoice.newValue || '';
      if (voices.length) renderVoices();
      else updateFooter();
    }
    if (changes.ruTarget) {
      ruTarget = changes.ruTarget.newValue === 'zh-CN' ? 'zh-CN' : 'en';
      renderRuTargetButtons();
      if (!manualTarget) {
        target = detectTarget(srcText.value);
        updateChip();
      }
    }
    if (changes.enabled) applyEnabled(changes.enabled.newValue !== false, false);
  }

  if (area === 'local' && changes.lastOcr && document.activeElement !== ocrText) {
    ocrText.value = changes.lastOcr.newValue || '';
  }
});

/* ───────────────────────── close cleanup ───────────────────────── */

window.addEventListener('pagehide', stopSpeaking);
window.addEventListener('unload', stopSpeaking);

/* ───────────────────────── init ───────────────────────── */

(async function init() {
  const sync = await syncGet({
    rate: 1,
    theme: 'dark',
    preferredVoice: '',
    ruTarget: 'en',
    enabled: true,
  });
  setRate(sync.rate);
  applyTheme(sync.theme, false);
  preferredVoice = typeof sync.preferredVoice === 'string' ? sync.preferredVoice : '';
  ruTarget = sync.ruTarget === 'zh-CN' ? 'zh-CN' : 'en';
  renderRuTargetButtons();
  applyEnabled(sync.enabled !== false, false);

  const local = await localGet({
    lastSource: '',
    lastTranslation: '',
    lastTarget: 'ru',
    lastOcr: '',
  });

  srcText.value = typeof local.lastSource === 'string' ? local.lastSource : '';
  dstText.value = typeof local.lastTranslation === 'string' ? local.lastTranslation : '';

  const automatic = detectTarget(srcText.value);
  // The saved result is shown, but the next translation follows the current
  // Russian-to preference instead of a stale manual direction.
  manualTarget = false;
  target = automatic;
  updateChip();

  ocrText.value = typeof local.lastOcr === 'string' ? local.lastOcr : '';

  renderVoices();
  updateFooter();
  showTab('read');
  initPdfCard();
})();
