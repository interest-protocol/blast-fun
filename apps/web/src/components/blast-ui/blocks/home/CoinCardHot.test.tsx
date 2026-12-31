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
const publicationDigest = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";

test("a hot card shows the flame and says so, and a cold one does neither", async () => {
  const hot = await draw(<DesktopCoinCard coin={base} onQuickBuy={() => {}} quickBuy={null} />);
  assert.equal(hot.container.querySelectorAll(".gc-hot").length, 1, "the pill is drawn");
  // On desktop the pill is the hover tip's trigger, a link to the same coin named by the tip's words.
  assert.equal(hot.container.querySelector(".gc-hot")?.getAttribute("href"), base.href, "the pill links to the card's coin");
  assert.match(hot.container.querySelector(".gc-hot")?.getAttribute("aria-label") ?? "", /^Hot, trading fast/, "the pill says what hot means");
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
  assert.match(hot.container.querySelector(".lg-card > .vh")?.textContent ?? "", /, hot,/, "so the link's own words carry it");
  await hot.done();

  const cold = await draw(<PhoneCoinCard coin={{ ...phoneBase, hot: false }} onQuickBuy={() => {}} quickBuy={null} />);
  assert.equal(cold.container.querySelectorAll(".lg-hot").length, 0, "no pill when the coin is not hot");
  assert.doesNotMatch(cold.container.querySelector(".lg-card > .vh")?.textContent ?? "", /hot/, "and nothing says hot");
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
      assert.ok(labels.some((id) => document.getElementById(id)?.textContent === "Verified"));
    } finally {
      await done();
    }
  }
});

test("the phone grid keeps the coin and market summary together when more detail is available", async () => {
  const { container, done } = await draw(<PhoneCoinCard coin={{
    ...phoneBase,
    age: "2m",
    marketCap: "$9.4K",
    change: { text: "+1.8%", dir: "up" },
    postQuantum: publicationDigest,
    holders: 50,
    creator: { name: "@tidewatch", avatar: null },
    stats: {
      tx: { text: "9", value: 9, say: "9 transactions, 6 buys and 3 sells" },
      dev: { text: "Dev sold", value: 0, say: "Deployer sold", sold: true },
      fees: { text: "$8", value: 8, say: "8 dollars in fees" },
    },
    activity: {
      volume: { window: "24h", text: "$420", label: "420 dollars in volume" },
      trades: { text: "9", label: "9 trades in 24 hours" },
    },
  }} onQuickBuy={() => {}} quickBuy={null} />);

  try {
    const link = container.querySelector("a.lg-card");
    assert.ok(link);
    assert.ok(container.querySelector("a.coinPostQuantumLink"));
    assert.ok(link.textContent?.includes(phoneBase.name));
    assert.match(link.textContent ?? "", /50 holders, 2m old, market cap \$9\.4K,.*24 hours.*420 dollars/);
    assert.match(container.textContent ?? "", /\$9\.4K.*1\.8%.*50.*Vol \$420/);
    assert.doesNotMatch(container.textContent ?? "", /9 trades|9 transactions|Deployer sold|8 dollars|@tidewatch/, "the coin page has the rest");
  } finally {
    await done();
  }
});

test("the phone card Quick Buy shows the configured amount and payment currency", async () => {
  for (const currency of ["SUI", "USDC"] as const) {
    let buys = 0;
    const { container, done } = await draw(<PhoneCoinCard coin={phoneBase} onQuickBuy={() => { buys++; }}
      quickBuy={{ amount: "2.5", coin: currency, enough: true, signs: true }} />);

    try {
      const buy = container.querySelector<HTMLButtonElement>("button.m-qb");
      assert.ok(buy);
      assert.equal(buy.textContent?.trim(), "Buy 2.5");
      assert.equal(buy.querySelector("img")?.getAttribute("src"), `/blast-ui/coins/${currency.toLowerCase()}.svg`);
      assert.equal(buy.getAttribute("aria-label"), `Quick buy 2.5 ${currency} of ${phoneBase.name}`);
      assert.equal(buy.closest("a"), null);
      await act(async () => buy.click());
      assert.equal(buys, 1);
    } finally {
      await done();
    }
  }
});

test("a pending phone card purchase shows its status and ignores repeat presses", async () => {
  let buys = 0;
  const { container, done } = await draw(<PhoneCoinCard coin={phoneBase} busy onQuickBuy={() => { buys++; }}
    quickBuy={{ amount: "2.5", coin: "SUI", enough: true, signs: true }} />);
  try {
    const buy = container.querySelector<HTMLButtonElement>("button.m-qb");
    assert.ok(buy);
    assert.equal(buy.getAttribute("aria-busy"), "true");
    assert.ok(buy.querySelector(".k-spin, .spin, [data-spinner]"), buy.outerHTML);
    assert.equal(buy.getAttribute("aria-label"), `Quick buy 2.5 SUI of ${phoneBase.name}`);
    await act(async () => buy.click());
    assert.equal(buys, 0);
  } finally {
    await done();
  }
});

test("a trade's size rises beside its own coin's price on Home's rows and cards", async () => {
  const { DesktopCoinRow } = await import("./desktop/DesktopCoinRow.tsx");
  const pop = { id: 1, side: "buy", usd: "12" } as const;
  const props = { pop, onQuickBuy: () => {}, quickBuy: null };
  const view = await draw(<>
    <DesktopCoinCard coin={base} {...props} />
    <DesktopCoinRow coin={base} lane="new" {...props} />
    <PhoneCoinCard coin={phoneBase} {...props} />
    <PhoneCoinRow coin={phoneBase} lane="new" {...props} />
    <DesktopCoinCard coin={base} {...props} pop={null} />
  </>);
  try {
    const rises = [...view.container.querySelectorAll('[data-trade-rise][data-side="buy"][aria-hidden="true"]')];
    assert.deepEqual(rises.map((rise) => rise.textContent), Array(4).fill("+$12"));
    // On a row it hangs from the price itself; on a card it shares the price's line.
    assert.equal(rises.filter((rise) => rise.closest(".lr-mc")).length, 2);
    assert.equal(rises.filter((rise) => rise.parentElement?.querySelector("b")).length, 2);
    assert.equal(view.container.lastElementChild?.querySelector("[data-trade-rise]"), null);
  } finally {
    await view.done();
  }
});
