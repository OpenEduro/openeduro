# Mockups

One file per screen, exported from the design canvas "OpenEduro — mockupy aplikacji" (Polish UI copy). The file names are the screen names used in `PLAN.md`.

How to read them:
- **Markup.** The page structure is the HTML inside `<x-dc>`. `{{…}}` are template holes, `<sc-if>` marks conditional blocks and `<sc-for>` marks repeated blocks. Opened directly in a browser, the holes show as raw text, because the live rendering needs the canvas runtime.
- **Behaviour.** The `<script type="text/x-dc">` block holds a `CFG` object with the screen's rules:
  - `CFG.fields`: validation rules per field (required, minLen/maxLen, email, pattern + message, num/int/min/max, taken values, match, conditional `whenEq`/`whenTrue`);
  - `CFG.init`: initial values;
  - `CFG.list`: list data with search keys and page size.
  The functions after `CFG` hold extra rules: cross-field checks, NIP checksum, contrast check, funnel publish check.
- **Variants.** `data-props` on the script tag lists the state variants (empty / loading / error / plan limit, dialogs, payment results, and so on).
- **Layout.** `canvas.json` shows how the screens are grouped:
  - 1–9: creator panel (1b: onboarding);
  - 10–12: student area;
  - 13–14: public pages and emails.

The rules in these files are the functional spec for validation messages and states. Reimplement them with shared schemas in the modules; do not copy the mockup engine.
