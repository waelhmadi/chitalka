# Third-party notices

Chitalka bundles the following third-party components. They are included
unmodified (apart from file names required by the extension).

## Tesseract.js 5.1.1

- Files: `tesseract/tesseract.min.js`, `tesseract/worker.min.js`,
  `tesseract/tesseract-core*.wasm.js`
- Project: https://github.com/naptha/tesseract.js
- License: Apache License 2.0

## tessdata_fast (Russian and English)

- Files: `tesseract/rus.traineddata.gz`, `tesseract/eng.traineddata.gz`
- Project: https://github.com/tesseract-ocr/tessdata_fast
- License: Apache License 2.0

## PDF.js 4.10.38

- Files: `pdfjs/pdf.min.js`, `pdfjs/pdf.worker.min.js`
- Project: https://github.com/mozilla/pdf.js
- License: Apache License 2.0 (full text in `pdfjs/LICENSE`)

A copy of the Apache License 2.0 is provided in
[`licenses/Apache-2.0.txt`](licenses/Apache-2.0.txt).

## Google Translate

Chitalka calls the public Google Translate endpoint at
`translate.googleapis.com` for translation. It is an external service, not
bundled with this repository, and its use is subject to Google's terms.
