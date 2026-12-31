import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { TradeColumns } from "./trade-columns.ts";
import { TradeHead, TradeRow, type TradeRowProps } from "./TradeRow.tsx";

const WALLET = `0x${"a".repeat(64)}`;
const trade: TradeRowProps = {
  position: "1", side: "sell", value: "$1.2K", usd: "1200", at: "$18K", did: null, coins: { atoms: "2500000", decimals: 2, symbol: "PICO" },
  paid: { atoms: "1200000000", decimals: 6, symbol: "USDC", fee: 3_000_000n }, profile: null, wallet: WALLET, timestampMs: 0, digest: null, explorer: null,
  entering: false, leaving: false, big: false,
};
const row = (part: Partial<TradeRowProps> = {}) => new JSDOM(renderToStaticMarkup(<ul><TradeRow {...trade} {...part} /></ul>)).window.document.querySelector("li")!;

test("the trader's name leads to their page: a profile, or else the wallet", () => {
  assert.equal(row({ profile: { callsign: "kido", avatarUrl: null } }).querySelector("a")?.getAttribute("href"), "/@kido");
  assert.equal(row().querySelector("a")?.getAttribute("href"), `/wallet/${WALLET}`);
  assert.equal(row({ wallet: null }).querySelector("a"), null);
});

test("a row is short to read and keeps every exact figure one hover away", () => {
  assert.equal(row().title, "Sold 25,000 PICO for 1,200 USDC (fee 3 USDC)");
  assert.match(row().textContent ?? "", /Sell\$1\.2K25K PICO\$18K market cap/);
  assert.equal(row({ gross: true }).title, "Sold 25,000 PICO for 1,200 USDC (fee 3 USDC), before wallet fees");
});

test("every mark has a word: a tag, a big trade, buy or sell", () => {
  const marked = row({ tags: ["whale", "smart-money"], big: true });
  assert.match(marked.querySelector(".face")?.getAttribute("title") ?? "", /^Whale\. .* Smart Money\. /);
  assert.match(marked.querySelector("[data-big]")?.textContent ?? "", /Big trade/);
  assert.equal(marked.querySelector(".type")?.textContent, "Sell");
  assert.equal(row().querySelector("[data-big]"), null);
});

// Fails if the reason for a tag tells what somebody held who does not show it.
test("why somebody carries a tag is said only of who shows what they hold", () => {
  const tagged = "Whale. Held 3.1% of supply after the trade", title = (part: Partial<TradeRowProps>) => row({ tags: ["whale"], tagged, ...part }).querySelector(".face")?.getAttribute("title") ?? "";
  assert.equal(title({}), tagged);
  assert.equal(title({ profile: { callsign: "kido", avatarUrl: null, sharesPortfolio: true } }), tagged);
  assert.match(title({ profile: { callsign: "kido", avatarUrl: null } }), /^Whale\. (?!Held 3)/);
});

test("a list with one known fact keeps its column on every row, and names it", () => {
  const columns = { did: true, trader: true, symbol: "PICO", worth: "MC" as const };
  const list = new JSDOM(renderToStaticMarkup(<TradeColumns value={columns}><TradeHead /><ul>
    <TradeRow {...trade} did={{ word: "Sold half", note: "holds $1.2K" }} /><TradeRow {...trade} position="2" />
  </ul></TradeColumns>)).window.document;
  assert.deepEqual([...list.querySelectorAll(".names > span")].map(name => name.textContent), ["Trader", "Type", "Value", "What they did", "PICO", "Market cap", "Age"]);
  assert.deepEqual([...list.querySelectorAll("li .did")].map(did => did.textContent), ["Sold half holds $1.2K", ""]);
});
