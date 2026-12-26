import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

/** One load for the file: a module gives its sheet up once. */
const loaded = withStyles(() => Promise.all([
  import("../src/components/blast-ui/blocks/home/desktop/DesktopHeader.module.css"),
  import("../src/components/blast-ui/Icons.tsx"),
]));

for (const reducedMotion of ["no-preference", "reduce"] as const) test(`the logo is the bolt alone in Blast mode and the helmet alone after it, in the same place (motion: ${reducedMotion})`, async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion });
  await page.route("**/*", route => route.abort());
  const { parts: [{ default: styles }, { HelmetBoltMark }], styles: sheet } = await loaded;
  const html = renderToStaticMarkup(<div className={styles.lead}><a aria-label="Blast home" href="#home"><HelmetBoltMark /></a><b>Back</b></div>);
  for (const css of cssOrders(sheet)) {
    await showMarkup(page, html, css);
    // Turned on and off with the change halfway, then left to end.
    const change = (on: boolean, ends: boolean) => page.evaluate(async ([on, ends]) => {
      const logo = document.querySelector("a")!;
      logo.toggleAttribute("data-blast-mode", on);
      const moving = logo.getAnimations({ subtree: true });
      const moves = moving.some((motion) => motion instanceof CSSTransition && motion.transitionProperty === "transform" && Number(motion.effect!.getComputedTiming().duration) > 1);
      for (const motion of moving) {
        if (ends) motion.finish();
        else motion.currentTime = 90;
      }
      const box = (element: Element) => {
        const { left, top, width, height } = element.getBoundingClientRect();
        return { left, top, width, height };
      };
      const [helmet, bolt] = ["helmet", "bolt"].map((part) => logo.querySelector(`[data-part=${part}]`)!);
      return {
        moves,
        opacity: [getComputedStyle(helmet!).opacity, getComputedStyle(bolt!).opacity],
        bolt: box(bolt!),
        still: [logo, logo.querySelector("svg")!, logo.nextElementSibling!].map(box),
      };
    }, [on, ends] as const);
    const rest = await change(false, true);
    assert.deepEqual(rest.opacity, ["1", "0"]);
    const half = await change(true, false);
    assert.equal(half.moves, reducedMotion === "no-preference");
    const back = await change(false, true);
    assert.deepEqual({ ...back, moves: false }, { ...rest, moves: false }, "off again halfway leaves no trace");
    const on = await change(true, true);
    assert.deepEqual(on.opacity, ["0", "1"]);
    assert.ok(on.bolt.height > 20 && on.bolt.height < 28, `a bolt as tall as the logo, not ${on.bolt.height}px`);
    for (const seen of [half, on]) assert.deepEqual(seen.still, rest.still, "nothing beside the logo moves");
  }
});
