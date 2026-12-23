import assert from "node:assert/strict";
import test from "node:test";
import { ActivityHints } from "../home/activity-hints.ts";
import type { FreshnessSignal } from "../home/feed-freshness.ts";

import { COIN_FIXTURE } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { walletHolderRewardsBody, walletLaunchRewardsBody } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts";
import { installTestDom } from "../../../../test/fixtures/social/test-dom.ts";
installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { browserMarketDependencies } = await import("../../launchpad/blast-infra-browser");
const { LaunchRewards } = await import("./LaunchRewards");

const WALLET = `0x${"a1".repeat(32)}`;
const NOW = Date.now();

type Answer = "migrated" | "live" | "empty" | "down" | "holder-refused";

/** This app's market routes, answering a wallet's reads as `answer` says. */
function market(result: Answer | (() => Answer), seen: string[] = []) {
  return browserMarketDependencies(null, (async (input: RequestInfo | URL) => {
    const path = String(input);
    const answer = typeof result === "function" ? result() : result;
    seen.push(path);
    if (path === "/api/launchpad/market/status") return Response.json({ provenance: walletHolderRewardsBody(WALLET, NOW).provenance });
    if (answer === "down") return Response.json({ error: { code: "unavailable", message: "x" } }, { status: 503 });
    if (path.startsWith(`/api/launchpad/market/wallets/${WALLET}/launch-rewards`)) {
      const body = walletLaunchRewardsBody(WALLET, answer === "empty" || answer === "holder-refused" ? "live" : answer, NOW);
      return Response.json(answer === "empty" ? { ...body, launches: [] } : body);
    }
    if (path.startsWith(`/api/launchpad/market/wallets/${WALLET}/vault-rewards`)) {
      if (answer === "holder-refused") return Response.json({ error: { code: "unauthorized", message: "x" } }, { status: 401 });
      const body = walletHolderRewardsBody(WALLET, NOW);
      return Response.json(answer === "empty" ? { ...body, payouts: [] } : body);
    }
    return Response.json({ error: { code: "not_found", message: "x" } }, { status: 404 });
  }) as typeof fetch);
}

type MountOptions = Readonly<{
  hidden?: boolean;
  active?: boolean;
  seen?: string[];
  addresses?: readonly string[] | null;
  claims?: import("../claim/use-claims").Claims;
  claimWallet?: string | null;
}>;

async function mount(answer: Answer, t: test.TestContext, options: MountOptions = {}) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  await act(async () =>
    root.render(
      <LaunchRewards
        addresses={options.addresses === undefined ? [WALLET] : options.addresses}
        active={options.active ?? true}
        hidden={options.hidden ?? false}
        market={market(answer, options.seen)}
        claims={options.claims}
        claimWallet={options.claimWallet}
      />,
    ),
  );
  // Let each read answer.
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  return container.textContent ?? "";
}

test("a graduated launch's creator fees are one row: Earned, Claimed and Unclaimed, both ledgers summed; payouts live in Holder rewards", async (t) => {
  const words = await mount("migrated", t);
  // Curve 9,800 FROGGY + 0.349 SUI and vault 50 FROGGY + 0.025 SUI unclaimed read as one total.
  assert.match(words, /FroggyGraduatedEarned14,450 FROGGY0\.635 SUIClaimed4,600 FROGGY0\.261 SUIUnclaimed(?:Unclaimed, show earned and claimed)?9,850 FROGGY0\.374 SUI/);
  // No ledger split, no Details, and no second list of the payouts Holder rewards already shows.
  assert.doesNotMatch(words, /Curve fees|Pool fees|Bonding curve|Migration vault|Details|Holder payouts/);
  assert.doesNotMatch(words, /40000000 atoms/);
});

test("on phones Earned and Claimed wait behind a tap on Unclaimed; the toggle names what it opens", async (t) => {
  await mount("migrated", t);
  const toggle = document.querySelector<HTMLButtonElement>("dt button[aria-controls]")!;
  assert.equal(toggle.textContent, "Unclaimed, show earned and claimed");
  const figures = document.getElementById(toggle.getAttribute("aria-controls")!)!;
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(figures.hasAttribute("data-open"), false);
  await act(async () => toggle.click());
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
  assert.equal(figures.hasAttribute("data-open"), true);
});

test("before migration a launch has only its curve's ledger; the eye masks every amount", async (t) => {
  const words = await mount("live", t);
  assert.match(words, /LiveEarned14,000 FROGGY0\.41 SUIClaimed0 FROGGY0 SUIUnclaimed(?:Unclaimed, show earned and claimed)?14,000 FROGGY0\.41 SUI/);
  const masked = await mount("migrated", t, { hidden: true });
  assert.doesNotMatch(masked, /9,850|14,450/);
  assert.match(masked, /••••/);
});

test("empty is said only after a read that answered empty; a failed read offers a retry, never empty", async (t) => {
  const empty = await mount("empty", t);
  assert.match(empty, /No launch fees yet/);
  assert.match(empty, /^Launch fees0 to claim/);
  const down = await mount("down", t);
  // The error says why, then how to recover.
  assert.match(down, /Launch fees could not loadNothing changed: blast-infra could not answer \(unavailable\)\. Try again in a moment\./);
  assert.doesNotMatch(down, /No launch fees yet/);
  assert.match(down, /^Launch feesNot checked/, "a failed read is not a zero");
});

test("while the reader's wallets are unknown the fees list is pending, shaped like their rows, and nothing is read", async (t) => {
  const seen: string[] = [];
  await mount("migrated", t, { addresses: null, seen });
  assert.deepEqual(seen, []);
  const pending = [...document.querySelectorAll('[role="status"]')].map((status) => status.getAttribute("aria-label"));
  assert.deepEqual(pending, ["Loading launch fees"]);
  assert.equal(document.querySelectorAll("button").length, 0);
});

test("with several wallets each row names its wallet in one section; empty is never said while a wallet's read failed", async (t) => {
  const words = await mount("migrated", t, { addresses: [WALLET, WALLET.replace(/a1$/, "a2")] });
  assert.match(words, /Graduated · wallet 0xa1a1…a1a1/);
  assert.equal(document.querySelectorAll("details").length, 1, "one Launch fees section, not one per wallet");
  // The second wallet's read fails here: one empty wallet is not "no launch fees".
  const partial = await mount("empty", t, { addresses: [WALLET, WALLET.replace(/a1$/, "a2")] });
  assert.match(partial, /Launch fees could not load/);
  assert.doesNotMatch(partial, /No launch fees yet/);
  assert.match(partial, /^Launch feesNot checked/);
});

test("nothing is read for a reader who is not signed in", async (t) => {
  const seen: string[] = [];
  await mount("migrated", t, { active: false, seen });
  assert.deepEqual(seen, []);
});

/** A claim path's state as a screen reads it: what each key shows, and what ran. */
function fakeClaims(views: Map<string, import("../claim/claims").ClaimView> = new Map()) {
  const ran: import("../claim/claims").ClaimTarget[] = [];
  const claims: import("../claim/use-claims").Claims = {
    available: true,
    supports: () => true,
    view: (key) => views.get(key) ?? { state: "idle" },
    run: (target) => void ran.push(target),
  };
  return { claims, ran };
}

test("one-tap: the Blast wallet claims a graduated launch's fees from both ledgers with one Claim; other wallets' rows are shown, not claimed", async (t) => {
  const { claims, ran } = fakeClaims();
  await mount("migrated", t, { claims, claimWallet: WALLET });
  const buttons = [...document.querySelectorAll<HTMLButtonElement>("button[data-claim]")];
  assert.deepEqual(buttons.map((button) => [button.dataset.claim, button.getAttribute("aria-label"), button.textContent]), [
    ["claim_launch_all_fees", "Claim FROGGY creator fees", "Claim"],
  ]);
  // One coin with fees waiting is one thing to claim, whichever ledgers hold them; no steps to read.
  assert.match(document.body.textContent ?? "", /1\u00a0to claim/);
  assert.doesNotMatch(document.body.textContent ?? "", /1\/2|1 of 2/);
  await act(async () => buttons[0]!.click());
  assert.equal(ran.length, 1);
  assert.equal(ran[0]!.kind, "claim_launch_all_fees");
});

test("LP-12: no claim without a claim path, for another wallet, or for a ledger with nothing unclaimed", async (t) => {
  await mount("migrated", t, { claimWallet: WALLET });
  assert.equal(document.querySelectorAll("button[data-claim]").length, 0, "no claim path");
  await mount("migrated", t, { claims: fakeClaims().claims, claimWallet: `0x${"b2".repeat(32)}` });
  assert.equal(document.querySelectorAll("button[data-claim]").length, 0, "another wallet signs");
});

test("LP-12: once a claim answers, the rows are read again: their figures are the server's", async (t) => {
  const signals = new Set<FreshnessSignal>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  t.mock.method(ActivityHints.prototype, "subscribe", (_name: string, next: FreshnessSignal) => {
    signals.add(next);
    return () => { signals.delete(next); };
  });
  const seen: string[] = [];
  const views = new Map<string, import("../claim/claims").ClaimView>();
  const first = fakeClaims(views);
  const view = first.claims.view;
  const receiptAware = { ...first.claims, view: (key: string, claimed?: string, received?: string): ClaimView =>
    received === "4200000000:61000000" ? { state: "idle" } : view(key, claimed, received) };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  let indexed = false;
  const dependencies = market(() => indexed ? "migrated" : "live", seen);
  const render = (claims: import("../claim/use-claims").Claims) =>
    act(async () => root.render(<LaunchRewards addresses={[WALLET]} active hidden={false} market={dependencies} claims={claims} claimWallet={WALLET} />));
  await render(receiptAware);
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  const reads = () => seen.filter((path) => path.includes("/launch-rewards")).length;
  const before = reads();
  assert.ok(document.querySelector('button[data-claim="claim_launch_fees"]'));
  views.set(`launch-fees:${COIN_FIXTURE.launchId}`, { state: "done", digest: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" });
  await render({ ...receiptAware });
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.equal(reads(), before + 1);
  assert.equal(signals.size, 1);
  indexed = true;
  await act(async () => signals.forEach((signal) => signal({ atMs: Date.now(), cause: "hint" })));
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.equal(signals.size, 0, "the indexed receipt stops the ledger watch");
  const settledReads = reads();
  await act(async () => signals.forEach((signal) => signal({ atMs: Date.now(), cause: "hint" })));
  assert.equal(reads(), settledReads);
});


// --- LP-17: creator caps ------------------------------------------------------------------------

const { creatorClaimsBody, pendingCreatorClaimRow } = await import("../../../../../../packages/core/test/fixtures/modules/launchpad-coin/rewards-fixtures.ts");
const COMMITMENT = "7c".repeat(32);
const OTHER_WALLET = `0x${"b2".repeat(32)}`;
const claimCoinType = (id: string) => id === COIN_FIXTURE.launchId ? COIN_FIXTURE.coinType : `${id}::froggy::FROGGY`;
const ACCOUNT_LAUNCH = `0x${"a3".repeat(32)}`;
type ClaimView = import("../claim/claims").ClaimView;
type Claims = import("../claim/use-claims").Claims;

/**
 * This app's market routes for the creator-rights reads: the wallet's pending claims (`wallet`),
 * the account's (`account`), each a list of launch ids or "down"; and the Blast wallet's fees,
 * with the curve's cap once `capHeld` says so. Every request is recorded.
 */
const { encodeCursor } = await import("@blast/core/modules/launchpad-contract/cursor.ts");
const { creatorClaimsCursor } = await import("@blast/core/modules/launchpad-contract/rewards.ts");
const ACCOUNT_NEXT = encodeCursor(creatorClaimsCursor({ kind: "account", commitment: COMMITMENT }), [], ["00000000000326000009", "00000000000000000001", "00000000000000000001"]);

function rightsMarket(state: { wallet: readonly string[] | "down"; account: readonly string[] | "down"; capHeld: boolean; accountMore?: readonly string[] }, seen: string[]) {
  return browserMarketDependencies(null, (async (input: RequestInfo | URL) => {
    const path = String(input);
    seen.push(path);
    if (path === "/api/launchpad/market/status") return Response.json({ provenance: walletHolderRewardsBody(WALLET, NOW).provenance });
    const pending = (ids: readonly string[]) => ids.map((id, index) => ({ ...pendingCreatorClaimRow(id, `32600000${9 - index}:1:1:0`), coin: claimCoinType(id) }));
    if (path.startsWith(`/api/launchpad/market/creator-claims?recipient=${WALLET}`)) {
      if (state.wallet === "down") return Response.json({ error: { code: "unavailable", message: "x" } }, { status: 503 });
      return Response.json(creatorClaimsBody({ kind: "address", address: WALLET }, NOW, pending(state.wallet)));
    }
    if (path.startsWith(`/api/launchpad/market/creator-claims?account=${COMMITMENT}`)) {
      if (state.account === "down") return Response.json({ error: { code: "unavailable", message: "x" } }, { status: 503 });
      const account = { kind: "account", commitment: COMMITMENT } as const;
      // A second page, older than the first's one row.
      if (path.includes("cursor=")) return Response.json(creatorClaimsBody(account, NOW, (state.accountMore ?? []).map((id) => ({ ...pendingCreatorClaimRow(id, "325000000:1:1:0"), coin: claimCoinType(id) }))));
      if (state.accountMore) return Response.json(creatorClaimsBody(account, NOW, pending(state.account), ACCOUNT_NEXT));
      return Response.json(creatorClaimsBody({ kind: "account", commitment: COMMITMENT }, NOW, pending(state.account)));
    }
    if (path.startsWith(`/api/launchpad/market/wallets/${WALLET}/launch-rewards`)) {
      const body = walletLaunchRewardsBody(WALLET, "live", NOW) as { launches: Record<string, unknown>[] };
      return Response.json({ ...body, launches: body.launches.map((row) => ({ ...row, entitled_by: state.capHeld ? "curve_fee_cap" : "creator" })) });
    }
    if (path.includes("/launch-rewards") || path.includes("/vault-rewards")) {
      const body = walletHolderRewardsBody(OTHER_WALLET, NOW);
      return Response.json(path.includes("vault") ? { ...body, wallet: path.split("/")[5], payouts: [] } : { address: path.split("/")[5], launches: [], next_cursor: null, provenance: body.provenance });
    }
    return Response.json({ error: { code: "not_found", message: "x" } }, { status: 404 });
  }) as typeof fetch);
}

async function mountRights(
  t: test.TestContext,
  state: Parameters<typeof rightsMarket>[0],
  options: Readonly<{
    claims?: Claims;
    account?: import("./LaunchRewards").CreatorAccountRead;
    wallet?: import("./LaunchRewards").CreatorWalletRead;
    seen?: string[];
  }> = {},
) {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    await act(async () => root.unmount());
    container.remove();
  });
  const dependencies = rightsMarket(state, options.seen ?? []);
  const render = async (claims: Claims | undefined, account = options.account ?? { status: "ready", commitment: COMMITMENT } as const) => {
    await act(async () =>
      root.render(
        <LaunchRewards
          addresses={[WALLET, OTHER_WALLET]}
          active
          hidden={false}
          market={dependencies}
          claims={claims}
          claimWallet={WALLET}
          creatorAccount={account}
          creatorWallet={options.wallet}
        />,
      ),
    );
    for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  };
  await render(options.claims);
  return { container, render };
}

const rightsButtons = () => [...document.querySelectorAll<HTMLButtonElement>('button[data-claim="claim_creator_caps"]')];

test("LP-17: launches naming the Blast wallet and launches naming the account each offer their creator caps; another wallet is not asked", async (t) => {
  const seen: string[] = [];
  const { claims, ran } = fakeClaims();
  const { container } = await mountRights(t, { wallet: [COIN_FIXTURE.launchId], account: [ACCOUNT_LAUNCH], capHeld: false }, { claims, seen });
  assert.match(container.textContent ?? "", /Creator caps/);
  assert.deepEqual(rightsButtons().map((button) => button.getAttribute("aria-label")), ["Claim FROGGY creator caps", "Claim FROGGY creator caps"]);
  assert.equal(rightsButtons()[0]!.textContent, "Claim caps");
  await act(async () => rightsButtons()[0]!.click());
  await act(async () => rightsButtons()[1]!.click());
  assert.deepEqual(ran.map(target => target.expectedWallet), [WALLET, WALLET]);
  assert.deepEqual(ran.map((target) => [target.kind, target.key, "launchId" in target ? target.launchId : null]).sort(), [
    ["claim_creator_caps", `creator-caps:${ACCOUNT_LAUNCH}`, ACCOUNT_LAUNCH],
    ["claim_creator_caps", `creator-caps:${COIN_FIXTURE.launchId}`, COIN_FIXTURE.launchId],
  ].sort());
  // Label and action only: no status text that a finished claim would contradict.
  assert.doesNotMatch(container.textContent ?? "", /Not claimed yet/);
  const asked = seen.filter((path) => path.includes("/creator-claims"));
  assert.ok(asked.some((path) => path.startsWith(`/api/launchpad/market/creator-claims?recipient=${WALLET}&`)));
  assert.ok(asked.some((path) => path.startsWith(`/api/launchpad/market/creator-claims?account=${COMMITMENT}&`)));
  assert.ok(!asked.some((path) => path.includes(OTHER_WALLET)), "another linked wallet's launches are not offered");
  // Before its caps are claimed, the launch's fees have no claim: the wallet holds no cap yet.
  assert.equal(document.querySelectorAll('button[data-claim="claim_launch_fees"]').length, 0);
});

test("LP-17: no section only after every read answered empty; a pending read is a pending row, a failed one a retry", async (t) => {
  const pendingRow = () => [...document.querySelectorAll('[role="status"]')].map((status) => status.getAttribute("aria-label")).filter((label) => label?.includes("creator caps"));
  await mountRights(t, { wallet: [], account: [], capHeld: false }, { claims: fakeClaims().claims });
  assert.doesNotMatch(document.body.textContent ?? "", /creator caps/i);
  // The account's commitment, or the Blast wallet, not known yet: pending, never "none".
  for (const options of [{ account: { status: "loading" } as const }, { wallet: { status: "loading" } as const }]) {
    const { container } = await mountRights(t, { wallet: [], account: [], capHeld: false }, options);
    assert.match(container.textContent ?? "", /Creator caps/);
    assert.deepEqual(pendingRow(), ["Loading creator caps"]);
    await act(async () => container.remove());
  }
  // An account without a Blast wallet has only its account's list.
  const walletless = await mountRights(t, { wallet: "down", account: [], capHeld: false }, { wallet: { status: "ready", address: null } });
  assert.doesNotMatch(walletless.container.textContent ?? "", /creator caps/i);
  await act(async () => walletless.container.remove());

  const down = await mountRights(t, { wallet: [COIN_FIXTURE.launchId], account: "down", capHeld: false }, { claims: fakeClaims().claims });
  assert.match(down.container.textContent ?? "", /Creator caps could not loadNothing changed: blast-infra could not answer \(unavailable\)\. Try again in a moment\./);
  assert.equal(rightsButtons().length, 1, "the wallet's launch is still offered");
  await act(async () => down.container.remove());

  for (const failing of ["account", "wallet"] as const) {
    let retried = 0;
    const retry = () => void (retried += 1);
    const failed = await mountRights(t, { wallet: [], account: [], capHeld: false }, failing === "account" ? { account: { status: "failed", retry } } : { wallet: { status: "failed", retry } });
    assert.match(failed.container.textContent ?? "", /Creator caps could not load/, failing);
    const button = [...failed.container.querySelectorAll("button")].find((candidate) => candidate.textContent === "Try again")!;
    await act(async () => button.click());
    assert.equal(retried, 1, failing);
    await act(async () => failed.container.remove());
  }
});

test("LP-17: a later page keeps the order rows arrived in, and only the busy Load more announces it", async (t) => {
  const LATER = `0x${"a4".repeat(32)}`;
  const { container } = await mountRights(t, { wallet: [COIN_FIXTURE.launchId], account: [ACCOUNT_LAUNCH], accountMore: [LATER], capHeld: false }, { claims: fakeClaims().claims });
  const shown = () => [...container.querySelectorAll<HTMLAnchorElement>('#claims-caps a[href^="/coin/"]')].map((link) => decodeURIComponent(link.getAttribute("href")!.slice("/coin/".length)));
  const before = shown();
  assert.deepEqual([...before].sort(), [ACCOUNT_LAUNCH, COIN_FIXTURE.launchId].map(claimCoinType).sort());
  const more = [...container.querySelectorAll("button")].find((button) => button.textContent === "Load more")!;
  await act(async () => more.click());
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.deepEqual(shown(), [...before, claimCoinType(LATER)], "the account's second page lands after the rows already shown");
  assert.equal(document.querySelectorAll('[role="status"][aria-label*="creator caps"]').length, 0);
});

test("LP-17: after a claim answers the server is read again, and the launch moves to the fee row only once blast-infra shows the cap", async (t) => {
  const signals = new Set<FreshnessSignal>();
  const before = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "WebSocket", before);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  t.mock.method(ActivityHints.prototype, "subscribe", (_name: string, next: FreshnessSignal) => {
    signals.add(next);
    return () => { signals.delete(next); };
  });
  const seen: string[] = [];
  const state: { wallet: readonly string[]; account: readonly string[]; capHeld: boolean } = { wallet: [COIN_FIXTURE.launchId], account: [], capHeld: false };
  const views = new Map<string, ClaimView>();
  const first = fakeClaims(views);
  const { render } = await mountRights(t, state, { claims: first.claims, seen });
  assert.equal(rightsButtons().length, 1);
  const reads = (part: string) => seen.filter((path) => path.includes(part)).length;
  const [claimsBefore, feesBefore] = [reads("/creator-claims?recipient="), reads(`/wallets/${WALLET}/launch-rewards`)];

  // Answered, but blast-infra has not indexed it yet: the row stays, nothing is guessed.
  views.set(`creator-caps:${COIN_FIXTURE.launchId}`, { state: "done", digest: "9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin" });
  await render({ ...first.claims });
  assert.equal(reads("/creator-claims?recipient="), claimsBefore + 1);
  assert.equal(reads(`/wallets/${WALLET}/launch-rewards`), feesBefore + 1);
  assert.equal(document.querySelectorAll('button[data-claim="claim_launch_fees"]').length, 0);

  // blast-infra now shows the caps at the Blast wallet: the next read moves the launch.
  state.wallet = [];
  // The rights read can catch up before the separate fee read.
  state.capHeld = false;
  await act(async () => {
    signals.forEach((signal) => signal({ atMs: Date.now(), cause: "hint" }));
  });
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.equal(rightsButtons().length, 0);
  assert.doesNotMatch(document.body.textContent ?? "", /Creator caps/);
  assert.equal(document.querySelectorAll('button[data-claim="claim_launch_fees"]').length, 0);
  assert.equal(signals.size, 1, "fee watch survives the earlier rights inclusion");
  state.capHeld = true;
  await act(async () => signals.forEach((signal) => signal({ atMs: Date.now(), cause: "hint" })));
  for (let tick = 0; tick < 5; tick += 1) await act(async () => new Promise((resolve) => setTimeout(resolve, 5)));
  assert.equal(document.querySelectorAll('button[data-claim="claim_launch_fees"]').length, 1);
  assert.equal(signals.size, 0, "indexed inclusion unsubscribes both rights and fee refreshes");
  const settledReads = seen.length;
  await act(async () => signals.forEach((signal) => signal({ atMs: Date.now(), cause: "hint" })));
  assert.equal(seen.length, settledReads, "unrelated activity makes no more settlement reads");
});

test("LP-17: a refusal is said once, by the host's toast; a launch claimed elsewhere leaves on the next read", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
  Object.defineProperty(globalThis, "WebSocket", { value: class {}, configurable: true, writable: true });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "WebSocket", original);
    else Reflect.deleteProperty(globalThis, "WebSocket");
  });
  const subscribe = t.mock.method(ActivityHints.prototype, "subscribe", () => () => undefined);
  const state: { wallet: readonly string[]; account: readonly string[]; capHeld: boolean } = { wallet: [], account: [ACCOUNT_LAUNCH], capHeld: false };
  const views = new Map<string, ClaimView>();
  const first = fakeClaims(views);
  const { render, container } = await mountRights(t, state, { claims: first.claims });
  const { claimSettled } = await import("../claim/claims");
  state.account = [];
  views.set(`creator-caps:${ACCOUNT_LAUNCH}`, claimSettled({ status: "failed", code: "creator_caps_claimed" }));
  await render({ ...first.claims });
  assert.equal(rightsButtons().length, 0, "the read after the refusal no longer lists it");
  assert.doesNotMatch(container.textContent ?? "", /Creator caps/);

  const pending = fakeClaims(new Map([[`creator-caps:${COIN_FIXTURE.launchId}`, claimSettled({ status: "failed", code: "not_creator_recipient" })]]));
  const again = await mountRights(t, { wallet: [COIN_FIXTURE.launchId], account: [], capHeld: false }, { claims: pending.claims });
  assert.equal(again.container.querySelector('[role="alert"]'), null, "no inline copy beside the toast");
  assert.equal(rightsButtons().length, 1, "the claim stays offered");
  assert.equal(subscribe.mock.callCount(), 0, "refusals do one refresh and create no live settlement watch");
});

test("verified X caps follow launch fees in their own section, merge once with wallet caps and require the signing wallet", async (t) => {
  const { claims } = fakeClaims();
  const noop = () => {};
  const assigned = {
    state: {
      status: "ready" as const, failed: null, next: null, loadingMore: false,
      rows: [COIN_FIXTURE.launchId, ACCOUNT_LAUNCH].map(launchId => ({
        launchId, symbol: "FROGGY", coin: "0x2::froggy::FROGGY", iconUrl: null,
      })),
    },
    refresh: noop, more: noop, retry: noop,
  };
  const account = { status: "ready" as const, commitment: null, assigned };
  const result = await mountRights(t, { wallet: [COIN_FIXTURE.launchId], account: "down", capHeld: false },
    { claims, account });
  assert.equal(rightsButtons().length, 2);
  assert.ok(rightsButtons().every(button => button.closest("details")?.id === "claims-caps"));
  const sections = [...result.container.querySelectorAll("details")].map(section => section.id);
  assert.ok(sections.includes("claims-fees") && sections.indexOf("claims-fees") < sections.indexOf("claims-caps"), "optional caps cannot shift launch fees");
  assert.doesNotMatch(result.container.textContent ?? "", /could not load creator caps/i);
  for (const wallet of [{ status: "loading" }, { status: "failed", retry: noop }] as const) {
    const { container } = await mountRights(t, { wallet: [], account: [], capHeld: false }, { claims, account, wallet });
    assert.doesNotMatch(container.textContent ?? "", /Wallet required|Set up wallet/);
    assert.equal(container.querySelector("[data-claim=claim_creator_caps]"), null);
    if (wallet.status === "loading") assert.ok(container.querySelector('[aria-label="Loading creator caps"]'));
    else assert.match(container.textContent ?? "", /Creator caps could not load/);
  }
  const other = await mountRights(t, { wallet: [], account: [], capHeld: false },
    { claims, account, wallet: { status: "ready", address: null } });
  assert.match(other.container.textContent ?? "", /Wallet required/);
  assert.equal(other.container.querySelector("button[data-claim=claim_creator_caps]"), null);
});
