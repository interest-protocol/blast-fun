import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { renderToString } from "react-dom/server";

import { PhoneHeader } from "./PhoneHeader.tsx";
import { PhoneTabBar } from "./PhoneTabBar.tsx";

test("the phone Home tab bar is thick glass with the thin blur over the scrolling list", () => {
  const html = renderToString(
    <PhoneTabBar current="home" homeHref="/" launchHref="/launch" onSearch={() => {}} onSwap={() => {}} profile={null} searchHref="/search" />,
  );
  const nav = new JSDOM(html).window.document.querySelector('nav[aria-label="Main"]');
  assert.ok(nav, "the bar renders as a nav");
  assert.ok(nav.classList.contains("k-glass-thick"), "thick glass");
  assert.ok(nav.classList.contains("glass-bar"), "the thin 1.5rem blur");
});

test("the phone header identifies a partial portfolio and its 24h change", () => {
  const html = renderToString(
    <PhoneHeader accountState="signed-in" homeHref="/" wallet={{ value: "$227", hasUnpricedAssets: true, today: { text: "−1%", dir: "down" } }} />,
  );
  const button = new JSDOM(html).window.document.querySelector('button[aria-haspopup="dialog"]')!;
  assert.equal(button.querySelector(".mp-v")?.textContent, "$227*");
  assert.equal(button.querySelector(".mp-d")?.textContent, "−1%");
  assert.equal(button.getAttribute("aria-label"), "Portfolio $227, down 1% over 24 hours. Some assets are unpriced.");
});

test("the unavailable portfolio has an asterisk, a real zero does not", () => {
  for (const value of [null, "$0.00"]) {
    const html = renderToString(<PhoneHeader accountState="signed-in" homeHref="/" wallet={{ value, today: null }} />);
    const button = new JSDOM(html).window.document.querySelector('button[aria-haspopup="dialog"]')!;
    assert.equal(button.textContent, value ?? "$0.00*");
    assert.equal(button.getAttribute("aria-label"), value === null ? "Portfolio value unavailable. $0.00* is a placeholder. Open wallet." : "Portfolio $0.00.");
  }
});

test("an account failure exposes retry without opening a stale wallet or sign-in", () => {
  for (const switching of [false, true]) {
    const html = renderToString(
      <PhoneHeader accountState="loading" homeHref="/" onRetryAccount={() => {}} switchingWallet={switching} wallet={null} />,
    );
    const phone = new JSDOM(html).window.document.querySelector("[data-shell-topbar]")!;
    assert.equal(!!phone.querySelector('[aria-label="Retry loading account"]'), !switching);
    assert.equal(phone.querySelector('[data-header-sign-in], [aria-haspopup="dialog"]'), null);
  }
});
