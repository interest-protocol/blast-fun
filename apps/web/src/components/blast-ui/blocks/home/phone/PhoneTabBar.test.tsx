import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

test("Home puts one market row after the header, clear of the account in every state", () => {
  for (const accountState of ["guest", "loading", "signed-in"] as const) {
    const wallet = accountState === "signed-in" ? { value: "$253", today: null } : null;
    const html = renderToString(<PhoneHeader accountState={accountState} homeHref="/" tickerBelow
      ticker={<div data-home-live-trade="">TARD</div>} wallet={wallet} />);
    const doc = new JSDOM(html).window.document;
    const bar = doc.querySelector("[data-shell-topbar]")!;
    assert.ok(bar.querySelector(`[data-header-account="${accountState}"]`));
    assert.equal(doc.querySelectorAll("[data-home-live-trade]").length, 1);
    assert.ok(bar.nextElementSibling?.querySelector("[data-home-live-trade]"));
  }
});

test("the portfolio button is the same on Home and on every other page", () => {
  const wallet = { value: "$237", hasUnpricedAssets: true, today: { text: "−<1%", dir: "down" } } as const;
  const [home, page] = [true, false].map((tickerBelow) => {
    const html = renderToString(<PhoneHeader accountState="signed-in" homeHref="/" tickerBelow={tickerBelow} wallet={wallet} />);
    return new JSDOM(html).window.document.querySelector('button[aria-haspopup="dialog"]')!;
  });
  assert.ok(home!.querySelector("svg"), "the chevron says it opens");
  assert.equal(page!.outerHTML, home!.outerHTML);
  // The look must not hang off Home's own header layout either.
  const css = readFileSync(new URL("./PhoneHeader.module.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\[data-tape="below"\][^{}]*\.mp/);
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
    assert.equal(!!phone.querySelector('[aria-label="Retry loading account"]'), !switching);
    assert.equal(phone.querySelector('[data-header-sign-in], [aria-haspopup="dialog"]'), null);
  }
});
