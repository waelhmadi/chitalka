// background.js — service worker: screenshot capture, OCR routing, translation.
//
// Responsibilities:
//   • chrome.commands "start-ocr" (Alt+O) → captureVisibleTab → send the PNG
//     to the content script, which draws the selection overlay;
//   • crop the selection from the original screenshot with OffscreenCanvas;
//   • lazily create one offscreen document and route the crop to Tesseract.js;
//   • proxy Google Translate requests (no CORS problems, no API key);
//   • persist the last OCR result for the popup.
'use strict';

const TRANSLATE_ENDPOINT = 'https://translate.googleapis.com/translate_a/single';
const MAX_TRANSLATE_CHARS = 4800;
const OCR_TIMEOUT_MS = 120000;

/* ───────────────────────── small helpers ───────────────────────── */

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function withTimeout(promise, ms, message) {
  let timer = 0;
  const timeout = new Promise((resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// FileReader is not reliably available in a service worker, so encode the
// PNG bytes to base64 by hand (chunked to keep the intermediate string small).
async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const chunk = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + chunk));
  }
  return 'data:image/png;base64,' + btoa(binary);
}

/* ───────────────────── offscreen document (lazy, one) ───────────────────── */

let offscreenPromise = null;

function ensureOffscreen() {
  if (!offscreenPromise) {
    offscreenPromise = (async () => {
      const hasDocument =
        chrome.offscreen && typeof chrome.offscreen.hasDocument === 'function'
          ? await chrome.offscreen.hasDocument()
          : false;
      if (hasDocument) return;

      try {
        await chrome.offscreen.createDocument({
          url: 'offscreen.html',
          reasons: ['WORKERS'],
          justification:
            'Tesseract.js runs OCR in a Web Worker that needs a DOM context from an offscreen document.',
        });
      } catch (err) {
        // Another part of the worker may have created it a moment ago.
        const message = String((err && err.message) || err);
        if (!/single offscreen document|already exists/i.test(message)) throw err;
      }
    })().catch(err => {
      offscreenPromise = null;
      throw err;
    });
  }
  return offscreenPromise;
}

// The offscreen document loads its scripts asynchronously right after
// createDocument() resolves, so the first sendMessage() can race it.
async function sendToOffscreen(message, attempts = 40) {
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      const reply = await chrome.runtime.sendMessage(message);
      if (reply) return reply;
      lastError = new Error('The OCR document did not respond.');
    } catch (err) {
      lastError = err;
    }
    await sleep(120);
  }
  throw lastError || new Error('The OCR document is not responding. Reload the extension.');
}

/* ───────────────────────── screenshot cropping ───────────────────────── */

async function cropImage(image, rect, devicePixelRatio) {
  if (typeof image !== 'string' || !image.startsWith('data:image/')) {
    throw new Error('Could not get a screenshot.');
  }

  const response = await fetch(image);
  const blob = await response.blob();
  const bitmap = await createImageBitmap(blob);

  try {
    const dpr = Number(devicePixelRatio) > 0 ? Number(devicePixelRatio) : 1;
    const rawX = Math.round(Number(rect.x || 0) * dpr);
    const rawY = Math.round(Number(rect.y || 0) * dpr);
    const rawW = Math.round(Number(rect.w || 0) * dpr);
    const rawH = Math.round(Number(rect.h || 0) * dpr);
    if (!(rawW > 0 && rawH > 0)) throw new Error('The selected area is empty.');

    const left = Math.max(0, Math.min(bitmap.width - 1, rawX));
    const top = Math.max(0, Math.min(bitmap.height - 1, rawY));
    const width = Math.max(1, Math.min(bitmap.width - left, rawW));
    const height = Math.max(1, Math.min(bitmap.height - top, rawH));

    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not prepare the image for OCR.');
    context.drawImage(bitmap, left, top, width, height, 0, 0, width, height);

    const cropped = await canvas.convertToBlob({ type: 'image/png' });
    return await blobToDataUrl(cropped);
  } finally {
    bitmap.close();
  }
}

/* ───────────────────────── OCR ───────────────────────── */

async function recognize(imageDataUrl) {
  await ensureOffscreen();
  const reply = await withTimeout(
    sendToOffscreen({
      target: 'offscreen',
      type: 'ocr:recognize',
      image: imageDataUrl,
      langs: 'rus+eng',
    }),
    OCR_TIMEOUT_MS,
    'Recognition took more than two minutes. Select a smaller area and try again.'
  );
  if (!reply.ok) throw new Error(reply.error || 'Tesseract could not recognize the text.');
  return String(reply.text || '').trim();
}

async function handleCrop(message) {
  if (!(await isEnabled())) {
    throw new Error('Chitalka is turned off. Turn it on in the popup.');
  }
  const rect = message.rect || {};
  if (!(Number(rect.w) > 0 && Number(rect.h) > 0)) {
    throw new Error('No area selected.');
  }
  const cropped = await cropImage(message.image, rect, message.devicePixelRatio);
  const text = await recognize(cropped);
  try {
    await chrome.storage.local.set({ lastOcr: text });
  } catch (err) {
    // Storage quota problems must not swallow a successfully recognised text.
  }
  return { text };
}

/* ───────────────────────── translation ───────────────────────── */

async function isEnabled() {
  try {
    const settings = await chrome.storage.sync.get({ enabled: true });
    return settings.enabled !== false;
  } catch (err) {
    return true;
  }
}

function normalizeTarget(value) {
  const target = String(value || '').toLowerCase();
  if (target === 'en' || target === 'ru') return target;
  if (target === 'zh-cn' || target === 'zh' || target === 'zh-hans') return 'zh-CN';
  return '';
}

async function resolveTarget(text, requestedTarget) {
  const explicit = normalizeTarget(requestedTarget);
  if (explicit) return explicit;
  if (!/[а-яё]/i.test(text)) return 'ru';
  try {
    const settings = await chrome.storage.sync.get({ ruTarget: 'en' });
    return normalizeTarget(settings.ruTarget) || 'en';
  } catch (err) {
    return 'en';
  }
}

async function translateText(text, requestedTarget) {
  if (!(await isEnabled())) {
    throw new Error('Chitalka is turned off. Turn it on in the popup.');
  }
  const source = String(text || '').trim();
  if (!source) throw new Error('There is no text to translate.');
  if (source.length > MAX_TRANSLATE_CHARS) {
    throw new Error(
      `Text is too long: ${source.length} characters, maximum ${MAX_TRANSLATE_CHARS}.`
    );
  }

  const target = await resolveTarget(source, requestedTarget);
  const url =
    `${TRANSLATE_ENDPOINT}?client=gtx&sl=auto&tl=${target}&dt=t&q=` +
    encodeURIComponent(source);

  let response;
  try {
    response = await fetch(url, { method: 'GET', credentials: 'omit' });
  } catch (err) {
    throw new Error('Cannot reach Google Translate. Check your internet connection and try again.');
  }
  if (!response.ok) {
    throw new Error(`Google Translate returned an error: ${response.status}. Try again later.`);
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    throw new Error('Could not parse the translation response.');
  }

  const segments = Array.isArray(data && data[0]) ? data[0] : [];
  const translated = segments
    .map(segment => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
    .join('')
    .trim();

  if (!translated) throw new Error('The translator returned no text. Try a different fragment.');
  return { text: translated, target };
}

/* ───────────────────────── capture + overlay ───────────────────────── */

async function getActiveTab() {
  const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  const tab = tabs && tabs[0];
  if (!tab || typeof tab.id !== 'number' || typeof tab.windowId !== 'number') {
    throw new Error('Could not find the active tab.');
  }
  return tab;
}

function isRestrictedUrl(url) {
  if (!url) return false;
  return (
    /^(chrome|edge|about|devtools|chrome-extension|moz-extension|view-source):/i.test(url) ||
    /^https:\/\/chromewebstore\.google\.com\//i.test(url) ||
    /^https:\/\/chrome\.google\.com\/webstore/i.test(url)
  );
}

function flashError(err) {
  const message = (err && err.message) || String(err);
  console.warn('[Chitalka]', message);
  try {
    chrome.action.setBadgeBackgroundColor({ color: '#c0392b' });
    chrome.action.setBadgeText({ text: '!' });
    chrome.action.setTitle({ title: `Chitalka — error: ${message}` });
  } catch (badgeError) {
    // Badge API is unavailable only in exotic contexts; nothing else to do.
  }
}

function clearBadge() {
  try {
    chrome.action.setBadgeText({ text: '' });
    chrome.action.setTitle({ title: 'Chitalka' });
  } catch (err) {
    // Ignore.
  }
}

async function startOcrFlow() {
  if (!(await isEnabled())) return { ok: true, disabled: true };
  const tab = await getActiveTab();
  // Our own PDF viewer is a chrome-extension:// page: tabs.sendMessage()
  // cannot reach it, so OCR there goes through runtime.sendMessage().
  const ownViewer = typeof tab.url === 'string' && tab.url.startsWith(chrome.runtime.getURL('pdf.html'));

  if (!ownViewer && isRestrictedUrl(tab.url)) {
    throw new Error('OCR is not available on Chrome system pages. Open a regular website.');
  }

  let image;
  try {
    image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
  } catch (err) {
    throw new Error('Could not capture the tab. Make sure the browser window is active.');
  }

  try {
    if (ownViewer) {
      await chrome.runtime.sendMessage({ type: 'ocr:show-overlay', image });
    } else {
      await chrome.tabs.sendMessage(tab.id, { type: 'ocr:show-overlay', image }, { frameId: 0 });
    }
  } catch (err) {
    throw new Error(
      'The content script is not responding. Refresh the page (F5) and press Alt+O again.'
    );
  }

  return { ok: true };
}

/* ───────────────────────── quick translate / OCR router ───────────────────────── */

// Alt+O: if text is selected, translate it inline; otherwise start OCR.
async function startQuickAction() {
  if (!(await isEnabled())) return { ok: true, disabled: true };
  const tab = await getActiveTab();
  const ownViewer =
    typeof tab.url === 'string' && tab.url.startsWith(chrome.runtime.getURL('pdf.html'));

  if (ownViewer) {
    try {
      const reply = await chrome.runtime.sendMessage({ type: 'quick-translate-selection' });
      if (reply && reply.handled) return { ok: true };
    } catch (err) {
      // No listener yet — fall back to OCR.
    }
  } else if (!isRestrictedUrl(tab.url)) {
    try {
      const reply = await chrome.tabs.sendMessage(
        tab.id,
        { type: 'quick-translate-selection' },
        { frameId: 0 }
      );
      if (reply && reply.handled) return { ok: true };
    } catch (err) {
      // No content script on this page; OCR will report the real problem.
    }
  }

  return startOcrFlow();
}

/* ───────────────────────── wiring ───────────────────────── */

chrome.commands.onCommand.addListener(command => {
  if (command !== 'start-ocr') return;
  startQuickAction()
    .then(clearBadge)
    .catch(flashError);
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== 'string') return undefined;
  // Traffic addressed to the offscreen document is not ours.
  if (message.target === 'offscreen') return undefined;

  const run = () => {
    switch (message.type) {
      case 'translate':
        return translateText(message.text, message.targetLang);
      case 'ocr:begin':
        return startOcrFlow().then(clearBadge).catch(err => {
          flashError(err);
          throw err;
        });
      case 'ocr:crop':
        return handleCrop(message);
      default:
        return null;
    }
  };

  const result = run();
  if (result === null) return undefined;

  (async () => {
    try {
      const data = await result;
      sendResponse({ ok: true, ...(data || {}) });
    } catch (err) {
      sendResponse({ ok: false, error: (err && err.message) || String(err) });
    }
  })();

  return true; // async response
});
