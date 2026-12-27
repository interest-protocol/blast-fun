import {
  closeWrapped, countWrapped, JUPITER, openAccount, readNumber, sendCoin, sendLamports, SOL_MINT, TOKEN, tokenAccount,
  USDC_DECIMALS, USDC_MINT, type SolanaInstruction, type TokenProgram,
} from "./programs.ts";

/** One swap between USDC and a coin, with Blast's fee in USDC. */
export type SwapTerms = Readonly<{
  side: "buy" | "sell";
  payer: string;
  person: string;
  mint: string;
  program: TokenProgram;
  /** All that leaves the person: dollars for a buy, with the fee inside, or the coin's atoms for a sale. */
  payAtoms: bigint;
  /** Dollars, taken before the swap of a buy and after the swap of a sale. */
  feeAtoms: bigint;
  /** Blast's own USDC account. */
  feeAccount: string;
  /** The least the swap itself gives. For a sale the fee still comes out of it. */
  minSwapOut: bigint;
  /** What opening a wrapped SOL account costs Blast now, to be paid back when it closes. 0 when it was open already. */
  wrapDeposit: bigint;
}>;

export type SwapAccounts = Readonly<{ usdc: string; coin: string }>;

export const swapInput = ({ side, payAtoms, feeAtoms }: SwapTerms) => (side === "buy" ? payAtoms - feeAtoms : payAtoms);

export async function swapAccounts({ person, mint, program }: Pick<SwapTerms, "person" | "mint" | "program">): Promise<SwapAccounts> {
  const [usdc, coin] = await Promise.all([tokenAccount(person, USDC_MINT, TOKEN), tokenAccount(person, mint, program)]);
  return { usdc, coin };
}

/** The accounts that the phone compares with its own screen. */
export const openAddresses = (terms: SwapTerms, { usdc, coin }: SwapAccounts) =>
  [terms.payer, terms.person, terms.mint, USDC_MINT, terms.feeAccount, usdc, coin];

// Where Jupiter's two routes keep their accounts, by the first eight bytes of the instruction (its name's hash), and
// where the amounts start.
const ROUTES = [
  {
    // route_v2
    name: [0xbb, 0x64, 0xfa, 0xcc, 0x31, 0xc4, 0xaf, 0x14], amounts: 8,
    accounts: { person: 0, source: 1, target: 2, from: 3, to: 4, fromProgram: 5, toProgram: 6 },
    // An optional other destination. The program's own address means none.
    other: 7,
  },
  {
    // shared_accounts_route_v2, with one byte before the amounts
    name: [0xd1, 0x98, 0x53, 0x93, 0x7c, 0xfe, 0xd8, 0xe9], amounts: 9,
    accounts: { person: 1, source: 2, target: 5, from: 6, to: 7, fromProgram: 8, toProgram: 9 },
    other: null,
  },
] as const;

/** Whether Jupiter's instruction is this swap at `minSwapOut` or better, and touches nothing of Blast's. */
export function isExpectedSwap({ programId, accounts, data }: SolanaInstruction, terms: SwapTerms, { usdc, coin }: SwapAccounts): boolean {
  const route = ROUTES.find(({ name }) => name.every((byte, at) => data[at] === byte));
  if (programId !== JUPITER || !route || data.length < route.amounts + 22) return false;
  const at = (index: number) => accounts[index]?.pubkey;
  const usdcSide = { account: usdc, mint: USDC_MINT, program: TOKEN };
  const coinSide = { account: coin, mint: terms.mint, program: terms.program };
  const [from, to] = terms.side === "buy" ? [usdcSide, coinSide] : [coinSide, usdcSide];
  const quoted = readNumber(data, route.amounts + 8, 8);
  const slippage = readNumber(data, route.amounts + 16, 2);
  // A fee to someone else, and a share of a better price.
  const extras = readNumber(data, route.amounts + 18, 4);
  return at(route.accounts.person) === terms.person
    && at(route.accounts.source) === from.account && at(route.accounts.target) === to.account
    && at(route.accounts.from) === from.mint && at(route.accounts.to) === to.mint
    && at(route.accounts.fromProgram) === from.program && at(route.accounts.toProgram) === to.program
    && (route.other === null || at(route.other) === JUPITER)
    && readNumber(data, route.amounts, 8) === swapInput(terms)
    && slippage <= 10_000n && (quoted * (10_000n - slippage)) / 10_000n >= terms.minSwapOut
    && extras === 0n
    && accounts.every(({ pubkey, isSigner }) => pubkey !== terms.payer && pubkey !== terms.feeAccount && (!isSigner || pubkey === terms.person));
}

/**
 * The whole trade after the two compute budget instructions. Every one but Jupiter's is ours, in one fixed order that
 * the phone knows too:
 *
 * - buy: open the coin's account, fee, swap
 * - sale: open the USDC account, swap, fee
 * - SOL as the coin is wrapped on the way in, and its account closed at the end. The deposit then goes back to Blast.
 */
export function tradeInstructions(terms: SwapTerms, { usdc, coin }: SwapAccounts, swap: SolanaInstruction): readonly SolanaInstruction[] {
  const { side, payer, person, mint, program, payAtoms, feeAtoms, feeAccount, wrapDeposit } = terms;
  const openCoin = openAccount({ payer, owner: person, account: coin, mint, program });
  const openUsdc = openAccount({ payer, owner: person, account: usdc, mint: USDC_MINT, program: TOKEN });
  const fee = feeAtoms > 0n ? [sendCoin({ from: usdc, to: feeAccount, owner: person, mint: USDC_MINT, program: TOKEN, atoms: feeAtoms, decimals: USDC_DECIMALS })] : [];
  const isSol = mint === SOL_MINT;
  const close = isSol ? [closeWrapped(coin, person), ...(wrapDeposit > 0n ? [sendLamports(person, payer, wrapDeposit)] : [])] : [];
  if (side === "buy") return [openCoin, ...fee, swap, ...close];
  const wrap = isSol ? [openCoin, sendLamports(person, coin, payAtoms), countWrapped(coin)] : [];
  return [openUsdc, ...wrap, swap, ...fee, ...close];
}
