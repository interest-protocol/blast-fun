import assert from "node:assert/strict";
import test from "node:test";

import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { listedType } from "../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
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

test("a coin whose name on chain is another one shows its ticker beside the package address", () => {
  const type = listedType("SOLO");
  assert.equal(tag(type).textContent, `Address SOLO · ${type.slice(0, 6)}…${type.split("::")[0]!.slice(-4)}`);
  assert.equal(tag("0x9::suipump::SUIPUMP").textContent, "Address 0x9::SUIPUMP");
});
