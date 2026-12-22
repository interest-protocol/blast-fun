import assert from "node:assert/strict";
import test from "node:test";

import { createActionController, type SignerSource } from "../transaction/controller";
import { fixtureWalletSigner, NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { LaunchpadSignerSourceProvider } from "../transaction/LaunchpadSignerProvider";
import { curveTradeAdapter, type CurveTradeInput, type TradeDirection } from "./curve-adapter";
import { CurveTradeProvider, useCurveTrade, type CurveTradeSession } from "./CurveTradeProvider";
import { unresolvedTrade } from "./curve-trade-provider-model";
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

test("a curve confirmation follows its signer across navigation and stays out of a new account", async (t) => {
  const { SocialViewerProvider } = await import("#web/components/social/SignInGate.tsx");
  const { ToastProvider } = await import("#web/components/blast-ui/Toasts.tsx");
  const { toast: sonner } = await import("sonner");
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  const { document } = installTestDom();

  for (const scenario of ["navigate", "switch before confirmation", "switch before receipt"] as const) {
    await t.test(scenario, async (subtest) => {
      const fixture = createTradeFixtureChain();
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
              <CurveTradeProvider chain={chain} launchId={TRADE_LAUNCH_ID} report={() => {}} commitOutcome={() => {}} reportOutcome={() => {}}>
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

      if (scenario === "navigate") await act(async () => render("first", false));
      if (scenario === "switch before confirmation") await act(async () => render("second", false));
      await act(async () => confirmation.resolve());
      await waitFor(() => buy.getState().phase === "succeeded", "the confirmed buy", 750);
      assert.equal(fixture.calls.execute, 1);

      if (scenario === "switch before confirmation") {
        assert.equal(container.querySelectorAll("[data-sonner-toast]").length, 0);
      } else {
        const toast = await waitFor(() => container.querySelector("[data-sonner-toast]"), "the buy toast", 750);
        assert.match(toast.textContent!, /Buy confirmed/);
        if (scenario === "switch before receipt") {
          await act(async () => render("second"));
          await act(async () => receipt.resolve());
          const state = buy.getState();
          assert.equal(state.phase, "succeeded");
          if (state.phase !== "succeeded") return assert.fail();
          await waitFor(() => session.completed[state.digest], "the verified buy receipt", 750);
          assert.match(toast.textContent!, /Buy confirmed/);
          assert.doesNotMatch(toast.textContent!, /Bought/);
        }
      }
    });
  }
});
