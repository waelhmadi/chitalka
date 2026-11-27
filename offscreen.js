// offscreen.js — hosts Tesseract.js in an offscreen document and runs OCR.
//
// The offscreen document exists only because Tesseract.js needs a DOM context
// for its Web Worker; the service worker cannot create workers itself.
'use strict';

const DEFAULT_LANGS = 'rus+eng';

let ocrWorker = null;
let ocrWorkerLangs = '';
let queue = Promise.resolve();

// Serialise recognitions: one Tesseract worker cannot run two jobs at once.
function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.catch(() => {});
  return run;
}

function missingTesseractError() {
  return new Error(
    'Tesseract is not installed. Download the files into the tesseract/ folder — see tesseract/README.txt.'
  );
}

function friendlyWorkerError(err) {
  const message = String((err && err.message) || err || '');
  if (/Failed to load TesseractCore|importScripts|Network error while fetching|traineddata|worker|404|failed to fetch/i.test(message)) {
    return new Error(
      'Tesseract failed to load. Make sure all files listed in tesseract/README.txt are in the tesseract/ folder, then reload the extension.'
    );
  }
  return new Error(message || 'Unknown OCR error.');
}

async function getWorker(langs) {
  if (typeof Tesseract === 'undefined') throw missingTesseractError();
  if (ocrWorker && ocrWorkerLangs === langs) return ocrWorker;

  if (ocrWorker) {
    try {
      await ocrWorker.terminate();
    } catch (err) {
      // A dead worker is fine — we are replacing it anyway.
    }
    ocrWorker = null;
    ocrWorkerLangs = '';
  }

  const base = chrome.runtime.getURL('tesseract');
  try {
    const worker = await Tesseract.createWorker(langs, 1, {
      workerPath: chrome.runtime.getURL('tesseract/worker.min.js'),
      corePath: base,
      langPath: base,
      workerBlobURL: false,
      cacheMethod: 'write',
      gzip: true,
      logger: () => {},
      errorHandler: err => console.warn('[Chitalka][OCR]', err),
    });
    ocrWorker = worker;
    ocrWorkerLangs = langs;
    return worker;
  } catch (err) {
    ocrWorker = null;
    ocrWorkerLangs = '';
    throw friendlyWorkerError(err);
  }
}

async function recognize(image, langs) {
  if (!image) throw new Error('No image to recognize.');
  const worker = await getWorker(langs);
  const result = await worker.recognize(image);
  const text =
    result && result.data && typeof result.data.text === 'string' ? result.data.text : '';
  return text.trim();
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.target !== 'offscreen' || message.type !== 'ocr:recognize') {
    return undefined;
  }

  enqueue(() => recognize(message.image, message.langs || DEFAULT_LANGS))
    .then(text => sendResponse({ ok: true, text }))
    .catch(err => sendResponse({ ok: false, error: (err && err.message) || String(err) }));

  return true; // async response
});
