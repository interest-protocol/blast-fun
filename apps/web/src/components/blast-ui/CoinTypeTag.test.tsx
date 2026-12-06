import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { CoinTypeTag } from "./CoinTypeTag.tsx";

const PKG = `0x1a2b${"0".repeat(56)}9f0e`;
const tag = (coinType: string) => new JSDOM(renderToStaticMarkup(<CoinTypeTag coinType={coinType} />)).window.document.querySelector("button")!;

test("two coins from one package never read the same, and each copy names its full type", () => {
  const alpha = tag(`${PKG}::alpha::TOKEN`);
  const beta = tag(`${PKG}::beta::TOKEN`);
  assert.equal(alpha.textContent, "Address 0x1a2b…9f0e::alpha::TOKEN");
  assert.equal(beta.textContent, "Address 0x1a2b…9f0e::beta::TOKEN");
  assert.equal(alpha.getAttribute("aria-label"), "Address 0x1a2b…9f0e::alpha::TOKEN. Copy full coin address");
  // The usual coin, whose module is its name in lower case, stays short.
  assert.equal(tag(`${PKG}::fluff::FLUFF`).textContent, "Address 0x1a2b…9f0e::FLUFF");
});
