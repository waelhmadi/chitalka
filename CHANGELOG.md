# CHANGELOG — Chitalka

## 1.7.0 — master on/off switch

- Added a power switch to the popup above the tabs. It is stored as `enabled`
  in `chrome.storage.sync` (default `true`).
- When off:
  - the content script shows no pill or card, ignores selections and Alt+O,
    closes an open OCR overlay, and stops speech;
  - `background.js` refuses OCR, cropping, quick actions, and translation;
  - the popup dims its tabs and panels and makes them `inert`, leaving only the
    power switch and theme button usable.
- Turning it back on takes effect immediately in open tabs — no page refresh.
- Version bumped to 1.7.0.

## 1.6.0 — Russian → Chinese (Simplified)

- Added a **Russian to** target picker on the Translate tab: **English** or
  **Chinese (Simplified)**. The choice is saved as `ruTarget` in
  `chrome.storage.sync` and applies everywhere:
  - the Translate tab,
  - the Alt+O quick-translation card,
  - the OCR translation card,
  - the pill's Translate view,
  - the PDF viewer.
- `background.js` now accepts `zh-CN` as a target and normalizes `zh` /
  `zh-CN`. Automatic fallback reads `ruTarget` when the caller does not send an
  explicit target.
- Chinese translations use the `zh-CN` voice for playback in the popup. If no
  Chinese voice is installed, the popup shows a clear message instead of
  silently using the wrong voice.
- Direction badges now show `RU → ZH` for Chinese.
- Version bumped to 1.6.0.

## 1.5.0 — “Select again” on the translation card

- Added a **📷 Select again** button to the inline card. It closes the card and
  immediately starts the OCR area-selection flow on the same tab, so another
  fragment can be recognized/translated without pressing Alt+O again or opening
  the popup.
- It uses the same background `ocr:begin` route as the OCR tab, so it also works
  in the built-in Chitalka PDF viewer.
- The card is removed before the screenshot is taken, so it does not appear in
  the captured image, and it cannot cover the OCR overlay (both use the maximum
  z-index).
- If OCR cannot start (system page, missing content script), the failure is
  shown as the usual toast.
- Version bumped to 1.5.0.

## 1.4.0 — speed control on the translation card

- Added a **Speed** slider (0.5×–2×) to the inline translation card. It writes
  the same `rate` key in `chrome.storage.sync` as the pill and popup, so all
  three stay in sync.
- Changing the speed while the original text is being read restarts playback at
  the new rate immediately, exactly like the pill slider.
- The card reads the current rate when it opens, and updates if the rate is
  changed anywhere else while it is visible.
- Version bumped to 1.4.0.

## 1.3.0 — English UI and original-language playback

- The entire interface is now English: popup tabs and labels, the floating
  pill, the translation card, OCR overlay, toasts, PDF viewer toolbar and
  dialogs, permission prompts, and all error messages. The extension name is
  now **Chitalka**.
- The quick-translation card's play button is now **🔊 Speak original**. It
  reads the source text in its original language (Russian source → Russian
  voice, English source → English voice), not the translation. The button is
  enabled immediately, even while the translation is still loading or if it
  fails.
- Fixed the **↻ Retry** button being visible on every card: the card's shadow
  stylesheet now has `[hidden] { display: none !important; }`. Previously the
  `.rbtn { display: inline-flex }` rule overrode the `hidden` attribute.
- Added **📋 Copy original** next to **📋 Copy** (translation).
- Version bumped to 1.3.0.

## 1.2.0 — quick translation with Alt+O

Раньше Alt+O всегда запускал OCR, а перевод приходилось открывать в popup.
Теперь Alt+O — это «быстрый перевод»:

- **Есть выделенный текст** (мышью или клавиатурой, включая `<textarea>`):
  Alt+O сразу переводит его RU ↔ EN и показывает карточку с переводом
  поверх страницы. Popup не открывается.
- **Выделения нет**: Alt+O запускает прежний OCR-оверлей. После
  распознавания текст **сразу переводится**, и карточка с переводом
  появляется на странице. Popup не нужен.
- Карточка перевода (`__ru_tts_result__`, Shadow DOM):
  - перевод крупным текстом, оригинал — в раскрывающемся блоке;
  - бейдж направления `RU → EN` / `EN → RU`;
  - `🔊 Озвучить` (с тем же голосом/скоростью), `📋 Копировать`
    (перевод), `📋 Оригинал`, `↻ Повторить` при сетевой ошибке,
    `✕ Закрыть`;
  - `Esc` закрывает карточку (и останавливает озвучивание);
  - ошибки сети/лимита показываются прямо в карточке по-русски.
- Alt+O больше **не требует** открывать popup и **не открывает** его
  на вкладке «Перевод».
- OCR-текст по-прежнему попадает в сфокусированное поле ввода, если оно
  есть, и сохраняется в `chrome.storage.local.lastOcr` для вкладки OCR.
  Автоматическое копирование распознанного текста в буфер заменено
  кнопкой «Копировать» в карточке (копируется перевод).
- `background.js`: новый маршрутизатор `startQuickAction()` — сначала
  пробует перевести выделение через `quick-translate-selection`,
  и только если выделения нет, запускает `startOcrFlow()`. Для
  PDF-просмотрщика сообщение идёт через `runtime.sendMessage`.
- `content.js`: карточка перевода, обработчик `quick-translate-selection`,
  авто-перевод после OCR, `Esc` для карточки.
- `manifest.json` 1.2.0, описание команды Alt+O обновлено.
- Футер popup: `v1.2.0`.

Поведение `Слушать`/`Стоп`, слайдер скорости, перевод в пилюле и PDF
не изменились.

---

## 1.1.0 — поддержка PDF

Chrome's встроенный PDF-просмотрщик — это страница
`chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai/`, в которую Chrome
запрещает внедрять content scripts. Поэтому выделение в PDF не могло
показать пилюлю «Слушать». Решение — собственный просмотрщик на локальном
PDF.js, который загружает тот же `content.js`.

Добавлено:

- `pdf.html`, `pdf-viewer.css`, `pdf-viewer.js` — просмотрщик PDF:
  - рендер страниц на `<canvas>` в высоком DPI, ленивый (IntersectionObserver);
  - невидимый текстовый слой поверх canvas: текст можно выделять мышью,
    и на нём работают те же `selectionFromPage()` / пилюля / перевод, что
    и на обычных страницах;
  - панель: номер страницы, `‹` / `›`, масштаб `−` / `+`, «Вписать»,
    «📂 Файл»;
  - загрузка по `?file=`, перетаскивание PDF в окно, выбор локального файла;
  - запрос доступа к сайту через `chrome.permissions.request` (разово,
    из самого просмотрщика, чтобы попап не закрылся во время диалога);
  - понятные ошибки: нет сети, нужен вход, файл защищён паролем, включите
    «Разрешить доступ к файлам».
- `pdfjs/pdf.min.js`, `pdfjs/pdf.worker.min.js`, `pdfjs/LICENSE` —
  PDF.js 4.10.38 локально (MV3 запрещает удалённые скрипты; расширение
  отдаёт `.js` с корректным MIME-типом).
- `popup.html` / `popup.js`: карточка **PDF** на вкладке «Чтение» —
  определяет открытый PDF (включая URL из Chrome-просмотрщика через
  параметр `file=`), кнопка «📄 Открыть PDF в Читалке» и поле для ссылки.
- `manifest.json`:
  - версия `1.1.0`;
  - permission `tabs` — без него нельзя прочитать URL активной вкладки
    и распознать PDF;
  - `optional_host_permissions` `http://*/*`, `https://*/*` — доступ
    к конкретному сайту запрашивается только при открытии его PDF;
  - `host_permissions` по-прежнему только `translate.googleapis.com`.
- `content.js` в PDF-страницу подключается обычным `<script>`: он не
  переписан, поэтому `Слушать` / `Стоп` / скорость / `Перевести` работают
  точно так же, как на сайтах. `pdf.html` имеет `lang="en"`, чтобы
  английский текст читался английским голосом, а кириллица всё равно
  определяется как `ru-RU`.
- `background.js`: Alt+O в PDF-просмотрщике тоже работает — снимок
  вкладки отправляется через `runtime.sendMessage`, потому что
  `tabs.sendMessage` не доставляет сообщения в extension-страницы.
- Футер popup: `v1.1.0`.

Ограничения:

- Работает текстовый слой PDF. Сканы без OCR-слоя выделять нечем —
  для них остаётся OCR по области экрана (Alt+O), но он снимает экран,
  а не текст внутри PDF.
- Для PDF по ссылке нужен доступ к домену (один запрос Chrome на сайт).
  Локальные файлы можно перетащить в окно просмотрщика без разрешений.

Остальные разделы ниже описывают базовую версию 1.0.0 (TTS, перевод, OCR).

---

## 1.0.0 — базовая версия

Что скопировано из `ru-read-aloud/` без изменений, что добавлено и что
пришлось поправить. Файлы двух расширений можно сравнивать напрямую:
TTS-блок `content.js` сохранён дословно, новые куски помечены в коде
комментариями `EXTENDED`, исправления — `FIXED`.

---

## 1. Скопировано дословно из `ru-read-aloud/content.js`

Следующие фрагменты перенесены символ в символ (включая комментарии,
имена переменных и порядок объявлений):

| Что | Где в `content.js` |
|---|---|
| IIFE-обёртка и защита от двойной инъекции `window.__ruReadAloud` | начало файла |
| Состояние TTS: `synth`, `voices`, `speaking`, `token`, `currentText`, `currentRate` | блок «TTS state» |
| `loadVoices()` + подписка на `voiceschanged` | блок «TTS state» |
| `norm()` | там же |
| `detectLang()` — кириллица → `ru-RU`, иначе `document.documentElement.lang` | там же |
| `QUALITY_HINTS` (8 регулярных выражений) | блок «Voice ranking» |
| `scoreVoice()` — точное совпадение языка +100, тот же язык +60, чуждый −1; neural/natural/online/google/wavenet/studio/premium/enhanced +50, cloud +20, default +5 | там же |
| `stop()` — `token++`, `synth.cancel()`, `speaking = false`, `refreshButton()` | блок «Speak / stop» |
| `speak()` — `++token`, `cancel()`, создание `SpeechSynthesisUtterance`, `u.lang`/`u.voice`/`u.rate`/`u.pitch`, stale-guard в `onend`/`onerror`, задержка 60 мс перед `synth.speak()` | там же |
| `setInterval()` с `synth.resume()` каждые 5000 мс — обход паузы Chrome через ~15 с | сразу после `speak()` |
| `placeButton()` — позиционирование над/под выделением, зажим в границы окна | блок UI |
| `hideButton()` — не прятать панель, пока идёт речь; чистить `currentText` | там же |
| `isUIEvent()` — `composedPath()` + host Shadow DOM | блок «Selection detection» |
| `selectionFromEditable()` — `<textarea>` и текстовые `<input>`, `selectionStart/End` | там же |
| `selectionFromPage()` — `window.getSelection()`, последний `getClientRects()` | там же |
| Триггеры `mouseup` / `mousedown` / `keyup` + `scroll` / `resize` | блок «Triggers» |
| CSS панели: тёмная пилюля `#1f2430`, кнопки `#2b3344`, акцент `#4a9eff`, слайдер 84 px | `buildUI()` |

`loadVoices`, `detectLang`, `scoreVoice`, `stop`, `norm`, `QUALITY_HINTS`,
`hideButton`, `isUIEvent`, `selectionFromEditable`, `selectionFromPage`
не изменены вообще. В `placeButton()` добавлена одна строка — см. FIXED ниже.

`manifest.json` старого расширения не копировался: у «Читалки» другой
набор разрешений, service worker, popup и команда Alt+O.

---

## 2. Изменения в скопированном TTS-коде (все с комментариями в коде)

### `speak(text, langOverride)` — расширена сигнатура
Добавлен необязательный второй аргумент: озвучивание перевода должно
читать английский текст английским голосом, даже если страница русская.
Вызов `speak(currentText)` (как в старом коде) работает ровно как раньше —
`langOverride` отсутствует, вызывается `detectLang(text)`.

### `speak()` — FIXED: защита от «залипшей» кнопки
`synth.speak(u)` обёрнут в `try/catch`. Если браузер отказывается принять
utterance (нет речевого движка, документ уже выгружается), раньше
`speaking` оставался `true` навсегда и кнопка показывала «Стоп», которую
нельзя было нажать повторно. Теперь состояние сбрасывается.

### `placeButton()` — FIXED: пустая кнопка при первом показе
В исходном коде `refreshButton()` вызывался только из `speak()`/`stop()`,
а `buildUI()` создавал пустые `<span class="ico">` и `<span class="lbl">`.
До первого клика панель появлялась с пустой кнопкой без «🔊 Слушать».
Теперь `placeButton()` вызывает `refreshButton()` сразу после сборки UI,
и панель с первого показа выглядит как задумано.

### `pickVoice(lang)` — сначала `preferredVoice`
Добавлена проверка голоса, выбранного в popup (`chrome.storage.sync`
ключ `preferredVoice`). Голос применяется, только если его язык совпадает
с запрошенным: иначе русский голос читал бы английский перевод
с русским акцентом. Если голос не установлен или язык не тот —
работает прежний рейтинг `scoreVoice()`.

### `refreshButton()` — синхронизирует вторую кнопку
Дополнительно обновляет `🔊 Озвучить` / `⏹ Стоп` в переводческом виде
панели. Логика основной кнопки не менялась.

### `buildUI()` — разметка расширена
Панель осталась той же пилюлей в Shadow DOM с теми же цветами и слайдером
0.5×–2×, но в неё добавлены кнопка `🌐 Перевести` и второй вид
(перевод + `🔊 Озвучить` / `📋 Копировать` / `← Назад`). Слайдер один:
при переключении вида он переносится в видимую часть, поэтому скорость
всегда доступна и не рассинхронизируется.

### `evaluateSelection()` — сброс переводческого вида
Запоминает `lastRect` (нужен для перепозиционирования панели после
смены вида) и при новом выделении возвращает панель в режим
«Слушать / Перевести», отменяя незавершённый перевод.

### `keyup` (Esc) — приоритет OCR
Если открыт оверлей OCR, Esc закрывает его и не трогает речь. В
остальном поведение прежнее.

### `mouseup` — игнорирует drag в OCR-оверлее
Протяжка рамки OCR не должна превращаться в «выделение текста» и
показывать пилюлю. Добавлена одна проверка `if (ocr) return;`.

### Новое в `content.js`
- `EXTENDED`-состояние: `preferredVoiceName`, `viewMode`, `translatedText`,
  `transLang`, `transSeq`, `lastRect`, `ocr`.
- `chrome.storage.onChanged` — живая синхронизация `rate` и
  `preferredVoice` с popup, пока страница открыта.
- `translateSelection()` — запрос перевода в background, состояния
  «Перевод…», ошибка, кнопки `Озвучить`/`Копировать`/`Назад`.
- `startOcr()` / `closeOcr()` / `runOcr()` — полноэкранный оверлей со
  снимком вкладки, выделение рамкой (пунктир `#4a9eff`), отмена по Esc,
  порог 5×5 px, отправка `{image, rect, devicePixelRatio}`.
  Если строгий CSP страницы блокирует `data:`-картинки, снимок
  автоматически рисуется на `<canvas>` (обход `img-src`).
- `insertIntoFocusedField()` — вставка OCR-текста в `<textarea>`/`<input>`
  с кареткой и событиями `input`/`change`; поддержан `contenteditable`.
- `copyText()` — Clipboard API + fallback на `execCommand('copy')`.
- `showToast()` — тост в правом нижнем углу в отдельном Shadow DOM,
  живёт 2.5 с (ошибки — 3.5–4.5 с).
- `sendMessage()` / `humanError()` — промис-обёртка и русские сообщения
  об ошибках вместо сырых `console.error`.
- Слушатель `ocr:show-overlay` от service worker.

---

## 3. Новые файлы (которых не было в `ru-read-aloud/`)

- `manifest.json` — MV3, permissions `storage`, `activeTab`, `offscreen`,
  host permission только на `translate.googleapis.com`, команда Alt+O,
  CSP с `'wasm-unsafe-eval'` для Tesseract wasm, иконка 128 px.
- `background.js` — service worker:
  - `chrome.commands.onCommand` → `captureVisibleTab` **до** показа
    оверлея, отправка снимка в основной фрейм (`frameId: 0`);
  - ленивое создание одного offscreen-документа (`WORKERS`,
    `hasDocument()`, module-level промис);
  - кроп снимка через `OffscreenCanvas` с умножением на
    `devicePixelRatio`;
  - маршрутизация в Tesseract с таймаутом 2 минуты и повторами
    подключения к offscreen;
  - `translateText()`: `translate_a/single?client=gtx&sl=auto&tl=…&dt=t`,
    парсинг `data[0].map(seg => seg[0]).join('')`, лимит 4800 символов;
  - запись `lastOcr` в `chrome.storage.local`, бейдж `!` при ошибках
    снимка/страницы.
- `offscreen.html` / `offscreen.js` — Tesseract.js v5 с локальными
  `workerPath`, `corePath`, `langPath` (`tesseract/`), `workerBlobURL:
  false`, `langs: 'rus+eng'`, очередь распознаваний и понятные русские
  ошибки.
- `popup.html` / `popup.css` / `popup.js` — окно 360×520:
  - шапка с SVG-логотипом, переключатель тёмной/светлой темы
    (`chrome.storage.sync` ключ `theme`), тёмная по умолчанию;
  - вкладки «Чтение» / «Перевод» / «OCR» с клавиатурной навигацией;
  - «Чтение»: слайдер скорости (тот же ключ `rate`, что у пилюли),
    список голосов с группами по языку и `★` у лучшего русского,
    сохранение `preferredVoice`, проверка голоса, подсказки;
  - «Перевод»: два textarea, `⇅`, чипы «Авто → EN/RU», перевод,
    озвучивание, копирование, очистка, сохранение `lastSource`,
    `lastTranslation`, `lastTarget`;
  - «OCR»: кнопка запуска того же flow, что Alt+O, редактируемый
    `lastOcr`, перевод/озвучивание/копирование, памятка про `tesseract/`;
  - футер: текущий голос · online/local, версия `v1.0.0`.
- `assets/icon128.png` — сгенерированная иконка 128×128 (Chrome не
  принимает SVG в `manifest.icons`), `assets/icon128.svg` — исходник.
- `tesseract/README.txt` — 8 URL-ов (4 обязательных + 4 файла ядра),
  имена файлов, порядок установки, диагностика.
- `README.md` — установка, голоса, горячие клавиши, разбор ошибок.

---

## 4. Намеренные отличия в поведении

1. **Панель стала двухрежимной.** По умолчанию видны `🔊 Слушать` и
   `🌐 Перевести` + слайдер. После перевода — текст, `🔊 Озвучить`,
   `📋 Копировать`, `← Назад`, слайдер. Поведение `Слушать`/`Стоп` и
   сохранение `rate` не изменились.
2. **Один слайдер вместо двух.** При переключении вида DOM-узел слайдера
   переносится, поэтому обе кнопки всегда работают с одним `currentRate`
   и одним ключом storage.
3. **preferredVoice с проверкой языка.** См. раздел 2: выбранный голос
   применяется к тексту своего языка; для другого языка включается
   рейтинг. Это защищает озвучивание перевода.
4. **Ошибки OCR/перевода — по-русски.** `humanError()` пропускает уже
   готовые русские сообщения из background/offscreen и переводит
   технические (`Failed to fetch`, `Receiving end does not exist`)
   в понятный текст.
5. **Тост об успехе OCR** различает два случая: «распознан и вставлен»
   (был сфокусирован input) и «распознан и скопирован» (иначе).

---

## 5. Что НЕ делалось

- TTS-движок не переписывался и не заменялся: используется
  `window.speechSynthesis`, как в `ru-read-aloud/`.
- Удалённые скрипты не подключаются: Tesseract лежит только локально,
  перевод идёт через `fetch` из service worker.
- `ru-read-aloud/` не изменялся.
