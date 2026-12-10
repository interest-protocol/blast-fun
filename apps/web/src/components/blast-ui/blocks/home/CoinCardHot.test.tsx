import assert from "node:assert/strict";
import test from "node:test";

import { installTestDom } from "../../../../../test/fixtures/social/test-dom.ts";

const { document } = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { DesktopCoinCard } = await import("./desktop/DesktopCoinCard.tsx");
const { PhoneCoinCard } = await import("./phone/PhoneCoinCard.tsx");
const { PhoneCoinRow } = await import("./phone/PhoneCoinRow.tsx");
const { NEW_GRID } = await import("./desktop/example-coins.ts");
const { BOARD_NEW } = await import("./phone/example-phone-coins.ts");

/**
 * The flame on a grid card. Both grids reach `hot` through a default rather than a required field,
 * so a card that never shows it fails silently: nothing throws and no type complains, the flame
 * simply never appears. These assert the visible pill and the spoken word together, because the
 * pill is hidden from assistive tech and the link's own name is the only thing that says "hot".
 */
async function draw(node: React.ReactNode) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(node));
  return { container, done: async () => { await act(async () => root.unmount()); container.remove(); } };
}

const base = NEW_GRID.find((entry) => entry.hot)!;
const phoneBase = BOARD_NEW.find((entry) => entry.hot)!;

test("a hot card shows the flame and says so, and a cold one does neither", async () => {
  const hot = await draw(<DesktopCoinCard coin={base} onQuickBuy={() => {}} quickBuy={null} />);
  assert.equal(hot.container.querySelectorAll(".gc-hot").length, 1, "the pill is drawn");
  assert.equal(hot.container.querySelector(".gc-hot")?.getAttribute("aria-hidden"), "true", "the pill itself is not spoken twice");
  assert.match(hot.container.querySelector(".gc-a")?.getAttribute("aria-label") ?? "", /hot$/, "the link's name ends in hot, as a row's does");
  await hot.done();

  const cold = await draw(<DesktopCoinCard coin={{ ...base, hot: false }} onQuickBuy={() => {}} quickBuy={null} />);
  assert.equal(cold.container.querySelectorAll(".gc-hot").length, 0, "no pill when the coin is not hot");
  assert.doesNotMatch(cold.container.querySelector(".gc-a")?.getAttribute("aria-label") ?? "", /hot/, "and nothing says hot");
  await cold.done();
});

test("the pill never takes a theme colour: it is dark glass in both themes", async () => {
  // Regression: `--c-pink-text` flips to a dark pink in light mode, for light backgrounds. This
  // pill's background is dark in both, so a token here put dark pink on near black.
  const { readFile } = await import("node:fs/promises");
  const css = await readFile(new URL("../../kit/kit.css", import.meta.url), "utf8");
  for (const rule of ["gc-hot", "lg-hot"]) {
    const match = css.match(new RegExp(`\\.${rule}\\{[^}]*\\}`));
    assert.ok(match, `${rule} is ported from the board`);
    assert.doesNotMatch(match[0], /color:var\(/, `${rule} writes its colour literally`);
  }
});

test("a hot phone card shows the flame and speaks it beside the name", async () => {
  const hot = await draw(<PhoneCoinCard coin={phoneBase} onQuickBuy={() => {}} quickBuy={null} />);
  assert.equal(hot.container.querySelectorAll(".lg-hot").length, 1, "the pill is drawn");
  assert.ok(hot.container.querySelector(".lg-img")?.getAttribute("aria-hidden"), "it rides the picture, which is hidden whole");
  assert.match(hot.container.querySelector(".lg-nm")?.textContent ?? "", /hot/, "so a word beside the name carries it");
  await hot.done();

  const cold = await draw(<PhoneCoinCard coin={{ ...phoneBase, hot: false }} onQuickBuy={() => {}} quickBuy={null} />);
  assert.equal(cold.container.querySelectorAll(".lg-hot").length, 0, "no pill when the coin is not hot");
  assert.doesNotMatch(cold.container.querySelector(".lg-nm")?.textContent ?? "", /hot/, "and nothing says hot");
  await cold.done();
});

test("Home shows the publication link separately from the coin link", async () => {
  const postQuantum = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
  const phoneCoin = { ...phoneBase, postQuantum };
  const views = [
    <DesktopCoinCard coin={{ ...base, postQuantum }} key="desktop-card" onQuickBuy={() => {}} quickBuy={null} />,
    <PhoneCoinCard coin={phoneCoin} key="phone-card" onQuickBuy={() => {}} quickBuy={null} />,
    <PhoneCoinRow coin={phoneCoin} key="phone-row" lane="new" onQuickBuy={() => {}} quickBuy={null} />,
  ];
  for (const view of views) {
    const { container, done } = await draw(view);
    try {
      const publicationLink = container.querySelector<HTMLAnchorElement>("a.coinPostQuantumLink");
      assert.equal(publicationLink?.href, `https://suiscan.xyz/mainnet/tx/${postQuantum}`);
      assert.equal(publicationLink?.getAttribute("aria-label"), `Post-quantum publishing. View ${view.props.coin.name} publication transaction`);
      assert.equal(publicationLink?.parentElement?.closest("a, button"), null);
      assert.ok([...container.querySelectorAll("a")].some((link) => link.getAttribute("href") === view.props.coin.href));
    } finally {
      await done();
    }
  }
});

test("phone Home rows place the verification mark on the coin tile and name it on the row link", async () => {
  for (const lane of ["new", "graduated"] as const) {
    const coin = { ...phoneBase, verified: true };
    const { container, done } = await draw(<PhoneCoinRow coin={coin} lane={lane} onQuickBuy={() => {}} quickBuy={null} />);
    try {
      const row = container.querySelector(".k-row");
      const tile = row?.querySelector(".lr-r40, .lr-ring");
      assert.ok(tile?.parentElement?.querySelector(".k-vb"), "the mark shares its anchor with the coin artwork");
      const labels = row?.querySelector("a")?.getAttribute("aria-labelledby")?.split(" ") ?? [];
      assert.ok(labels.some((id) => document.getElementById(id)?.textContent === "Team verified by Blast"));
    } finally {
      await done();
    }
  }
});
