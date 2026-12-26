import assert from "node:assert/strict";
import test from "node:test";

import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { CURVE_PAYMENT_PATH } from "@blast/core/modules/launchpad-coin/curve-payment.ts";

import { createActionController, type ActionController, type SignerSource } from "../transaction/controller";
import { fixturePrivySigner, fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { sponsorCurveTrade } from "../../../../test/fixtures/launchpad/trade/sponsor.ts";
import { LaunchpadSignerSourceProvider } from "../transaction/LaunchpadSignerProvider";
import { curveTradeAdapter, type CurveTradeInput, type TradeDirection } from "./curve-adapter";
import { CurveTradeProvider, useCurveTrade, type CurveTradeSession } from "./CurveTradeProvider";
import { gateWhileUnresolved, unresolvedTrade } from "./curve-trade-provider-model";
import { wordsOf } from "../../../../test/fixtures/generated-picture.ts";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";

async function lostBuy() {
  const fixture = createTradeFixtureChain({ execution: "unknown" });
  const signer = fixtureWalletSigner();
  const signers: SignerSource = { kinds: ["wallet"], current: () => signer, connect: async () => signer };
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  const make = (direction: TradeDirection) =>
    createActionController({
      adapter: curveTradeAdapter(direction),
      chain,
      signers,
      input: { launchId: TRADE_LAUNCH_ID, direction, amount: direction === "buy" ? "10" : "1", slippageBps: 100n } satisfies CurveTradeInput,
    });
  const controllers = { buy: make("buy"), sell: make("sell") };
  const wait = async (phase: string) => {
    for (let turn = 0; turn < 300 && controllers.buy.getState().phase !== phase; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  };
  controllers.buy.submit();
  await wait("review");
  const review = controllers.buy.getState();
  if (review.phase === "review") controllers.buy.approve(review.review.id);
  await wait("ambiguous");
  assert.equal(controllers.buy.getState().phase, "ambiguous");
  return { fixture, chain, controllers, wait };
}

test("reconciling by digest resolves the lost trade without signing again; a new review opens only after it", async () => {
  const { fixture, controllers, wait } = await lostBuy();
  fixture.state.confirmation = "pending";
  // What "Reconcile and continue" does: a digest read only.
  controllers.buy.recheck();
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controllers.buy.getState().phase, "ambiguous");
  fixture.state.confirmation = "checkpointed";
  controllers.buy.recheck();
  await wait("succeeded");
  assert.equal(controllers.buy.getState().phase, "succeeded");
  assert.equal(fixture.calls.execute, 1);
  assert.equal(unresolvedTrade({ buy: controllers.buy.getState(), sell: controllers.sell.getState() }), null);
});

test("confirmed curve buys and sells show one toast each and late receipts only update visible toasts", async (t) => {
  const fixture = createTradeFixtureChain({ execution: "unknown" });
  const signer = fixtureWalletSigner();
  const signers: SignerSource = { kinds: ["wallet"], current: () => signer, connect: async () => signer };
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  fixture.state.confirmation = "pending";
  let receiptRead = Promise.withResolvers<void>();
  const getTransaction = fixture.client.core.getTransaction.bind(fixture.client.core);
  t.mock.method(fixture.client.core, "getTransaction", async (...args: Parameters<typeof getTransaction>) => {
    await receiptRead.promise;
    return getTransaction(...args);
  });
  const { document } = installTestDom();
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
  const { toast } = await import("sonner");
  const { answerFeel } = await import("#web/components/blast-feel/feel-play.ts");
  // The layer sounds an id once, however often a message is told again (`feel-gate.ts`).
  const heard = new Map<string, string>();
  t.after(answerFeel(({ kind }, options) => { if (options?.id && !heard.has(options.id)) heard.set(options.id, kind); }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    receiptRead.resolve();
    await act(async () => {
      toast.dismiss();
      root.unmount();
    });
    container.remove();
  });

  let session: CurveTradeSession | undefined;
  function CaptureSession() {
    session = useCurveTrade();
    return null;
  }
  await act(async () => root.render(
    <ToastProvider>
      <LaunchpadSignerSourceProvider source={signers}>
        <CurveTradeProvider chain={chain} launchId={TRADE_LAUNCH_ID} report={() => {}} commitOutcome={() => {}} reportOutcome={() => {}}>
          <CaptureSession />
        </CurveTradeProvider>
      </LaunchpadSignerSourceProvider>
    </ToastProvider>,
  ));
  const { controllers } = session!;
  await act(async () => {
    controllers.buy.edit({ ...controllers.buy.getState().input, amount: "10" });
    controllers.buy.submit();
  });
  const buyReview = await waitFor(() => {
    const state = controllers.buy.getState();
    return state.phase === "review" ? state : null;
  }, "the buy review", 750);
  await act(async () => controllers.buy.approve(buyReview.review.id));
  await waitFor(() => controllers.buy.getState().phase === "ambiguous", "the lost buy", 750);
  await act(async () => {
    controllers.buy.recheck();
    await waitFor(() => controllers.buy.getState().phase === "ambiguous", "the unresolved buy", 750);
  });
  assert.equal(container.querySelectorAll("[data-sonner-toast]").length, 0);

  fixture.state.confirmation = "checkpointed";
  await act(async () => {
    controllers.buy.recheck();
    await waitFor(() => controllers.buy.getState().phase === "succeeded", "the recovered buy", 750);
  });
  const confirmed = controllers.buy.getState();
  assert.equal(confirmed.phase, "succeeded");
  const notification = await waitFor(() => container.querySelector("[data-sonner-toast]"), "the confirmed buy toast", 750);
  assert.match(wordsOf(notification), /Bought\s+TOAD/);
  assert.equal(notification.querySelector("a")?.href, confirmed.explorerUrl);
  await act(async () => receiptRead.resolve());
  await waitFor(() => /Bought .* TOAD for 10 SUI/.test(wordsOf(notification).replace(/\s+/g, " ")), "the same toast to show the verified fill", 750);
  assert.ok(notification.querySelector('image[href="/blast-ui/coins/sui.svg"]'));
  assert.equal(container.querySelectorAll("[data-sonner-toast]").length, 1);
  assert.equal(fixture.calls.execute, 1);

  receiptRead = Promise.withResolvers<void>();
  fixture.state.execution = "complete";
  await act(async () => {
    controllers.sell.edit({ ...controllers.sell.getState().input, amount: "1" });
    controllers.sell.submit();
  });
  const review = await waitFor(() => {
    const state = controllers.sell.getState();
    return state.phase === "review" ? state : null;
  }, "the sell review", 750);
  await act(async () => controllers.sell.approve(review.review.id));
  const sellToast = await waitFor(() => [...container.querySelectorAll("[data-sonner-toast]")].find(
    (toast) => /Sold\s+TOAD/.test(wordsOf(toast)),
  ), "the confirmed sell toast", 750);
  await act(async () => sellToast.querySelector<HTMLButtonElement>('button[aria-label="Dismiss"]')!.click());
  await waitFor(() => !sellToast.isConnected, "the sell toast to close", 750);
  await act(async () => receiptRead.resolve());
  const sold = controllers.sell.getState();
  if (sold.phase !== "succeeded") return assert.fail(sold.phase);
  await waitFor(() => session!.completed[sold.digest], "the sell receipt", 750);
  assert.equal(container.querySelectorAll("[data-sonner-toast]").length, 1);
  assert.equal(fixture.calls.execute, 2);

  fixture.state.execution = "abort";
  await act(async () => {
    controllers.sell.edit({ ...controllers.sell.getState().input, amount: "1" });
    controllers.sell.submit();
  });
  const failing = await waitFor(() => {
    const state = controllers.sell.getState();
    return state.phase === "review" ? state : null;
  }, "the failing sell's review", 750);
  await act(async () => controllers.sell.approve(failing.review.id));
  await waitFor(() => controllers.sell.getState().phase === "failed", "the failed sell", 750);
  assert.deepEqual([...heard.values()], ["buy", "sell", "error"], "each trade sounds once, when Sui says how it ended");
});

test("a curve confirmation follows its signer across navigation and stays out of a new account", async (t) => {
  const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
  const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
  const { toast: sonner } = await import("sonner");
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { document } = installTestDom();

  for (const scenario of ["navigate", "navigate before a late one", "switch before confirmation", "switch before receipt"] as const) {
    await t.test(scenario, async (subtest) => {
      const late = scenario === "navigate before a late one";
      const fixture = createTradeFixtureChain();
      if (late) fixture.state.confirmation = "pending";
      const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
      const signer = fixtureWalletSigner();
      const signers: SignerSource = { kinds: ["wallet"], current: () => signer, connect: async () => signer };
      const confirmation = Promise.withResolvers<void>();
      const receipt = Promise.withResolvers<void>();
      const waitForTransaction = fixture.client.core.waitForTransaction.bind(fixture.client.core);
      const getTransaction = fixture.client.core.getTransaction.bind(fixture.client.core);
      subtest.mock.method(fixture.client.core, "waitForTransaction", async (...args: Parameters<typeof waitForTransaction>) => {
        await confirmation.promise;
        return waitForTransaction(...args);
      });
      subtest.mock.method(fixture.client.core, "getTransaction", async (...args: Parameters<typeof getTransaction>) => {
        await receipt.promise;
        return getTransaction(...args);
      });
      const container = document.createElement("div");
      document.body.append(container);
      const root = createRoot(container);
      subtest.after(async () => {
        confirmation.resolve();
        receipt.resolve();
        await act(async () => {
          sonner.dismiss();
          root.unmount();
        });
        container.remove();
      });
      let session!: CurveTradeSession;
      function Trade() {
        session = useCurveTrade();
        return null;
      }
      const render = (account: string, showTrade = true) => root.render(
        <SocialViewerProvider signedIn accountId={account}>
          <ToastProvider>
            {showTrade && <LaunchpadSignerSourceProvider source={signers}>
              <CurveTradeProvider chain={chain} launchId={TRADE_LAUNCH_ID} report={() => {}} commitOutcome={() => {}} reportOutcome={() => {}} showPendingReceipt={late}>
                <Trade />
              </CurveTradeProvider>
            </LaunchpadSignerSourceProvider>}
          </ToastProvider>
        </SocialViewerProvider>,
      );
      await act(async () => render("first"));
      const { buy } = session.controllers;
      await act(async () => {
        buy.edit({ ...buy.getState().input, amount: "10" });
        buy.submit({ confirmInWallet: true });
      });
      await waitFor(() => buy.getState().phase === "reconciling", "the broadcast buy", 750);

      if (late || scenario === "navigate") await act(async () => render("first", false));
      if (scenario === "switch before confirmation") await act(async () => render("second", false));
      await act(async () => confirmation.resolve());
      if (late) {
        await waitFor(() => buy.getState().phase === "ambiguous", "the buy Sui does not show yet", 750);
        const sent = await waitFor(() => container.querySelector("[data-sonner-toast]"), "the sent toast", 750);
        assert.doesNotMatch(wordsOf(sent), /Bought/);
        fixture.state.confirmation = "checkpointed";
        receipt.resolve();
      }
      await waitFor(() => buy.getState().phase === "succeeded", "the confirmed buy", late ? 5_000 : 750);
      assert.equal(fixture.calls.execute, 1);

      if (scenario === "switch before confirmation") {
        assert.equal(container.querySelectorAll("[data-sonner-toast]").length, 0);
      } else {
        const toast = await waitFor(() => [...container.querySelectorAll("[data-sonner-toast]")].find(
          (shown) => /Bought\s+TOAD/.test(wordsOf(shown)),
        ), "the buy toast", 750);
        assert.equal(container.querySelectorAll("[data-sonner-toast]").length, 1);
        if (scenario === "switch before receipt") {
          await act(async () => render("second"));
          await act(async () => receipt.resolve());
          const state = buy.getState();
          assert.equal(state.phase, "succeeded");
          if (state.phase !== "succeeded") return assert.fail();
          await waitFor(() => session.completed[state.digest], "the verified buy receipt", 750);
          assert.match(wordsOf(toast), /Bought\s+TOAD/);
          assert.doesNotMatch(wordsOf(toast), / for /);
        }
      }
    });
  }
});

test("a buy still open in the wallet is not sent once its trader left, also when a sell was pressed after it", async (t) => {
  const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
  const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { document } = installTestDom();
  const fixture = createTradeFixtureChain();
  // An embedded wallet: Blast pays its fee, so a buy and a sell spend different coins and both can be open at once.
  const embedded = { ...fixturePrivySigner(), accessToken: async () => "fixture-access-token" };
  let sent = 0;
  t.mock.method(globalThis, "fetch", async (url: RequestInfo | URL, init?: RequestInit) => {
    if (String(url) === CURVE_PAYMENT_PATH) return Response.json(await sponsorCurveTrade(fixture, embedded.address, SUI_COIN_TYPE, JSON.parse(String(init?.body))));
    if (String(url).endsWith("/execute")) sent += 1;
    return Response.json({}, { status: 503 });
  });
  fixture.state.meme[embedded.address] = 5_000_000_000_000_000n;
  const approval = Promise.withResolvers<void>();
  let asked = 0;
  const signer = { ...embedded, signTransaction: async (bytes: Uint8Array) => {
    asked += 1;
    if (asked > 1) throw Object.assign(new Error("User rejected the request."), { code: 4001 });
    await approval.promise;
    return embedded.signTransaction(bytes);
  } };
  const signers: SignerSource = { kinds: ["privy"], current: () => signer, connect: async () => signer };
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  t.after(async () => {
    approval.resolve();
    await act(async () => root.unmount());
    container.remove();
  });
  let session!: CurveTradeSession;
  function Trade() {
    session = useCurveTrade();
    return null;
  }
  const render = (account: string) => act(async () => root.render(
    <SocialViewerProvider signedIn accountId={account}>
      <ToastProvider>
        <LaunchpadSignerSourceProvider source={signers}>
          <CurveTradeProvider chain={chain} launchId={TRADE_LAUNCH_ID} report={() => {}} commitOutcome={() => {}} reportOutcome={() => {}}>
            <Trade />
          </CurveTradeProvider>
        </LaunchpadSignerSourceProvider>
      </ToastProvider>
    </SocialViewerProvider>,
  ));
  await render("first");
  const { buy, sell } = session.controllers;
  const press = (controller: ActionController<CurveTradeInput>, amount: string) => act(async () => {
    controller.edit({ ...controller.getState().input, amount });
    controller.submit({ confirmInWallet: true });
  });
  await press(buy, "10");
  await waitFor(() => asked === 1, "the buy's signature request", 5_000);
  await press(sell, "1000");
  await waitFor(() => sell.getState().phase === "rejected", "the sell refused in the wallet", 5_000);
  await render("second");
  await act(async () => approval.resolve());
  await waitFor(() => buy.getState().phase !== "signing", "the end of the buy", 5_000);
  const end = buy.getState();
  assert.match(end.phase === "failed" ? end.message : end.phase, /Your account changed\. Nothing was submitted/);
  assert.equal(sent, 0);
});

const settle = async (turns = 300) => {
  for (let turn = 0; turn < turns; turn += 1) await new Promise((resolve) => setImmediate(resolve));
};

const reach = async (controller: ActionController<CurveTradeInput>, phase: string) => {
  for (let turn = 0; turn < 300 && controller.getState().phase !== phase; turn += 1) await new Promise((resolve) => setImmediate(resolve));
  assert.equal(controller.getState().phase, phase);
};

/** A Sell in `sellPhase`, then a Buy whose answer is lost, with the gated controllers the page hands its forms. */
async function sellThenLostBuy(sellPhase: "review" | "rejected" | "choosing-signer") {
  const fixture = createTradeFixtureChain({ execution: "unknown" });
  let answer: "sign" | "reject" = sellPhase === "rejected" ? "reject" : "sign";
  const signer = fixtureWalletSigner({ decide: () => answer });
  fixture.state.meme[signer.address] = 5_000_000_000_000_000n;
  let connected = sellPhase !== "choosing-signer";
  const signers: SignerSource = { kinds: ["wallet"], current: () => connected ? signer : null, connect: async () => signer };
  const chain = { client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" as const };
  const make = (direction: TradeDirection) =>
    createActionController({
      adapter: curveTradeAdapter(direction),
      chain,
      signers,
      input: { launchId: TRADE_LAUNCH_ID, direction, amount: direction === "buy" ? "10" : "1000", slippageBps: 100n } satisfies CurveTradeInput,
    });
  const controllers = { buy: make("buy"), sell: make("sell") };
  const approve = (controller: ActionController<CurveTradeInput>) => {
    const state = controller.getState();
    if (state.phase === "review") controller.approve(state.review.id);
  };
  controllers.sell.submit();
  await reach(controllers.sell, connected ? "review" : "choosing-signer");
  connected = true;
  if (sellPhase === "rejected") {
    approve(controllers.sell);
    await reach(controllers.sell, "rejected");
    answer = "sign";
  }
  controllers.buy.submit();
  await reach(controllers.buy, "review");
  approve(controllers.buy);
  await reach(controllers.buy, "ambiguous");
  assert.equal(fixture.calls.execute, 1);
  return { fixture, controllers, gated: gateWhileUnresolved(controllers) };
}

test("while a buy is unresolved, a sell review opened before it cannot be signed", async () => {
  const { fixture, controllers, gated } = await sellThenLostBuy("review");
  const review = gated.sell.getState();
  if (review.phase !== "review") return assert.fail(review.phase);
  gated.sell.approve(review.review.id);
  await settle();
  const after = controllers.sell.getState();
  if (after.phase !== "review") return assert.fail(after.phase);
  // Not even reconfirmed: the gated approve never re-read Sui or replaced the open review.
  assert.equal(after.review.id, review.review.id);
  assert.equal(fixture.calls.execute, 1);
});

test("while a buy is unresolved, a declined sell cannot start again until the buy is reconciled by digest", async () => {
  const { fixture, controllers, gated } = await sellThenLostBuy("rejected");
  gated.sell.submit();
  await settle();
  assert.equal(controllers.sell.getState().phase, "rejected");
  assert.equal(fixture.calls.execute, 1);
  gated.buy.recheck();
  await reach(controllers.buy, "succeeded");
  gated.sell.submit();
  await reach(controllers.sell, "review");
  assert.equal(fixture.calls.execute, 1);
});

test("while a buy is unresolved, a sell waiting for a signer cannot take one until the buy is reconciled", async () => {
  const { controllers, gated } = await sellThenLostBuy("choosing-signer");
  gated.sell.chooseSigner("wallet");
  await settle(50);
  assert.equal(controllers.sell.getState().phase, "choosing-signer");
  gated.buy.recheck();
  await reach(controllers.buy, "succeeded");
  gated.sell.chooseSigner("wallet");
  await reach(controllers.sell, "review");
});
