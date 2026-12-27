import { z } from "zod";

import type { SolanaRpc } from "./rpc.ts";

const FINALIZED = { commitment: "finalized" };
/** A transaction can only run in this many blocks after the one it names. */
export const LIFETIME_BLOCKS = 150n;
/** Read past the last one too, in case a node counts it differently. Ours. */
const MARGIN = 10n;
/** A node lists at most 500,000 slots at once. Further back than this many blocks, first step to an older one. */
const MOST_SLOTS = 450_000;
const NEAR_BLOCKS = 100_000;
const MOST_STEPS = 12;
const BLOCKS_AT_ONCE = 8;

const epochInfo = z.object({ absoluteSlot: z.int(), blockHeight: z.int() });
const slotList = z.array(z.int().nonnegative());
const header = z.object({ blockHeight: z.int() });
const block = z.object({ blockHeight: z.int(), blockhash: z.string(), previousBlockhash: z.string(), signatures: z.array(z.string()) });

/** The last block that has to be final before `neverRan` can prove anything. */
export const provenFrom = (lastBlockHeight: bigint) => lastBlockHeight + MARGIN;

/**
 * Proof that a transaction never ran and never can: every block it could be in, read whole and final, starting at the
 * block it names itself. Each block names the one before it by its hash, so they are of one chain with none missing,
 * whichever node answered for each. False when that cannot be proven, also when it did run. Costs about 170 reads.
 */
export async function neverRan(
  rpc: SolanaRpc, ask: Readonly<{ signature: string; blockhash: string; lastBlockHeight: bigint }>, signal: AbortSignal,
): Promise<boolean> {
  const blockAt = (slot: number, transactionDetails: "none" | "signatures") =>
    rpc("getBlock", [slot, { ...FINALIZED, transactionDetails, rewards: false, maxSupportedTransactionVersion: 1 }], signal);

  /** A final block at or shortly after height `last`. */
  async function near(last: number) {
    const now = epochInfo.parse(await rpc("getEpochInfo", [FINALIZED], signal));
    let found = { slot: now.absoluteSlot, height: now.blockHeight };
    for (let step = 0; step < MOST_STEPS && found.height - last > NEAR_BLOCKS; step++) {
      // Slots without a block only make this step too short, never too long.
      const [slot] = slotList.length(1).parse(await rpc("getBlocksWithLimit", [found.slot - (found.height - last), 1, FINALIZED], signal));
      found = { slot: slot!, height: header.parse(await blockAt(slot!, "none")).blockHeight };
    }
    return found.height >= last && found.height - last <= NEAR_BLOCKS ? found : null;
  }

  /** The slots of `count` blocks in a row, the last one at height `last`. After a halt it looks further back. */
  async function slotsUpTo(last: number, count: number) {
    const end = await near(last);
    if (!end) return null;
    for (const span of [2 * (end.height - last + count), MOST_SLOTS]) {
      const all = slotList.parse(await rpc("getBlocks", [Math.max(0, end.slot - span), end.slot, FINALIZED], signal));
      // The node that lists them may be behind, so its own newest block is asked for its height.
      const newest = all.at(-1);
      if (newest === undefined) return null;
      const after = header.parse(await blockAt(newest, "none")).blockHeight - last;
      const wanted = after < 0 ? [] : all.slice(0, Math.max(0, all.length - after)).slice(-count);
      if (wanted.length === count) return wanted;
    }
    return null;
  }

  const named = Number(ask.lastBlockHeight - LIFETIME_BLOCKS);
  const last = Number(provenFrom(ask.lastBlockHeight));
  const slots = await slotsUpTo(last, last - named + 1);
  if (!slots) return false;

  let before: string | null = null;
  for (let at = 0; at < slots.length; at += BLOCKS_AT_ONCE) {
    const read = await Promise.all(slots.slice(at, at + BLOCKS_AT_ONCE).map(async (slot) => block.parse(await blockAt(slot, "signatures"))));
    for (const [offset, { blockHeight, blockhash, previousBlockhash, signatures }] of read.entries()) {
      const isFirst = before === null;
      if (blockHeight !== named + at + offset || signatures.includes(ask.signature)) return false;
      if (isFirst ? blockhash !== ask.blockhash : previousBlockhash !== before) return false;
      before = blockhash;
    }
  }
  return true;
}
