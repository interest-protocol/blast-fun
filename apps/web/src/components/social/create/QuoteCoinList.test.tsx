import assert from "node:assert/strict";
import test from "node:test";

import { createQuotes, CREATE_TEST_SUI_QUOTE_TYPE, type CreateQuote } from "@blast/core/modules/social/contracts/create.ts";

import { installTestDom, setInputValue } from "../../../../test/fixtures/social/test-dom.ts";
import { quoteGroups, quoteListSearchable, quoteNoMatch, quoteSearchMatch, quoteSubtitle } from "./quote-coins";

const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { QuoteCoinList } = await import("./QuotePicker");

/** Every coin a real launchpad admits: ten from 2026-12-11, test coins apart. */
const REAL: readonly CreateQuote[] = createQuotes().filter((quote) => quote.quote_type !== CREATE_TEST_SUI_QUOTE_TYPE);
const SHORT = REAL.slice(0, 6);
const quoteOf = (symbol: string) => REAL.find((quote) => quote.symbol === symbol)!;

test("the list grows a search field and the catalog's groups once a seventh coin is admitted", () => {
  assert.equal(quoteListSearchable(SHORT.length), false);
  assert.equal(quoteListSearchable(REAL.length), true);
  assert.deepEqual(quoteGroups(SHORT, "").map((group) => group.label), [""]);
  // SUI leads: most launches raise in it, so it is not read third.
  assert.deepEqual(quoteGroups(REAL, "").map((group) => group.label), [
    "Sui ecosystem",
    "Stablecoins",
    "Bitcoin",
    "Memes",
  ]);
  // Jose, 2026-12-11: the catalog's "Legacy" and "Community" read as one group.
  assert.deepEqual(
    quoteGroups(REAL, "").map((group) => group.quotes.map((quote) => quote.symbol)),
    [["SUI", "BROOK"], ["USDC", "BUCK"], ["vaultBTC"], ["LEAF", "CENT", "OLDIE", "SOLO"]],
  );
});

test("a search reads the ticker, the name and the coin type", () => {
  assert.ok(quoteSearchMatch(quoteOf("LEAF"), "leaf"));
  assert.ok(quoteSearchMatch(quoteOf("SOLO"), "Just One Coin"));
  assert.ok(quoteSearchMatch(quoteOf("SOLO"), "justone"), "the name on chain");
  assert.ok(quoteSearchMatch(quoteOf("vaultBTC"), "vault btc"), "by name");
  assert.ok(quoteSearchMatch(quoteOf("LEAF"), quoteOf("LEAF").quote_type.split("::")[0]!));
  assert.ok(!quoteSearchMatch(quoteOf("CENT"), "leaf"));
  // A ticker that is also a word in another coin's name narrows to both, never to nothing.
  assert.deepEqual(quoteGroups(REAL, "cent").flatMap((group) => group.quotes.map((quote) => quote.symbol)), ["CENT"]);
  assert.deepEqual(quoteGroups(REAL, "leaf").flatMap((group) => group.quotes.map((quote) => quote.symbol)), ["LEAF"]);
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
  assert.deepEqual(rows(), ["SUI", "BROOK", "USDC", "BUCK", "vaultBTC", "LEAF", "CENT", "OLDIE", "SOLO"]);
  assert.equal(host.querySelector('[role="radio"][data-q="SUI"]')?.getAttribute("aria-checked"), "true");

  const search = host.querySelector<HTMLInputElement>('input[aria-label="Search coins"]')!;
  const type = async (value: string) => act(async () => {
    setInputValue(search, value);
    search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });
  await type("leaf");
  assert.deepEqual(rows(), ["LEAF"]);
  assert.equal(host.querySelectorAll('[role="status"]').length, 0, "a match needs no message");

  await type("nothing here");
  assert.deepEqual(rows(), []);
  assert.equal(host.querySelector('[role="status"] p')?.textContent, quoteNoMatch("nothing here"));
  const clear = host.querySelector<HTMLButtonElement>('[role="status"] button')!;
  assert.equal(clear.textContent, "Clear search");
  await act(async () => clear.click());
  assert.equal(search.value, "");
  assert.equal(dom.window.document.activeElement, search);
  await act(async () => {
    host.querySelector<HTMLButtonElement>('[role="radio"][data-q="CENT"]')!.click();
  });
  assert.deepEqual(picked, ["CENT"]);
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
        reasonFor={(quoteType) => (quoteType === quoteOf("CENT").quote_type ? "No DEX supports this coin. Raise in another one." : null)}
      />,
    );
  });
  const cent = host.querySelector<HTMLButtonElement>('[role="radio"][data-q="CENT"]')!;
  assert.equal(cent.getAttribute("aria-disabled"), "true");
  // Focusable, not `disabled`: the row carries the reason, and a disabled
  // button cannot be tabbed to, so a keyboard creator could never read why
  // the coin they wanted is not on offer.
  assert.equal(cent.disabled, false);
  assert.match(cent.textContent ?? "", /No DEX supports this coin\. Raise in another one\./);
  await act(async () => cent.click());
  assert.deepEqual(picked, []);
  await act(async () => root.unmount());
  host.remove();
});

/**
 * Most rows used to read the ticker twice ("LEAF" over "Target and prices
 * in LEAF"), while the search matched a name no row showed: "just one coin"
 * found a row that only said SOLO. A grouped row carries the name instead,
 * where the name says something the ticker does not.
 */
test("a grouped row names the coin where the ticker does not", () => {
  const sub = (symbol: string) => quoteSubtitle(quoteOf(symbol), true);
  assert.equal(sub("SOLO"), "Just One Coin", "the name a search matches");
  assert.equal(sub("USDC"), "USD Coin");
  assert.equal(sub("LEAF"), null, "the name is the ticker, so the line is gone");
  assert.equal(sub("vaultBTC"), null, "a space alone is not another name");
  // The short list is untouched: six coins keep the note the gate shipped.
  assert.equal(quoteSubtitle(quoteOf("SUI"), false), quoteOf("SUI").note);
});

test("the search field hands the list its first row, and a single match commits on Enter", async () => {
  const host = dom.window.document.createElement("div");
  dom.window.document.body.append(host);
  const root = createRoot(host);
  const picked: string[] = [];
  await act(async () => {
    root.render(
      <QuoteCoinList checked={quoteOf("SUI").quote_type} label="Raise in" onPick={(quote) => picked.push(quote.symbol)} quotes={REAL} />,
    );
  });
  const search = host.querySelector<HTMLInputElement>('input[aria-label="Search coins"]')!;
  const press = async (key: string) => act(async () => {
    search.dispatchEvent(new dom.window.KeyboardEvent("keydown", { bubbles: true, key }));
  });
  const type = async (value: string) => act(async () => {
    setInputValue(search, value);
    search.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  });

  await press("ArrowDown");
  assert.equal(dom.window.document.activeElement?.getAttribute("data-q"), "SUI", "down leaves the field for the list");

  await type("oldie");
  await press("Enter");
  assert.deepEqual(picked, ["OLDIE"], "one match left, so Enter is the pick");

  // Two matches and Enter would be a guess, so it picks nothing.
  await type("coin");
  await press("Enter");
  assert.deepEqual(picked, ["OLDIE"]);
  await act(async () => root.unmount());
  host.remove();
});
