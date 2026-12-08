import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { renderToString } from "react-dom/server";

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
