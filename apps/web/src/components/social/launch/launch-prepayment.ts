import { bcs } from "@mysten/sui/bcs";
import type { Transaction } from "@mysten/sui/transactions";
import { fromBase64, normalizeSuiAddress, normalizeStructTag } from "@mysten/sui/utils";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import type { LaunchPostQuantumTerms } from "@blast/core/web/contracts/launch.ts";

type Data = ReturnType<Transaction["getData"]>;
type Command = Data["commands"][number];
type Argument = NonNullable<Command["MoveCall"]>["arguments"][number];

function pure(data: Data, arg: Argument | undefined) {
  const value = arg?.$kind === "Input" && data.inputs[arg.Input]?.Pure;
  if (!value) throw new Error("Missing payment input");
  return fromBase64(value.bytes);
}

function coinCall(command: Command | undefined, name: string) {
  const call = command?.MoveCall;
  return call && call.package === normalizeSuiAddress("0x2") && call.module === "coin" && call.function === name &&
    call.typeArguments.length === 1 && normalizeStructTag(call.typeArguments[0]!) === normalizeStructTag(SUI_COIN_TYPE)
    ? call.arguments : null;
}

// CoinWithBalance resolves to a gas split or an address-balance withdrawal
// with the remainder returned to the creator. Accept only these two shapes.
function paysWorker(data: Data, creator: string, terms: LaunchPostQuantumTerms) {
  const commands = data.commands;
  const nonce = commands[0]?.MoveCall;
  if (nonce?.package !== normalizeSuiAddress("0x1") || nonce.module !== "hash" || nonce.function !== "sha3_256" ||
      nonce.arguments.length !== 1 || pure(data, nonce.arguments[0]).length !== 33) return false;
  const splitIndex = commands.length === 5 ? 2 : 1;
  const split = commands[splitIndex]?.SplitCoins;
  const send = coinCall(commands.at(-1), "send_funds");
  if (!split || split.amounts.length !== 1 || bcs.U64.parse(pure(data, split.amounts[0])) !== terms.fee_mist ||
      send?.length !== 2 || bcs.Address.parse(pure(data, send[1])) !== terms.worker ||
      send[0]?.$kind !== "NestedResult" || send[0].NestedResult[0] !== splitIndex || send[0].NestedResult[1] !== 0) return false;
  if (commands.length === 3) return split.coin.$kind === "GasCoin";
  if (commands.length !== 5) return false;
  const redeem = coinCall(commands[1], "redeem_funds");
  const source = redeem?.[0];
  const withdrawal = source?.$kind === "Input" && data.inputs[source.Input]?.FundsWithdrawal;
  const change = coinCall(commands[3], "send_funds");
  return Boolean(withdrawal && withdrawal.withdrawFrom.$kind === "Sender" &&
    withdrawal.reservation.MaxAmountU64 === terms.fee_mist && split.coin.$kind === "Result" && split.coin.Result === 1 &&
    change?.length === 2 && change[0]?.$kind === "Result" && change[0].Result === 1 && bcs.Address.parse(pure(data, change[1])) === creator);
}

export function validPublishingPayment(tx: Transaction, creator: string, terms: LaunchPostQuantumTerms) {
  try {
    const data = tx.getData();
    return data.sender === creator && (data.gasData.owner ?? creator) === creator &&
      BigInt(data.gasData.budget ?? 0) <= 100_000_000n && paysWorker(data, creator, terms);
  } catch {
    return false;
  }
}
