import { bcs } from "@mysten/sui/bcs";
import type { ClientWithCoreApi } from "@mysten/sui/client";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { deriveObjectID, fromBase64, normalizeStructTag, normalizeSuiAddress } from "@mysten/sui/utils";

/**
 * A retardio.fun vault action the Blast agent built for the owner's Main
 * wallet to sign as the AI wallet, through Sui address aliases. The agent
 * sends only the transaction bytes, in the URL fragment so no server sees
 * them. Nothing in the link is trusted: the bytes are checked here against
 * the same rules the agent signs under (blast-agent
 * `checkOwnerTransaction`), and Main must be in the sender's alias set on
 * chain before it signs.
 */

const RETARDIO_VAULT_PACKAGE = "0x844091722d1b6f1e0a782e64a884b50fca7bc418cdc4e377e479ab149495e843";

/** The retardio.fun vault package and the limits the agent builds under. */
export const OWNER_ACTION_POLICY = {
  package: normalizeSuiAddress(RETARDIO_VAULT_PACKAGE),
  chain: "4btiuiMPvEENsttpZC7CZ53DruC3MAgfznDbASZ7DR6S",
  maxGasBudget: 50_000_000n,
  maxGasPrice: 100_000n,
} as const;

export type OwnerAction =
  | Readonly<{ kind: "withdraw"; vault: string; amount: bigint }>
  | Readonly<{ kind: "revoke"; vault: string; venueType: string; quoteType: string }>;

export type CheckedAction = Readonly<{
  action: OwnerAction;
  /** The AI wallet: sender and gas owner. */
  sender: string;
  digest: string;
  minEpoch: bigint;
  maxEpoch: bigint;
  gasBudget: bigint;
}>;

/** The transaction bytes in `#tx=<encoded base64>`; null when absent or malformed. */
export function fragmentBytes(hash: string): Uint8Array | null {
  // URLSearchParams reads an unencoded "+" as a space; base64 has no spaces.
  const value = new URLSearchParams(hash.replace(/^#/, "")).get("tx")?.replaceAll(" ", "+");
  if (!value || value.length > 4096) return null;
  try {
    return fromBase64(value);
  } catch {
    return null;
  }
}

function u64(bytes: Uint8Array): bigint {
  let value = 0n;
  for (let i = bytes.length - 1; i >= 0; i -= 1) value = (value << 8n) | BigInt(bytes[i] ?? 0);
  return value;
}

type TxData = ReturnType<Transaction["getData"]>;
type Policy = Readonly<{ package: string; chain: string; maxGasBudget: bigint; maxGasPrice: bigint }>;
type MoveCall = Extract<TxData["commands"][number], { $kind: "MoveCall" }>["MoveCall"];

/** The transaction data, only when the bytes are its canonical encoding. */
function canonicalData(bytes: Uint8Array): TxData | null {
  try {
    const data = Transaction.from(bytes).getData();
    const again = TransactionDataBuilder.restore(data).build();
    return again.length === bytes.length && again.every((byte, i) => byte === bytes[i]) ? data : null;
  } catch {
    return null;
  }
}

/** The sender and gas budget when the sender pays its own gas within the limits. */
function checkGas(data: TxData, policy: Policy): Readonly<{ sender: string; budget: bigint }> | null {
  const sender = data.sender ? normalizeSuiAddress(data.sender) : null;
  const gas = data.gasData;
  const budget = gas.budget === null ? 0n : BigInt(gas.budget);
  const price = gas.price === null ? 0n : BigInt(gas.price);
  if (!sender || !gas.owner || normalizeSuiAddress(gas.owner) !== sender) return null;
  const inBounds = budget > 0n && budget <= policy.maxGasBudget && price > 0n && price <= policy.maxGasPrice;
  return inBounds ? { sender, budget } : null;
}

/** The epoch window: this chain, no timestamps, at most two epochs. */
function checkEpochs(data: TxData, policy: Policy): Readonly<{ minEpoch: bigint; maxEpoch: bigint }> | null {
  const valid = data.expiration?.$kind === "ValidDuring" ? data.expiration.ValidDuring : null;
  if (!valid || valid.chain !== policy.chain || valid.minTimestamp !== null || valid.maxTimestamp !== null) return null;
  if (valid.minEpoch === null || valid.maxEpoch === null) return null;
  const minEpoch = BigInt(valid.minEpoch);
  const maxEpoch = BigInt(valid.maxEpoch);
  return maxEpoch >= minEpoch && maxEpoch <= minEpoch + 1n ? { minEpoch, maxEpoch } : null;
}

/** The one vault call, with the vault as mutable shared input 0 and first argument. */
function vaultCall(data: TxData, policy: Policy): Readonly<{ call: MoveCall; vault: string }> | null {
  const [command, ...rest] = data.commands;
  const call = command?.$kind === "MoveCall" ? command.MoveCall : null;
  if (rest.length || !call || normalizeSuiAddress(call.package) !== policy.package || call.module !== "vault") return null;
  const input = data.inputs[0];
  const shared = input?.$kind === "Object" && input.Object.$kind === "SharedObject" ? input.Object.SharedObject : null;
  const first = call.arguments[0];
  if (!shared?.mutable || first?.$kind !== "Input" || first.Input !== 0) return null;
  return { call, vault: normalizeSuiAddress(shared.objectId) };
}

function withdrawAction(data: TxData, call: MoveCall, vault: string): OwnerAction | null {
  const second = call.arguments[1];
  const amountInput = data.inputs[1];
  const raw = amountInput?.$kind === "Pure" ? fromBase64(amountInput.Pure.bytes) : null;
  const shaped = call.typeArguments.length === 0 && call.arguments.length === 2 && data.inputs.length === 2;
  if (!shaped || second?.$kind !== "Input" || second.Input !== 1 || raw?.length !== 8) return null;
  const amount = u64(raw);
  return amount > 0n ? { kind: "withdraw", vault, amount } : null;
}

function revokeAction(data: TxData, call: MoveCall, vault: string): OwnerAction | null {
  const [venueType, quoteType] = call.typeArguments;
  if (call.typeArguments.length !== 2 || call.arguments.length !== 1 || data.inputs.length !== 1 || !venueType || !quoteType) return null;
  try {
    return { kind: "revoke", vault, venueType: normalizeStructTag(venueType), quoteType: normalizeStructTag(quoteType) };
  } catch {
    // A primitive or vector type argument is no venue or coin.
    return null;
  }
}

/**
 * The action these bytes carry, or null unless they are exactly one vault
 * withdrawal or strategy revoke of the pinned package, sent and paid for by
 * one address, within the gas limits, on mainnet.
 */
export function checkOwnerAction(bytes: Uint8Array, policy: Policy = OWNER_ACTION_POLICY): CheckedAction | null {
  const data = canonicalData(bytes);
  const gas = data ? checkGas(data, policy) : null;
  const epochs = data ? checkEpochs(data, policy) : null;
  const target = data ? vaultCall(data, policy) : null;
  if (!data || !gas || !epochs || !target) return null;
  const { call, vault } = target;
  const action = call.function === "withdraw" ? withdrawAction(data, call, vault)
    : call.function === "revoke_strategy" ? revokeAction(data, call, vault)
    : null;
  if (!action) return null;
  return { action, sender: gas.sender, digest: TransactionDataBuilder.getDigestFromBytes(bytes), ...epochs, gasBudget: gas.budget };
}

const AddressAliases = bcs.struct("AddressAliases", {
  id: bcs.Address,
  aliases: bcs.struct("VecSet<address>", { contents: bcs.vector(bcs.Address) }),
});

/**
 * The object holding an address's alias set, derived under Sui's
 * AddressAliasState (0xa). The SDK's `getAddressAliases` reads the same
 * object; reading it here lets one `getObjects` also check the vault, and
 * does not depend on the SDK release that added it.
 */
export function aliasSetId(address: string): string {
  return deriveObjectID(
    normalizeSuiAddress("0xa"),
    "0x2::address_alias::AliasKey",
    bcs.Address.serialize(normalizeSuiAddress(address)).toBytes(),
  );
}

export type ChainView = Readonly<{
  epoch: bigint;
  /** The addresses that may sign as the sender; null when it never enabled aliases. */
  aliases: readonly string[] | null;
  /** The vault's owner when it is the pinned package's Vault; null otherwise. */
  vaultOwner: string | null;
}>;

const vaultFields = bcs.struct("VaultHead", { id: bcs.Address, owner: bcs.Address });

/** Reads the epoch, the sender's alias set and the vault in one pass. */
export async function readChain(client: ClientWithCoreApi, checked: CheckedAction, policy: Policy = OWNER_ACTION_POLICY): Promise<ChainView> {
  const setId = aliasSetId(checked.sender);
  const [{ systemState }, { objects }] = await Promise.all([
    client.core.getCurrentSystemState(),
    client.core.getObjects({ objectIds: [setId, checked.action.vault], include: { content: true } }),
  ]);
  const [set, vault] = objects;
  let aliases: readonly string[] | null = null;
  if (set && !(set instanceof Error)) {
    const owner = set.owner.$kind === "ConsensusAddressOwner" ? normalizeSuiAddress(set.owner.ConsensusAddressOwner.owner) : null;
    if (normalizeStructTag(set.type) !== normalizeStructTag("0x2::address_alias::AddressAliases") || owner !== checked.sender || !set.content) {
      throw new Error("Unexpected alias set");
    }
    aliases = AddressAliases.parse(set.content).aliases.contents.map((item) => normalizeSuiAddress(item));
  } else if (set instanceof Error && !("reason" in set && set.reason === "notFound")) {
    throw set;
  }
  if (!vault || (vault instanceof Error && !("reason" in vault && vault.reason === "notFound"))) {
    throw vault ?? new Error("No vault read");
  }
  let vaultOwner: string | null = null;
  if (!(vault instanceof Error) && vault.content && vault.owner.$kind === "Shared" &&
      normalizeStructTag(vault.type) === normalizeStructTag(`${policy.package}::vault::Vault`)) {
    // Vault starts with `id: UID, owner: address`; the rest is not needed here.
    vaultOwner = normalizeSuiAddress(vaultFields.parse(vault.content.slice(0, 64)).owner);
  }
  return { epoch: BigInt(systemState.epoch), aliases, vaultOwner };
}

export type Readiness =
  | Readonly<{ kind: "ready" }>
  | Readonly<{ kind: "account" | "stale" | "vault" | "alias" }>;

/**
 * Whether `signer` (the signed-in Main) may sign now: the sender is the
 * signed-in account's own AI wallet, the bytes were built in this epoch (their gas reservation lives only in it), the vault is the
 * sender's, and `signer` is in the sender's alias set.
 */
export function readiness(checked: CheckedAction, chain: ChainView, signer: string, aiWallet: string | null): Readiness {
  if (!aiWallet || normalizeSuiAddress(aiWallet) !== checked.sender) return { kind: "account" };
  if (chain.epoch !== checked.minEpoch) return { kind: "stale" };
  if (chain.vaultOwner !== checked.sender) return { kind: "vault" };
  const me = normalizeSuiAddress(signer);
  return me !== checked.sender && chain.aliases?.includes(me) ? { kind: "ready" } : { kind: "alias" };
}

const MIST_PER_SUI = 1_000_000_000n;

/** Exact SUI from MIST, without trailing zeros: 1500000000n reads "1.5". */
export function suiText(mist: bigint): string {
  const whole = mist / MIST_PER_SUI;
  const fraction = (mist % MIST_PER_SUI).toString().padStart(9, "0").replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString("en-US")}.${fraction}` : whole.toLocaleString("en-US");
}

/** A Move type as `module::Name`, without its address or type parameters: `0x…::blast::Blast<…>` reads "blast::Blast". */
export function typeName(type: string): string {
  const [, module, name] = type.replace(/<.*$/s, "").split("::");
  return module && name ? `${module}::${name}` : type;
}
