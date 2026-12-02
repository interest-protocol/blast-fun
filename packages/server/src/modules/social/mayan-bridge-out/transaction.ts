import {
  addresses,
  createSwapFromSuiMoveCalls,
  getAmountOfFractionalAmount,
  nativeAddressToHexString,
  resolveInputCoin,
  type Quote,
} from "@mayanfinance/swap-sdk";
import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction } from "@mysten/sui/transactions";
import { fromBase58, fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";
import { z } from "zod";

import { MAYAN_BRIDGE_NETWORKS, mayanBridgeOutput, type MayanBridgeNetwork } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";
import {
  checkMayanBridgeOutQuote,
  MAYAN_BRIDGE_OUT_INPUTS,
  MAYAN_BRIDGE_OUT_GAS_CAP,
  staysWithinBridgeOutApproval,
  type MayanBridgeOutApproval,
  type MayanBridgeOutQuoteRequest,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";
import type { TradeRoute } from "@blast/core/modules/social/trades/cetus-route.ts";
import { evaluateTradePolicy, parseSwapTargets } from "@blast/core/modules/sponsor/policy.ts";
import type { TradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { fullnodeTradeChain, simulationBytes } from "@blast/server/modules/social/trades/chain.ts";

const EVM_FAST_MCTP = normalizeSuiAddress("0xc1062b7c5dc8e4b1df9f200fe360cdc0ed6e7741");
// PDAs registered in the Fast MCTP Sui state for the Solana program.
const SOLANA_BRIDGE_CALLER = bcs.Address.parse(fromBase58("8qYH55TzU67FbMFGT13gZd5pmfwS6jn1WXbqM67UjYMs"));
const SOLANA_BRIDGE_RECIPIENT = bcs.Address.parse(fromBase58("34CDiCbdFvtkbzn2cYsHmWXxYHYrJ8uGfgXxQSbgTnkp"));
const SUI_FAST_MCTP_PACKAGE = "0x1d2e4a268caf2c9a6cca996f9dfb5590b02628e8da5d5c92de89b386a3770af1";
// Cetus SDK 1.7.3's mainnet router and the deployed Cetus v5 and Bluefin v2
// adapters. Reconfirm package lineage and unsigned simulations before updating.
const SOURCE_SWAP_TARGETS = parseSwapTargets([
  "0xffd4058af7d6f6d66c335930cced8c91e38ec943e2392232aee27e8127e684e9::router",
  "0x256bdef56e37720bd8521ffcb484d1e5605909abb1eec7ba09b822f059b735d1::cetus",
  "0x4e7c4ba436f8fd5b3c6bb514880ccd11c5109c83c45b5e037394b94204dbbb80::bluefin",
].join(","));
const suiAddress = z.string().regex(/^0x[0-9a-f]{64}$/);
const bridgeState = z.object({
  latest_package_id: z.literal(SUI_FAST_MCTP_PACKAGE),
  cctp_mayan_caller_registry: z.object({ id: suiAddress }),
  cctp_mayan_recipient_registry: z.object({ id: suiAddress }),
});
const mayanRecipientKey = bcs.struct("MayanRecipientKey", { domain: bcs.u32(), currencyId: bcs.Address });

type CheckedTransfer = Readonly<{
  ask: MayanBridgeOutQuoteRequest;
  bridgeAsk: MayanBridgeOutQuoteRequest & { from: "USDC" };
  quote: Quote;
  approval: MayanBridgeOutApproval;
  sender: string;
  recipient: string;
  gasOwner: string;
  sourceSwap: Readonly<{ router: TradeRouter; route: TradeRoute; slippageBps: number }> | null;
}>;

type Kind = typeof bcs.TransactionKind.$inferType;
type Programmable = NonNullable<Kind["ProgrammableTransaction"]>;
type Command = Programmable["commands"][number];
type MoveCall = NonNullable<Command["MoveCall"]>;
type Argument = MoveCall["arguments"][number];

/** Check the two Sui registry entries that control where the burned USDC can be minted. */
async function checkDestinationBridge(client: ClientWithCoreApi, chain: MayanBridgeNetwork, currencyId: string, signal: AbortSignal | undefined) {
  const { domain } = MAYAN_BRIDGE_NETWORKS[chain];
  const participants = chain === "solana" ? [SOLANA_BRIDGE_CALLER, SOLANA_BRIDGE_RECIPIENT] : [EVM_FAST_MCTP, EVM_FAST_MCTP];
  const { object } = await client.core.getObject({ objectId: addresses.SUI_FAST_MCTP_STATE, include: { json: true }, signal });
  const state = bridgeState.parse(object.json);
  const fields = await Promise.all([
    client.core.getDynamicField({
      parentId: state.cctp_mayan_caller_registry.id,
      name: { type: "u32", bcs: bcs.u32().serialize(domain).toBytes() },
      signal,
    }),
    client.core.getDynamicField({
      parentId: state.cctp_mayan_recipient_registry.id,
      name: {
        type: `${SUI_FAST_MCTP_PACKAGE}::state::MayanRecipientKey`,
        bcs: mayanRecipientKey.serialize({ domain, currencyId }).toBytes(),
      },
      signal,
    }),
  ]);
  if (fields.some(({ dynamicField: { value } }, index) => value.type !== "address" || bcs.Address.parse(value.bcs) !== participants[index])) {
    throw new Error("The destination bridge contract changed");
  }
}

function pureBytes(transaction: Programmable, argument: Argument | undefined) {
  if (argument?.$kind !== "Input") return null;
  const bytes = transaction.inputs[argument.Input]?.Pure?.bytes;
  return bytes ? fromBase64(bytes) : null;
}

function argumentMatches(input: Argument | undefined, expected: Argument | undefined): boolean {
  if (!input || !expected) return false;
  return Buffer.from(bcs.Argument.serialize(input).toBytes()).equals(bcs.Argument.serialize(expected).toBytes());
}

function pureAddress(bytes: Uint8Array | null): string | null {
  return bytes ? bcs.Address.parse(bytes) : null;
}

function pureU64(bytes: Uint8Array | null): bigint | null {
  return bytes ? BigInt(bcs.u64().parse(bytes)) : null;
}

function checkOrderTerms(read: (index: number) => Uint8Array | null, quote: Quote, approval: MayanBridgeOutApproval, decimals: number) {
  const precision = Math.min(8, decimals);
  const minimum = pureU64(read(5));
  const refundFee = pureU64(read(8));
  if (pureAddress(read(4)) !== normalizeSuiAddress("0x0") || minimum === null ||
      minimum !== getAmountOfFractionalAmount(quote.minAmountOut, precision) ||
      minimum * 10n ** BigInt(decimals - precision) < approval.minimumOut || refundFee === null ||
      refundFee !== BigInt(quote.refundRelayerFee64!) ||
      approval.maximumRefundFeeUsdc === null || refundFee > approval.maximumRefundFeeUsdc ||
      pureU64(read(9)) !== BigInt(quote.deadline64)) {
    throw new Error("Unexpected bridge order terms");
  }
}

function checkBridgeFees(read: (index: number) => Uint8Array | null, quote: Quote) {
  const order = quote.hasAuction;
  const referrerBps = read(order ? 11 : 8);
  if (pureU64(read(order ? 6 : 5)) !== 0n ||
      pureAddress(read(order ? 10 : 7)) !== normalizeSuiAddress("0x0") ||
      !referrerBps || bcs.u8().parse(referrerBps) !== 0 ||
      pureU64(read(order ? 7 : 6)) !== getAmountOfFractionalAmount(quote.redeemRelayerFee, 6) ||
      pureU64(read(order ? 12 : 9)) !== BigInt(quote.circleMaxFee64!)) {
    throw new Error("Unexpected bridge fees");
  }
}

function checkBridgeTerms(kind: Programmable, call: MoveCall, transfer: CheckedTransfer, sourceCoin: Argument) {
  const { bridgeAsk, quote, recipient, approval } = transfer;
  const order = quote.hasAuction;
  const args = call.arguments;
  const read = (index: number) => pureBytes(kind, args[index]);
  const { domain, wormhole } = MAYAN_BRIDGE_NETWORKS[bridgeAsk.chain];
  const encodedDomain = read(order ? 3 : 4);
  const expectedRecipient = nativeAddressToHexString(recipient, wormhole);
  if (pureAddress(read(order ? 2 : 3)) !== normalizeSuiAddress(expectedRecipient) ||
      !encodedDomain || bcs.u32().parse(encodedDomain) !== domain) {
    throw new Error("Unexpected bridge recipient");
  }
  if (!argumentMatches(args[order ? 0 : 1], sourceCoin)) {
    throw new Error("Mayan changed the source coin");
  }
  const inTransit = BigInt(bridgeAsk.amountIn64);
  if (pureU64(read(order ? 1 : 2)) !== inTransit) throw new Error("Unexpected bridge amount");

  checkBridgeFees(read, quote);
  if (order) checkOrderTerms(read, quote, approval, mayanBridgeOutput(bridgeAsk.chain, bridgeAsk.to).decimals);
}

function commandArgs(command: Command): Argument[] {
  switch (command.$kind) {
    case "MoveCall": return command.MoveCall.arguments;
    case "TransferObjects": return [...command.TransferObjects.objects, command.TransferObjects.address];
    case "SplitCoins": return [command.SplitCoins.coin, ...command.SplitCoins.amounts];
    case "MergeCoins": return [command.MergeCoins.destination, ...command.MergeCoins.sources];
    case "MakeMoveVec": return command.MakeMoveVec.elements;
    default: throw new Error("Unexpected bridge command");
  }
}

function target(call: MoveCall): string {
  return `${call.package}::${call.module}::${call.function}`;
}

function assertReviewedKind(
  kind: Programmable,
  source: Programmable,
  sourceCoin: Argument,
  transfer: CheckedTransfer,
) {
  const { quote } = transfer;
  for (const input of kind.inputs.slice(source.inputs.length)) {
    if (input.$kind === "FundsWithdrawal") throw new Error("Unexpected balance withdrawal");
    if (input.$kind === "Object" && (input.Object.Receiving || input.Object.ImmOrOwnedObject)) {
      throw new Error("Unexpected bridge object");
    }
  }

  const module = quote.hasAuction ? "create_order" : "bridge";
  const [prepare, originate, burn, handle, complete, log] = kind.commands.slice(-6).map((command) => command.MoveCall);
  const approved = [
    `${SUI_FAST_MCTP_PACKAGE}::${module}::${quote.hasAuction ? "prepare_create_order" : "prepare_bridge"}`,
    `${SUI_FAST_MCTP_PACKAGE}::${module}::${module}`,
    `${addresses.SUI_CCTP_V2_TOKEN_PACKAGE_ID}::deposit_for_burn::deposit_for_burn_with_package_auth`,
    `${addresses.SUI_CCTP_V2_HANDLER_PACKAGE_ID}::handler::burn`,
    `${addresses.SUI_CCTP_V2_TOKEN_PACKAGE_ID}::deposit_for_burn::complete_burn`,
    `${SUI_FAST_MCTP_PACKAGE}::bridge::log_initialize_fast_mctp`,
  ];
  if ([prepare, originate, burn, handle, complete, log].some((call, index) => !call || target(call) !== approved[index])) {
    throw new Error("Unexpected Mayan bridge calls");
  }

  checkBridgeTerms(kind, prepare!, transfer, sourceCoin);

  if (kind.commands.some((command) => commandArgs(command).some((argument) => argument.$kind === "GasCoin"))) {
    throw new Error("Bridge uses the sponsor's gas coin");
  }
  if (kind.commands.length !== source.commands.length + approved.length) {
    throw new Error("Unexpected commands between funding and bridge");
  }
}

/** Build and simulate without any signing or execution. Sponsorship happens only after this succeeds. */
export async function prepareMayanBridgeOutKind(transfer: CheckedTransfer, client: ClientWithCoreApi, signal?: AbortSignal): Promise<Uint8Array> {
  const { ask, bridgeAsk, quote, recipient, approval, sourceSwap } = transfer;
  const facts = checkMayanBridgeOutQuote(quote, bridgeAsk, Date.now());
  if (approval.minimumOut <= 0n || !facts || !staysWithinBridgeOutApproval(facts, approval)) {
    throw new Error("The bridge quote changed");
  }
  const sender = normalizeSuiAddress(transfer.sender);
  const gasOwner = normalizeSuiAddress(transfer.gasOwner);
  if (sender === gasOwner) throw new Error("The bridge gas owner must be separate");
  const tx = new Transaction();
  tx.setSender(sender);
  tx.setGasOwner(gasOwner);
  // The SDK uses Sui 2 types. Its resolver and builder interoperate with the Sui 3 client
  // and transaction on this path. Cross back through the documented transaction JSON.
  const mayanClient = client as unknown as Parameters<typeof createSwapFromSuiMoveCalls>[5];
  const mayanTx = tx as unknown as Parameters<typeof resolveInputCoin>[4];
  const amount = BigInt(ask.amountIn64);
  const bridgeAmount = BigInt(bridgeAsk.amountIn64);
  if (ask.chain !== bridgeAsk.chain || ask.to !== bridgeAsk.to ||
      (ask.from === "SUI" ? sourceSwap?.route.amountIn !== amount : sourceSwap !== null || bridgeAmount !== amount)) {
    throw new Error("The funding route changed");
  }
  const inputType = MAYAN_BRIDGE_OUT_INPUTS[ask.from].contract;
  let input = await resolveInputCoin(amount, sender, inputType, mayanClient, mayanTx);
  if (sourceSwap) {
    const { router, route, slippageBps } = sourceSwap;
    // Use the same sponsored exact-in swap builder as Blast trades. Keep
    // only the quoted USDC for the bridge, and return any surplus on Sui.
    const usdc = await router.appendSwap(tx, route, input, slippageBps);
    const [bridgeCoin] = tx.splitCoins(usdc, [bridgeAmount]);
    tx.transferObjects([usdc], sender);
    input = bridgeCoin!;
  }
  const funding = bcs.TransactionKind.parse(await tx.build({ client, onlyTransactionKind: true }));
  if (sourceSwap && !evaluateTradePolicy({ kind: funding, sender, swapTargets: SOURCE_SWAP_TARGETS, fee: null }).allowed) {
    throw new Error("The Sui swap is outside the approved trade policy");
  }
  const source = funding.ProgrammableTransaction!;
  await checkDestinationBridge(client, ask.chain, quote.fastMctpInputCurrencyId!, signal);
  const built = await createSwapFromSuiMoveCalls(quote, sender, recipient, null, null, mayanClient, {
    builtTransaction: mayanTx,
    inputCoin: { result: input },
  });
  signal?.throwIfAborted();
  const decoded = Transaction.from(await built.toJSON());
  decoded.setSenderIfNotSet(sender);
  const bytes = await decoded.build({ client, onlyTransactionKind: true });
  const kind = bcs.TransactionKind.parse(bytes).ProgrammableTransaction;
  if (!kind) throw new Error("The bridge returned no programmable transaction");
  // Compare the signed fields after both SDK versions have normalized the inputs.
  if (decoded.getData().sender !== sender ||
      JSON.stringify(kind.inputs.slice(0, source.inputs.length)) !== JSON.stringify(source.inputs) ||
      JSON.stringify(kind.commands.slice(0, source.commands.length)) !== JSON.stringify(source.commands)) {
    throw new Error("The bridge changed the funding instructions");
  }
  const sourceCoin = bcs.Argument.parse(bcs.Argument.serialize(input).toBytes());
  assertReviewedKind(kind, source, sourceCoin, { ...transfer, sender });

  await checkBridgeSimulation({ bytes, sender, gasOwner, inputType, amount }, client, signal);
  return bytes;
}

async function checkBridgeSimulation({ bytes, sender, gasOwner, inputType, amount }: Readonly<{
  bytes: Uint8Array;
  sender: string;
  gasOwner: string;
  inputType: string;
  amount: bigint;
}>, client: ClientWithCoreApi, signal?: AbortSignal) {
  const chain = fullnodeTradeChain(client);
  const price = await chain.referenceGasPrice(signal);
  const simulation = await chain.simulate(simulationBytes({ kind: bytes, sender, gasOwner, price, budget: MAYAN_BRIDGE_OUT_GAS_CAP }), signal);
  const changes = simulation.Transaction?.balanceChanges;
  if (simulation.$kind !== "Transaction" || !changes || !simulation.Transaction?.effects?.status.success) {
    throw new Error("The bridge could not be simulated");
  }
  const normalizedInputType = normalizeStructTag(inputType);
  let inputDelta = 0n;
  for (const change of changes) {
    if (normalizeSuiAddress(change.address) !== sender) continue;
    const delta = BigInt(change.amount);
    if (normalizeStructTag(change.coinType) === normalizedInputType) inputDelta += delta;
    else if (delta < 0n) throw new Error("The bridge spends another coin");
  }
  if (inputDelta !== -amount) throw new Error("The bridge spends the wrong amount");
}
