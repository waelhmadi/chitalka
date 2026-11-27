EXTENSION ICON
==============

This folder already contains a ready icon:

  assets/icon128.png   128×128, referenced by manifest.json
  assets/icon128.svg   source (same artwork as the popup header)

Chrome does not accept SVG in the manifest "icons" field, so manifest.json
points to the PNG. Nothing else is required — the extension loads with this
icon.

Replace the icon
----------------

1. Open assets/icon128.svg in Illustrator / Inkscape / Figma, or convert it to
   a 128×128 PNG with any converter.
2. Save the result as assets/icon128.png (overwrite the old file).
3. Click Reload (↻) on the extension card at chrome://extensions.

Remove the icon entirely
------------------------

Delete the "icons" and "action.default_icon" blocks from manifest.json, then
delete assets/icon128.png and assets/icon128.svg. Chrome shows a default icon
with the first letter of the name. Do not keep the "icons" block without the
PNG: the extension will fail to load with “Could not load icon
'assets/icon128.png'”.

Size check
----------

The generated PNG is 128×128 pixels, 32-bit RGBA. Chrome scales it for the
toolbar (16 px), the extensions page (48 px), and the store (128 px).
