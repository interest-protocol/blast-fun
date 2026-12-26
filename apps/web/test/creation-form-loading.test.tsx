import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import type { LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

installTestDom();

const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50, protocol_meme_bps: 250, protocol_quote_bps: 150,
  creation_fee: "1000000000", protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE], cetus_tiers: {}, bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

/** Both creation forms, as they wait and as they stand once a new coin is ready to fill in. */
async function loadForms(): Promise<Readonly<Record<string, readonly [ReactElement, ReactElement]>>> {
  const [{ LaunchLoadingFields }, { LaunchFixture }, { initialLaunchState }, { CreateLoading }, { CreateView }, { INITIAL_CREATE_STATE }] = await Promise.all([
    import("../src/components/social/launch/LaunchLoading.tsx"),
    import("../src/app/dev/ui/screens/launch-form.dev.tsx"),
    import("../src/components/social/launch/launch-store.ts"),
    import("../src/components/social/create/CreateLoading.tsx"),
    import("../src/components/social/create/CreateView.tsx"),
    import("../src/components/social/create/create-store.ts"),
  ]);
  const launch = initialLaunchState({ rules: RULES, publish: { available: true, reasons: [] }, post_quantum: { worker: `0x${"9".repeat(64)}`, fee_mist: "2500000000" } });
  const ignore = () => undefined;
  return {
    Launch: [<LaunchLoadingFields key="wait" />, <LaunchFixture key="ready" state={{ ...launch, phase: "ready" }} />],
    Presale: [<CreateLoading key="wait" />, <CreateView key="ready" onList={ignore} onLogo={ignore} onRetry={ignore} signIn={null} state={{ ...INITIAL_CREATE_STATE, phase: "ready" }} />],
  };
}

test("a creation form's fields and button stand still when loading ends", { timeout: 120_000 }, async (t) => {
  const { parts: forms, styles } = await withStyles(loadForms);
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage();
  // The message line ends every field, so where the lines are, the fields are.
  const places = async (form: ReactElement, css: string) => {
    await showMarkup(page, renderToStaticMarkup(form), css);
    return page.evaluate(() => {
      const top = (element: Element) => Math.round(element.getBoundingClientRect().top);
      return { lines: [...document.querySelectorAll(".cr-msg")].filter((line) => line.checkVisibility()).map(top), button: top([...document.querySelectorAll("button")].at(-1)!) };
    });
  };
  for (const css of cssOrders(styles)) for (const width of [390, 500, 1440]) {
    await page.setViewportSize({ width, height: 2_000 });
    for (const [name, [waiting, ready]] of Object.entries(forms)) {
      const loaded = await places(ready, css);
      assert.ok(loaded.lines.length > 2, `${name} draws its fields`);
      assert.deepEqual(await places(waiting, css), loaded, `${name} at ${width}px`);
    }
  }
});
