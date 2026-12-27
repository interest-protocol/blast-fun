import { z } from "zod";

import { SOL_MINT, tokenAccount, tokenProgram } from "./programs.ts";
import type { SolanaRpc } from "./rpc.ts";

const mintInfo = z.object({
  type: z.literal("mint"),
  info: z.object({
    decimals: z.int().min(0).max(255),
    extensions: z.array(z.object({ extension: z.string(), state: z.unknown().optional() })).default([]),
  }),
});
const tokenInfo = z.object({
  type: z.literal("account"),
  info: z.object({
    mint: z.string(), owner: z.string(), state: z.enum(["initialized", "frozen", "uninitialized"]),
    tokenAmount: z.object({ amount: z.string().regex(/^\d{1,20}$/).transform(BigInt) }),
  }),
});
const accountList = z.object({
  value: z.array(z.object({ owner: z.string(), lamports: z.int().nonnegative(), data: z.unknown() }).nullable()),
});
const parsedData = z.object({ space: z.int(), parsed: z.unknown() });

export type SolanaAccount = z.infer<typeof accountList>["value"][number];

/** At most 100 accounts in one read, null for one that is not there. */
export async function readAccounts(rpc: SolanaRpc, addresses: readonly string[], signal: AbortSignal): Promise<readonly SolanaAccount[]> {
  const { value } = accountList.parse(await rpc("getMultipleAccounts", [addresses, { commitment: "confirmed", encoding: "jsonParsed" }], signal));
  if (value.length !== addresses.length) throw new Error("Solana answered another number of accounts.");
  return value;
}

/** The size of a mint without extensions, the same in both token programs. */
const BARE_MINT_BYTES = 82;

export type SolanaMint = Readonly<{ program: string; decimals: number; extensions: ReadonlyMap<string, unknown>; isUnread: boolean }>;

/** Null when it is not a coin. `isUnread`: the node could not read all that its maker set up. */
export function mintIn(account: SolanaAccount): SolanaMint | null {
  const data = parsedData.safeParse(account?.data).data;
  const mint = mintInfo.safeParse(data?.parsed).data;
  if (!account || !data || !mint) return null;
  const extensions = new Map(mint.info.extensions.map(({ extension, state }) => [extension, state]));
  return {
    program: account.owner,
    decimals: mint.info.decimals,
    extensions,
    isUnread: extensions.has("unparseableExtension") || (extensions.size === 0 && data.space !== BARE_MINT_BYTES),
  };
}

export function balanceIn(account: SolanaAccount): Readonly<{ mint: string; owner: string; atoms: bigint; isFrozen: boolean }> | null {
  const parsed = tokenInfo.safeParse(parsedData.safeParse(account?.data).data?.parsed).data;
  return parsed ? { mint: parsed.info.mint, owner: parsed.info.owner, atoms: parsed.info.tokenAmount.amount, isFrozen: parsed.info.state !== "initialized" } : null;
}

const LOOKUP_TABLE = "AddressLookupTab1e1111111111111111111111111";
const tableInfo = z.object({ type: z.literal("lookupTable"), info: z.object({ addresses: z.array(z.string()).max(256) }) });

/** What the lookup tables hold on the chain itself. An address in one never changes. */
export async function readTables(rpc: SolanaRpc, tables: readonly string[], signal: AbortSignal): Promise<Readonly<Record<string, readonly string[]>>> {
  if (tables.length === 0) return {};
  const accounts = await readAccounts(rpc, tables, signal);
  return Object.fromEntries(accounts.map((account, at) => {
    const table = tableInfo.safeParse(parsedData.safeParse(account?.data).data?.parsed).data;
    if (account?.owner !== LOOKUP_TABLE || !table) throw new Error("A lookup table is missing.");
    return [tables[at]!, table.info.addresses];
  }));
}

/**
 * What a wallet holds of a coin in its main account, the only one that a trade or a withdrawal spends from. Null when
 * that cannot be read, or cannot be spent. SOL is the wallet's plain SOL.
 */
export async function readHolding(rpc: SolanaRpc, wallet: string, mint: string, signal: AbortSignal): Promise<Readonly<{ atoms: bigint; decimals: number }> | null> {
  try {
    const [found = null, own = null] = await readAccounts(rpc, [mint, wallet], signal);
    const coin = mintIn(found);
    const program = coin && tokenProgram(coin.program);
    if (!program) return null;
    const { decimals } = coin;
    if (mint === SOL_MINT) return { atoms: BigInt(own?.lamports ?? 0), decimals };
    const [account = null] = await readAccounts(rpc, [await tokenAccount(wallet, mint, program)], signal);
    if (account === null) return { atoms: 0n, decimals };
    const held = account.owner === program ? balanceIn(account) : null;
    return held && held.mint === mint && held.owner === wallet && !held.isFrozen ? { atoms: held.atoms, decimals } : null;
  } catch {
    return null;
  }
}
