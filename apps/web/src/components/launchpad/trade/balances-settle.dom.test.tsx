import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import type { ReactNode } from "react";
import { installTestDom, waitFor } from "../../../../test/fixtures/social/test-dom.ts";
import { NON_PRODUCTION_MANIFEST } from "../../../../test/fixtures/launchpad/transaction/fixtures.ts";
import { createTradeFixtureChain, TRADE_LAUNCH_ID } from "../../../../../../packages/core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { CETUS_LAUNCH_ID, CETUS_MIGRATION_DIGEST, CETUS_POOL_ID, createVenueFixtureChain, VENUE_FIXTURE_MANIFEST } from "../../../../test/fixtures/launchpad/trade/venue-fixtures.ts";

// A signed-in wallet whose signer is not there: neither provider may wait on a balance it will never read.
const walletUrl = `data:text/javascript,${encodeURIComponent("export const useCoinTradeWallet = () => ({ signedIn: true, pending: false, identity: 'wallet-1', address: null, network: 'testnet', problem: null, retry() {} });")}`;
registerHooks({ resolve(specifier, context, next) {
  if (specifier === "./CoinTradeSignerProvider" && /\/trade\/(Curve|Venue)TradeProvider\.tsx$/.test(context.parentURL ?? "")) return { shortCircuit: true, url: walletUrl };
  return next(specifier, context);
} });
const dom = installTestDom();
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { LaunchpadSignerProvider } = await import("../transaction/LaunchpadSignerProvider");
const { CurveTradeProvider, useCurveTrade } = await import("./CurveTradeProvider");
const { VenueTradeProvider, useVenueTrade } = await import("./VenueTradeProvider");

function Probe() {
  const session = useCurveTrade();
  return <output data-read={session.curve.status} data-pending={String(session.balancesPending)} />;
}

function VenueProbe() {
  const session = useVenueTrade();
  return <output data-read={session.route.status} data-pending={String(session.balancesPending)} />;
}

/** Mounts `tree` and waits until its first read has answered and its balances no longer say pending. */
async function settles(tree: ReactNode, description: string): Promise<void> {
  const container = dom.document.createElement("div");
  dom.document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => root.render(<LaunchpadSignerProvider kinds={["wallet", "privy"]} renderBridge={() => undefined}>{tree}</LaunchpadSignerProvider>));
    const output = await waitFor(() => {
      const shown = container.querySelector("output");
      return shown?.dataset.read !== "reading" && shown?.dataset.pending === "false" && shown;
    }, description, 3_000);
    assert.notEqual(output.dataset.read, "reading");
  } finally {
    await act(async () => root.unmount());
    container.remove();
  }
}

test("with no signer to read from, the curve's balances settle as unknown instead of pending forever", async () => {
  const fixture = createTradeFixtureChain({ lifecycle: "Live" });
  await settles(
    <CurveTradeProvider chain={{ client: fixture.client, manifest: NON_PRODUCTION_MANIFEST, mode: "non-production" }} launchId={TRADE_LAUNCH_ID} report={() => {}}>
      <Probe />
    </CurveTradeProvider>,
    "the curve read answers and no wallet skeleton waits on a balance read that never runs",
  );
});

test("with no signer to read from, the venue's balances settle as unknown instead of pending forever", async () => {
  const fixture = createVenueFixtureChain();
  await settles(
    <VenueTradeProvider chain={{ client: fixture.client, manifest: VENUE_FIXTURE_MANIFEST, mode: "non-production" }} locator={{ launchId: CETUS_LAUNCH_ID, migrationDigest: CETUS_MIGRATION_DIGEST, poolKey: `cetus:${CETUS_POOL_ID}` }}>
      <VenueProbe />
    </VenueTradeProvider>,
    "the route read answers and no wallet skeleton waits on a balance read that never runs",
  );
});
