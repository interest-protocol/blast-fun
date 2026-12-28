import assert from "node:assert/strict";
import test from "node:test";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { TransactionDataBuilder } from "@mysten/sui/transactions";

import { USDC_COIN_TYPE } from "./coin-types.ts";
import { buildGaslessWithdrawal, SmallChangeError, withdrawTransaction } from "./withdraw-transaction.ts";

const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const SENDER = `0x${"1a".repeat(32)}`;
const RECIPIENT = `0x${"a3".repeat(32)}`;

type Held = Readonly<{ pages: readonly (readonly bigint[])[]; addressBalance?: bigint }>;
const total = (coins: readonly bigint[]) => coins.reduce((sum, coin) => sum + coin, 0n);
const objectId = (page: number, at: number) => `0x${`${page}${at}`.padStart(64, "d")}`;

/** A wallet that holds these USDC coins, page by page, and this address balance. */
function wallet({ pages, addressBalance = 0n }: Held) {
  const coinBalance = total(pages.flat());
  let reads = 0;
  const client = { core: {
    resolveTransactionPlugin: () => undefined,
    getCurrentSystemState: async () => ({ systemState: { epoch: "100" } }),
    getChainIdentifier: async () => ({ chainIdentifier: DIGEST }),
    getBalance: async ({ coinType }: { coinType: string }) => ({
      balance: { coinType, balance: `${coinBalance + addressBalance}`, coinBalance: `${coinBalance}`, addressBalance: `${addressBalance}` },
    }),
    listCoins: async ({ coinType, cursor }: { coinType: string; cursor?: string | null }) => {
      reads += 1;
      const page = Number(cursor ?? 0);
      return {
        objects: (pages[page] ?? []).map((balance, at) => ({ objectId: objectId(page, at), version: "11", digest: DIGEST, balance: `${balance}`, type: `0x2::coin::Coin<${coinType}>` })),
        hasNextPage: page + 1 < pages.length, cursor: String(page + 1),
      };
    },
  } } as unknown as ClientWithCoreApi;
  return { client, reads: () => reads };
}

const build = (held: Held, atoms: bigint) =>
  buildGaslessWithdrawal(wallet(held).client, withdrawTransaction({ coinType: USDC_COIN_TYPE, atoms, recipient: RECIPIENT }, SENDER));

/** What the built bytes leave of the coins they use, read from the bytes alone. */
function changeOf(bytes: Uint8Array, { pages }: Held, atoms: bigint): bigint {
  const { inputs } = TransactionDataBuilder.fromBytes(bytes);
  const balances = new Map(pages.flatMap((coins, page) => coins.map((coin, at) => [objectId(page, at), coin] as const)));
  const used = total(inputs.flatMap(({ Object: object }) => (object?.ImmOrOwnedObject ? [balances.get(object.ImmOrOwnedObject.objectId)!] : [])));
  const reserved = total(inputs.flatMap(({ FundsWithdrawal: funds }) => (funds ? [BigInt(funds.reservation.MaxAmountU64)] : [])));
  return used + reserved - atoms;
}

test("a USDC withdrawal that leaves less change than Sui takes is refused, with amounts that work", async () => {
  for (const [held, atoms, more, less] of [
    [{ pages: [[1_005_000n]] }, 1_000_000n, 1_005_000n, 995_000n],
    [{ pages: [[1_000_001n]] }, 1_000_000n, 1_000_001n, 990_001n],
    // Every coin of a page is used, also one that isn't needed.
    [{ pages: [[1_000_000n, 5_000n]] }, 1_000_000n, 1_005_000n, 995_000n],
    [{ pages: [[600_000n], [409_999n]] }, 1_000_000n, 1_009_999n, 999_999n],
    // Leaving one cent would need the first page alone, so the most without the second page it is.
    [{ pages: [[999_000n], [6_000n]] }, 1_000_000n, 1_005_000n, 999_000n],
    [{ pages: [[995_000n, 4_000n], [6_000n, 1_000n]], addressBalance: 500n }, 1_000_000n, 1_006_000n, 999_500n],
    [{ pages: [[1_005_000n]], addressBalance: 500_000n }, 1_000_000n, 1_005_000n, 995_000n],
    [{ pages: [[15_000n]] }, 10_000n, 15_000n, null],
  ] as const) {
    await assert.rejects(build(held, atoms), (error) => {
      assert.ok(error instanceof SmallChangeError, String(error));
      assert.deepEqual([error.more, error.less], [more, less]);
      return true;
    });
    for (const works of [more, less]) {
      if (works === null) continue;
      const change = changeOf(await build(held, works), held, works);
      assert.ok(change === 0n || change >= 10_000n, `${works} leaves ${change}`);
    }
  }
});

test("a USDC withdrawal that leaves nothing, a cent or more, or an address balance, is built with one read of the coins", async () => {
  for (const [held, atoms, change] of [
    [{ pages: [[1_000_000n]] }, 1_000_000n, 0n],
    [{ pages: [[1_010_000n]] }, 1_000_000n, 10_000n],
    [{ pages: [[1_005_000n, 5_000n]] }, 1_000_000n, 10_000n],
    [{ pages: [[600_000n, 400_000n], [5_000n]] }, 1_000_000n, 0n],
    [{ pages: [[]], addressBalance: 1_005_000n }, 1_000_000n, 0n],
    [{ pages: [[600_000n]], addressBalance: 405_000n }, 1_000_000n, 0n],
    [{ pages: [[1_005_000n]], addressBalance: 1_000_000n }, 1_000_000n, 0n],
  ] as const) {
    const { client, reads } = wallet(held);
    const bytes = await buildGaslessWithdrawal(client, withdrawTransaction({ coinType: USDC_COIN_TYPE, atoms, recipient: RECIPIENT }, SENDER));
    assert.deepEqual([changeOf(bytes, held, atoms), reads()], [change, 1]);
  }
});

test("a refused transaction can't be built again", async () => {
  const { client } = wallet({ pages: [[1_005_000n]] });
  const transaction = withdrawTransaction({ coinType: USDC_COIN_TYPE, atoms: 1_000_000n, recipient: RECIPIENT }, SENDER);
  await assert.rejects(buildGaslessWithdrawal(client, transaction), SmallChangeError);
  await assert.rejects(buildGaslessWithdrawal(client, transaction), /built once/);
});

test("whatever the coins, a build leaves an allowed change or names amounts that do", async () => {
  // A fixed sequence of numbers, so a failure comes back.
  let seed = 7n;
  const next = (below: bigint) => (seed = (seed * 48_271n) % 2_147_483_647n) % below;
  let refused = 0;
  for (let run = 0; run < 400; run += 1) {
    const pages = Array.from({ length: 1 + Number(next(3n)) }, () => Array.from({ length: 1 + Number(next(3n)) }, () => 1n + next(20_000n)));
    const held = { pages, addressBalance: next(2n) * next(20_000n) };
    const all = total(pages.flat()) + held.addressBalance;
    if (all < 10_000n) continue;
    const atoms = 10_000n + next(all - 9_999n);
    const check = async (amount: bigint) => {
      const change = changeOf(await build(held, amount), held, amount);
      assert.ok(change === 0n || change >= 10_000n, `run ${run}: ${amount} leaves ${change}`);
    };
    const error = await check(atoms).then(() => null, (reason: unknown) => reason);
    if (error === null) continue;
    assert.ok(error instanceof SmallChangeError, String(error));
    refused += 1;
    for (const works of [error.more, error.less]) if (works !== null) await check(works);
  }
  assert.ok(refused > 50, String(refused));
});
