# Chitalka

Russian TTS, RU ↔ EN and RU → ZH translation, screen OCR, and a PDF reader with
selectable text — all in one Chrome extension (Manifest V3). The reading engine
comes from the working `ru-read-aloud` extension; OCR, translation, quick
translation, and the PDF viewer are built around it.

## Features

- **Read selection aloud** — a floating Shadow DOM pill with **Listen / Stop**,
  Russian voice ranking (neural/online voices preferred), and a 0.5×–2× speed
  slider shared with the popup.
- **Quick translation with Alt+O** — select text, press Alt+O, and an inline
  card shows the translation immediately. No popup opens.
- **OCR with Alt+O (no selection)** — drag a rectangle over the screen; the
  recognized text is translated into the same inline card.
- **Translate tab** — two text areas, `⇅` direction switch, speak/copy/clear,
  and a **Russian to: English / Chinese (Simplified)** target picker.
- **PDF** — Chrome's built-in viewer cannot run extensions, so Chitalka opens
  PDFs in its own PDF.js reader where text is selectable and the same
  Listen/Translate pill works.
- **Popup 360×520** — Read / Translate / OCR tabs, dark/light theme, voice
  picker, voice test, and the last OCR result.
- **Master on/off switch** — disable the pill, Alt+O, OCR, translation, and PDF
  launcher without uninstalling the extension. Turning it back on takes effect
  in open tabs immediately.
- Works in `<textarea>` and text `<input>`; Esc stops speech.
- No remote scripts: Tesseract and PDF.js are local. The only network calls are
  Google Translate and downloading a PDF you explicitly open.

## Files

```
ru-tts-ocr/
├── manifest.json
├── background.js        service worker: capture, crop, OCR, translation
├── content.js           floating pill, inline translation card, OCR overlay
├── popup.html           three-tab popup
├── popup.css            dark/light theme
├── popup.js             popup logic, voices, OCR, PDF
├── offscreen.html       loads local Tesseract
├── offscreen.js         OCR worker host
├── pdf.html             PDF viewer page
├── pdf-viewer.css       toolbar, pages, selectable text layer
├── pdf-viewer.js        PDF.js rendering and text layer
├── pdfjs/               PDF.js 4.10.38 (local)
├── assets/              icon + icon notes
├── tesseract/           Tesseract.js + language data
├── licenses/            Apache-2.0 text for bundled components
├── LICENSE              MIT license for this project
├── THIRD_PARTY_NOTICES.md
├── CHANGELOG.md
└── README.md
```

## How it works

Chitalka is a plain Manifest V3 extension: no build step, no backend, and no
remote code. Chrome loads the files directly.

### Runtime contexts

| Context | Files | Responsibility |
|---|---|---|
| Service worker | `background.js` | Alt+O command, screenshot, cropping, translation requests, routing |
| Content script | `content.js` | selection detection, floating pill, inline translation card, OCR overlay |
| Popup | `popup.html`, `popup.css`, `popup.js` | settings, voice picker, manual translation, OCR result, PDF launcher |
| Offscreen document | `offscreen.html`, `offscreen.js` | hosts the Tesseract.js Web Worker |
| PDF page | `pdf.html`, `pdf-viewer.js` | renders PDFs with PDF.js and loads `content.js` for the pill |

### Reading selected text

1. `content.js` listens for `mouseup` and keyboard selection events and reads
   either `window.getSelection()` or the active `<textarea>`/`<input>`.
2. It builds a Shadow DOM pill so page CSS cannot break it, and positions it
   near the selection.
3. **Listen** creates a `SpeechSynthesisUtterance` and picks a voice:
   - exact language match `+100`, same language family `+60`, otherwise rejected;
   - neural/natural/online/Google/WaveNet/Studio hints `+50`;
   - cloud voice `+20`, browser default `+5`.
   - a voice chosen in the popup is used first, but only if it speaks the
     requested language.
4. `rate` is read from `chrome.storage.sync`; both the pill and popup listen for
   `chrome.storage.onChanged`, so the two sliders stay in sync.
5. Chrome sometimes pauses long utterances after ~15 seconds; a 5-second
   `setInterval` calls `synth.resume()` when needed.
6. A token counter invalidates callbacks from an older utterance, so a fast
   Stop → Listen sequence cannot revive stale speech.

Speech itself is entirely local: the browser uses voices installed in the OS.

### Alt+O: quick translation or OCR

`chrome.commands` sends `start-ocr` to `background.js`, which runs
`startQuickAction()`:

```
Alt+O
  └─ background.js
       ├─ ask active tab: "is there a selection?"
       │    ├─ yes → content.js translates it → card (no popup)
       │    └─ no  → captureVisibleTab → content.js overlay
       │              → crop → offscreen Tesseract → translate → card
       └─ if tabs.sendMessage fails → OCR path reports the error
```

The translation request always goes through the service worker:

```
content.js / popup.js
  → background.js translateText()
    → https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=…
      → data[0].map(segment => segment[0]).join('')
```

The target is detected automatically: Russian source → the **Russian to** target
chosen in the popup (English by default, or Chinese Simplified), otherwise
Russian. The service worker parses the JSON and returns a plain string, which
avoids CORS problems in content scripts.

### OCR pipeline

1. `background.js` calls `chrome.tabs.captureVisibleTab()` **before** any overlay
   is shown, so the screenshot never contains the extension UI.
2. `content.js` displays the PNG in a full-screen Shadow DOM overlay. Dragging
   draws a dashed rectangle; a rectangle smaller than 5×5 px cancels.
3. The page sends `{image, rect, devicePixelRatio}` back to the service worker.
4. `background.js` crops the original image with `OffscreenCanvas`, multiplying
   the rectangle by `devicePixelRatio`.
5. The cropped PNG is sent to `offscreen.js`, which runs Tesseract.js with
   `rus+eng` in a Web Worker and returns the text.
6. The text is stored in `chrome.storage.local.lastOcr`, inserted into a focused
   text field if there is one, and translated into the inline card.
7. **📷 Select again** in the card repeats the selection without Alt+O.

Tesseract, its WASM core, and the traineddata files are local. The offscreen
document exists because a service worker cannot create the DOM/worker context
Tesseract needs.

### PDF viewer

Chrome renders PDFs in a `chrome-extension://` page, and extensions are not
allowed to inject content scripts there. Chitalka works around this by opening
the PDF in its own page:

1. The popup reads the active tab URL. For Chrome's PDF viewer it extracts the
   `file=` parameter.
2. `pdf.html` is opened with `?file=<encoded URL>`.
3. The viewer requests one-time host access with `chrome.permissions.request`,
   downloads the PDF, and renders each page with PDF.js on a canvas.
4. An invisible, absolutely positioned text layer is built from
   `page.getTextContent()`, so mouse selection works over the canvas.
5. `content.js` is loaded as a normal page script (not a content script), which
   gives the PDF page the same Read/Translate pill, card, and speed control.

Local files can be opened with **📂 File** or by dropping the PDF into the
viewer, without any permission prompt.

### Stored state

| Key | Area | Used for |
|---|---|---|
| `rate` | `chrome.storage.sync` | speech speed, shared by pill, card, popup |
| `theme` | `chrome.storage.sync` | dark/light popup theme |
| `preferredVoice` | `chrome.storage.sync` | selected voice, shared with `content.js` |
| `ruTarget` | `chrome.storage.sync` | Russian target: `en` or `zh-CN` |
| `enabled` | `chrome.storage.sync` | master on/off switch, default `true` |
| `lastOcr` | `chrome.storage.local` | last recognized text, shown in the OCR tab |
| `lastSource` | `chrome.storage.local` | last text in the Translate tab |
| `lastTranslation` | `chrome.storage.local` | last translation result |
| `lastTarget` | `chrome.storage.local` | last translation direction |

### Design notes

- The TTS core (`loadVoices`, `detectLang`, `scoreVoice`, `stop`, `speak`, the
  pause nudge, selection detection) is carried over from the working
  `ru-read-aloud` extension. Changes are marked `EXTENDED` or `FIXED` in
  `content.js` and documented in `CHANGELOG.md`.
- OCR and PDF.js are bundled locally because MV3 forbids remote scripts.
- All errors shown to the user are human-readable strings; raw console errors
  alone are never the only feedback.
- Scanned PDFs without a text layer cannot be selected. Use Alt+O OCR on the
  rendered page instead.


## Install

1. Download this repository (**Code → Download ZIP**) or clone it. The folder
   must contain `manifest.json`.
2. Open `chrome://extensions`.
3. Enable **Developer mode** (top-right).
4. Click **Load unpacked** and select the `ru-tts-ocr` folder.
5. Pin **Chitalka** from the puzzle menu.
6. Reload any open pages once (F5).

Requires Chrome 116+ (`chrome.offscreen.hasDocument`). Edge works the same via
`edge://extensions`.

If you already had an older version loaded, click **Reload** on the card.
Chrome may ask you to accept the **“Read your browsing history”** (`tabs`)
permission — it is used only to detect the URL of the PDF tab.

## Tesseract files (needed for OCR)

Manifest V3 forbids remote scripts, so Tesseract.js and its data must live in
`tesseract/`. **The repository already includes these 8 files (~20 MB)**. If
they are missing (for example, you copied only the source files), put them in
`tesseract/` without subfolders.

Required:

```
https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js
https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js
https://cdn.jsdelivr.net/npm/@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz
https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz
```

Tesseract core (all four — the right one is chosen for your CPU):

```
https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core.wasm.js
https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-simd.wasm.js
https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-lstm.wasm.js
https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-simd-lstm.wasm.js
```

Resulting folder:

```
tesseract/
  tesseract.min.js
  worker.min.js
  tesseract-core.wasm.js
  tesseract-core-simd.wasm.js
  tesseract-core-lstm.wasm.js
  tesseract-core-simd-lstm.wasm.js
  rus.traineddata.gz
  eng.traineddata.gz
```

Do not unpack `.traineddata.gz`. Details and diagnostics are in
`tesseract/README.txt`.

After adding files: **Reload** the extension and refresh the page (F5). The first
OCR run takes 5–15 seconds (wasm + language data); later runs take 1–3 seconds.

## Russian voice

Chrome speaks with voices installed in the operating system. If no Russian voice
appears in the popup, install one and restart Chrome.

### Windows 11

Settings → Time & language → Language & region → **Add a language** → Russian →
`…` → **Language options** → install **Speech**. Restart Chrome.

### Windows 10

Settings → Time & language → Speech → **Add voices** → Russian. Restart Chrome.

### macOS

System Settings → Accessibility → Spoken Content → **System Voice** →
**Manage Voices…** → Russian → choose a voice (e.g. Milena) → **Download**.
Restart Chrome.

### Linux

Chrome uses Speech Dispatcher:

```bash
sudo apt install speech-dispatcher espeak-ng     # Debian / Ubuntu
sudo dnf install speech-dispatcher espeak-ng     # Fedora
sudo pacman -S speech-dispatcher espeak-ng       # Arch
```

Optional, more natural voice:

```bash
sudo apt install rhvoice rhvoice-russian
```

Log out and back in (or restart `speech-dispatcher`), then restart Chrome.

Check: popup → **Read** → **Voice**. Russian voices are grouped under `RU-RU`;
the best one is marked `★`.

## Usage

### Listen

1. Select text with the mouse or keyboard.
2. The pill appears: **🔊 Listen** · **🌐 Translate** · speed slider.
3. **Listen** reads it; the button becomes **⏹ Stop**.
4. The slider changes speed immediately and is shared with the popup.
5. **Esc** stops reading and hides the pill.

### Quick translation (Alt+O)

1. Select a word, sentence, or paragraph.
2. Press **Alt+O**.
3. A card appears in the bottom-right corner:
   - translation in large text, the original under **Original**;
   - direction badge (`RU → EN`, `RU → ZH`, or `EN → RU`);
   - **🔊 Speak original** — reads the source text, not the translation;
   - **Speed** slider (0.5×–2×) — same `rate` setting as the pill and popup;
   - **📋 Copy** — copies the translation;
   - **📋 Copy original** — copies the source;
   - **📷 Select again** — starts a new OCR selection without Alt+O;
   - **↻ Retry** on a network error, **✕** or **Esc** to close.
4. No popup opens.

### OCR (Alt+O without a selection)

1. Make sure no text is selected, press **Alt+O** (or popup → **OCR** →
   **📷 Select an area on screen**).
2. Drag a rectangle over the text. Esc cancels. A rectangle smaller than 5×5 px
   cancels too.
3. The recognized text is translated into the inline card.
4. Click **📷 Select again** in the card to select another area without pressing
   Alt+O again.
5. The OCR text is stored in `chrome.storage.local.lastOcr`, shown on the OCR
   tab, and inserted into a focused text field if there is one.

### PDF

Chrome's PDF viewer is a `chrome-extension://` page, and Chrome forbids content
scripts there. Chitalka therefore opens PDFs in its own PDF.js viewer:

1. Open the PDF in Chrome.
2. Open the Chitalka popup → **Read** → **PDF** card.
3. Click **📄 Open PDF in Chitalka**. The first time, allow access to the site —
   a one-time permission used only to download that PDF.
4. Select text in the viewer; the usual **Listen / Translate** pill works.

Local PDFs: use **📂 File** in the viewer toolbar or drag the PDF into the
viewer window. You can also paste a PDF link into the popup's PDF field.

Limitations: the PDF viewer needs a real text layer. Scanned PDFs (images) have
nothing to select — use Alt+O OCR instead. Password-protected PDFs prompt for
the password.

### Popup

- **Read** — speed, voice, voice test, PDF card.
- **Translate** — source and result, `⇅`, **Russian to: English / Chinese
  (Simplified)**, Translate/Speak/Copy/Clear. The last source, translation, and
  direction are saved.
- **OCR** — runs the same OCR flow; last recognized text is editable.
- **Theme** — sun/moon in the header, saved in `chrome.storage.sync`.
- **Power switch** — the switch above the tabs. When off, the tabs and panels
  are inert and dimmed, and all page/background behaviour is disabled.
- Footer shows the current voice and `online/local`.

### Power switch

The switch at the top of the popup turns the whole extension on or off.

- **Off** — no pill on selection, Alt+O does nothing, OCR is refused, translation
  is refused, and the PDF launcher is unavailable. Any open card, OCR overlay,
  or speech is closed/stopped.
- **On** — works again immediately in already-open tabs; no F5 needed.
- The choice is saved in `chrome.storage.sync.enabled`, so it survives a browser
  restart.

## Shortcuts

| Keys | Action |
|---|---|
| **Alt+O** | translate selection; if nothing is selected — OCR + translate |
| **Esc** | stop speech; close the translation card; dismiss the pill; cancel OCR |
| **Shift+arrows** | keyboard selection (the pill appears) |

Change Alt+O at `chrome://extensions/shortcuts`.

## Permissions and privacy

| Permission | Why |
|---|---|
| `storage` | speed, theme, preferred voice, last OCR/translation |
| `activeTab` | screenshot only after Alt+O or a popup click |
| `offscreen` | offscreen document for the Tesseract Web Worker |
| `tabs` | read the active tab URL to detect a PDF |
| `https://translate.googleapis.com/*` | translation without an API key |
| `http://*/*`, `https://*/*` (on request) | download a PDF from a site you approve |

- Text is sent to Google Translate only when you explicitly ask for a
  translation: **Translate**, the pill's **🌐 Translate**, or **Alt+O**.
- OCR runs locally in Tesseract.js; the screenshot never leaves the browser.
  Only the recognized text is sent for translation.
- PDFs are downloaded from the site and rendered locally by PDF.js. Site access
  is requested only when you open that PDF.
- No analytics, trackers, or remote scripts.

## Troubleshooting

**“Tesseract is not installed” / “Tesseract failed to load”**
The `tesseract/` folder is incomplete or names differ. Check the 8 files above;
do not unpack `.traineddata.gz`. Reload the extension and refresh the page.

**Alt+O does nothing on `chrome://…`**
Chrome system pages are closed to extensions. Open a regular website.

**“The content script is not responding”**
The page was open before install/update. Press F5.

**Nothing happens when selecting text or pressing Alt+O**
Open the popup and check the **power switch** above the tabs. If it is off,
turn it on. No page refresh is needed.

**“The background script is not responding”**
Reload the extension on `chrome://extensions` and reopen the popup.

**No Russian voice**
Install a Russian voice (see above). The popup footer shows the current voice;
the list groups voices by language and marks the best Russian one with `★`.

**No Chinese voice**
Chinese translations can still be copied, but **Speak** needs a `zh-CN` voice
installed in the OS. Windows: Settings → Time & language → Language & region →
Chinese (Simplified) → Language options → Speech. macOS: System Settings →
Accessibility → Spoken Content → Manage Voices → Chinese. Restart Chrome.

**Translation: “Cannot reach Google Translate”**
Internet access to `translate.googleapis.com` is required (corporate networks
sometimes block it).

**Translation: “Text is too long”**
The limit is about 4800 characters per request.

**PDF: card says “not found”**
Chrome hid the tab URL. Paste the direct PDF link into the field under the
button and click **Open**. For site PDFs, allow access to the domain the first
time.

**PDF: “Could not download the PDF”**
The file may require a sign-in or be blocked by the network. Download it and
drag it into the viewer window instead.

**PDF: “Could not read the local file”**
Enable `chrome://extensions` → Chitalka → **Details** → **Allow access to file
URLs**. Dragging the PDF into the viewer needs no permission.

**PDF: blank pages / no selectable text**
The PDF is a scan. Use OCR (Alt+O) on the rendered page.

**Popup slider does not affect the pill**
Both write `rate` in `chrome.storage.sync`; the content script listens for
changes. Refresh the page if it was open before the update.

**Icon does not load**
`assets/icon128.png` is included. If you delete it, remove the `icons` and
`action.default_icon` blocks from `manifest.json` (see `assets/README.txt`).

## Development

- `content.js` changes require a page reload (F5).
- `background.js` / popup changes require **Reload** on `chrome://extensions`.
- Service worker errors: `chrome://extensions` → Chitalka → **Service worker**.
- OCR errors: inspect the offscreen document via `chrome://extensions` →
  **Inspect views** → `offscreen.html`.
- PDF errors: open `pdf.html` and inspect the tab's DevTools console; PDF.js is
  local under `pdfjs/`.

## License

The Chitalka source code is released under the **MIT License** — see
[`LICENSE`](LICENSE).

Bundled third-party components have their own licenses:

- Tesseract.js and tessdata_fast — Apache-2.0
- PDF.js — Apache-2.0
- Google Translate — external service with its own terms

See [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md) and
[`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).
