import { listedType } from "../../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../../test/fixtures/social/test-dom.ts";
import type { SearchPanelGroup, SearchPanelRow } from "./SearchPanel.tsx";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { SearchPanel } = await import("./SearchPanel.tsx");

test("Search keeps the selected link visible when preceding results arrive", async (t) => {
  const scrolled: string[] = [];
  t.mock.method(window.HTMLElement.prototype, "scrollIntoView", function (this: HTMLElement) { scrolled.push(this.id); });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const row = (key: string): SearchPanelRow => ({
    key, name: key, sub: key, label: key, href: "/" + key, face: { kind: "person", name: key },
  });
  const people = { id: "people", title: "People", rows: [row("alice")] };
  const coins = { id: "coins", title: "Coins", rows: [row("sui")] };
  const render = (groups: readonly SearchPanelGroup[], active: number) => act(() => root.render(
    <SearchPanel listId="search" topic="all" topicKeys={{ all: "1", coins: "2", people: "3", posts: "4" }}
      groups={groups} active={active} typed onTopic={() => {}} onActive={() => {}} onOpen={() => {}} />,
  ));

  await render([people], 0);
  const selected = container.querySelector('[role="option"][aria-selected="true"]');
  assert.ok(selected);
  assert.deepEqual(scrolled, ["search-o-0"]);
  await render([coins, people], 1);
  assert.ok(container.querySelector("#search-o-1") === selected);
  assert.deepEqual(scrolled, ["search-o-0", "search-o-1"]);
  await render([coins, people], 1);
  assert.equal(scrolled.length, 2);
});

test("the Hot cards are the listbox's first options, and only before a term", async (t) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const label = "Stone Cut, STONE, market cap $48.2K, +12.4% over 24 hours";
  const hot = [{
    key: "c:0xa", href: "/coin/0xa", name: "Stone Cut", symbol: "STONE", value: "$48.2K",
    spark: [1, 2, 3], sparkTrend: "up" as const, change: { text: "+12.4%", dir: "up" as const }, label,
  }];
  const row = (key: string): SearchPanelRow => ({
    key, name: key, sub: key, label: key, href: "/" + key, face: { kind: "person", name: key },
  });
  const render = (typed: boolean, groups: readonly SearchPanelGroup[], active: number) => act(() => root.render(
    <SearchPanel listId="search" topic="all" topicKeys={{ all: "1", coins: "2", people: "3", posts: "4" }}
      groups={groups} hot={hot} active={active} typed={typed} onTopic={() => {}} onActive={() => {}} onOpen={() => {}} />,
  ));

  // The card is a result, so it lives in the listbox and takes the first option id.
  await render(false, [], 0);
  const card = container.querySelector(`[aria-label="${label}"]`);
  assert.ok(card, "the card is drawn with nothing typed");
  assert.equal(card.getAttribute("role"), "option");
  assert.equal(card.id, "search-o-0");
  assert.equal(card.getAttribute("aria-selected"), "true");
  assert.ok(card.closest('[role="listbox"]'), "the card is one of the list's options");

  // A strip of cards is not "nothing matched", whatever the rows say.
  assert.equal(container.querySelector('[role="status"]'), null);

  // The rows are numbered after the cards, so the highlight never lands on two things at once.
  await render(false, [{ id: "people", title: "People", rows: [row("alice")] }], 1);
  assert.equal(container.querySelector("#search-o-1")?.getAttribute("aria-label"), "alice");
  assert.equal(container.querySelector(`[aria-label="${label}"]`)?.getAttribute("aria-selected"), "false");

  // With a term the results are the answer: the cards stand down.
  await render(true, [], 0);
  assert.equal(container.querySelector(`[aria-label="${label}"]`), null);
  const feedback = container.querySelector('[role="status"]');
  assert.match(feedback?.textContent ?? "", /No results found.*Try a ticker or a name/);
  assert.equal(feedback?.closest('[role="listbox"]'), null, "status and actions are not listbox options");
});

test("a picker's card is a button that hands over the coin, with no option role", async (t) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const { HotCoins } = await import("./HotCoins.tsx");
  const taken: string[] = [];
  const coins = [
    { key: "0xa", name: "Stone Cut", symbol: "STONE", value: "$48.2K", change: null, label: "Stone Cut", current: true },
    { key: "0xb", name: "Snowball", symbol: "SNOW", value: null, change: null, label: "Snowball" },
  ];
  await act(() => root.render(<HotCoins coins={coins} onChoose={(coin) => taken.push(coin.key)} title="Trending" />));
  const cards = [...container.querySelectorAll("button")];
  assert.deepEqual(cards.map((card) => card.getAttribute("aria-label")), ["Stone Cut", "Snowball"]);
  assert.equal(cards[0]!.getAttribute("role"), null, "a picker has no listbox to be an option of");
  assert.equal(cards[0]!.getAttribute("aria-current"), "true", "the coin already on this side is marked");
  assert.equal(cards[1]!.getAttribute("aria-current"), null);
  await act(() => cards[1]!.click());
  assert.deepEqual(taken, ["0xb"]);
});

test("a card whose ticker looks like a listed coin's says Unverified where the ticker was", async (t) => {
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const { HotCoins } = await import("./HotCoins.tsx");
  const card = { name: "Bell", symbol: "BELL", value: null, change: null, label: "Bell" };
  await act(() => root.render(<HotCoins coins={[{ ...card, key: "0xa" }, { ...card, key: "0xb", warning: "This is not the BELL listed on Blast" }]} onChoose={() => {}} />));
  // The mark says "B" in place of a picture.
  assert.deepEqual([...container.querySelectorAll("button")].map((button) => button.textContent), ["BBell$BELL", "BBellUnverified"]);
});

test("a checked team's coin shows and says its mark, and its copy has none", async (t) => {
  const row = (key: string, verified: boolean) => ({ key, verified, href: `/coin/${key}`, face: { kind: "coin" as const, symbol: "JOEY", toneKey: key }, name: "Joey", sub: "JOEY", label: "Joey, JOEY" });
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  await act(() => root.render(
    <SearchPanel listId="search" topic="coins" topicKeys={{ all: "1", coins: "2", people: "3", posts: "4" }}
      groups={[{ id: "coins", title: "Coins", rows: [row("real", true), row("copy", false)] }]} active={0} typed onTopic={() => {}} onActive={() => {}} onOpen={() => {}} />,
  ));
  const [real, copy] = container.querySelectorAll('[role="option"]');
  assert.equal(real!.getAttribute("aria-label"), "Joey, JOEY, Verified");
  assert.ok(real!.querySelector('.coinVerified[aria-label="Verified"]'));
  assert.equal(copy!.getAttribute("aria-label"), "Joey, JOEY");
  assert.equal(copy!.querySelector(".coinVerified"), null);
});

test("listed coins show their own marks and a same-ticker copy has none", async (t) => {
  const { listedCoinRow } = await import("#web/components/social/app-home/search/search-panel-model.ts");
  const { coreCoin } = await import("@blast/core/modules/social/coins/coin-catalog.ts");
  const bell = coreCoin(listedType("BELL"))!;
  const meow = coreCoin(listedType("MEOW"))!;
  const rows = [bell.coinType, "other", meow.coinType].map((coinType) => listedCoinRow({
    key: coinType, coinType, name: coinType === meow.coinType ? meow.name : "BELL", symbol: coinType === meow.coinType ? meow.symbol : "BELL", iconUrl: null, presaleId: null, price: null, changePct: null,
  }, `/coin/${encodeURIComponent(coinType)}`));
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  await act(() => root.render(
    <SearchPanel listId="search" topic="coins" topicKeys={{ all: "1", coins: "2", people: "3", posts: "4" }}
      groups={[{ id: "coins", title: "Coins", rows }]} active={0} typed onTopic={() => {}} onActive={() => {}} onOpen={() => {}} />,
  ));
  const [registered, other, quantum] = container.querySelectorAll('[role="option"]');
  assert.match(registered!.getAttribute("aria-label")!, /Verified community/);
  assert.ok(registered!.querySelector('[aria-label="Verified community"]'));
  assert.equal(other!.querySelector(".coinVerified"), null);
  assert.ok(quantum!.querySelector('[aria-label="Verified community"]'));
  assert.ok(quantum!.querySelector(".coinPostQuantum"));
  assert.match(quantum!.getAttribute("aria-label")!, /Post-quantum publishing/);
  assert.equal(quantum!.querySelector("a"), null);
  assert.equal(container.querySelector('[aria-label="Verified"]'), null);
});

test("late Hot cards reserve space without displacing the first selectable result", async t => {
  const container = document.createElement("div");
  const root = createRoot(container);
  t.after(() => act(() => root.unmount()));
  const alice: SearchPanelRow = { key: "alice", name: "Alice", sub: "@alice", label: "Alice", href: "/alice", face: { kind: "person", name: "Alice" } };
  const render = (typed: boolean) => act(() => root.render(
    <SearchPanel listId="search" topic="all" topicKeys={{ all: "1", coins: "2", people: "3", posts: "4" }}
      groups={[{ id: "people", title: "People", rows: [alice] }]} active={0} hotPending typed={typed} onTopic={() => {}} onActive={() => {}} onOpen={() => {}} />,
  ));
  await render(false);
  assert.ok(container.querySelector('[role="listbox"][aria-busy="true"] [inert].k-sk-visual'));
  assert.equal(container.querySelectorAll('[role="option"]').length, 1);
  assert.equal(container.querySelector("#search-o-0")?.getAttribute("aria-label"), "Alice");
  await render(true);
  assert.equal(container.querySelector(".k-sk-visual"), null);
  assert.equal(container.querySelector('[role="listbox"]')?.getAttribute("aria-busy"), null);
});
