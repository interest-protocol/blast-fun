import assert from "node:assert/strict";
import test from "node:test";

import { blastSheets, higher, keys, specificity, split } from "../../../test/fixtures/css-cascade.ts";

/**
 * OA-31 (the gate's version 5): every control answers on the way down, and a
 * reader who asked for less motion gets a dip instead of a scale — "under
 * reduced motion a press is `transform: none; opacity: .7`" (Blast mode's own
 * controls keep the gate's `.75`). The computed values need a browser; this
 * pins the source of every Blast UI stylesheet, so a new scaled press without
 * its fallback fails here rather than in a reader's hand.
 *
 * `kit/kit.css` is included, and holds every Home V2 control. It used to be skipped as "the board's
 * own presses", which left this guard covering none of them: all 56 of its scaled presses cancelled
 * the scale under reduced motion and dipped nothing, so a reader who asked for less motion pressed
 * a control that answered with nothing at all. Being generated is a reason to read it here, not to
 * skip it — a regression arrives through `port-kit.py`, where nothing else looks at presses. Fix one
 * in `docs/design-system/boards/`, never in `kit.css`, and re-run the porter.
 */
const REDUCED = /prefers-reduced-motion:\s*reduce/;
const sheets = blastSheets();

test("OA-31: every scaled press has a reduced-motion fallback that dips instead, and wins the cascade", () => {
  const missing: string[] = [];
  for (const sheet of sheets) {
    // Each fallback selector with its key, weight and place: it must outweigh the press, or match it and come later.
    const fallbacks = sheet.rules.flatMap((rule, index) =>
      REDUCED.test(rule.media) && /transform:\s*none/.test(rule.body) && /opacity:\s*\.7/.test(rule.body)
        ? split(rule.selector).flatMap((part) => keys(part).map((key) => ({ key, weight: specificity(part), index })))
        : [],
    );
    sheet.rules.forEach((rule, index) => {
      if (REDUCED.test(rule.media) || !/:active/.test(rule.selector) || !/transform:\s*scale\(|(?:^|;)\s*scale:\s*/.test(rule.body)) return;
      for (const part of split(rule.selector)) {
        const weight = specificity(part);
        for (const key of keys(part)) {
          if (!key.includes(":active")) continue;
          const wins = fallbacks.some((fallback) => fallback.key === key && (higher(fallback.weight, weight) > 0 || (higher(fallback.weight, weight) === 0 && fallback.index > index)));
          if (!wins) missing.push(`${sheet.name}: ${key}`);
        }
      }
    });
  }
  assert.deepEqual(missing, []);
});

test("the specificity reader agrees with the cascade on the cases this file relies on", () => {
  assert.deepEqual(specificity(".card:active:not(:has(button:active, a:active, .extra:active)) .face"), [0, 5, 0]);
  assert.deepEqual(specificity(":global([data-blast-ui]) :is(.backbar a, .sort):active"), [0, 3, 1]);
  assert.deepEqual(specificity(".tabbar a:active svg"), [0, 2, 2]);
  assert.deepEqual(specificity("button.total:active"), [0, 2, 1]);
  assert.deepEqual(specificity(".switch:active::after"), [0, 2, 1]);
});

/**
 * The shared control's blanket stop: under reduced motion no Button moves, whatever another module's
 * selector says (a dock chip's own scale on a shared Button), including keyboard (`:focus-visible`)
 * presses, which the dipping press in the next rule deliberately leaves alone and so must not dip.
 */
const BLANKET_STOP = "blast-ui/Controls.module.css: .button:active";

test("OA-31: a reduced-motion press never only cancels the scale (it dips: .7, or Blast mode's .75)", () => {
  const silent = sheets.flatMap((sheet) =>
    sheet.rules
      .filter((rule) => REDUCED.test(rule.media) && /:active/.test(rule.selector) && /transform:\s*none/.test(rule.body) && !/opacity:\s*\.75?;?/.test(rule.body))
      .map((rule) => `${sheet.name}: ${rule.selector}`),
  );
  assert.deepEqual(silent.filter((rule) => rule !== BLANKET_STOP), []);
  assert.ok(silent.includes(BLANKET_STOP), "the blanket stop is still there, so its exemption is still needed");
});

test("OA-31: the controls the press audit found still answer, by the gate's house rule", () => {
  const read = (name: string) => sheets.find((sheet) => sheet.name === name)!.rules;
  const press = (name: string, selector: string) => {
    const found = read(name).filter((rule) => !REDUCED.test(rule.media) && split(rule.selector).flatMap(keys).includes(selector));
    assert.ok(found.length > 0, `${name}: no press for ${selector}`);
    return found.map((rule) => rule.body).join(";");
  };
  // Pills, chips, icon buttons and shared buttons scale .97; a glyph alone (the rail's and tab bar's icons) .94, the same visible step.
  assert.match(press("social/post/RocketButton.module.css", ".rocket:active"), /scale\(\.97\)/);
  assert.match(press("social/post/PostCard.module.css", ".tchip:active"), /scale\(\.97\)/);
  assert.match(press("blast-ui/Controls.module.css", ".button:active"), /scale\(\.97\)/);
  assert.match(press("blast-ui/blast-ui.css", "[data-blast-ui] .icon-btn:active"), /scale\(\.97\)/);
  assert.match(press("blast-ui/AppShell.module.css", ".tabbar a:active svg"), /scale\(\.94\)/);
  assert.match(press("blast-ui/AppShell.module.css", ".navItem:active svg"), /scale\(\.94\)/);
  // The press snaps in and the release eases back on the base transition.
  assert.match(press("blast-ui/Controls.module.css", ".button:active"), /transition-duration:0s/);
  assert.match(press("blast-ui/blast-ui.css", "[data-blast-ui] .btn:active"), /transition-duration: 0s/);
  assert.match(press("presale-pages/presales.module.css", ":global([data-blast-ui]) a.srow2:active"), /scale\(\.99\)/);
  // Flush rows take --hair; a row that is already grey a step deeper.
  assert.match(press("blast-ui/AppShell.module.css", "a.mitem:active"), /background: var\(--hair\)/);
  assert.match(press("blast-ui/AppShell.module.css", '[role="menuitemradio"].mitem:active'), /background: var\(--hair\)/);
  assert.match(press("social/search/Search.module.css", ".item.kb:active"), /background: var\(--hair-2\)/);
  // Segmented controls dip.
  assert.match(press("blast-ui/blast-ui.css", "[data-blast-ui] .seg button:active"), /opacity: \.6/);
});

test("OA-31: only real controls press — rows reused on a div (a pending sale) and the disabled Create row stay still", () => {
  const selectors = sheets.flatMap((sheet) => sheet.rules.filter((rule) => /:active/.test(rule.selector)).map((rule) => `${sheet.name}: ${rule.selector}`));
  for (const bare of [/Profile\.module\.css: \.lrow:active/, /presales\.module\.css: .*\(\.lrow\b/]) {
    assert.ok(!selectors.some((selector) => bare.test(selector)), `unscoped row press ${bare}`);
  }
  const mitem = sheets.find((sheet) => sheet.name === "blast-ui/AppShell.module.css")!.rules
    .flatMap((rule) => split(rule.selector))
    .filter((selector) => selector.includes(".mitem") && selector.includes(":active"));
  assert.ok(mitem.length > 0);
  for (const selector of mitem) {
    assert.ok(selector.includes(':not([aria-disabled="true"], :disabled)'), selector);
    assert.ok(keys(selector).every((key) => /^(?:a|button|\[role="menuitem(?:radio)?"\])\.mitem\b/.test(key)), selector);
  }
});

test("#614: Blast mode modules leave a shared Button's press to the shared control", () => {
  // These classes sit on Button, IconButton or DisclosureButton; Controls.module.css owns their press (.97, a .7 dip under reduced motion).
  const shared = { "social/blast-mode/workspace/PanelDock.module.css": [".chip:active", ".layoutTrigger:active"], "social/blast-mode/workspace/TrackedPanels.module.css": [".iconButton:active", ".savedTrigger:active"], "social/blast-mode/workspace/panels/PanelChrome.module.css": [".tab:active"] } as const;
  for (const [name, selectors] of Object.entries(shared)) {
    const rules = sheets.find((sheet) => sheet.name === name)!.rules;
    for (const selector of selectors) {
      assert.deepEqual(rules.filter((rule) => split(rule.selector).flatMap(keys).includes(selector) && /transform|opacity/.test(rule.body)).map((rule) => rule.selector), [], `${name}: ${selector}`);
    }
  }
});
