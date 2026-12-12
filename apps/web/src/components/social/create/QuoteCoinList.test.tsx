import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_QUOTES, CREATE_TEST_SUI_QUOTE_TYPE, type CreateQuote } from "@blast/core/modules/social/contracts/create.ts";

import { installTestDom, setInputValue } from "../../../../test/fixtures/social/test-dom.ts";
import { quoteGroups, quoteListSearchable, quoteNoMatch, quoteSearchMatch } from "./quote-coins";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QuoteCoinList } = await import("./QuotePicker");

/** Every coin a real launchpad admits: ten from 2026-12-11, test coins apart. */
const REAL: readonly CreateQuote[] = CREATE_QUOTES.filter((quote) => quote.quote_type !== CREATE_TEST_SUI_QUOTE_TYPE);
const SHORT = REAL.slice(0, 6);
const quoteOf = (symbol: string) => REAL.find((quote) => quote.symbol === symbol)!;

test("the list grows a search field and the catalog's groups once a seventh coin is admitted", () => {
  assert.equal(quoteListSearchable(SHORT.length), false);
  assert.equal(quoteListSearchable(REAL.length), true);
  assert.deepEqual(quoteGroups(SHORT, "").map((group) => group.label), [""]);
  assert.deepEqual(quoteGroups(REAL, "").map((group) => group.label), [
    "Stablecoins",
    "Sui ecosystem",
    "Bitcoin",
    "Memes",
  ]);
  // Jose, 2026-12-11: the four new coins are memes, not Blast coins, so the
  // catalog's "Legacy" and "Community" read as one group.
  assert.deepEqual(
    quoteGroups(REAL, "").map((group) => group.quotes.map((quote) => quote.symbol)),
    [["USDC", "USDsui"], ["SUI", "WAL", "DEEP"], ["hashiBTC"], ["LOFI", "BLUB", "MANIFEST", "ONE"]],
  );
});

test("a search reads the ticker, the name and the coin type", () => {
  assert.ok(quoteSearchMatch(quoteOf("LOFI"), "lofi"));
  assert.ok(quoteSearchMatch(quoteOf("ONE"), "justone"), "JustOneSui by name");
  assert.ok(quoteSearchMatch(quoteOf("WAL"), "walrus"), "Walrus by name");
  assert.ok(quoteSearchMatch(quoteOf("LOFI"), "0xf22da9a24ad027cccb5f2d496cbe91de953d363513db08a3a734d361c7c17503"));
  assert.ok(!quoteSearchMatch(quoteOf("BLUB"), "lofi"));
  // A ticker that is also a word in another coin's name narrows to both, never to nothing.
  assert.deepEqual(quoteGroups(REAL, "blub").flatMap((group) => group.quotes.map((quote) => quote.symbol)), ["BLUB"]);
  assert.deepEqual(quoteGroups(REAL, "lofi").flatMap((group) => group.quotes.map((quote) => quote.symbol)), ["LOFI"]);
  assert.deepEqual(quoteGroups(REAL, "zzz"), []);
});

test("typing narrows the rows, and a search that matches nothing says so", async () => {
  const host = dom.window.document.createElement("div");
  dom.window.document.body.append(host);
  const root = createRoot(host);
  const picked: string[] = [];
  await act(async () => {
    root.render(
      <QuoteCoinList checked={quoteOf("SUI").quote_type} label="Raise in" onPick={(quote) => picked.push(quote.symbol)} quotes={REAL} />,
    );
  });
  const rows = () => [...host.querySelectorAll('[role="radio"]')].map((row) => row.getAttribute("data-q"));
  assert.deepEqual(rows(), ["USDC", "USDsui", "SUI", "WAL", "DEEP", "hashiBTC", "LOFI", "BLUB", "MANIFEST", "ONE"]);
  assert.equal(host.querySelector('[role="radio"][data-q="SUI"]')?.getAttribute("aria-checked"), "true");

  const search = host.querySelector<HTMLInputElement>('input[aria-label="Search coins"]')!;
  const type = async (value: string) => act(async () => {
    setInputValue(search, value);
    search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await type("lofi");
  assert.deepEqual(rows(), ["LOFI"]);
  assert.equal(host.querySelectorAll('[role="status"]').length, 0, "a match needs no message");

  await type("nothing here");
  assert.deepEqual(rows(), []);
  assert.equal(host.querySelector('[role="status"]')?.textContent, quoteNoMatch("nothing here"));

  await type("");
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[role="radio"][data-q="BLUB"]')!.click();
  });
  assert.deepEqual(picked, ["BLUB"]);
  await act(async () => root.unmount());
  host.remove();
});

test("a coin the venues cannot support says why and answers no press", async () => {
  const host = dom.window.document.createElement("div");
  dom.window.document.body.append(host);
  const root = createRoot(host);
  const picked: string[] = [];
  await act(async () => {
    root.render(
      <QuoteCoinList
        checked={quoteOf("SUI").quote_type}
        label="Raise in"
        onPick={(quote) => picked.push(quote.symbol)}
        quotes={REAL}
        reasonFor={(quoteType) => (quoteType === quoteOf("BLUB").quote_type ? "No pool venue carries this coin. Raise in another one." : null)}
      />,
    );
  });
  const blub = host.querySelector<HTMLButtonElement>('[role="radio"][data-q="BLUB"]')!;
  assert.equal(blub.getAttribute("aria-disabled"), "true");
  assert.match(blub.textContent ?? "", /No pool venue carries this coin\. Raise in another one\./);
  await act(async () => blub.click());
  assert.deepEqual(picked, []);
  await act(async () => root.unmount());
  host.remove();
});
