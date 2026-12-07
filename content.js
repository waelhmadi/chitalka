// content.js — floating TTS pill, OCR overlay, selection detection.
//
// The TTS block below (state, loadVoices, detectLang, QUALITY_HINTS,
// scoreVoice, pickVoice, refreshButton, stop, speak, the 15-second
// pause-nudge, placeButton, hideButton, selection detection and the
// mouse/keyboard triggers) is copied from ru-read-aloud/content.js.
// Everything new is marked "EXTENDED"; fixes are marked "FIXED".
// CHANGELOG.md contains the full copy/extend map.

(() => {
  if (window.__ruReadAloud) return;
  window.__ruReadAloud = true;

  /* ───────────────────────── TTS state ───────────────────────── */
  const synth = window.speechSynthesis;
  let voices = [];
  let speaking = false;
  let token = 0;                 // guards cancel()/speak() races
  let currentText = '';
  let currentRate = 1;

  // EXTENDED: voice chosen in the popup ("" = automatic ranking).
  let preferredVoiceName = '';

  function loadVoices() {
    voices = synth.getVoices() || [];
  }
  loadVoices();
  if (synth.addEventListener) synth.addEventListener('voiceschanged', loadVoices);
  else synth.onvoiceschanged = loadVoices;

  const norm = l => (l || '').replace('_', '-').toLowerCase();

  /* ─────────────── Detect language (Cyrillic → Russian) ─────────────── */
  function detectLang(text) {
    if (/[а-яё]/i.test(text)) return 'ru-RU';
    const page = document.documentElement.lang;
    return page ? page.replace('_', '-') : (navigator.language || 'en-US');
  }

  /* ─────────────── Voice ranking: prefer neural/natural ─────────────── */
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

  function scoreVoice(v, targetLang) {
    const n = norm(v.lang);
    const t = norm(targetLang);
    let score = 0;

    if (n === t)                              score += 100;
    else if (n.startsWith(t.slice(0, 2)))     score += 60;
    else                                      return -1;   // wrong language

    if (QUALITY_HINTS.some(re => re.test(v.name))) score += 50;
    if (v.localService === false)             score += 20;   // cloud voice = usually better
    if (v.default)                            score += 5;
    return score;
  }

  function pickVoice(lang) {
    if (!voices.length) loadVoices();

    // EXTENDED: a voice chosen in the popup wins, but only when it can
    // actually speak the requested language — otherwise a Russian voice
    // would read English translations with a Russian accent.
    if (preferredVoiceName) {
      const preferred = voices.find(v => v.name === preferredVoiceName);
      if (preferred && norm(preferred.lang).slice(0, 2) === norm(lang).slice(0, 2)) {
        return preferred;
      }
    }

    const ranked = voices
      .map(v => ({ v, s: scoreVoice(v, lang) }))
      .filter(x => x.s >= 0)
      .sort((a, b) => b.s - a.s);
    return ranked.length ? ranked[0].v : null;
  }

  /* ───────────────────────── Speak / stop ───────────────────────── */
  function refreshButton() {
    if (ui) {
      ui.ico.textContent = speaking ? '⏹' : '🔊';
      ui.lbl.textContent = speaking ? 'Stop' : 'Listen';
      ui.btn.classList.toggle('speaking', speaking);
      // EXTENDED: the translation view has its own play button.
      if (ui.transIco) ui.transIco.textContent = speaking ? '⏹' : '🔊';
      if (ui.transLbl) ui.transLbl.textContent = speaking ? 'Stop' : 'Speak';
      if (ui.btnSpeakTrans) ui.btnSpeakTrans.classList.toggle('speaking', speaking);
    }
    // EXTENDED: the standalone translation card has its own play button.
    if (resultCard && resultCard.speakBtn) {
      resultCard.speakBtn.textContent = speaking ? '⏹ Stop' : '🔊 Speak original';
      resultCard.speakBtn.classList.toggle('speaking', speaking);
    }
  }

  function stop() {
    token++;
    synth.cancel();
    speaking = false;
    refreshButton();
  }

  function speak(text, langOverride) {
    if (!text) return;
    const my = ++token;
    synth.cancel();

    const u = new SpeechSynthesisUtterance(text);
    // EXTENDED: translation playback passes its own language. When the
    // argument is omitted the original detectLang() path is untouched.
    const lang = langOverride || detectLang(text);
    const voice = pickVoice(lang);

    u.lang  = voice ? voice.lang : lang;       // always set lang
    if (voice) u.voice = voice;
    u.rate  = currentRate;
    u.pitch = 1;

    u.onend = u.onerror = () => {
      if (my !== token) return;                // stale utterance from a previous click
      speaking = false;
      refreshButton();
    };

    speaking = true;
    refreshButton();
    // Chrome needs a beat after cancel() before it accepts the next utterance
    setTimeout(() => {
      if (my !== token) return;
      try {
        synth.speak(u);
      } catch (err) {
        // FIXED: if the browser rejects the utterance (no speech engine,
        // detached document) the button used to stay stuck on “Stop”.
        speaking = false;
        refreshButton();
      }
    }, 60);
  }

  // Chrome silently pauses after ~15 s — nudge it back so long selections keep going
  setInterval(() => { if (synth.speaking && synth.paused) synth.resume(); }, 5000);

  /* ───────────────────── UI (Shadow DOM, CSS-safe) ───────────────────── */
  let ui = null;

  // EXTENDED: translation view + OCR state.
  let viewMode = 'main';          // 'main' | 'trans'
  let translatedText = '';
  let transLang = 'ru-RU';
  let transSeq = 0;
  let lastRect = null;
  let ocr = null;
  let resultCard = null;
  let cardSeq = 0;
  let ruTarget = 'en';            // 'en' | 'zh-CN' — target for Russian source
  let enabled = true;             // master switch from the popup

  /* ───────── EXTENDED: popup settings (rate + preferred voice) ───────── */
  try {
    chrome.storage.sync.get({ preferredVoice: '', ruTarget: 'en', enabled: true }, data => {
      if (data && typeof data.preferredVoice === 'string') preferredVoiceName = data.preferredVoice;
      if (data && data.ruTarget === 'zh-CN') ruTarget = 'zh-CN';
      if (data && data.enabled === false) setEnabled(false);
    });
  } catch (err) { /* storage may be unavailable in some contexts — ignore */ }

  try {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'sync') return;
      if (changes.enabled) setEnabled(changes.enabled.newValue !== false);
      if (changes.preferredVoice) {
        preferredVoiceName = changes.preferredVoice.newValue || '';
      }
      if (changes.ruTarget) {
        ruTarget = changes.ruTarget.newValue === 'zh-CN' ? 'zh-CN' : 'en';
      }
      if (changes.rate) {
        // EXTENDED: keep the pill slider in step with the popup slider.
        const value = Math.min(2, Math.max(0.5, parseFloat(changes.rate.newValue) || 1));
        currentRate = value;
        if (ui) {
          ui.slider.value = value;
          ui.speedVal.textContent = value.toFixed(1) + '×';
        }
        if (resultCard) {
          resultCard.speedSlider.value = String(value);
          resultCard.speedValue.textContent = value.toFixed(1) + '×';
        }
      }
    });
  } catch (err) { /* ignore */ }

  function buildUI() {
    const host = document.createElement('div');
    host.id = '__ru_tts_host__';
    host.style.cssText =
      'all:initial;position:fixed;top:0;left:0;width:0;height:0;z-index:2147483647;';

    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .wrap {
          position: fixed; display: none; visibility: hidden;
          flex-direction: column; align-items: stretch; gap: 8px;
          background: #1f2430; color: #fff;
          padding: 7px 12px 12px 7px; border-radius: 16px;
          box-shadow: 0 6px 22px rgba(0,0,0,.4);
          font: 600 13px/1.2 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
          user-select: none; -webkit-user-select: none;
          white-space: nowrap;
          max-width: min(420px, calc(100vw - 16px));
          box-sizing: border-box;
        }
        .row { display: flex; align-items: center; gap: 8px; width: 100%; }
        .btn {
          display: inline-flex; align-items: center; gap: 6px;
          padding: 7px 12px; border: 0; border-radius: 999px;
          background: #2b3344; color: #fff; cursor: pointer;
          font: inherit; transition: background .15s; white-space: nowrap;
        }
        .btn:hover { background: #3a445a; }
        .btn.speaking { background: #c0392b; }
        .btn.speaking:hover { background: #d14535; }
        .btn:disabled { opacity: .45; cursor: default; }
        .btn:disabled:hover { background: #2b3344; }
        .speed-wrap {
          display: flex; align-items: center; gap: 6px;
          padding-left: 10px; border-left: 1px solid #3a445a;
          margin-left: auto;
        }
        .wrap.translated .speed-wrap {
          padding-left: 0; border-left: 0; margin-left: 0;
        }
        .speed-wrap input[type=range] {
          width: 84px; accent-color: #4a9eff; cursor: pointer; margin: 0;
        }
        .speed-val {
          min-width: 30px; text-align: right; opacity: .85;
          font-variant-numeric: tabular-nums;
        }
        .view-trans { display: none; flex-direction: column; gap: 8px; width: 100%; }
        .wrap.translated .view-main { display: none; }
        .wrap.translated .view-trans { display: flex; }
        .trans-text {
          max-height: 120px; min-width: 240px; max-width: 100%;
          overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere;
          background: #161b26; border-radius: 10px; padding: 8px 10px;
          font-weight: 500; line-height: 1.4; color: #eef2ff;
          user-select: text; -webkit-user-select: text; cursor: text;
          box-sizing: border-box;
        }
        .trans-text.loading { opacity: .7; font-style: italic; }
        .trans-text.error { color: #ffb4a8; }
        .trans-actions { flex-wrap: wrap; }
      </style>
      <div class="wrap">
        <div class="row view-main">
          <button class="btn btn-listen" type="button">
            <span class="ico"></span><span class="lbl"></span>
          </button>
          <button class="btn btn-translate" type="button">
            <span class="ico">🌐</span><span class="lbl">Translate</span>
          </button>
          <div class="speed-wrap">
            <input class="speed" type="range" min="0.5" max="2" step="0.1" value="1"
                   title="Reading speed">
            <span class="speed-val">1.0×</span>
          </div>
        </div>
        <div class="view-trans">
          <div class="trans-text" role="status"></div>
          <div class="row trans-actions">
            <button class="btn btn-speak-trans" type="button">
              <span class="ico">🔊</span><span class="lbl">Speak</span>
            </button>
            <button class="btn btn-copy" type="button">
              <span class="ico">📋</span><span class="lbl">Copy</span>
            </button>
            <button class="btn btn-back" type="button">
              <span class="ico">←</span><span class="lbl">Back</span>
            </button>
          </div>
        </div>
      </div>`;

    (document.documentElement || document.body).appendChild(host);

    const wrap         = root.querySelector('.wrap');
    const mainRow      = root.querySelector('.view-main');
    const btn          = root.querySelector('.btn-listen');
    const ico          = root.querySelector('.btn-listen .ico');
    const lbl          = root.querySelector('.btn-listen .lbl');
    const btnTranslate = root.querySelector('.btn-translate');
    const transView    = root.querySelector('.view-trans');
    const transText    = root.querySelector('.trans-text');
    const btnSpeakTrans = root.querySelector('.btn-speak-trans');
    const transIco     = btnSpeakTrans.querySelector('.ico');
    const transLbl     = btnSpeakTrans.querySelector('.lbl');
    const btnCopy      = root.querySelector('.btn-copy');
    const btnBack      = root.querySelector('.btn-back');
    const speedWrap    = root.querySelector('.speed-wrap');
    const slider       = root.querySelector('.speed');
    const speedVal     = root.querySelector('.speed-val');

    // Restore saved rate
    try {
      chrome.storage.sync.get({ rate: 1 }, ({ rate }) => {
        const v = Math.min(2, Math.max(0.5, parseFloat(rate) || 1));
        currentRate = v;
        slider.value = v;
        speedVal.textContent = v.toFixed(1) + '×';
      });
    } catch { /* storage may be unavailable in some contexts — ignore */ }

    slider.addEventListener('input', () => {
      const v = parseFloat(slider.value);
      currentRate = v;
      speedVal.textContent = v.toFixed(1) + '×';
      try { chrome.storage.sync.set({ rate: v }); } catch {}
      // Restart current speech at the new rate so the change is audible immediately
      if (speaking) {
        // EXTENDED: restart whatever is currently being read (translation too).
        if (viewMode === 'trans' && translatedText) speak(translatedText, transLang);
        else if (currentText) speak(currentText);
      }
    });

    // Keep the selection alive while interacting with the panel (but let the slider work)
    wrap.addEventListener('mousedown', e => {
      if (e.target === slider) return;
      // EXTENDED: translated text must stay selectable.
      if (e.target && e.target.closest && e.target.closest('.trans-text')) return;
      e.preventDefault();
    });

    btn.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (speaking) stop();
      else speak(currentText);
    });

    // EXTENDED: RU ↔ EN translation inline in the pill.
    btnTranslate.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      translateSelection();
    });

    btnSpeakTrans.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      if (speaking) stop();
      else if (translatedText) speak(translatedText, transLang);
    });

    btnCopy.addEventListener('click', async e => {
      e.preventDefault();
      e.stopPropagation();
      if (!translatedText) return;
      const ok = await copyText(translatedText);
      showToast(ok ? '📋 Translation copied' : '⚠️ Could not copy the text', ok ? 2000 : 3500);
    });

    btnBack.addEventListener('click', e => {
      e.preventDefault();
      e.stopPropagation();
      transSeq++;                 // ignore a translation that is still in flight
      setView('main');
    });

    return {
      host, wrap, mainRow, btn, ico, lbl, btnTranslate, transView, transText,
      btnSpeakTrans, transIco, transLbl, btnCopy, btnBack, speedWrap, slider, speedVal,
    };
  }

  function placeButton(rect) {
    if (!ui) ui = buildUI();
    // FIXED: the first build left the pill button empty («icon» and label
    // were only filled by speak()/stop()), so before the first click the
    // panel showed a blank pill. Refresh it as soon as it is built.
    refreshButton();
    const { wrap } = ui;

    wrap.style.display = 'flex';
    wrap.style.visibility = 'hidden';
    const bw = wrap.offsetWidth, bh = wrap.offsetHeight;

    let left = rect.left + rect.width / 2 - bw / 2;
    let top  = rect.bottom + 8;
    if (top + bh > window.innerHeight - 8) top = rect.top - bh - 8;

    left = Math.max(8, Math.min(left, window.innerWidth  - bw - 8));
    top  = Math.max(8, Math.min(top,  window.innerHeight - bh - 8));

    wrap.style.left = left + 'px';
    wrap.style.top  = top  + 'px';
    wrap.style.visibility = 'visible';
  }

  function hideButton(force) {
    if (!ui) return;
    if (speaking && !force) return;      // keep “Stop” reachable while speaking
    ui.wrap.style.display = 'none';
    if (!speaking) currentText = '';
  }

  /* ───────────────── EXTENDED: pill views (main / translation) ───────────────── */

  function setView(mode) {
    viewMode = mode;
    if (!ui) return;
    const translated = mode === 'trans';
    ui.wrap.classList.toggle('translated', translated);
    // One speed slider, moved into the visible view: the slider stays usable
    // in the translation view and there is never a second, out-of-sync copy.
    if (translated) ui.transView.appendChild(ui.speedWrap);
    else ui.mainRow.appendChild(ui.speedWrap);
    if (lastRect) placeButton(lastRect);
  }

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
      return 'The extension was reloaded — refresh the page (F5) and try again.';
    }
    if (/tesseract|traineddata|worker|wasm|network error|failed to fetch/i.test(raw)) {
      return 'OCR is unavailable. Check the Tesseract files in the tesseract/ folder (see tesseract/README.txt).';
    }
    return 'Operation failed: ' + raw;
  }

  function targetLangFor(text) {
    if (!/[а-яё]/i.test(text)) return 'ru';
    return ruTarget === 'zh-CN' ? 'zh-CN' : 'en';
  }

  function speechLangFor(target) {
    if (target === 'zh-CN') return 'zh-CN';
    return target === 'en' ? 'en-US' : 'ru-RU';
  }

  function targetBadge(target) {
    if (target === 'zh-CN') return 'RU → ZH';
    return target === 'en' ? 'RU → EN' : 'EN → RU';
  }

  async function translateSelection() {
    if (!enabled || !currentText) return;
    const source = currentText;
    const seq = ++transSeq;
    translatedText = '';

    setView('trans');
    if (!ui) return;

    ui.transText.classList.remove('error');
    ui.transText.classList.add('loading');
    ui.transText.textContent = 'Translating…';
    ui.btnCopy.disabled = true;
    ui.btnSpeakTrans.disabled = true;

    try {
      const response = await sendMessage({
        type: 'translate',
        text: source,
        targetLang: targetLangFor(source),
      });
      if (seq !== transSeq) return;
      if (!response || !response.ok) {
        throw new Error((response && response.error) || 'The translation service did not respond.');
      }

      translatedText = String(response.text || '').trim();
      transLang = speechLangFor(response.target);
      ui.transText.textContent = translatedText || 'The translator returned no text.';
      ui.transText.classList.toggle('error', !translatedText);
      ui.btnCopy.disabled = !translatedText;
      ui.btnSpeakTrans.disabled = !translatedText;
    } catch (err) {
      if (seq !== transSeq) return;
      ui.transText.textContent = '⚠️ ' + humanError(err);
      ui.transText.classList.add('error');
      ui.btnCopy.disabled = true;
      ui.btnSpeakTrans.disabled = true;
    } finally {
      if (seq === transSeq && ui) {
        ui.transText.classList.remove('loading');
        if (lastRect) placeButton(lastRect);
      }
    }
  }

  /* ───────────────── EXTENDED: clipboard / toast helpers ───────────────── */

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (err) {
      // Clipboard API can be denied on non-secure pages; fall back to execCommand.
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      (document.body || document.documentElement).appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  let toastHost = null;
  let toastRoot = null;
  let toastTimer = 0;

  function ensureToastHost() {
    if (toastHost && toastHost.isConnected && toastRoot) return;
    toastHost = document.createElement('div');
    toastHost.id = '__ru_tts_toast__';
    toastHost.style.cssText =
      'all:initial;position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483647;';
    toastRoot = toastHost.attachShadow({ mode: 'open' });
    toastRoot.innerHTML = `
      <style>
        .toast {
          position: fixed; right: 16px; bottom: 16px;
          max-width: min(360px, calc(100vw - 32px));
          background: #1f2430; color: #fff;
          padding: 12px 16px; border-radius: 12px;
          box-shadow: 0 8px 24px rgba(0,0,0,.45);
          font: 600 13px/1.35 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
          opacity: 0; transform: translateY(8px);
          transition: opacity .18s ease, transform .18s ease;
          pointer-events: none; white-space: normal;
        }
        .toast.show { opacity: 1; transform: translateY(0); }
      </style>
      <div class="toast" role="status" aria-live="polite"></div>`;
    (document.documentElement || document.body).appendChild(toastHost);
  }

  function showToast(message, duration = 2500) {
    ensureToastHost();
    const toast = toastRoot.querySelector('.toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), duration);
  }

  function hideToast() {
    if (!toastRoot) return;
    const toast = toastRoot.querySelector('.toast');
    if (toast) toast.classList.remove('show');
    clearTimeout(toastTimer);
  }

  /* ───────────────── EXTENDED: inline translation card ───────────────── */

  function setCardStatus(card, message, isError) {
    card.status.textContent = message || '';
    card.status.classList.toggle('error', Boolean(isError));
    clearTimeout(card.statusTimer);
    if (message) {
      card.statusTimer = setTimeout(() => {
        if (resultCard === card) card.status.textContent = '';
      }, 3000);
    }
  }

  function ensureResultCard() {
    if (resultCard && resultCard.host.isConnected) return resultCard;

    const host = document.createElement('div');
    host.id = '__ru_tts_result__';
    host.style.cssText =
      'all:initial;position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483647;';

    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        [hidden] { display: none !important; }
        .card {
          position: fixed; right: 16px; bottom: 16px;
          display: flex; flex-direction: column; gap: 10px;
          width: min(400px, calc(100vw - 32px));
          max-height: min(70vh, 640px);
          overflow: hidden;
          box-sizing: border-box;
          padding: 12px 14px;
          background: #1f2430; color: #fff;
          border-radius: 16px;
          box-shadow: 0 10px 30px rgba(0,0,0,.5);
          font: 500 13px/1.45 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
          user-select: text; -webkit-user-select: text;
        }
        .head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
        .titles { display: flex; align-items: center; gap: 8px; min-width: 0; }
        .title {
          font-size: 11px; font-weight: 700; letter-spacing: .5px;
          text-transform: uppercase; color: #98a2b8;
        }
        .badge {
          padding: 3px 8px; border-radius: 999px;
          background: rgba(74,158,255,.18); color: #7fc0ff;
          font-size: 10.5px; font-weight: 700; white-space: nowrap;
        }
        .close-btn {
          flex: 0 0 auto; padding: 2px 6px;
          border: 0; border-radius: 7px;
          background: transparent; color: #98a2b8;
          font-size: 18px; line-height: 1; cursor: pointer;
        }
        .close-btn:hover { background: #2b3344; color: #fff; }
        .translation {
          flex: 1 1 auto;
          max-height: 280px; overflow: auto;
          white-space: pre-wrap; overflow-wrap: anywhere;
          font-size: 14px; line-height: 1.5; color: #eef2ff;
          min-height: 21px;
        }
        .translation.loading { color: #98a2b8; font-style: italic; }
        .translation.error { color: #ffb4a8; }
        details { border-top: 1px solid #333c50; padding-top: 8px; }
        summary { cursor: pointer; font-size: 11px; font-weight: 600; color: #98a2b8; }
        summary:hover { color: #e8eaed; }
        .source {
          max-height: 120px; overflow: auto; margin-top: 6px;
          white-space: pre-wrap; overflow-wrap: anywhere;
          font-size: 11.5px; line-height: 1.45; color: #b9c2d4;
        }
        .actions { display: flex; flex-wrap: wrap; gap: 6px; }
        .speed-row {
          display: flex; align-items: center; gap: 8px;
          padding-top: 8px; border-top: 1px solid #333c50;
        }
        .speed-label {
          font-size: 10.5px; font-weight: 700; letter-spacing: .4px;
          text-transform: uppercase; color: #98a2b8;
        }
        .speed-row input[type=range] {
          flex: 1 1 auto; min-width: 0; margin: 0;
          accent-color: #4a9eff; cursor: pointer;
        }
        .speed-value {
          min-width: 34px; text-align: right;
          font-size: 11px; color: #98a2b8;
          font-variant-numeric: tabular-nums;
        }
        .rbtn {
          display: inline-flex; align-items: center; gap: 5px;
          padding: 7px 10px; border: 0; border-radius: 9px;
          background: #2b3344; color: #fff;
          font: 600 12px/1 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
          cursor: pointer; transition: background .15s;
        }
        .rbtn:hover:not(:disabled) { background: #3a445a; }
        .rbtn:disabled { opacity: .45; cursor: default; }
        .rbtn.speaking { background: #c0392b; }
        .rbtn.speaking:hover { background: #d14535; }
        .status { min-height: 14px; font-size: 11px; color: #98a2b8; }
        .status.error { color: #ffb4a8; }
        @media (max-width: 480px) {
          .card { right: 8px; left: 8px; bottom: 8px; width: auto; max-height: 72vh; }
        }
      </style>
      <div class="card" role="dialog" aria-label="Translation" aria-live="polite">
        <div class="head">
          <div class="titles">
            <span class="title">Translation</span>
            <span class="badge">…</span>
          </div>
          <button class="close-btn" type="button" title="Close" aria-label="Close">✕</button>
        </div>
        <div class="translation loading">Translating…</div>
        <details>
          <summary>Original</summary>
          <div class="source"></div>
        </details>
        <div class="actions">
          <button class="rbtn speak" type="button" disabled>🔊 Speak original</button>
          <button class="rbtn copy" type="button" disabled>📋 Copy</button>
          <button class="rbtn copy-source" type="button">📋 Copy original</button>
          <button class="rbtn reselect" type="button">📷 Select again</button>
          <button class="rbtn retry" type="button" hidden>↻ Retry</button>
        </div>
        <div class="speed-row">
          <span class="speed-label">Speed</span>
          <input class="speed card-speed" type="range" min="0.5" max="2" step="0.1" value="1"
                 title="Reading speed" aria-label="Reading speed">
          <span class="speed-value">1.0×</span>
        </div>
        <div class="status" role="status"></div>
      </div>`;

    (document.documentElement || document.body).appendChild(host);

    const find = selector => root.querySelector(selector);
    const card = {
      host,
      root,
      translation: find('.translation'),
      source: find('.source'),
      badge: find('.badge'),
      speakBtn: find('.speak'),
      copyBtn: find('.copy'),
      copySourceBtn: find('.copy-source'),
      reselectBtn: find('.reselect'),
      retryBtn: find('.retry'),
      closeBtn: find('.close-btn'),
      speedSlider: find('.card-speed'),
      speedValue: find('.speed-value'),
      status: find('.status'),
      translationText: '',
      sourceText: '',
      sourceLang: 'ru-RU',
      statusTimer: 0,
    };

    card.closeBtn.addEventListener('click', () => {
      if (speaking) stop();
      closeResultCard();
    });

    card.speakBtn.addEventListener('click', () => {
      if (speaking) {
        stop();
        return;
      }
      // The card always speaks the original text, not the translation.
      if (card.sourceText) speak(card.sourceText, card.sourceLang);
    });

    card.copyBtn.addEventListener('click', async () => {
      if (!card.translationText) return;
      const ok = await copyText(card.translationText);
      setCardStatus(card, ok ? 'Translation copied' : 'Could not copy', !ok);
    });

    card.copySourceBtn.addEventListener('click', async () => {
      if (!card.sourceText) return;
      const ok = await copyText(card.sourceText);
      setCardStatus(card, ok ? 'Original copied' : 'Could not copy', !ok);
    });

    card.retryBtn.addEventListener('click', () => {
      if (card.sourceText) openTranslationCard(card.sourceText);
    });

    card.reselectBtn.addEventListener('click', async () => {
      if (speaking) stop();
      // Close the card first so the screenshot does not contain it and the
      // OCR overlay is not hidden behind it (both use maximum z-index).
      closeResultCard();
      try {
        const response = await sendMessage({ type: 'ocr:begin' });
        if (!response || !response.ok) {
          throw new Error((response && response.error) || 'Could not start OCR.');
        }
      } catch (err) {
        showToast('⚠️ ' + humanError(err), 4500);
      }
    });

    card.speedSlider.addEventListener('input', () => {
      const value = Math.min(2, Math.max(0.5, parseFloat(card.speedSlider.value) || 1));
      currentRate = value;
      card.speedValue.textContent = value.toFixed(1) + '×';
      try { chrome.storage.sync.set({ rate: value }); } catch {}
      // Restart the original-language playback at the new rate immediately.
      if (speaking && card.sourceText) speak(card.sourceText, card.sourceLang);
    });

    resultCard = card;
    return card;
  }

  function closeResultCard() {
    if (!resultCard) return;
    cardSeq++;
    if (resultCard.host.isConnected) resultCard.host.remove();
    resultCard = null;
  }

  async function openTranslationCard(source) {
    if (!enabled) return;
    const text = String(source || '').trim();
    if (!text) return;

    const seq = ++cardSeq;
    const card = ensureResultCard();

    hideToast();
    card.sourceText = text;
    card.source.textContent = text;
    card.sourceLang = /[а-яё]/i.test(text) ? 'ru-RU' : 'en-US';
    card.speedSlider.value = String(currentRate);
    card.speedValue.textContent = currentRate.toFixed(1) + '×';
    card.translationText = '';
    card.translation.className = 'translation loading';
    card.translation.textContent = 'Translating…';
    card.badge.textContent = '…';
    // Reading the original is available immediately, even if translation fails.
    card.speakBtn.disabled = false;
    card.copyBtn.disabled = true;
    card.retryBtn.hidden = true;
    setCardStatus(card, '');

    try {
      const response = await sendMessage({
        type: 'translate',
        text,
        targetLang: targetLangFor(text),
      });
      if (seq !== cardSeq) return;
      if (!response || !response.ok) {
        throw new Error((response && response.error) || 'The translation service did not respond.');
      }

      const translated = String(response.text || '').trim();
      if (!translated) throw new Error('The translator returned no text.');

      card.translation.className = 'translation';
      card.translation.textContent = translated;
      card.translationText = translated;
      card.badge.textContent = targetBadge(response.target);
      card.copyBtn.disabled = false;
    } catch (err) {
      if (seq !== cardSeq) return;
      card.translation.className = 'translation error';
      card.translation.textContent = '⚠️ ' + humanError(err);
      card.badge.textContent = 'error';
      card.retryBtn.hidden = false;
    }
  }

  /* ───────────────── EXTENDED: OCR overlay ───────────────── */

  // A few sites ship a strict `img-src` CSP that blocks data: images in the
  // page DOM (content-script nodes are covered by the page CSP). Decoding the
  // base64 ourselves and painting a canvas bypasses that restriction.
  async function paintScreenshotOnCanvas(image, canvas, img) {
    try {
      const comma = image.indexOf(',');
      if (comma < 0) return;
      const mime = /^data:([^;]+)/.exec(image.slice(0, comma));
      const binary = atob(image.slice(comma + 1));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

      const blob = new Blob([bytes], { type: mime ? mime[1] : 'image/png' });
      const bitmap = await createImageBitmap(blob);
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext('2d');
      if (context) context.drawImage(bitmap, 0, 0);
      bitmap.close();
      canvas.style.display = 'block';
      img.style.display = 'none';
    } catch (err) {
      // The dimmed stage stays usable; the drag rectangle still works.
    }
  }

  function startOcr(image) {
    if (!enabled) return;
    if (ocr) closeOcr();
    stop();
    hideButton(true);

    const host = document.createElement('div');
    host.id = '__ru_ocr_host__';
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483646;';

    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .stage {
          position: fixed; inset: 0; cursor: crosshair;
          background: rgba(8, 10, 16, .55);
        }
        img {
          position: fixed; inset: 0; width: 100%; height: 100%;
          object-fit: contain; pointer-events: none; user-select: none;
          -webkit-user-drag: none;
        }
        canvas.shot {
          position: fixed; inset: 0; display: none;
          width: 100%; height: 100%; pointer-events: none;
        }
        .sel {
          position: fixed; display: none; box-sizing: border-box;
          border: 2px dashed #4a9eff; background: rgba(74, 158, 255, .18);
          pointer-events: none;
        }
        .hint {
          position: fixed; top: 14px; left: 50%; transform: translateX(-50%);
          max-width: calc(100vw - 32px);
          background: #1f2430; color: #fff;
          padding: 8px 14px; border-radius: 999px;
          font: 600 13px/1.2 -apple-system, "Segoe UI", Roboto, Arial, sans-serif;
          box-shadow: 0 4px 16px rgba(0,0,0,.4);
          pointer-events: none; white-space: nowrap; overflow: hidden;
          text-overflow: ellipsis;
        }
      </style>
      <div class="stage">
        <img alt="">
        <canvas class="shot"></canvas>
        <div class="sel"></div>
        <div class="hint">Drag over an area to recognize · Esc to cancel</div>
      </div>`;

    const shot = root.querySelector('img');
    shot.addEventListener('error', () => {
      paintScreenshotOnCanvas(image, root.querySelector('canvas.shot'), shot);
    }, { once: true });
    shot.src = image;
    (document.documentElement || document.body).appendChild(host);

    const stage = root.querySelector('.stage');
    const selection = root.querySelector('.sel');

    let startX = 0;
    let startY = 0;
    let dragging = false;

    const paint = (x1, y1, x2, y2) => {
      selection.style.display = 'block';
      selection.style.left = Math.min(x1, x2) + 'px';
      selection.style.top = Math.min(y1, y2) + 'px';
      selection.style.width = Math.abs(x2 - x1) + 'px';
      selection.style.height = Math.abs(y2 - y1) + 'px';
    };

    const onDown = e => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      startX = e.clientX;
      startY = e.clientY;
      paint(startX, startY, startX, startY);
    };

    const onMove = e => {
      if (!dragging) return;
      e.preventDefault();
      paint(startX, startY, e.clientX, e.clientY);
    };

    const onUp = e => {
      if (!dragging) return;
      dragging = false;
      e.preventDefault();
      e.stopPropagation();

      const x = Math.min(startX, e.clientX);
      const y = Math.min(startY, e.clientY);
      const w = Math.abs(e.clientX - startX);
      const h = Math.abs(e.clientY - startY);
      const imageData = ocr ? ocr.image : '';

      // A click or a stray 2-pixel drag is a cancel, not a selection.
      if (w < 5 || h < 5) {
        closeOcr();
        return;
      }

      closeOcr();
      runOcr({ x, y, w, h }, imageData);
    };

    const onKey = e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeOcr();
    };

    const onBlur = () => closeOcr();

    stage.addEventListener('mousedown', onDown, true);
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('blur', onBlur);

    ocr = { host, image, onMove, onUp, onKey, onBlur };
  }

  function closeOcr() {
    if (!ocr) return;
    const { host, onMove, onUp, onKey, onBlur } = ocr;
    window.removeEventListener('mousemove', onMove, true);
    window.removeEventListener('mouseup', onUp, true);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('blur', onBlur);
    host.remove();
    ocr = null;
  }

  function setEnabled(next) {
    const value = next !== false;
    if (enabled === value) return;
    enabled = value;
    if (!enabled) {
      transSeq++;
      stop();
      hideButton(true);
      hideToast();
      closeResultCard();
      closeOcr();
    }
  }

  function insertIntoFocusedField(text) {
    const el = document.activeElement;
    if (!el) return false;

    const tag = el.tagName;
    const isTextField =
      tag === 'TEXTAREA' ||
      (tag === 'INPUT' && /^(text|search|url|tel|email)$/i.test(el.type || 'text'));

    if (isTextField) {
      const start = typeof el.selectionStart === 'number' ? el.selectionStart : el.value.length;
      const end = typeof el.selectionEnd === 'number' ? el.selectionEnd : start;
      el.value = el.value.slice(0, start) + text + el.value.slice(end);
      const position = start + text.length;
      try {
        el.selectionStart = position;
        el.selectionEnd = position;
      } catch (err) {
        // Some input types refuse selection offsets; the text is inserted anyway.
      }
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }

    if (el.isContentEditable) {
      el.focus();
      try {
        return document.execCommand('insertText', false, text);
      } catch (err) {
        return false;
      }
    }

    return false;
  }

  async function runOcr(rect, image) {
    showToast('⏳ Recognizing text…', 90000);
    try {
      const response = await sendMessage({
        type: 'ocr:crop',
        image,
        rect,
        devicePixelRatio: window.devicePixelRatio || 1,
      });
      if (!response || !response.ok) {
        throw new Error((response && response.error) || 'Could not recognize the text.');
      }

      const text = String(response.text || '').trim();
      if (!text) {
        showToast('⚠️ No text found — try selecting a tighter area.', 3500);
        return;
      }
      if (!enabled) return;

      // EXTENDED: recognize → translate → show the inline card. No popup.
      insertIntoFocusedField(text);
      hideToast();
      openTranslationCard(text);
    } catch (err) {
      hideToast();
      showToast('⚠️ ' + humanError(err), 4500);
    }
  }

  /* ───────────────────── Selection detection ───────────────────── */
  function isUIEvent(e) {
    return !!ui && !!e.composedPath && e.composedPath().includes(ui.host);
  }

  // <textarea>/<input> selections don't show up in window.getSelection()
  function selectionFromEditable() {
    const el = document.activeElement;
    if (!el) return null;
    const tag = el.tagName;
    if (tag !== 'TEXTAREA' && tag !== 'INPUT') return null;
    if (tag === 'INPUT' && !/^(text|search|url|tel|email)$/i.test(el.type || 'text')) return null;

    const s = el.selectionStart, e = el.selectionEnd;
    if (s == null || e == null || s === e) return null;

    const text = el.value.slice(s, e).trim();
    if (!text) return null;
    return { text, rect: el.getBoundingClientRect() };
  }

  function selectionFromPage() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;

    const text = sel.toString().trim();
    if (!text) return null;

    const range = sel.getRangeAt(sel.rangeCount - 1);
    const rects = range.getClientRects();
    const r = rects.length ? rects[rects.length - 1] : range.getBoundingClientRect();
    if (!r || (!r.width && !r.height)) return null;

    return { text, rect: r };
  }

  function evaluateSelection() {
    if (!enabled) { hideButton(true); return; }
    const info = selectionFromEditable() || selectionFromPage();
    if (!info) { hideButton(); return; }
    currentText = info.text;
    lastRect = info.rect;

    // EXTENDED: a fresh selection always starts from the listening view.
    transSeq++;
    translatedText = '';
    if (viewMode !== 'main') setView('main');
    placeButton(info.rect);
  }

  /* ───────────────────────── Triggers ───────────────────────── */
  document.addEventListener('mouseup', e => {
    if (!enabled) return;
    if (isUIEvent(e)) return;
    if (ocr) return;                           // EXTENDED: dragging the OCR box is not a selection
    setTimeout(evaluateSelection, 0);          // after the browser finalises the selection
  }, true);

  document.addEventListener('mousedown', e => {
    if (!enabled) return;
    if (isUIEvent(e)) return;
    hideButton();
  }, true);

  document.addEventListener('keyup', e => {
    if (!enabled) return;
    const key = e.key || '';
    if (key === 'Escape') {
      // EXTENDED: Esc cancels OCR selection before it stops speech.
      if (ocr) { closeOcr(); return; }
      // EXTENDED: Esc also dismisses the inline translation card.
      if (resultCard) {
        if (speaking) stop();
        closeResultCard();
        return;
      }
      stop(); hideButton(true); return;
    }
    if (e.shiftKey || key.startsWith('Arrow') || e.ctrlKey || e.metaKey) {
      setTimeout(evaluateSelection, 0);        // keyboard selection
    }
  }, true);

  window.addEventListener('scroll', () => hideButton(), true);
  window.addEventListener('resize', () => hideButton(), true);

  /* ───────────────── EXTENDED: messages from the service worker ───────────────── */
  try {
    chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
      if (!message) return undefined;

      // EXTENDED: Alt+O with selected text translates it immediately.
      if (message.type === 'quick-translate-selection') {
        if (!enabled) {
          sendResponse({ handled: false, disabled: true });
          return undefined;
        }
        if (window.top !== window) {
          sendResponse({ handled: false });
          return undefined;
        }
        const info = selectionFromEditable() || selectionFromPage();
        if (!info || !info.text) {
          sendResponse({ handled: false });
          return undefined;
        }
        stop();
        hideButton(true);
        openTranslationCard(info.text);
        sendResponse({ handled: true });
        return undefined;
      }

      if (message.type !== 'ocr:show-overlay') return undefined;
      if (!enabled) {
        sendResponse({ ok: false, error: 'Chitalka is turned off.' });
        return undefined;
      }
      if (window.top !== window) {
        sendResponse({ ok: false, error: 'The overlay is only drawn in the main frame.' });
        return undefined;
      }
      if (!message.image) {
        sendResponse({ ok: false, error: 'No screenshot received.' });
        return undefined;
      }
      startOcr(message.image);
      sendResponse({ ok: true });
      return undefined;
    });
  } catch (err) { /* extension context went away — nothing to do */ }
})();
