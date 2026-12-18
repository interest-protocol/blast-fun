import assert from "node:assert/strict";
import { readFileSync } from "#web/test/css-design-px.ts";
import test from "node:test";
import { renderToStaticMarkup } from "react-dom/server";

import {
  ClaimsView,
  type ClaimsViewData,
} from "#web/app/(app)/(social)/claims/ClaimsView.tsx";
import { RewardsSection, type RewardsPageData } from "./RewardsPage";
import { staticRounds } from "../../../../test/fixtures/social/rewards/static-rounds.ts";
import {
  CoinGroup,
  RewardsSideCard,
  useRowContext,
  type RowContext,
} from "./RewardsParts";
import { rewardsFixture } from "../../../../test/fixtures/social/rewards/rewards-fixture.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";

/**
 * OA-45, OA-46: Rewards' markup against the oa46 gate's `rwTabHTML`,
 * `viewRewards`, `rwCoinHTML`, `rwSideHTML` and `rwHowHTML`: the Portfolio
 * tab, the page in each state, the side cards.
 */

const sample = rewardsFixture("ready");
installTestDom();
const { act, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
const { AppRouterContext } = await import("next/dist/shared/lib/app-router-context.shared-runtime");
const { createTestQueryClient, withQueryClient } = await import("#web/lib/query/test-client.ts");
const router = { bfcacheId: "test", back() {}, forward() {}, refresh() {}, hmrRefresh() {}, push() {}, replace() {}, prefetch: async () => {} };
const text = (html: string) =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

function Side({ hidden = false }: Readonly<{ hidden?: boolean }>) {
  const ctx = useRowContext(sample.nowMs, hidden);
  return (
    <RewardsSideCard coins={sample.coins} ctx={ctx} latest={sample.latest} />
  );
}

const page = (
  over: Partial<RewardsPageData> = {},
  state = sample,
  hidden = false,
) =>
  renderToStaticMarkup(
    <RewardsSection
      data={{
        mode: "ready",
        status: state.status,
        coins: state.coins,
        latest: state.latest,
        retry: () => undefined,
        ...over,
      }}
      hidden={hidden}
      nowMs={state.nowMs}
      Rounds={staticRounds(state.byCoin)}
      signIn={
        <a className="btn btn-primary" href="/sign-in">
          Sign in
        </a>
      }
    />,
  );

test("rewards and expanded payout reads use layout skeletons without visible loading copy", () => {
  const container = document.createElement("div");
  container.innerHTML = page({ status: "loading" });
  const skeleton = container.querySelector('[role="status"][aria-label="Loading rewards"]')!;
  assert.equal(skeleton.getAttribute("aria-busy"), "true");
  assert.equal(skeleton.querySelector(".fig, .coin, button, a"), null);
  assert.equal(skeleton.querySelector(".sr-only")?.textContent, "Loading rewards");
  const visible = container.cloneNode(true) as HTMLElement;
  visible.querySelectorAll('.sr-only, [aria-hidden="true"]').forEach((node) => node.remove());
  assert.doesNotMatch(visible.textContent!, /Loading|See what’s trending/);

  const coin = sample.coins[1]!;
  const rows = sample.byCoin.get(coin.sourceId)!.slice(0, 1);
  for (const loadingMore of [false, true]) {
    container.innerHTML = renderToStaticMarkup(
      <CoinGroup
        coin={coin}
        ctx={{ nowMs: sample.nowMs, hidden: false, explorer: "Suiscan", href: (digest) => `https://example.invalid/tx/${digest}` }}
        open
        onToggle={() => undefined}
        Rounds={({ children }) => children({ rows: loadingMore ? rows : [], status: loadingMore ? "ready" : "loading", more: true, loadingMore, loadMore: () => undefined, retry: () => undefined })}
      />,
    );
    const pending = container.querySelector('[aria-label="Loading payouts"]');
    if (loadingMore) {
      assert.equal(pending, null, "the next page waits in the button, so no skeleton rows push it away from the finger");
      assert.equal(container.querySelectorAll('.panel a').length, 1, "loaded payouts stay visible while more arrive");
      assert.equal(container.querySelector('.panel [aria-busy="true"] .list') !== null, true, "the list says it is busy");
      // The button keeps its words (so its size) and says what it waits for.
      const more = [...container.querySelectorAll("button")].find(b => /Show more/.test(b.textContent!))!;
      assert.match(more.textContent!, /Show more \(11 left\)/);
      assert.equal(more.getAttribute("aria-busy"), "true");
      assert.match(more.innerHTML, /Loading more payouts/);
    } else {
      assert.equal(pending!.querySelectorAll('.row').length, 5);
      assert.equal(pending!.querySelectorAll('a, button').length, 0);
      assert.doesNotMatch(container.textContent!, /Show more/, "no button before the first page");
    }
    assert.doesNotMatch(container.textContent!, /Loading payouts/);
  }
});

test("the read's next page decides Show more; a stale summary count only drops the number", () => {
  const coin = sample.coins[1]!;
  const rows = sample.byCoin.get(coin.sourceId)!;
  const ctx = { nowMs: sample.nowMs, hidden: false, explorer: "Suiscan" as const, href: (digest: string) => `https://example.invalid/tx/${digest}` };
  const render = (payouts: number, more: boolean) => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(
      <CoinGroup coin={{ ...coin, payouts }} ctx={ctx} open onToggle={() => undefined}
        Rounds={({ children }) => children({ rows, status: "ready", more, loadingMore: false, loadMore: () => undefined, retry: () => undefined })} />,
    );
    return [...container.querySelectorAll("button")].find(b => /Show more/.test(b.textContent!))?.textContent ?? null;
  };
  // The summary was read before the latest payouts: it counts no more than are drawn, yet the cursor has more.
  assert.equal(render(rows.length, true), "Show more");
  assert.equal(render(rows.length - 3, true), "Show more");
  assert.equal(render(rows.length + 4, true), "Show more (4 left)");
  assert.equal(render(rows.length + 4, false), null, "no next page, no button, whatever the count says");
});

test("reward panels retain closing content but immediately remove keyboard access", async (t) => {
  const Rounds = staticRounds(sample.byCoin);
  const ctx: RowContext = {
    nowMs: sample.nowMs, hidden: false, explorer: "Suiscan",
    href: (digest) => `https://example.invalid/tx/${digest}`,
  };
  function Probe() {
    const [open, setOpen] = useState(true);
    return <CoinGroup coin={sample.coins[0]!} ctx={ctx} onToggle={setOpen} open={open} Rounds={Rounds} />;
  }
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => { await act(async () => root.unmount()); container.remove(); });
  await act(async () => root.render(<Probe />));
  const toggle = container.querySelector<HTMLButtonElement>("[aria-expanded]")!;
  const panel = container.querySelector<HTMLDivElement>("[role=region]")!;
  assert.equal(panel.hidden, false);
  assert.equal(panel.hasAttribute("inert"), false);
  await act(async () => { toggle.focus(); toggle.click(); });
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(panel.getAttribute("aria-hidden"), "true");
  assert.equal(panel.hasAttribute("inert"), true);
  assert.match(panel.textContent!, /Round 6/, "payouts remain available to finish the exit transition");
  assert.equal(document.activeElement, toggle);
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(panel.hidden, false);
  assert.equal(panel.hasAttribute("inert"), false);
  assert.equal(panel.hasAttribute("aria-hidden"), false);
});

test("OA-45, TS-5: Claims shows the rewards that came in", async (t) => {
  const data: ClaimsViewData = {
    mode: "ready",
    holdings: { created: [], positions: [], watchlist: [], coins: [], vestings: [] },
    holdingsFailed: false,
    hidden: false,
    rewards: {
      status: "ready",
      coins: sample.coins,
      latest: sample.latest,
      retry: () => undefined,
    },
  };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () =>
    root.render(withQueryClient(createTestQueryClient(), <AppRouterContext value={router}><ClaimsView data={data} nowMs={sample.nowMs} /></AppRouterContext>)),
  );
  assert.match(text(container.innerHTML), /Holder rewards .*Received ≈ \$21\.23.*By coin/);
});

test("OA-46: the page — back to Portfolio, the two figures, By coin with one collapsed row per coin", () => {
  const html = page();
  assert.doesNotMatch(html, /See all|Latest|Back to Portfolio/);
  assert.match(text(html), /Received ≈ \$21\.23 Last payout 18 h ago Kestrel · Round 6 By coin 2 coins Kestrel 18 h ago · 6 payouts \+\$17\.80 USDC/);
  assert.doesNotMatch(html, /Round 6<\/b>/, "collapsed histories do not block asynchronous scroll restoration");
  // Two coins: both start collapsed, each a button that controls its region.
  assert.equal([...html.matchAll(/aria-expanded="false"/g)].length, 2);
  assert.equal([...html.matchAll(/hidden=""[^>]*role="region"/g)].length, 2);
  assert.match(html, /aria-controls="rwp-0x0{60}kstl" aria-expanded="false"/);
});

test("a single coin starts collapsed and opens its waiting share and payout history on request", async (t) => {
  const kstl = sample.coins[0]!;
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () => root.render(
    <RewardsSection
      data={{ mode: "ready", status: "ready", coins: [kstl], latest: sample.latest, retry: () => undefined }}
      hidden={false}
      nowMs={sample.nowMs}
      Rounds={staticRounds(sample.byCoin)}
    />,
  ));
  const toggle = container.querySelector<HTMLButtonElement>("[aria-expanded]")!;
  const panel = container.querySelector<HTMLElement>('[role="region"]')!;
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(panel.hidden, true);
  assert.doesNotMatch(panel.textContent!, /Round 6/);
  await act(async () => toggle.click());
  const html = container.innerHTML;
  assert.match(html, /aria-expanded="true"/);
  assert.doesNotMatch(html, /hidden=""[^>]*role="region"/);
  assert.match(
    text(html),
    /Waiting \+\$1\.02 USDC Queued for automatic delivery Round 6 18 h ago .*Round 2 5 d ago/,
  );
  // Five, then a press for the rest: the button counts what is left and goes once every round shows.
  assert.match(text(html), /Show more \(1 left\)/);
  assert.doesNotMatch(html, /class="scroller"/, "the list grows with the page: no scroll box of its own");
  assert.match(
    html,
    /class="part">\+\$2\.10<span class="unit">/,
  );
  assert.equal([...html.matchAll(/>Round \d+<\/b>/g)].length, 5);
  const more = [...container.querySelectorAll("button")].find(b => /Show more/.test(b.textContent!))!;
  await act(async () => more.click());
  assert.equal([...container.innerHTML.matchAll(/>Round \d+<\/b>/g)].length, 6, "every round shows");
  assert.doesNotMatch(container.textContent!, /Show more/, "nothing left, no button");
  const lumen = sample.coins[1]!;
  const lhtml = page({
    coins: [lumen],
    latest: sample.latest.filter((p) => p.sourceId === lumen.sourceId),
  });
  assert.match(
    text(lhtml),
    /Waiting \+\$0\.14 USDC Queued for automatic delivery/,
  );
  // A share the relay set aside (no gate line): its holder claims it.
  const aside = {
    ...lumen,
    waiting: { next: null, unpayable: { coin: 12, quote: 0.02 } },
  };
  assert.match(
    text(
      page({
        coins: [aside],
        latest: sample.latest.filter((p) => p.sourceId === lumen.sourceId),
      }),
    ),
    /Waiting \+12 LUMN · \+\$0\.02 USDC Couldn’t be sent automatically\. Claim it yourself\./,
  );
});

test("standalone waiting rewards appear before the first payout", () => {
  const pending = {
    ...sample,
    coins: [{ ...sample.coins[0]!, sourceId: `0x${"f".repeat(64)}`, payouts: 0, lastMs: 0,
      received: { coin: 0, quote: 0 }, usd: 0,
      waiting: { next: { coin: 0, quote: 1 }, unpayable: null } }],
    latest: [],
    byCoin: new Map(),
  };
  const detail = text(page({}, pending));
  assert.match(detail, /Awaiting first payout/);
  assert.doesNotMatch(detail, /No rewards yet/);
  assert.match(detail, /Waiting \+\$1\.00 USDC/);
  assert.doesNotMatch(detail, /See all/);
});

test("OA-45: the page's states — signed out, loading, failed, empty", () => {
  assert.match(
    text(page({ mode: "visitor" })),
    /By coin Sign in to see your rewards Sign in/,
  );
  assert.match(
    page({ status: "loading" }),
    /aria-busy="true" aria-label="Loading rewards"/,
  );
  assert.match(page({ status: "error" }), /role="alert"/);
  assert.match(
    text(page({ status: "error" })),
    /Couldn’t load your rewards Your payouts are safe in your wallet\. This page could not read them right now\. Try again\. Code: request_failed\./,
  );
  assert.match(text(page({}, rewardsFixture("empty"))), /No rewards yet/);
  assert.doesNotMatch(text(page({}, rewardsFixture("empty"))), /first payout will appear/, "the title says it");
  assert.doesNotMatch(page({ mode: "visitor" }), /≈|KSTL/);
});

test("OA-45: Portfolio's rewards side card", () => {
  // The Portfolio board: the title, the figure, what it is and how many payouts, the last payout, Open Claims.
  // Holder rewards arrive on their own, so there is no Claim rewards (REDESIGN-DATA-GAPS).
  assert.match(
    text(renderToStaticMarkup(<Side />)),
    /^Rewards \$21\.23 Received · \d+ payouts? \+\$2\.10 USDC Last payout · Kestrel · 18 h ago Queued for automatic delivery Open Claims$/,
  );
  assert.doesNotMatch(renderToStaticMarkup(<Side />), /Claim rewards|Ready to claim/);
  assert.match(
    text(renderToStaticMarkup(<Side hidden />)),
    /^Rewards •••• Received · \d+ payouts? •••• Last payout/,
  );
  const empty = rewardsFixture("empty");
  const ctxless = renderToStaticMarkup(
    <RewardsSideCard
      coins={empty.coins}
      ctx={{ nowMs: 0, hidden: false, explorer: "Suiscan", href: () => null }}
      latest={empty.latest}
    />,
  );
  assert.equal(ctxless, "");
});

test("reward rows keep the shared grid", () => {
  const css = readFileSync(
    new URL("./Rewards.module.css", import.meta.url),
    "utf8",
  );
  assert.match(
    css,
    /grid-template-columns: 40px minmax\(0, 1fr\) minmax\(84px, auto\) 18px;/,
  );
  assert.match(css, /\.panel \{ overflow: hidden; padding: 0 0 13px 54px; \}/);
});

test("an open coin's rounds never pan sideways: a round bleeds left only, into room its list makes", () => {
  const css = readFileSync(new URL("./Rewards.module.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /\.scroller|overflow-y: auto/, "the rounds list has no scroll box of its own to pan");
  const round = /\.section \.panel \.row\.c \{([^}]*)\}/.exec(css)?.[1] ?? "";
  assert.match(round, /margin-left: -8px;/);
  assert.match(round, /padding: 6px 0 6px 8px;/);
  assert.doesNotMatch(css, /\.row\.c \{[^}]*margin-(inline|right)/, "a round wider than its list scrolls sideways");
});
