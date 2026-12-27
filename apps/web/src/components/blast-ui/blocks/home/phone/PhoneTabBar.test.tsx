import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { renderToString } from "react-dom/server";

import { PhoneHeader } from "./PhoneHeader.tsx";
import { PhoneTabBar } from "./PhoneTabBar.tsx";

test("the phone tab bar is not glass, so no glass rule can repaint its shared fill", () => {
  const html = renderToString(
    <PhoneTabBar current="home" homeHref="/" launchHref="/launch" onSearch={() => {}} onSwap={() => {}} profile={null} searchHref="/search" />,
  );
  const nav = new JSDOM(html).window.document.querySelector('nav[aria-label="Main"]');
  assert.ok(nav, "the bar renders as a nav");
  assert.doesNotMatch(nav.className, /glass/);
});

test("the phone header identifies a partial portfolio and its 24h change", () => {
  const html = renderToString(
    <PhoneHeader accountState="signed-in" homeHref="/" wallet={{ value: "$227", hasUnpricedAssets: true, today: { text: "−1%", dir: "down" } }} />,
  );
  const button = new JSDOM(html).window.document.querySelector('button[aria-haspopup="dialog"]')!;
  assert.equal(button.querySelector(".mp-v")?.textContent, "$227*");
  assert.equal(button.querySelector(".mp-d")?.textContent, "−1%");
  assert.ok(button.querySelector("svg"), "the chevron says it opens");
  assert.equal(button.getAttribute("aria-label"), "Portfolio $227, down 1% over 24 hours. Some assets are unpriced.");
});

test("the 24h strip is a row of its own after the bar, never between the helmet and the account", () => {
  for (const accountState of ["guest", "loading", "signed-in"] as const) {
    const wallet = accountState === "signed-in" ? { value: "$253", today: null } : null;
    const html = renderToString(<PhoneHeader accountState={accountState} homeHref="/"
      ticker={<div data-home-live-trade="">TARD</div>} wallet={wallet} />);
    const doc = new JSDOM(html).window.document;
    const bar = doc.querySelector("[data-shell-topbar]")!;
    assert.ok(bar.querySelector(`[data-header-account="${accountState}"]`));
    assert.equal(doc.querySelectorAll("[data-home-live-trade]").length, 1);
    assert.ok(bar.nextElementSibling?.querySelector("[data-home-live-trade]"));
    assert.deepEqual([...bar.querySelectorAll('[aria-label="Blast home"], [data-header-account]')].map((part) => part.getAttribute("aria-label") ?? part.getAttribute("data-header-account")), ["Blast home", accountState]);
    assert.equal(bar.textContent!.includes("TARD"), false);
  }
});

test("a page without a strip keeps no empty row for it", () => {
  const html = renderToString(<PhoneHeader accountState="guest" homeHref="/" ticker={false} wallet={null} />);
  assert.equal(new JSDOM(html).window.document.querySelector("[data-shell-topbar]")!.nextElementSibling, null);
});

test("the unavailable portfolio has a dash, a real zero does not", () => {
  for (const value of [null, "$0"]) {
    const html = renderToString(<PhoneHeader accountState="signed-in" homeHref="/" wallet={{ value, today: null }} />);
    const button = new JSDOM(html).window.document.querySelector('button[aria-haspopup="dialog"]')!;
    assert.equal(button.textContent, value ?? "—");
    assert.equal(button.getAttribute("aria-label"), value === null ? "Portfolio value unavailable. Open wallet." : "Portfolio $0.");
  }
});

test("an account failure exposes retry without opening a stale wallet or sign-in", () => {
  for (const switching of [false, true]) {
    const html = renderToString(
      <PhoneHeader accountState="loading" homeHref="/" onRetryAccount={() => {}} switchingWallet={switching} wallet={null} />,
    );
    const phone = new JSDOM(html).window.document.querySelector("[data-shell-topbar]")!;
    assert.equal(!!phone.querySelector('[aria-label="Try again: your account"]'), !switching);
    assert.equal(phone.querySelector('[data-header-sign-in], [aria-haspopup="dialog"]'), null);
  }
});

test("the second slot opens the trade page where there is one, and the swap window everywhere else", () => {
  const bar = (tradeHref: string | null) => new JSDOM(renderToString(
    <PhoneTabBar current="trade" homeHref="/" launchHref="/launch" onSearch={() => {}} onSwap={() => {}} profile={null} searchHref="/search" tradeHref={tradeHref} />,
  )).window.document.querySelector("nav")!.children[1]!;
  assert.deepEqual([bar("/portfolio").getAttribute("aria-label"), bar("/portfolio").getAttribute("href"), bar("/portfolio").getAttribute("aria-current")], ["Portfolio", "/portfolio", "page"]);
  assert.deepEqual([bar(null).getAttribute("aria-label"), bar(null).tagName, bar(null).getAttribute("aria-haspopup")], ["Swap", "BUTTON", "dialog"]);
});
