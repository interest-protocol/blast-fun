import type { AppChain } from "@blast/core/modules/social/contracts/app-orders.ts";

import { DOLLAR_ASSETS, type BuildResult, type ChainPort, type MoveProgress, type Outcome, type Ports, type PriceRefusal } from "./chains.ts";

/**
 * Chains for tests: they keep what was sent, and say what the test tells them. Nothing leaves the process. A transaction's
 * reference is the attempt's own key.
 */
export function standInPorts() {
  const sent: string[] = [];
  const released: unknown[] = [];
  let count = 0;
  const outcomes = new Map<string, Outcome>();
  const arrivals = new Map<string, MoveProgress>();
  const balances = new Map<string, bigint>();
  const refusals: Array<Extract<BuildResult, { refused: unknown }>> = [];
  const priceRefusals: PriceRefusal[] = [];
  let lifetimeMs = 60_000;
  let clock = () => Date.now();

  const built = (pay: { assetId: string; atoms: bigint }, receive: { assetId: string; minAtoms: bigint; to: string }): BuildResult =>
    refusals.shift() ?? { payload: { type: "sui_transaction", bytes: "AA==" }, approveByMs: clock() + lifetimeMs, settledByMs: clock() + 150_000, facts: { build: ++count }, pay, receive: { ...receive, promised: true } };

  const chain = (name: AppChain): ChainPort => ({
    chain: name,
    sign: async ({ approval, key }) => (approval.type === "sui_transaction" && approval.authorization_signature === "YmFk" ? null : { reference: key, sendable: new TextEncoder().encode(JSON.stringify({ bytes: "AA==", signature: "AQ==" })) }),
    release: async ({ facts }) => { released.push(facts.build); },
    send: async ({ reference }) => { sent.push(reference); },
    outcome: async ({ reference }) => outcomes.get(reference) ?? { status: "unknown" },
    balance: async (address, assetId) => balances.get(`${address} ${assetId}`) ?? 0n,
  });
  const names: readonly AppChain[] = ["sui", "solana", "robinhood"];
  const each = <Port>(make: (name: AppChain) => Port) => Object.fromEntries(names.map((name) => [name, make(name)])) as Record<AppChain, Port>;
  const directions: ReadonlyArray<readonly [AppChain, AppChain]> = [["sui", "solana"], ["solana", "sui"], ["solana", "robinhood"], ["robinhood", "solana"]];

  const ports: Ports = {
    chains: each(chain),
    trades: each((name) => ({
      chain: name,
      price: async (ask) => priceRefusals.shift() ?? {
        receiveAtoms: ask.payAtoms * 2n, minReceiveAtoms: ask.payAtoms * 2n * BigInt(10_000 - ask.slippageBps) / 10_000n,
        blastFeeBps: ask.feeBps, blastFeeUsd: ask.payAtoms * BigInt(ask.feeBps) / 10_000n, launchpad: null, priceImpactBps: 5, blastCostUsd: 1_000n,
      },
      build: async (ask) => built(
        { assetId: ask.side === "buy" ? DOLLAR_ASSETS[name] : ask.assetId, atoms: ask.payAtoms },
        { assetId: ask.side === "buy" ? ask.assetId : DOLLAR_ASSETS[name], minAtoms: ask.minReceiveAtoms, to: ask.sender },
      ),
    })),
    sends: each((name) => ({
      chain: name,
      validRecipient: (address) => address.length > 3,
      most: async ({ sender, assetId }) => ({ atoms: balances.get(`${sender} ${assetId}`) ?? 0n }),
      least: () => 1n,
      build: async (ask) => built({ assetId: ask.assetId, atoms: ask.atoms }, { assetId: ask.assetId, minAtoms: ask.atoms, to: ask.recipient }),
    })),
    moves: directions.map(([from, to]) => ({
      from, to, minUsd: 1_000_000n,
      price: async (sendAtoms) => refusals.shift() ?? { arriveAtoms: sendAtoms - 270_000n, minArriveAtoms: sendAtoms - 300_000n, seconds: 5, promised: true, blastCostUsd: 110_000n },
      build: async (ask) => built({ assetId: DOLLAR_ASSETS[from], atoms: ask.sendAtoms }, { assetId: DOLLAR_ASSETS[to], minAtoms: ask.minArriveAtoms, to: ask.recipient }),
      progress: async ({ reference }) => arrivals.get(reference) ?? { status: "moving" },
    })),
  };
  return {
    ports, sent, released, outcomes, arrivals, balances, refusals, priceRefusals,
    setLifetime: (value: number) => { lifetimeMs = value; },
    setClock: (value: () => number) => { clock = value; },
  };
}
