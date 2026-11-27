TESSERACT FILES FOR CHITALKA
============================

OCR works offline: Tesseract.js and the language data must live in this folder.
Chrome (Manifest V3) forbids loading remote scripts, so without these files OCR
shows “Tesseract is not installed…”.

Download the files (right-click → “Save link as…”) with EXACTLY these names and
put them directly into tesseract/ (no subfolders).

The four required files
-----------------------

1) https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js
   → tesseract/tesseract.min.js

2) https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/worker.min.js
   → tesseract/worker.min.js

3) https://cdn.jsdelivr.net/npm/@tesseract.js-data/rus/4.0.0_best_int/rus.traineddata.gz
   → tesseract/rus.traineddata.gz

4) https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz
   → tesseract/eng.traineddata.gz

The github.com/tesseract-ocr/tessdata_fast/raw/main/*.traineddata.gz links do
NOT work: that repository stores *.traineddata without .gz, so GitHub returns
404. The ready-to-use compressed models for Tesseract.js are links 3 and 4
above (the same LSTM-optimized models, about 2.7 and 3 MB).

Also required: the Tesseract core (tesseract.js-core)
-----------------------------------------------------

The corePath option in offscreen.js points to this folder. Tesseract chooses
one of four files depending on the CPU's SIMD support and LSTM mode, so ALL
four are needed:

5) https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core.wasm.js
   → tesseract/tesseract-core.wasm.js

6) https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-simd.wasm.js
   → tesseract/tesseract-core-simd.wasm.js

7) https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-lstm.wasm.js
   → tesseract/tesseract-core-lstm.wasm.js

8) https://cdn.jsdelivr.net/npm/tesseract.js-core@5/tesseract-core-simd-lstm.wasm.js
   → tesseract/tesseract-core-simd-lstm.wasm.js

These are .wasm.js files with the WASM embedded — no separate .wasm files are
needed.

Final folder layout
-------------------

tesseract/
  README.txt                  (this file)
  tesseract.min.js
  worker.min.js
  tesseract-core.wasm.js
  tesseract-core-simd.wasm.js
  tesseract-core-lstm.wasm.js
  tesseract-core-simd-lstm.wasm.js
  rus.traineddata.gz
  eng.traineddata.gz

Versions
--------

The @5 links currently serve tesseract.js 5.1.1. tesseract.js and
tesseract.js-core must be from the same 5.x line. If you update manually, use
the same version for both (for example 5.1.1); do not mix 5.x and 6.x.

After copying
-------------

1. Open chrome://extensions.
2. Click Reload (↻) on the Chitalka card.
3. Refresh the page where you test OCR (F5).

The first OCR run takes 5–15 seconds: about 15 MB of WASM and language data are
loaded. Later Tesseract caches them in IndexedDB and recognition takes 1–3
seconds.

If OCR does not work
--------------------

• “Tesseract is not installed” — tesseract.min.js is missing. Download file 1.
• “Tesseract failed to load” — check all 8 files and the exact names; do NOT
  unpack the .traineddata.gz files.
• Open chrome://extensions → “Errors” on the extension card to see which file
  failed to load (404).
• After replacing files, always click Reload on the extension card and refresh
  the page.

Licenses
--------

Tesseract.js — Apache-2.0.
tessdata_fast (rus/eng) — Apache-2.0.
