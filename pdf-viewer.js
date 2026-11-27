// pdf-viewer.js — local PDF.js reader with a selectable text layer.
//
// Why this page exists: Chrome's built-in PDF viewer is a chrome-extension://
// page, so no content script can be injected into it. This extension page
// renders the PDF itself (canvas + invisible text layer) and loads content.js,
// which brings the usual “Listen” / “Translate” pill to PDF selections.
import * as pdfjsLib from './pdfjs/pdf.min.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdfjs/pdf.worker.min.js');

const $ = id => document.getElementById(id);

const viewer = $('viewer');
const overlay = $('overlay');
const overlayIcon = $('overlayIcon');
const overlayTitle = $('overlayTitle');
const overlayText = $('overlayText');
const overlayAction = $('overlayAction');
const pdfTitle = $('pdfTitle');
const pageInput = $('pageInput');
const pageCount = $('pageCount');
const zoomValue = $('zoomValue');
const fileInput = $('fileInput');
const dropHint = $('dropHint');
const prevPage = $('prevPage');
const nextPage = $('nextPage');
const zoomIn = $('zoomIn');
const zoomOut = $('zoomOut');
const fitWidth = $('fitWidth');

const MIN_SCALE = 0.4;
const MAX_SCALE = 3;
const PAGE_GAP = 18;

let pdfDoc = null;
let baseWidth = 0;
let baseHeight = 0;
let scale = 1.2;
let pages = [];
let observer = null;
let generation = 0;
let currentUrl = '';
let pendingPermission = null;
let dragDepth = 0;
let scrollFrame = 0;

/* ───────────────────────── overlay helpers ───────────────────────── */

function showOverlay(icon, title, text, actionLabel, actionHandler) {
  overlayIcon.textContent = icon || '📄';
  overlayTitle.textContent = title || '';
  overlayText.textContent = text || '';

  if (actionLabel && actionHandler) {
    overlayAction.hidden = false;
    overlayAction.textContent = actionLabel;
    overlayAction.onclick = actionHandler;
  } else {
    overlayAction.hidden = true;
    overlayAction.onclick = null;
  }

  overlay.hidden = false;
}

function hideOverlay() {
  overlay.hidden = true;
  overlayAction.hidden = true;
  overlayAction.onclick = null;
}

function showError(title, text) {
  showOverlay('⚠️', title, text, 'Choose file', () => fileInput.click());
}

/* ───────────────────────── toolbar ───────────────────────── */

function setToolbarEnabled(enabled) {
  [prevPage, nextPage, zoomIn, zoomOut, fitWidth, pageInput].forEach(control => {
    control.disabled = !enabled;
  });
  if (!enabled) {
    pageCount.textContent = '0';
    pageInput.value = '1';
  }
}

function updateZoomLabel() {
  zoomValue.textContent = Math.round(scale * 100) + '%';
}

function updatePageInput() {
  if (!pages.length) return;
  const marker = window.scrollY + 90;
  let current = 1;
  for (let index = 0; index < pages.length; index++) {
    const top = pages[index].getBoundingClientRect().top + window.scrollY;
    if (top <= marker) current = index + 1;
    else break;
  }
  if (document.activeElement !== pageInput) pageInput.value = String(current);
}

function currentPageNumber() {
  if (!pages.length) return 1;
  const marker = window.scrollY + 90;
  let current = 1;
  for (let index = 0; index < pages.length; index++) {
    const top = pages[index].getBoundingClientRect().top + window.scrollY;
    if (top <= marker) current = index + 1;
    else break;
  }
  return current;
}

function goToPage(number, behavior) {
  if (!pages.length) return;
  const index = Math.min(Math.max(1, number), pages.length) - 1;
  pageInput.value = String(index + 1);
  pages[index].scrollIntoView({ behavior: behavior || 'smooth', block: 'start' });
  renderPage(index);
}

/* ───────────────────────── page layout ───────────────────────── */

function fitScale(width) {
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const available = Math.max(320, viewportWidth - 72);
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, available / width));
}

function buildPages() {
  if (!pdfDoc || !baseWidth) return;

  if (observer) observer.disconnect();
  viewer.innerHTML = '';
  pages = [];

  const width = baseWidth * scale;
  const height = baseHeight * scale;

  for (let index = 0; index < pdfDoc.numPages; index++) {
    const pageDiv = document.createElement('div');
    pageDiv.className = 'page';
    pageDiv.dataset.index = String(index);
    pageDiv.style.width = width + 'px';
    pageDiv.style.height = height + 'px';

    const canvas = document.createElement('canvas');
    canvas.className = 'page-canvas';

    const textLayer = document.createElement('div');
    textLayer.className = 'text-layer';

    pageDiv.appendChild(canvas);
    pageDiv.appendChild(textLayer);
    viewer.appendChild(pageDiv);
    pages.push(pageDiv);
  }

  observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      const index = Number(entry.target.dataset.index);
      if (Number.isFinite(index)) renderPage(index);
    }
  }, { rootMargin: '700px 0px' });

  pages.forEach(page => observer.observe(page));
  pageCount.textContent = String(pdfDoc.numPages);
  pageInput.max = String(pdfDoc.numPages);
  updatePageInput();
}

async function renderPage(index) {
  const pageDiv = pages[index];
  if (!pageDiv || pageDiv.dataset.rendered === '1' || pageDiv.dataset.rendering === '1') return;

  const token = generation;
  pageDiv.dataset.rendering = '1';

  try {
    const page = await pdfDoc.getPage(index + 1);
    if (token !== generation) return;

    const viewport = page.getViewport({ scale });
    pageDiv.style.width = viewport.width + 'px';
    pageDiv.style.height = viewport.height + 'px';

    const canvas = pageDiv.querySelector('canvas');
    const context = canvas.getContext('2d');
    const ratio = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.floor(viewport.width * ratio);
    canvas.height = Math.floor(viewport.height * ratio);
    canvas.style.width = viewport.width + 'px';
    canvas.style.height = viewport.height + 'px';

    context.save();
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.restore();

    await page.render({
      canvasContext: context,
      viewport,
      transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
    }).promise;
    if (token !== generation) return;

    if (document.fonts && document.fonts.ready) {
      try { await document.fonts.ready; } catch (err) { /* fonts are best-effort */ }
    }

    const textContent = await page.getTextContent();
    if (token !== generation) return;

    buildTextLayer(pageDiv.querySelector('.text-layer'), viewport, textContent);
    pageDiv.dataset.rendered = '1';
  } catch (err) {
    if (err && err.name === 'RenderingCancelledException') return;
    console.warn('[Chitalka][PDF]', err);
  } finally {
    delete pageDiv.dataset.rendering;
  }
}

function buildTextLayer(layer, viewport, textContent) {
  layer.textContent = '';

  const styles = textContent.styles || {};
  const fragment = document.createDocumentFragment();
  const spans = [];

  for (const item of textContent.items) {
    if (!item || typeof item.str !== 'string' || item.str.length === 0) continue;

    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const fontHeight = Math.hypot(tx[2], tx[3]);
    if (!fontHeight) continue;

    const style = styles[item.fontName] || {};
    const ascent = typeof style.ascent === 'number' ? style.ascent : 0.8;

    const span = document.createElement('span');
    span.textContent = item.str;
    span.style.left = `${tx[4]}px`;
    span.style.top = `${tx[5] - fontHeight * ascent}px`;
    span.style.fontSize = `${fontHeight}px`;
    span.style.fontFamily = style.fontFamily || 'sans-serif';
    span.dataset.targetWidth = String((item.width || 0) * viewport.scale);

    fragment.appendChild(span);
    spans.push(span);
  }

  layer.appendChild(fragment);

  // The fallback font is narrower/wider than the embedded PDF font. Compress
  // or stretch every span so the invisible selection boxes match the glyphs.
  for (const span of spans) {
    const target = parseFloat(span.dataset.targetWidth);
    const measured = span.getBoundingClientRect().width;
    if (target > 0 && measured > 0) {
      span.style.transform = `scaleX(${target / measured})`;
    }
    delete span.dataset.targetWidth;
  }
}

/* ───────────────────────── loading ───────────────────────── */

function nameFromUrl(url) {
  try {
    const parsed = new URL(url);
    const last = parsed.pathname.split('/').filter(Boolean).pop();
    if (last) return decodeURIComponent(last);
  } catch (err) {
    // Fall through to the default name.
  }
  return 'document.pdf';
}

function friendlyPdfError(err) {
  if (!err) return 'Unknown error.';
  if (err.name === 'PasswordException') return 'This PDF is password-protected.';
  if (err.name === 'InvalidPDFException') return 'The file is damaged or is not a PDF.';
  const message = String(err.message || err);
  if (/Invalid PDF structure|Invalid PDF/i.test(message)) return 'The file is damaged or is not a PDF.';
  return message;
}

function loadErrorText(err, url) {
  if (url.startsWith('file://')) {
    return 'Could not read the local file. Open chrome://extensions → “Chitalka” → “Details” and enable “Allow access to file URLs”. Alternatively, drag the PDF into this window.';
  }
  const message = String((err && err.message) || err || '');
  if (/Failed to fetch|NetworkError|Load failed/i.test(message)) {
    return 'Could not download the PDF. Check your internet connection and access to the site — the file may require signing in.';
  }
  return message || 'Could not load the PDF.';
}

async function openPdf(data, name) {
  const token = ++generation;

  if (observer) {
    observer.disconnect();
    observer = null;
  }
  if (pdfDoc) {
    try { await pdfDoc.destroy(); } catch (err) { /* already gone */ }
    pdfDoc = null;
  }

  pages = [];
  viewer.innerHTML = '';
  pageCount.textContent = '0';
  setToolbarEnabled(false);
  pdfTitle.textContent = name || 'PDF';
  document.title = (name ? name + ' — ' : '') + 'Chitalka — PDF';
  showOverlay('⏳', 'Opening PDF…', name || '');

  try {
    const loadingTask = pdfjsLib.getDocument({
      data,
      isEvalSupported: false,
      useSystemFonts: true,
    });

    loadingTask.onPassword = (updatePassword, reason) => {
      const incorrect =
        pdfjsLib.PasswordResponses &&
        reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD;
      const password = window.prompt(
        incorrect ? 'Incorrect password. Enter the PDF password:' : 'This PDF is password-protected. Enter the password:'
      );
      if (password === null) loadingTask.destroy();
      else updatePassword(password);
    };

    const doc = await loadingTask.promise;
    if (token !== generation) {
      try { await doc.destroy(); } catch (err) { /* ignore */ }
      return;
    }

    pdfDoc = doc;
    pdfTitle.textContent = name || 'PDF';
    const firstPage = await pdfDoc.getPage(1);
    const baseViewport = firstPage.getViewport({ scale: 1 });
    baseWidth = baseViewport.width;
    baseHeight = baseViewport.height;
    scale = fitScale(baseWidth);

    buildPages();
    updateZoomLabel();
    setToolbarEnabled(true);
    hideOverlay();
    await renderPage(0);
    updatePageInput();
  } catch (err) {
    if (token !== generation) return;
    showError('Could not open the PDF', friendlyPdfError(err));
  }
}

async function loadUrl(url) {
  currentUrl = url;
  showOverlay('⏳', 'Downloading PDF…', nameFromUrl(url));

  try {
    const response = await fetch(url, { credentials: 'include' });
    if (!response.ok) {
      throw new Error(`Server responded: ${response.status} ${response.statusText}`.trim());
    }
    const buffer = await response.arrayBuffer();
    if (!buffer.byteLength) throw new Error('The file is empty.');
    await openPdf(new Uint8Array(buffer), nameFromUrl(url));
  } catch (err) {
    showError('Could not download the PDF', loadErrorText(err, url));
  }
}

function hostLabel(url) {
  try { return new URL(url).hostname; } catch (err) { return 'this site'; }
}

async function startUrl(url) {
  currentUrl = url;

  if (/^https?:\/\//i.test(url)) {
    let pattern = '';
    try {
      const parsed = new URL(url);
      pattern = `${parsed.protocol}//${parsed.hostname}/*`;
    } catch (err) {
      showError('Invalid link', 'Could not parse the PDF address.');
      return;
    }

    let granted = false;
    try {
      granted = await chrome.permissions.contains({ origins: [pattern] });
    } catch (err) {
      granted = false;
    }

    if (!granted) {
      pendingPermission = { url, pattern };
      showOverlay(
        '🔒',
        'Site access required',
        `To download the PDF from ${hostLabel(url)}, allow the extension to access this site. This is a one-time permission used only to download the file.`,
        'Allow access',
        requestPdfPermission
      );
      return;
    }
  }

  await loadUrl(url);
}

async function requestPdfPermission() {
  if (!pendingPermission) return;
  const { url, pattern } = pendingPermission;

  try {
    const granted = await chrome.permissions.request({ origins: [pattern] });
    if (!granted) {
      pendingPermission = null;
      showOverlay(
        '🚫',
        'Access denied',
        'Without permission the extension cannot download the PDF from this site. You can open a file from your computer instead.',
        'Choose file',
        () => fileInput.click()
      );
      return;
    }

    pendingPermission = null;
    hideOverlay();
    await loadUrl(url);
  } catch (err) {
    pendingPermission = null;
    showOverlay(
      '⚠️',
      'Could not request access',
      String((err && err.message) || err),
      'Choose file',
      () => fileInput.click()
    );
  }
}

async function openFile(file) {
  if (!file) return;
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    showError('Not a PDF', 'Choose a file with the .pdf extension.');
    return;
  }

  try {
    const buffer = await file.arrayBuffer();
    await openPdf(new Uint8Array(buffer), file.name);
  } catch (err) {
    showError('Could not read the file', String((err && err.message) || err));
  }
}

/* ───────────────────────── controls ───────────────────────── */

prevPage.addEventListener('click', () => goToPage(currentPageNumber() - 1));
nextPage.addEventListener('click', () => goToPage(currentPageNumber() + 1));

pageInput.addEventListener('change', () => {
  goToPage(parseInt(pageInput.value, 10) || 1);
});
pageInput.addEventListener('keydown', event => {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  pageInput.blur();
  goToPage(parseInt(pageInput.value, 10) || 1);
});

function setScale(next) {
  if (!pdfDoc) return;
  const page = currentPageNumber();
  scale = Math.min(MAX_SCALE, Math.max(MIN_SCALE, next));
  generation++;
  buildPages();
  updateZoomLabel();
  requestAnimationFrame(() => {
    const pageDiv = pages[page - 1];
    if (pageDiv) pageDiv.scrollIntoView({ behavior: 'auto', block: 'start' });
    renderPage(page - 1);
  });
}

zoomIn.addEventListener('click', () => setScale(scale * 1.15));
zoomOut.addEventListener('click', () => setScale(scale / 1.15));
fitWidth.addEventListener('click', () => {
  if (baseWidth) setScale(fitScale(baseWidth));
});

fileInput.addEventListener('change', () => {
  const file = fileInput.files && fileInput.files[0];
  fileInput.value = '';
  if (file) openFile(file);
});

overlayAction.addEventListener('click', () => {
  // The real handler is assigned in showOverlay(); this is only a safety net.
});

window.addEventListener('scroll', () => {
  if (scrollFrame) return;
  scrollFrame = requestAnimationFrame(() => {
    scrollFrame = 0;
    updatePageInput();
  });
}, { passive: true });

/* ───────────────────────── drag & drop ───────────────────────── */

function hasFiles(event) {
  const types = event.dataTransfer && event.dataTransfer.types;
  return !!types && Array.from(types).includes('Files');
}

window.addEventListener('dragenter', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth++;
  dropHint.hidden = false;
});

window.addEventListener('dragover', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', event => {
  if (!hasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) dropHint.hidden = true;
});

window.addEventListener('drop', event => {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropHint.hidden = true;
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (file) openFile(file);
});

/* ───────────────────────── bootstrap ───────────────────────── */

function showStartScreen() {
  setToolbarEnabled(false);
  showOverlay(
    '📄',
    'Open PDF',
    'Drag a PDF file into this window, click “File” in the toolbar above, or open a PDF from the Chitalka popup.',
    'Choose file',
    () => fileInput.click()
  );
}

window.addEventListener('resize', () => {
  // Re-fit only when the window gets too narrow for the current scale.
  if (!pdfDoc || !baseWidth) return;
  const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
  const available = Math.max(320, viewportWidth - 72);
  if (available / baseWidth < scale - 0.05) setScale(fitScale(baseWidth));
});

const initialUrl = new URLSearchParams(location.search).get('file');
if (initialUrl) startUrl(initialUrl);
else showStartScreen();
