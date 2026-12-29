import assert from "node:assert/strict";
import test from "node:test";
import { bcs } from "@mysten/sui/bcs";
import { fromBase64 } from "@mysten/sui/utils";
import {
  createTradeFixtureChain,
  TRADE_LAUNCH_ID,
  TRADE_MEME_TYPE,
} from "../../../../../core/test/fixtures/launchpad/trade/trade-fixtures.ts";
import { NON_PRODUCTION_MANIFEST } from "../../../../../../packages/core/test/fixtures/modules/launchpad-coin/manifest-fixtures.ts";
import {
  balanceKey,
  offlineTradeChain,
  replayRouter,
  SENDER,
  SUI,
  USDC,
  TEST_BLAST_FEE,
} from "../../../../test/fixtures/modules/social/trades/fixtures.ts";
import { buildRoutedCurveBuy, buildRoutedCurveSale } from "./curve-buy.ts";
import { sealTradeQuote, tradeQuoteKey } from "./quote-token.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import { pricedOverEarlierPackage } from "../../../../test/fixtures/modules/social/trades/aftermath-fixtures.ts";
import { minOut } from "@blast/core/modules/social/trades/amounts.ts";

const KEY = tradeQuoteKey(
  "curve-payment-offline-test-key-at-least-32-characters",
);
const ACCOUNT = "00000000-0000-4000-8000-000000000001";
const NOW = Date.now();
async function fixture(quoteType: string = USDC) {
  const { router } = replayRouter(undefined, TEST_BLAST_FEE);
  const found = await router.findRoute({
    from: SUI,
    target: USDC,
    amount: 1_000_000_000n,
    byAmountIn: true,
  });
  assert.equal(found.status, "route");
  if (found.status !== "route") throw new Error("missing recorded route");
  const quote = {
    accountId: ACCOUNT,
    sender: SENDER,
    side: "sell" as const,
    inCoin: SUI,
    outCoin: USDC,
    amountIn: found.route.amountIn,
    amountOut: found.route.amountOut,
    minOut: minOut(found.route.amountOut, 50),
    slippageBps: 50,
    priceImpactBps: 0,
    blastFeeBps: 50,
    issuedAtMs: NOW,
    expiresAtMs: NOW + 20_000,
    route: found.route,
  };
  const offline = offlineTradeChain({
    balances: { [balanceKey(SENDER, SUI)]: quote.amountIn, [balanceKey(SENDER, TRADE_MEME_TYPE)]: 100_000_000_000n },
  });
  const curve = createTradeFixtureChain({ quoteType });
  const core = {
    ...offline.client.core,
    ...curve.client.core,
    listCoins: offline.client.core.listCoins,
    getBalance: offline.client.core.getBalance,
    getMoveFunction: offline.client.core.getMoveFunction,
    resolveTransactionPlugin: offline.client.core.resolveTransactionPlugin,
    async getObjects(input: { objectIds: string[] }) {
      const result = await curve.client.core.getObjects(input);
      return {
        objects: await Promise.all(
          result.objects.map(async (object, i) =>
            object instanceof Error
              ? (
                  await offline.client.core.getObjects({
                    objectIds: [input.objectIds[i]!],
                  })
                ).objects[0]!
              : object,
          ),
        ),
      };
    },
  };
  const chain = { ...offline, client: { core } as typeof offline.client };
  // Entirely offline object fixtures; runtime always supplies configured production mode.
  const manifest = NON_PRODUCTION_MANIFEST;
  const dependencies = {
    chain,
    router,
    quoteKey: KEY,
    manifest,
    mode: "non-production" as const,
    now: NOW,
  };
  const input = {
    launch_id: TRADE_LAUNCH_ID,
    quote_id: sealTradeQuote(KEY, quote),
    min_meme_out: "1",
  };
  return { dependencies, input, quote, curve };
}

test("routed curve buy contains swap, exact guaranteed quote funding, buy and every refund in one PTB", async () => {
  const { dependencies, input, quote } = await fixture();
  const built = await buildRoutedCurveBuy(dependencies, input, ACCOUNT, SENDER);
  assert.equal(built.payment_amount, quote.amountIn.toString());
  assert.equal(built.quote_amount, quote.minOut.toString());
  const ptb = bcs.TransactionKind.parse(
    fromBase64(built.transaction_kind_bytes),
  ).ProgrammableTransaction!;
  assert.ok(ptb.commands.some(command => command.SplitCoins?.coin.$kind === "GasCoin"), "a single SUI gas coin can fund both swap input and gas");
  const swap = ptb.commands.findIndex(
    (command) => command.MoveCall?.function === "confirm_swap_v3",
  );
  const buy = ptb.commands.findIndex(
    (command) =>
      command.MoveCall?.module === "launch" &&
      command.MoveCall.function === "buy",
  );
  assert.ok(swap >= 0 && buy > swap);
  const call = ptb.commands[buy]!.MoveCall!;
  assert.equal(call.typeArguments[1], USDC);
  const split = ptb.commands[call.arguments[3]!.NestedResult![0]]!.SplitCoins!;
  assert.equal(
    bcs.u64().fromBase64(ptb.inputs[split.amounts[0]!.Input!]!.Pure!.bytes),
    quote.minOut.toString(),
  );
  assert.equal(
    bcs.u64().fromBase64(ptb.inputs[call.arguments[4]!.Input!]!.Pure!.bytes),
    "1",
  );
  assert.equal(
    ptb.commands.at(-1)!.TransferObjects!.objects.length,
    3,
    "surplus route output, meme and curve refund go to the sender",
  );
});

test("foreign account, wallet, expired/tampered quote, changed fee or quote type and closed curve are refused", async () => {
  const { dependencies, input, quote, curve } = await fixture();
  for (const changed of [
    { accountId: "00000000-0000-4000-8000-000000000002" },
    { sender: `0x${"11".repeat(32)}` },
    { expiresAtMs: NOW },
    { issuedAtMs: NOW + 1 },
    { blastFeeBps: 0 },
    { outCoin: SUI },
  ]) {
    await assert.rejects(
      buildRoutedCurveBuy(
        dependencies,
        { ...input, quote_id: sealTradeQuote(KEY, { ...quote, ...changed }) },
        ACCOUNT,
        SENDER,
      ),
    );
  }
  await assert.rejects(
    buildRoutedCurveBuy(
      dependencies,
      { ...input, quote_id: input.quote_id.slice(0, -5) + "xxxxx" },
      ACCOUNT,
      SENDER,
    ),
  );
  await assert.rejects(
    buildRoutedCurveBuy(
      {
        ...dependencies,
        chain: { ...dependencies.chain, balance: async () => 0n },
      },
      input,
      ACCOUNT,
      SENDER,
    ),
    { code: "insufficient_balance" },
  );
  curve.state.lifecycle = "MigrationReady";
  await assert.rejects(
    buildRoutedCurveBuy(dependencies, input, ACCOUNT, SENDER),
  );
  await assert.rejects(
    buildRoutedCurveBuy(
      { ...dependencies, mode: "production" },
      input,
      ACCOUNT,
      SENDER,
    ),
    { code: "service_unavailable" },
  );
});

test("a quote priced over the DAO-fee package before the upgrade is refused before a build", async () => {
  const { dependencies, input, quote } = await fixture();
  const route = await pricedOverEarlierPackage(quote.route);
  await assert.rejects(
    buildRoutedCurveBuy(dependencies, { ...input, quote_id: sealTradeQuote(KEY, { ...quote, route }) }, ACCOUNT, SENDER),
    { code: "invalid_request" },
  );
});

test("a wallet session's sponsored routed buy spends the user's SUI rather than the sponsor gas and propagates sponsor refusal", async () => {
  const { dependencies, input, quote } = await fixture();
  // Outside wallets are sponsored like Privy embedded wallets (owner ruling 2026-11-20).
  const caller = { kind: "wallet" as const, address: SENDER };
  let calls = 0;
  const { buildSponsoredCurveTrade } = await import("./curve-buy.ts");
  const request = { launch_id: input.launch_id, sponsor: true as const, direction: "buy" as const, amount: quote.amountIn.toString(), min_out: input.min_meme_out, quote_id: input.quote_id };
  const sponsor = async (call: import("@blast/server/modules/sponsor/service.ts").SponsorKindRequest) => {
    calls++;
    assert.equal(call.sender, SENDER);
    assert.deepEqual(call.caller, caller);
    assert.equal(call.intent, "trade");
    const ptb = bcs.TransactionKind.parse(call.kindBytes).ProgrammableTransaction!;
    assert.ok(ptb.commands.every(command => !command.SplitCoins || command.SplitCoins.coin.$kind !== "GasCoin"));
    throw new PresaleRouteError("budget_exceeded", { extra: { reason: "open_reservations" }, retryAfterSeconds: 30 });
  };
  await assert.rejects(buildSponsoredCurveTrade({ ...dependencies, sponsor }, request, ACCOUNT, SENDER, caller, "127.0.0.1"), { code: "sponsorship_unavailable" });
  assert.equal(calls, 1);
  const refused = async () => { throw new PresaleRouteError("dry_run_failed", { extra: { move_abort: null, reason: "external_abort" } }); };
  await assert.rejects(buildSponsoredCurveTrade({ ...dependencies, sponsor: refused }, request, ACCOUNT, SENDER, caller, "127.0.0.1"), { code: "dry_run_failed" });
  await assert.rejects(buildSponsoredCurveTrade({ ...dependencies, sponsor }, { ...request, amount: "1" }, ACCOUNT, SENDER, caller, "127.0.0.1"));
  assert.equal(calls, 1, "changed payment amounts cannot obtain sponsorship");
});

test("a curve sale atomically converts the full curve output to the chosen currency", async () => {
  const { dependencies, quote } = await fixture(SUI);
  const router = {
    ...dependencies.router,
    async findRoute(request: Parameters<typeof dependencies.router.findRoute>[0]) {
      assert.equal(request.from, SUI);
      assert.equal(request.target, USDC);
      assert.ok(request.amount > 0n && request.byAmountIn);
      return { status: "route" as const, route: { ...quote.route, amountIn: request.amount } };
    },
  };
  const input = {
    launch_id: TRADE_LAUNCH_ID, meme_type: TRADE_MEME_TYPE, direction: "sell",
    payout: "usdc", amount: "1000000000", slippage_bps: 75,
  } as const;
  const built = await buildRoutedCurveSale({ ...dependencies, router }, input, SENDER);
  assert.equal(built.payout_type, USDC);
  assert.equal(built.amount, input.amount);
  assert.equal(built.minimum_payout, minOut(quote.route.amountOut, 75).toString());
  const ptb = bcs.TransactionKind.parse(fromBase64(built.transaction_kind_bytes)).ProgrammableTransaction!;
  const sale = ptb.commands.findIndex(command => command.MoveCall?.module === "launch" && command.MoveCall.function === "sell");
  const swap = ptb.commands.findIndex(command => command.MoveCall?.function === "new_swap_context_v3");
  const output = ptb.commands.findIndex(command => command.MoveCall?.function === "confirm_swap_v3");
  assert.ok(sale >= 0 && swap > sale && output > swap);
  assert.ok(ptb.commands[swap]!.MoveCall!.arguments.some(argument => argument.Result === sale), "swap consumes the entire curve output");
  assert.deepEqual(ptb.commands.at(-1)!.TransferObjects!.objects.map(object => object.Result), [output]);
  // Sui fails the sale when the payout is smaller than the minimum the answer names.
  const check = ptb.commands.at(-3)!.SplitCoins!;
  assert.equal(check.coin.Result, output);
  assert.equal(bcs.u64().fromBase64(ptb.inputs[check.amounts[0]!.Input!]!.Pure!.bytes), built.minimum_payout);
  assert.deepEqual(ptb.commands.at(-2)!.MergeCoins, { destination: check.coin, sources: [{ $kind: "NestedResult", NestedResult: [ptb.commands.length - 3, 0] }] });
  await assert.rejects(buildRoutedCurveSale({ ...dependencies, router }, { ...input, meme_type: USDC }, SENDER));
  await assert.rejects(buildRoutedCurveSale({ ...dependencies, router }, { ...input, amount: "100000000001" }, SENDER));
  await assert.rejects(buildRoutedCurveSale({ ...dependencies, router: { ...router, findRoute: async () => ({ status: "no_route" }) } }, input, SENDER));
});
