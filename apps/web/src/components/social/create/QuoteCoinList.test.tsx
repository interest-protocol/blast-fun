import assert from "node:assert/strict";
import test from "node:test";

import { CREATE_QUOTES, CREATE_TEST_SUI_QUOTE_TYPE, type CreateQuote } from "@blast/core/modules/social/contracts/create.ts";

import { installTestDom, setInputValue } from "../../../../test/fixtures/social/test-dom.ts";
import { quoteGroups, quoteListSearchable, quoteNoMatch, quoteSearchMatch, quoteSubtitle } from "./quote-coins";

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
  // SUI leads: most launches raise in it, so it is not read third.
  assert.deepEqual(quoteGroups(REAL, "").map((group) => group.label), [
    "Sui ecosystem",
    "Stablecoins",
    "Bitcoin",
    "Memes",
  ]);
  // Jose, 2026-12-11: the four new coins are memes, not Blast coins, so the
  // catalog's "Legacy" and "Community" read as one group.
  assert.deepEqual(
    quoteGroups(REAL, "").map((group) => group.quotes.map((quote) => quote.symbol)),
    [["SUI", "WAL", "DEEP"], ["USDC", "USDsui"], ["hashiBTC"], ["LOFI", "BLUB", "MANIFEST", "ONE"]],
  );
});

test("a search reads the ticker, the name and the coin type", () => {
  assert.ok(quoteSearchMatch(quoteOf("LOFI"), "lofi"));
  assert.ok(quoteSearchMatch(quoteOf("ONE"), "Just One Sui"));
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
  assert.deepEqual(rows(), ["SUI", "WAL", "DEEP", "USDC", "USDsui", "hashiBTC", "LOFI", "BLUB", "MANIFEST", "ONE"]);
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
  assert.equal(host.querySelector('[role="status"] p')?.textContent, quoteNoMatch("nothing here"));
  const clear = host.querySelector<HTMLButtonElement>('[role="status"] button')!;
  assert.equal(clear.textContent, "Clear search");
  await act(async () => clear.click());
  assert.equal(search.value, "");
  assert.equal(dom.window.document.activeElement, search);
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
        reasonFor={(quoteType) => (quoteType === quoteOf("BLUB").quote_type ? "No DEX supports this coin. Raise in another one." : null)}
      />,
    );
  });
  const blub = host.querySelector<HTMLButtonElement>('[role="radio"][data-q="BLUB"]')!;
  assert.equal(blub.getAttribute("aria-disabled"), "true");
  // Focusable, not `disabled`: the row carries the reason, and a disabled
  // button cannot be tabbed to, so a keyboard creator could never read why
  // the coin they wanted is not on offer.
  assert.equal(blub.disabled, false);
  assert.match(blub.textContent ?? "", /No DEX supports this coin\. Raise in another one\./);
  await act(async () => blub.click());
  assert.deepEqual(picked, []);
  await act(async () => root.unmount());
  host.remove();
});

/**
 * Nine of ten rows used to read the ticker twice ("LOFI" over "Target and
 * prices in LOFI"), while the search matched a name no row showed: "walrus"
 * found a row that only said WAL. A grouped row carries the name instead,
 * where the name says something the ticker does not.
 */
test("a grouped row names the coin where the ticker does not", () => {
  const sub = (symbol: string) => quoteSubtitle(quoteOf(symbol), true);
  assert.equal(sub("WAL"), "Walrus", "the name a search for walrus matches");
  assert.equal(sub("ONE"), "Just One Sui");
  assert.equal(sub("USDC"), "USD Coin");
  assert.equal(sub("LOFI"), null, "the name is the ticker, so the line is gone");
  assert.equal(sub("BLUB"), null);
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

  await type("manifest");
  await press("Enter");
  assert.deepEqual(picked, ["MANIFEST"], "one match left, so Enter is the pick");

  // Two matches and Enter would be a guess, so it picks nothing.
  await type("us");
  await press("Enter");
  assert.deepEqual(picked, ["MANIFEST"]);
  await act(async () => root.unmount());
  host.remove();
});
