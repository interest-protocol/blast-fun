import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { useKitPopoverTrigger } from "#web/components/blast-ui/kit/KitPopover.tsx";
import { PRESET_DEFAULT_PREFS } from "#web/components/blast-ui/preset-prefs.ts";
import { PresetPrefsProvider } from "#web/components/blast-ui/use-preset-prefs.tsx";

import { HomeDock } from "./HomeDock.tsx";

/** On 2026-12-25 a Buy preset of 999999999.999999 SUI stuck out of the dock of a 761 px window. */
test("beside a long amount the words 'Buy preset' leave the dock's button, and the amount stays whole", () => {
  function Dock() {
    return <HomeDock guest={false} presetTrigger={useKitPopoverTrigger()} ready />;
  }
  const { document } = new JSDOM(renderToStaticMarkup(
    <PresetPrefsProvider initial={{ ...PRESET_DEFAULT_PREFS, amount: "999999999.999999" }}><Dock /></PresetPrefsProvider>,
  )).window;
  // The class names stand for the sheet's own, so its real rules apply.
  const style = document.head.appendChild(document.createElement("style"));
  style.textContent = readFileSync(new URL("../blast-ui/HomeDock.module.css", import.meta.url), "utf8").replace(/^.*:global.*$/m, "");
  const button = document.querySelector("[data-guide-preset]")!;
  const [words, amount] = [button.querySelector(".quickLabel")!, button.querySelector("b")!];
  const styled = (element: Element, property: string) => document.defaultView!.getComputedStyle(element).getPropertyValue(property);

  assert.equal(button.textContent, "Buy preset 999999999.999999 SUI", "its name keeps every word");
  assert.equal(styled(button, "flex-shrink"), "9999", "the button gives way, not the balances beside it");
  assert.deepEqual([styled(words, "min-width"), styled(words, "overflow")], ["0px", "hidden"]);
  assert.deepEqual([styled(amount, "flex-shrink"), styled(amount, "white-space")], ["0", "nowrap"]);
});

test("a long preset is marked, so the parts beside it can give it their room", () => {
  function Dock() {
    return <HomeDock guest={false} presetTrigger={useKitPopoverTrigger()} ready />;
  }
  const marked = (amount: string) => new JSDOM(renderToStaticMarkup(<PresetPrefsProvider initial={{ ...PRESET_DEFAULT_PREFS, amount }}><Dock /></PresetPrefsProvider>))
    .window.document.querySelector("[data-guide-preset]")!.getAttribute("data-long");
  assert.deepEqual(["1234.567", "100.123456", "123456789.123456"].map(marked), [null, "long", "very"]);
});

test("the dock leads with the SUI price, and a guest, who has nothing to put in it, gets none", () => {
  function Dock({ guest }: Readonly<{ guest: boolean }>) {
    const presetTrigger = useKitPopoverTrigger();
    return <HomeDock guest={guest} {...(guest ? {} : { presetTrigger, ready: true, suiPrice: 3.2 })} />;
  }
  const render = (guest: boolean) => new JSDOM(renderToStaticMarkup(<PresetPrefsProvider initial={PRESET_DEFAULT_PREFS}><Dock guest={guest} /></PresetPrefsProvider>)).window.document;
  assert.match(render(false).querySelector("[data-shell-dock]")!.firstElementChild!.textContent!, /\$3\.2000/);
  assert.equal(render(true).body.innerHTML, "");
});
