import { z } from "zod";

import type { AppStopReason } from "@blast/core/modules/social/contracts/app-orders.ts";
import type { BuildResult, TradeAsk, TradePort, TradePrice } from "../chains.ts";
import { mintIn, readAccounts, type SolanaMint } from "./accounts.ts";
import type { SolanaBuilder } from "./build.ts";
import type { Jupiter, JupiterSwap } from "./jupiter.ts";
import {
  assetOf, COMPUTE_BUDGET, mintOf, readNumber, SOL_MINT, TOKEN, TOKEN_2022, tokenAccount, tokenProgram, USDC_MINT, type TokenProgram,
} from "./programs.ts";
import type { SolanaRpc } from "./rpc.ts";
import type { ReadStock } from "./stocks.ts";
import { isExpectedSwap, openAddresses, swapAccounts, tradeInstructions, type SwapTerms } from "./swap.ts";

/** A price names this address, which nobody owns, so no person's wallet is sent to ask a price. */
const NOBODY = "1nc1nerator11111111111111111111111111111111";
const ALL_BPS = 10_000n;
/**
 * What Jupiter may use for the swap alone. Our signature, fee and open accounts need the rest of the 1,232 bytes; when
 * they need more, we ask again for a smaller swap.
 */
const SWAP_BYTES = 800;
const LEAST_SWAP_BYTES = 450;
const MINT_FRESH_MS = 15_000;
const WRAPPED_ACCOUNT_BYTES = 165;
/**
 * What a trade may cost Blast before anybody is known to trade: a buy opens a new account more often than not. The dry
 * run of the real transaction knows better. Ours, on the high side.
 */
const COST_LAMPORTS = { buy: 1_100_000n, sell: 200_000n } as const;
const SOL_ATOMS = 1_000_000_000n;
const SOL_PRICE_FRESH_MS = 60_000;

type Refused = Readonly<{ refused: AppStopReason }>;
const refuse = (refused: AppStopReason): Refused => ({ refused });

export type SolanaTradeConfig = Readonly<{
  rpc: SolanaRpc;
  jupiter: Jupiter;
  stock: ReadStock;
  builder: SolanaBuilder;
  /** The USDC account that Blast's fee goes to. */
  feeAccount: string;
  now?: () => number;
}>;

const lossOf = (amount: bigint, bps: number) => (amount * BigInt(bps)) / ALL_BPS;
/** Rounded down, so it never promises an atom more than the chain enforces. */
const leastOf = (amount: bigint, slippageBps: number) => (amount * (ALL_BPS - BigInt(slippageBps))) / ALL_BPS;

/** Dollars are what a trade is paid in, so they are not a coin to trade. */
function tradedMint(assetId: string): string | null {
  const mint = mintOf(assetId);
  return mint === USDC_MINT ? null : mint;
}

/** The price for each compute unit that Jupiter suggests. */
function suggestedPrice({ computeBudgetInstructions }: JupiterSwap): bigint {
  const found = computeBudgetInstructions.find(({ programId, data }) => programId === COMPUTE_BUDGET && data[0] === 3 && data.length === 9);
  return found ? readNumber(found.data, 1, 8) : 0n;
}

/** The fee and what the person gets when a swap gives `out` and at least `least`. */
function shares(ask: Pick<TradeAsk, "side" | "payAtoms" | "feeBps">, out: bigint, least: bigint) {
  const feeAtoms = lossOf(ask.side === "buy" ? ask.payAtoms : out, ask.feeBps);
  const taken = ask.side === "buy" ? 0n : feeAtoms;
  return { feeAtoms, receive: out - taken, least: least - taken };
}

function impactBps(swap: JupiterSwap): number | null {
  const ratio = swap.priceImpactPct == null || swap.priceImpactPct === "" ? Number.NaN : Number(swap.priceImpactPct);
  return Number.isFinite(ratio) ? Math.round(Math.abs(ratio) * 10_000) : null;
}

export function createSolanaTrades(config: SolanaTradeConfig): TradePort {
  const { rpc, jupiter, stock, builder, feeAccount, now = Date.now } = config;
  const mints = new Map<string, Readonly<{ at: number; mint: SolanaMint | null }>>();

  async function freshMint(address: string, signal: AbortSignal) {
    const known = mints.get(address);
    if (known && now() - known.at < MINT_FRESH_MS) return known.mint;
    const [account = null] = await readAccounts(rpc, [address], signal);
    for (const [old, { at }] of mints) if (now() - at >= MINT_FRESH_MS) mints.delete(old);
    const mint = mintIn(account);
    mints.set(address, { at: now(), mint });
    return mint;
  }

  /** The coin's token program, when it may be traded now. */
  async function openProgram(address: string, mint: SolanaMint | null): Promise<Refused | Readonly<{ program: TokenProgram }>> {
    const program = mint && tokenProgram(mint.program);
    if (!program) return refuse("no_route");
    // A stock whose pause we cannot read is not traded.
    if (mint.isUnread && program === TOKEN_2022) throw new Error("This coin's settings cannot be read now.");
    const found = await stock(address, mint);
    return found && (found.isHalted || found.pausedUntilMs !== null) ? refuse("stock_halted") : { program };
  }

  let solPrice: Readonly<{ at: number; usd: Promise<bigint> }> | null = null;
  /** Dollars for one SOL, for what a trade costs Blast. */
  function solUsd(signal: AbortSignal): Promise<bigint> {
    if (solPrice && now() - solPrice.at < SOL_PRICE_FRESH_MS) return solPrice.usd;
    const usd = jupiter({ from: SOL_MINT, to: USDC_MINT, atoms: SOL_ATOMS, slippageBps: 100, person: NOBODY, maxBytes: SWAP_BYTES }, signal).then((swap) => {
      if (!swap) throw new Error("SOL has no price now.");
      return swap.outAmount;
    });
    const asked = { at: now(), usd };
    solPrice = asked;
    usd.catch(() => { if (solPrice === asked) solPrice = null; });
    return usd;
  }

  const route = (ask: TradeAsk, mint: string, person: string, slippageBps: number, maxBytes: number, signal: AbortSignal) => {
    const atoms = ask.side === "buy" ? ask.payAtoms - lossOf(ask.payAtoms, ask.feeBps) : ask.payAtoms;
    if (atoms <= 0n) return Promise.resolve(null);
    const [from, to] = ask.side === "buy" ? [USDC_MINT, mint] : [mint, USDC_MINT];
    return jupiter({ from, to, atoms, slippageBps, person, maxBytes }, signal);
  };

  async function price(ask: TradeAsk, signal: AbortSignal): Promise<TradePrice | Refused> {
    const mint = tradedMint(ask.assetId);
    if (!mint) return refuse("no_route");
    const opened = await openProgram(mint, await freshMint(mint, signal));
    if ("refused" in opened) return opened;
    const [swap, sol] = await Promise.all([route(ask, mint, NOBODY, ask.slippageBps, SWAP_BYTES, signal), solUsd(signal)]);
    if (!swap) return refuse("no_route");
    const { feeAtoms, receive, least } = shares(ask, swap.outAmount, leastOf(swap.outAmount, ask.slippageBps));
    if (least <= 0n) return refuse("no_route");
    return {
      receiveAtoms: receive, minReceiveAtoms: least, blastFeeUsd: feeAtoms, priceImpactBps: impactBps(swap),
      blastCostUsd: (COST_LAMPORTS[ask.side] * sol) / SOL_ATOMS + 1n,
    };
  }

  /** A swap that gives at least what the person accepted. A price that fell inside the limit gets a tighter limit. */
  async function accepted(ask: TradeAsk & { sender: string; minReceiveAtoms: bigint }, mint: string, maxBytes: number, signal: AbortSignal) {
    let slippageBps = ask.slippageBps;
    for (let attempt = 0; attempt < 2; attempt++) {
      const swap = await route(ask, mint, ask.sender, slippageBps, maxBytes, signal);
      if (!swap) return refuse("no_route");
      const { feeAtoms, receive, least } = shares(ask, swap.outAmount, leastOf(swap.outAmount, slippageBps));
      if (least >= ask.minReceiveAtoms) return { swap, feeAtoms, minSwapOut: ask.side === "buy" ? ask.minReceiveAtoms : ask.minReceiveAtoms + feeAtoms };
      if (receive < ask.minReceiveAtoms) return refuse("price_changed");
      slippageBps = Number(((receive - ask.minReceiveAtoms) * ALL_BPS) / swap.outAmount);
    }
    return refuse("price_changed");
  }

  async function build(ask: TradeAsk & Readonly<{ sender: string; minReceiveAtoms: bigint }>, signal: AbortSignal): Promise<BuildResult> {
    const mint = tradedMint(ask.assetId);
    if (!mint || ask.minReceiveAtoms <= 0n) return refuse("no_route");
    const { side, sender: person, payAtoms } = ask;
    const wrapped = mint === SOL_MINT ? await tokenAccount(person, SOL_MINT, TOKEN) : null;
    const [mintAccount = null, wrappedAccount = null] = await readAccounts(rpc, wrapped ? [mint, wrapped] : [mint], signal);
    const opened = await openProgram(mint, mintIn(mintAccount));
    if ("refused" in opened) return opened;
    const { program } = opened;
    const accounts = await swapAccounts({ person, mint, program });
    const wrapDeposit = wrapped && !wrappedAccount
      ? BigInt(z.int().positive().parse(await rpc("getMinimumBalanceForRentExemption", [WRAPPED_ACCOUNT_BYTES], signal)))
      : 0n;
    const [payMint, receiveMint] = side === "buy" ? [USDC_MINT, mint] : [mint, USDC_MINT];

    let maxBytes = SWAP_BYTES;
    while (maxBytes >= LEAST_SWAP_BYTES) {
      const found = await accepted(ask, mint, maxBytes, signal);
      if ("refused" in found) return found;
      const { swap, feeAtoms, minSwapOut } = found;
      const terms: SwapTerms = { side, payer: builder.feePayer, person, mint, program, payAtoms, feeAtoms, feeAccount, minSwapOut, wrapDeposit };
      if (!isExpectedSwap(swap.swapInstruction, terms, accounts)) throw new Error("The price service built another swap.");
      const built = await builder.buildTransaction({
        sender: person,
        instructions: tradeInstructions(terms, accounts, swap.swapInstruction),
        tables: swap.addressesByLookupTableAddress ?? {},
        open: openAddresses(terms, accounts),
        priorityPrice: suggestedPrice(swap),
        pay: { assetId: assetOf(payMint), atoms: payAtoms },
        receive: { assetId: assetOf(receiveMint), minAtoms: ask.minReceiveAtoms, to: person, promised: true },
        facts: { receive_mint: receiveMint, receiver: person },
      }, signal);
      if (!("bytesOver" in built)) return built;
      maxBytes -= built.bytesOver + 16;
    }
    return refuse("no_route");
  }

  return { chain: "solana", price, build };
}
