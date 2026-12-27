import {
  AccountRole,
  address,
  appendTransactionMessageInstructions,
  blockhash,
  compileTransaction,
  compressTransactionMessageUsingAddressLookupTables,
  createTransactionMessage,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getCompiledTransactionMessageEncoder,
  isSignerRole,
  isWritableRole,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  type Instruction,
} from "@solana/kit";

import { ASSOCIATED_TOKEN, COMPUTE_BUDGET, readNumber, sameBytes, SYSTEM, type SolanaInstruction } from "./programs.ts";

/** What lookup tables hold, by the table's address. */
export type SolanaTables = Readonly<Record<string, readonly string[]>>;

/** Solana's limit for a whole version 0 transaction. */
export const MAX_TRANSACTION_BYTES = 1_232;
const SIGNATURE_BYTES = 64;
/** Blast's place comes first, because it pays the network fee, then the person's and any one-time key's. Ours. */
const MAX_SIGNERS = 4;
export const MAX_UNITS = 1_400_000;
/** The most Blast pays on top of the base fee for one transaction. Ours. */
export const MAX_PRIORITY_LAMPORTS = 300_000n;
/** Each new account costs Blast a deposit that later belongs to the person. */
const MAX_OPENED_ACCOUNTS = 3;

/**
 * Programs of other companies that open an account at Blast's cost, and the one place where Blast's wallet stands in
 * their instructions. What they take is bounded by the dry run, so only a program we have read belongs here.
 */
const DEPOSIT_PLACES: ReadonlyMap<string, number> = new Map();

/** Nobody can use this address, so it stands in a table where a coin's account must not be looked up. */
const NOBODY = "1nc1nerator11111111111111111111111111111111";

const toKit = ({ programId, accounts, data }: SolanaInstruction): Instruction => ({
  programAddress: address(programId),
  accounts: accounts.map(({ pubkey, isSigner, isWritable }) => ({
    address: address(pubkey),
    role: isSigner
      ? isWritable ? AccountRole.WRITABLE_SIGNER : AccountRole.READONLY_SIGNER
      : isWritable ? AccountRole.WRITABLE : AccountRole.READONLY,
  })),
  data,
});

const fromKit = ({ programAddress, accounts, data }: Instruction): SolanaInstruction => ({
  programId: programAddress,
  accounts: (accounts ?? []).map((account) => ({
    pubkey: account.address, isSigner: isSignerRole(account.role), isWritable: isWritableRole(account.role),
  })),
  data: new Uint8Array(data ?? []),
});

const kitTables = (tables: SolanaTables) =>
  Object.fromEntries(Object.entries(tables).map(([table, held]) => [address(table), held.map((item) => address(item))]));

/** `open` addresses stay in the message itself, so the phone can read them without asking anybody. */
export function compileMessage(ask: Readonly<{
  payer: string;
  instructions: readonly SolanaInstruction[];
  tables: SolanaTables;
  open: readonly string[];
  blockhash: string;
  lastBlockHeight: bigint;
}>): Uint8Array {
  const open = new Set(ask.open);
  const tables = kitTables(Object.fromEntries(
    Object.entries(ask.tables).map(([table, held]) => [table, held.map((item) => (open.has(item) ? NOBODY : item))]),
  ));
  const plain = appendTransactionMessageInstructions(ask.instructions.map(toKit), createTransactionMessage({ version: 0 }));
  const short = compressTransactionMessageUsingAddressLookupTables(plain, tables);
  const lifetime = { blockhash: blockhash(ask.blockhash), lastValidBlockHeight: ask.lastBlockHeight };
  const message = setTransactionMessageLifetimeUsingBlockhash(lifetime, setTransactionMessageFeePayer(address(ask.payer), short));
  return new Uint8Array(compileTransaction(message).messageBytes);
}

/** The version byte comes first, then how many must sign. */
const signersOf = (message: Uint8Array) => message[1] ?? 0;
export const transactionBytes = (message: Uint8Array) => 1 + signersOf(message) * SIGNATURE_BYTES + message.length;

/** The whole transaction. `signatures` are in the order of the signers; a missing one is 64 zero bytes. */
export function wireTransaction(message: Uint8Array, signatures: readonly (Uint8Array | undefined)[] = []): Uint8Array {
  const wire = new Uint8Array(transactionBytes(message));
  wire[0] = signersOf(message);
  signatures.forEach((signature, place) => signature && wire.set(signature, 1 + place * SIGNATURE_BYTES));
  wire.set(message, wire.length - message.length);
  return wire;
}

/** Null unless there is exactly one place for each signer that the message names. */
export function readWire(wire: Uint8Array): Readonly<{ signatures: readonly Uint8Array[]; message: Uint8Array }> | null {
  const count = wire[0] ?? 0;
  if (count === 0 || count > MAX_SIGNERS || wire.length > MAX_TRANSACTION_BYTES) return null;
  const message = wire.slice(1 + count * SIGNATURE_BYTES);
  if (signersOf(message) !== count) return null;
  return { signatures: Array.from({ length: count }, (_, place) => wire.slice(1 + place * SIGNATURE_BYTES, 1 + (place + 1) * SIGNATURE_BYTES)), message };
}

/** Null unless it is a version 0 message that encodes to exactly the same bytes again. */
export function readMessage(bytes: Uint8Array) {
  let message;
  try {
    message = getCompiledTransactionMessageDecoder().decode(bytes);
  } catch {
    return null;
  }
  if (message.version !== 0 || message.header.numSignerAccounts > MAX_SIGNERS) return null;
  if (!sameBytes(new Uint8Array(getCompiledTransactionMessageEncoder().encode(message)), bytes)) return null;
  const { staticAccounts, instructions } = message;
  return {
    /** The first one pays the network fee. */
    signers: staticAccounts.slice(0, message.header.numSignerAccounts).map(String),
    blockhash: String(message.lifetimeToken),
    open: staticAccounts.map(String),
    tables: (message.addressTableLookups ?? []).map(({ lookupTableAddress }) => String(lookupTableAddress)),
    /** What it does, with the accounts that the chain's own tables name. */
    instructions: (tables: SolanaTables) =>
      decompileTransactionMessage(message, { addressesByLookupTableAddress: kitTables(tables) }).instructions.map(fromKit),
    /** The payer's place in each instruction. A signer can never come from a lookup table, so the bytes alone show it. */
    payerUses: instructions.map(({ programAddressIndex, accountIndices = [], data = new Uint8Array() }) => ({
      programId: String(staticAccounts[programAddressIndex] ?? ""),
      places: accountIndices.flatMap((index, place) => (index === 0 ? [place] : [])),
      data: new Uint8Array(data),
    })),
  };
}

export type SolanaMessage = NonNullable<ReturnType<typeof readMessage>>;

/**
 * Whether Blast's wallet can lose only the network fee and a few account deposits. It is asked before every signature,
 * for a trade and for a move alike, so no builder can spend from this wallet in another way.
 */
export function payerIsSafe({ payerUses }: SolanaMessage): boolean {
  const budget = payerUses.filter(({ programId }) => programId === COMPUTE_BUDGET);
  const limits = budget.filter(({ data }) => data[0] === 2 && data.length === 5);
  const prices = budget.filter(({ data }) => data[0] === 3 && data.length === 9);
  if (limits.length !== 1 || prices.length > 1 || budget.length !== limits.length + prices.length) return false;
  const units = readNumber(limits[0]!.data, 1, 4);
  const price = prices[0] ? readNumber(prices[0].data, 1, 8) : 0n;
  if (units > BigInt(MAX_UNITS) || (units * price + 999_999n) / 1_000_000n > MAX_PRIORITY_LAMPORTS) return false;

  let opened = 0;
  return payerUses.every(({ programId, places, data }) => {
    if (places.length === 0) return true;
    if (programId === ASSOCIATED_TOKEN && places.join() === "0" && data.length === 1 && data[0] === 1) return ++opened <= MAX_OPENED_ACCOUNTS;
    const place = DEPOSIT_PLACES.get(programId);
    if (place !== undefined) return places.join() === String(place);
    // SOL that comes back to Blast.
    return programId === SYSTEM && places.join() === "1" && data.length === 12 && readNumber(data, 0, 4) === 2n;
  });
}
