import { address, getAddressEncoder, getProgramDerivedAddress } from "@solana/kit";

export const SOL_MINT = "So11111111111111111111111111111111111111112";
/** Circle's dollar coin on Solana, the only one this folder spends or pays out. */
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
export const USDC_DECIMALS = 6;

export const COMPUTE_BUDGET = "ComputeBudget111111111111111111111111111111";
export const SYSTEM = "11111111111111111111111111111111";
export const ASSOCIATED_TOKEN = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const JUPITER = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";

export type TokenProgram = typeof TOKEN | typeof TOKEN_2022;

export type SolanaInstruction = Readonly<{
  programId: string;
  accounts: readonly Readonly<{ pubkey: string; isSigner: boolean; isWritable: boolean }>[];
  data: Uint8Array;
}>;

const key = (pubkey: string, flags: "" | "w" | "s" | "sw" = "") =>
  ({ pubkey, isSigner: flags.includes("s"), isWritable: flags.includes("w") });

/** `tag`, then each number little end first in the given count of bytes. */
function bytes(tag: readonly number[], ...numbers: readonly (readonly [value: bigint, size: number])[]) {
  const out = [...tag];
  for (const [value, size] of numbers) for (let at = 0; at < size; at++) out.push(Number((value >> BigInt(8 * at)) & 255n));
  return new Uint8Array(out);
}

export function readNumber(data: Uint8Array, at: number, size: number): bigint {
  let value = 0n;
  for (let index = size - 1; index >= 0; index--) value = value * 256n + BigInt(data[at + index] ?? 0);
  return value;
}

export const sameBytes = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((byte, at) => byte === b[at]);

export const unitLimit = (units: number): SolanaInstruction => ({ programId: COMPUTE_BUDGET, accounts: [], data: bytes([2], [BigInt(units), 4]) });
/** `price` is in millionths of a lamport for each compute unit. */
export const unitPrice = (price: bigint): SolanaInstruction => ({ programId: COMPUTE_BUDGET, accounts: [], data: bytes([3], [price, 8]) });

/** The owner's own account for one coin. The phone works this address out itself. */
export async function tokenAccount(owner: string, mint: string, program: TokenProgram): Promise<string> {
  const encode = getAddressEncoder();
  const [found] = await getProgramDerivedAddress({
    programAddress: address(ASSOCIATED_TOKEN),
    seeds: [encode.encode(address(owner)), encode.encode(address(program)), encode.encode(address(mint))],
  });
  return found;
}

/** Opens the owner's account for a coin when it is not there yet. `payer` pays its deposit. */
export const openAccount = (ask: Readonly<{ payer: string; owner: string; account: string; mint: string; program: TokenProgram }>): SolanaInstruction => ({
  programId: ASSOCIATED_TOKEN,
  accounts: [key(ask.payer, "sw"), key(ask.account, "w"), key(ask.owner), key(ask.mint), key(SYSTEM), key(ask.program)],
  data: bytes([1]),
});

export const sendLamports = (from: string, to: string, lamports: bigint): SolanaInstruction => ({
  programId: SYSTEM,
  accounts: [key(from, "sw"), key(to, "w")],
  data: bytes([2, 0, 0, 0], [lamports, 8]),
});

export const sendCoin = (ask: Readonly<{
  from: string; to: string; owner: string; mint: string; program: TokenProgram; atoms: bigint; decimals: number;
}>): SolanaInstruction => ({
  programId: ask.program,
  accounts: [key(ask.from, "w"), key(ask.mint), key(ask.to, "w"), key(ask.owner, "s")],
  data: bytes([12], [ask.atoms, 8], [BigInt(ask.decimals), 1]),
});

/** Counts lamports that were sent to a wrapped SOL account as wrapped SOL. */
export const countWrapped = (account: string): SolanaInstruction => ({ programId: TOKEN, accounts: [key(account, "w")], data: bytes([17]) });

/** Closes the owner's wrapped SOL account. All of it, and its deposit, becomes the owner's plain SOL. */
export const closeWrapped = (account: string, owner: string): SolanaInstruction => ({
  programId: TOKEN,
  accounts: [key(account, "w"), key(owner, "w"), key(owner, "s")],
  data: bytes([9]),
});

export const tokenProgram = (owner: string): TokenProgram | null => (owner === TOKEN || owner === TOKEN_2022 ? owner : null);

/** The mint in an asset id. Plain SOL goes by the address of wrapped SOL. */
export const mintOf = (assetId: string): string | null => /^solana:([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(assetId)?.[1] ?? null;
export const assetOf = (mint: string) => `solana:${mint}`;
