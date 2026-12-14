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

test("an account failure exposes retry without opening a stale wallet or sign-in", () => {
  for (const switching of [false, true]) {
    const html = renderToString(
      <PhoneHeader accountState="loading" homeHref="/" onRetryAccount={() => {}} switchingWallet={switching} wallet={null} />,
    );
    const phone = new JSDOM(html).window.document.querySelector("[data-shell-topbar]")!;
    assert.equal(!!phone.querySelector('[aria-label="Retry loading account"]'), !switching);
    assert.equal(phone.querySelector('[data-header-sign-in], [aria-label^="Wallet "]'), null);
  }
});
