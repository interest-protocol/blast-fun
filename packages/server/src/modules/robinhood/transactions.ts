import { coinWithBalance, Transaction } from "@mysten/sui/transactions";
import { getAddress, Interface, ZeroAddress } from "ethers";

import { COIN_TYPE, SUI_OBJECT_ID_PATTERN } from "@blast/core/lib/sui/ids.ts";
import { contribute, type CampaignBinding } from "@blast/core/modules/robinhood/campaign.ts";

// Offline construction only. Inputs must come from the pinned release and fresh reads.
// These functions never request signatures or accept a destination from an HTTP handler.
export function donation(binding: CampaignBinding, raised: bigint, amount: bigint) {
  contribute(binding.budget, raised, amount);
  if (!COIN_TYPE.test(binding.payment.type) || !COIN_TYPE.test(binding.meme) || !SUI_OBJECT_ID_PATTERN.test(binding.packageId) ||
      !SUI_OBJECT_ID_PATTERN.test(binding.campaignId)) throw new Error("Invalid campaign");
  const tx = new Transaction();
  const payment = tx.add(coinWithBalance({ type: binding.payment.type, balance: amount, useGasCoin: false }));
  tx.moveCall({
    target: binding.packageId + "::blast_expansion::donate",
    typeArguments: [binding.meme, binding.payment.type],
    arguments: [tx.object(binding.campaignId), payment],
  });
  return tx;
}

/** Requires the one-use capability owned by the worker for this campaign. */
export function dispatch(binding: CampaignBinding, workerCap: string) {
  if (!SUI_OBJECT_ID_PATTERN.test(workerCap)) throw new Error("Invalid worker capability");
  const tx = new Transaction();
  tx.setSender(binding.worker);
  tx.moveCall({
    target: binding.packageId + "::blast_expansion::dispatch",
    typeArguments: [binding.meme, binding.payment.type],
    arguments: [tx.object(binding.campaignId), tx.object(workerCap)],
  });
  return tx;
}

/** Build only after independent verification. Sui accepts universal 32-byte addresses. */
export function settle(binding: CampaignBinding, verifierCap: string, token: string, pool: string, evidence: Uint8Array) {
  addresses(token, pool, binding.quoteToken);
  if (!SUI_OBJECT_ID_PATTERN.test(verifierCap) || evidence.length !== 32 || !evidence.some(Boolean)) {
    throw new Error("Invalid certification");
  }
  const tx = new Transaction();
  tx.setSender(binding.verifier);
  tx.moveCall({
    target: binding.packageId + "::blast_expansion::settle",
    typeArguments: [binding.meme, binding.payment.type],
    arguments: [
      tx.object(binding.campaignId), tx.object(verifierCap), tx.object(binding.registryId),
      tx.pure.address(token), tx.pure.address(pool), tx.pure.vector("u8", evidence),
    ],
  });
  return tx;
}

const erc20 = new Interface(["function approve(address spender,uint256 amount)"]);
const ntt = new Interface(["function transfer(uint256 amount,uint16 recipientChain,bytes32 recipient) payable returns (uint64)"]);
const positions = new Interface([
  "function createAndInitializePoolIfNecessary(address,address,uint24,uint160) payable returns (address)",
  "function mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256)) payable returns (uint256,uint128,uint256,uint256)",
  "function multicall(bytes[]) payable returns (bytes[])",
]);

function addresses(...values: string[]) {
  const normalized = values.map(getAddress);
  if (new Set(normalized).size !== values.length || normalized.includes(ZeroAddress)) throw new Error("Invalid route");
}

function call(to: string, data: string, value = 0n) {
  return { chainId: 4663, to: getAddress(to), data, value } as const;
}

function approve(token: string, spender: string, amount: bigint) {
  return call(token, erc20.encodeFunctionData("approve", [spender, amount]));
}

/** NTT's three-argument transfer disables queuing. Sui's Wormhole ID is 21.
 * Quote delivery for the same recipient chain and 0x00 instructions before simulation.
 */
export function returnToSui(
  route: Readonly<{ token: string; manager: string; decimals: number; suiDecimals: number }>,
  recipient: string, amount: bigint, deliveryWei: bigint,
) {
  addresses(route.token, route.manager);
  if (!SUI_OBJECT_ID_PATTERN.test(recipient) || BigInt(recipient) === 0n ||
      !Number.isInteger(route.decimals) || route.decimals < 0 || route.decimals > 18 ||
      route.decimals !== route.suiDecimals || amount <= 0n || amount >= (1n << 64n) || deliveryWei < 0n) throw new RangeError("Invalid transfer");
  const quantum = 10n ** BigInt(Math.max(0, route.decimals - 8));
  if (amount % quantum !== 0n) throw new RangeError("Unrepresentable amount");
  return [
    approve(route.token, route.manager, amount),
    call(route.manager, ntt.encodeFunctionData("transfer", [amount, 21, recipient]), deliveryWei),
  ];
}

type Seed = Readonly<{
  token: string;
  weth: string;
  positionManager: string;
  locker: string;
  tokenAtoms: bigint;
  wethWei: bigint;
  // Independently quoted Sui price in sorted token1/token0 raw units.
  sqrtPriceX96: bigint;
  deadlineSeconds: number;
}>;

/** Draft one atomic V3 initialize + full-range mint, with separate exact approval
 * and cleanup calls. Simulate all calls, including both minimums, before signing.
 * Existing pools may ignore the initialization price. Never assume a quote filled.
 */
export function seedPosition(seed: Seed, nowSeconds: number) {
  const { token, weth, positionManager, locker, tokenAtoms, wethWei, sqrtPriceX96, deadlineSeconds } = seed;
  addresses(token, weth, positionManager, locker);
  if (!Number.isSafeInteger(nowSeconds) || !Number.isSafeInteger(deadlineSeconds) ||
      sqrtPriceX96 < 4_295_128_739n || sqrtPriceX96 >= 1461446703485210103287273052203988822378723970342n ||
      deadlineSeconds <= nowSeconds || deadlineSeconds > nowSeconds + 120 ||
      tokenAtoms <= 0n || wethWei <= 0n) throw new RangeError("Invalid seed");
  const tokenFirst = BigInt(token) < BigInt(weth);
  const [a, b] = tokenFirst ? [token, weth] : [weth, token];
  const [x, y] = tokenFirst ? [tokenAtoms, wethWei] : [wethWei, tokenAtoms];
  const fee = 10_000;
  const init = positions.encodeFunctionData("createAndInitializePoolIfNecessary", [a, b, fee, sqrtPriceX96]);
  const mint = positions.encodeFunctionData("mint", [[
    a, b, fee, -887200, 887200, x, y, x - x / 100n, y - y / 100n, locker, deadlineSeconds,
  ]]);
  return [
    approve(a, positionManager, x), approve(b, positionManager, y),
    call(positionManager, positions.encodeFunctionData("multicall", [[init, mint]])),
    approve(a, positionManager, 0n), approve(b, positionManager, 0n),
  ];
}
