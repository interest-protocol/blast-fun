import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";

import { installTestDom, testEvent } from "../../../../../test/fixtures/social/test-dom.ts";

const { document, window } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { HeldNews } = await import("./HeldNews.tsx");
const { useRankHold } = await import("./use-rank-hold.ts");

type Coin = Readonly<{ key: string; price: number }>;
const coins = (...keys: readonly string[]): readonly Coin[] => keys.map((key) => ({ key, price: 1 }));

function List({ rows, group }: Readonly<{ rows: readonly Coin[]; group: string }>) {
  const held = useRankHold(rows, (coin) => coin.key, group);
  return <>
    <HeldNews news={held.news} />
    <ol {...held.controls}>{held.rows.map(({ key, price }) => <li data-list-row={key} inert={held.inactive.has(key)} key={key}>{price}</li>)}</ol>
  </>;
}

async function open(t: Pick<TestContext, "after">, touch: boolean) {
  const matchMedia = window.matchMedia;
  window.matchMedia = ((query: string) => ({ matches: touch && query === "(hover: none)", media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof matchMedia;
  const page = document.createElement("div");
  document.body.replaceChildren(page);
  const root = createRoot(page);
  t.after(async () => {
    await act(async () => root.unmount());
    window.matchMedia = matchMedia;
  });
  const pill = () => page.querySelector("button");
  const point = (type: string, pointerType: string, key: string) => act(async () => {
    page.querySelector(`[data-list-row="${key}"]`)!.dispatchEvent(testEvent(type, { pointerType }));
  });
  return {
    draw: (rows: readonly Coin[], group = "new") => act(async () => root.render(<List group={group} rows={rows} />)),
    order: () => Array.from(page.querySelectorAll("li"), (row) => row.dataset.listRow + (row.hasAttribute("inert") ? " gone" : "")),
    prices: () => Array.from(page.querySelectorAll("li"), (row) => row.textContent),
    says: () => pill()?.textContent ?? null,
    show: () => act(async () => { pill()!.click(); }),
    finger: (key: string) => point("pointerdown", "touch", key),
    hover: (key: string) => point("pointerover", "mouse", key),
  };
}

test("touch: new coins wait behind the pill, so the coin about to be pressed keeps its place", async (t) => {
  const { draw, order, says, show } = await open(t, true);
  await draw(coins("cat", "dog"));
  assert.equal(says(), null);
  await draw(coins("fox", "cat", "dog"));
  assert.deepEqual(order(), ["cat", "dog"]);
  assert.equal(says(), "1 new coin");
  await draw(coins("owl", "ant", "fox", "cat", "dog"));
  assert.deepEqual(order(), ["cat", "dog"]);
  assert.equal(says(), "3 new coins");
  await show();
  assert.deepEqual(order(), ["owl", "ant", "fox", "cat", "dog"]);
  assert.equal(says(), null);
});

test("touch: a new order waits too, and prices keep changing in place", async (t) => {
  const { draw, order, prices, says, show } = await open(t, true);
  await draw(coins("cat", "dog", "fox"));
  await draw([{ key: "fox", price: 9 }, { key: "cat", price: 2 }, { key: "dog", price: 3 }]);
  assert.deepEqual(order(), ["cat", "dog", "fox"]);
  assert.deepEqual(prices(), ["2", "3", "9"]);
  assert.equal(says(), "New order");
  await show();
  assert.deepEqual(order(), ["fox", "cat", "dog"]);
});

test("touch: a coin that left keeps its place and does nothing", async (t) => {
  const { draw, order, says, show } = await open(t, true);
  await draw(coins("cat", "dog", "fox"));
  await draw(coins("cat", "fox"));
  assert.deepEqual(order(), ["cat", "dog gone", "fox"]);
  assert.equal(says(), "New order");
  await show();
  assert.deepEqual(order(), ["cat", "fox"]);
});

test("touch: when every coin was replaced, no other coin takes a pressed place", async (t) => {
  const { draw, order, says, show } = await open(t, true);
  await draw(coins("cat"));
  await draw(coins("dog", "fox"));
  assert.deepEqual(order(), ["cat gone"]);
  assert.equal(says(), "2 new coins");
  await show();
  assert.deepEqual(order(), ["dog", "fox"]);
});

test("a finger after the mouse finds the list as the mouse left it", async (t) => {
  const { draw, finger, hover, order, says } = await open(t, false);
  await draw(coins("cat", "dog"));
  await hover("dog");
  await draw(coins("dog", "cat", "fox"));
  assert.deepEqual(order(), ["cat", "dog", "fox"]);
  await finger("dog");
  assert.deepEqual(order(), ["cat", "dog", "fox"]);
  assert.equal(says(), "New order");
});

test("touch: more rows join at the end, where they move nothing, and another list starts in its own order", async (t) => {
  const { draw, order, says } = await open(t, true);
  await draw(coins("cat", "dog"));
  await draw(coins("cat", "dog", "fox", "owl"));
  assert.deepEqual(order(), ["cat", "dog", "fox", "owl"]);
  assert.equal(says(), null);
  await draw(coins("ant", "cat"), "graduated");
  assert.deepEqual(order(), ["ant", "cat"]);
  await draw([], "graduated");
  await draw(coins("bee", "ant"), "graduated");
  assert.deepEqual(order(), ["bee", "ant"], "an emptied list has nothing to hold");
});

test("mouse: the list stays live, until a finger touches it", async (t) => {
  const { draw, finger, order, says } = await open(t, false);
  await draw(coins("cat", "dog"));
  await draw(coins("fox", "cat", "dog"));
  assert.deepEqual(order(), ["fox", "cat", "dog"]);
  assert.equal(says(), null);
  await finger("cat");
  await draw(coins("owl", "fox", "cat", "dog"));
  assert.deepEqual(order(), ["fox", "cat", "dog"]);
  assert.equal(says(), "1 new coin");
});
