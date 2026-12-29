import assert from "node:assert/strict";
import test from "node:test";

import { renderToStaticMarkup } from "react-dom/server";

import { installTestDom } from "./fixtures/social/test-dom.ts";
import { cssOrders, openChrome, showMarkup, withStyles } from "./fixtures/styled-page.ts";

installTestDom();
const { useKitPopoverTrigger } = await import("../src/components/blast-ui/kit/KitPopover.tsx");
const { isQuickAmount } = await import("../src/components/blast-ui/blocks/home/quick-preset.ts");
const { PRESET_DEFAULT_PREFS } = await import("../src/components/blast-ui/preset-prefs.ts");
const { PresetPrefsProvider } = await import("../src/components/blast-ui/use-preset-prefs.tsx");
/** One load for the file: a module gives its sheet up once. */
const { styles, parts: [{ HomeDock }, { default: shell }] } = await withStyles(() => Promise.all([
  import("../src/components/social/HomeDock.tsx"),
  import("../src/components/blast-ui/AppShell.module.css"),
]));

function Dock({ ready }: Readonly<{ ready: boolean }>) {
  const presetTrigger = useKitPopoverTrigger();
  return <div className={shell.shell} data-app-shell="">
    {ready ? <HomeDock guest={false} balances={{ sui: "999999000000000", usdc: "999999000000" }} loading={false} onPortfolio={() => {}} presetTrigger={presetTrigger} ready suiPrice={3.2} />
      : <HomeDock guest={false} />}
  </div>;
}

/** The parts a reader sees from left to right, and whether one leaves the dock or lies on the next. */
function readDock(textSize: number) {
  document.documentElement.style.fontSize = `${textSize}%`;
  const dock = document.querySelector("[data-shell-dock]")!;
  const frame = dock.getBoundingClientRect();
  const parts = [...dock.children].filter((part) => part.getClientRects().length).map((part) => part.getBoundingClientRect());
  return {
    parts: parts.length,
    outside: parts.some(({ left, right }) => left < frame.left || right > frame.right + .5),
    covered: parts.some(({ left }, at) => at > 0 && left < parts[at - 1]!.right),
    cut: [...dock.querySelectorAll<HTMLElement>("[data-guide-preset] b, [data-balance], [aria-label='Swap'] span")].some((figure) => {
      const button = figure.closest("button")!;
      const end = button.querySelector("[data-ui-chevron]")?.getBoundingClientRect().left ?? button.getBoundingClientRect().right;
      return figure.getClientRects().length > 0 && figure.getBoundingClientRect().right > end + .5;
    }),
  };
}

/** Text size, window width, and how many of price, balances, Swap and Buy preset still have room. */
const SIZES = [[100, 761, 4], [100, 1054, 4], [100, 1440, 4], [125, 1024, 4], [125, 880, 3], [125, 835, 3], [150, 1024, 3], [200, 1440, 4], [200, 1280, 3], [200, 1024, 2], [200, 761, 2]] as const;

test("large text keeps Swap and Buy preset inside the bottom bar: the price gives way first, then the balances", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  for (const [ready, prefs] of [[true, { amount: "250" }], [false, { amount: "250" }], [true, { amount: "100.123456", pay: "usdc" }]] as const) {
    const html = renderToStaticMarkup(<PresetPrefsProvider initial={{ ...PRESET_DEFAULT_PREFS, ...prefs }}><Dock ready={ready} /></PresetPrefsProvider>);
    for (const css of cssOrders(styles)) {
      await showMarkup(page, html, css);
      for (const [textSize, width, parts] of SIZES) {
        await page.setViewportSize({ width, height: 600 });
        assert.deepEqual(await page.evaluate(readDock, textSize), { parts, outside: false, covered: false, cut: false }, `${ready ? "ready" : "loading"} at ${width} px, text ${textSize}%, ${prefs.amount}`);
      }
    }
  }
});

test("a long preset stands whole beside the other parts at every width, up to the longest a trader can save", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const faults = [];
  for (const [amount, pay] of [["999.123456", "usdc"], ["999999999.999999", "usdc"], ["999999999.999999", "sui"]] as const) {
    assert.ok(isQuickAmount(amount));
    const html = renderToStaticMarkup(<PresetPrefsProvider initial={{ ...PRESET_DEFAULT_PREFS, amount, pay }}><Dock ready /></PresetPrefsProvider>);
    await showMarkup(page, html, cssOrders(styles)[0]!);
    for (const textSize of [100, 125, 150, 200]) {
      for (let width = 761; width <= 1_481; width += 8) {
        await page.setViewportSize({ width, height: 600 });
        const { outside, covered, cut } = await page.evaluate(readDock, textSize);
        if (outside || covered || cut) faults.push(`${amount} ${pay}, ${width} px, text ${textSize}%`);
      }
    }
  }
  assert.deepEqual(faults, []);
});

test("Swap and a very long preset keep their places where the bolt gives way", async (t) => {
  const browser = await openChrome(t);
  if (!browser) return;
  const page = await browser.newPage({ reducedMotion: "reduce" });
  const html = renderToStaticMarkup(<PresetPrefsProvider initial={{ ...PRESET_DEFAULT_PREFS, amount: "9999.123456" }}><Dock ready /></PresetPrefsProvider>);
  await showMarkup(page, html, cssOrders(styles)[0]!);
  const starts: number[] = [];
  for (let width = 830; width <= 870; width += 1) {
    await page.setViewportSize({ width, height: 600 });
    starts.push(await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
      return document.querySelector("[aria-label=\"Swap\"]")!.getBoundingClientRect().left;
    }));
  }
  assert.ok(starts.every((left, at) => at === 0 || Math.abs(left - starts[at - 1]!) <= 2), starts.join(" "));
});
