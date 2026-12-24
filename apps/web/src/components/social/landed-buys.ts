import type { QueryClient } from "@tanstack/react-query";

import { queryKeys } from "#web/lib/query/keys.ts";
import type { CommitSale } from "@blast/core/modules/social/commit/quote.ts";
import type { SocialPresaleViewerEntry, SocialPresaleViewerResponse } from "@blast/core/web/contracts/presales.ts";

/**
 * The buys that went in moments ago. The server counts one only once its block is indexed, so until then every read of
 * the viewer's presales is raised to what the chain already confirmed: the page and every window say the same.
 */

/** Ours: how long a read may be behind the chain. After it, the server's own figure stands. */
const BEHIND_MS = 120_000;

type Landed = Readonly<Record<string, Readonly<{ atLeast: string; until: number }>>>;
type Mine = NonNullable<SocialPresaleViewerEntry["mine"]>;

/** Nothing committed yet, as the server would say it once the first buy is indexed. */
const NOTHING: Mine = {
  commitment_usd: null, commitment_atoms: "0", commits: [], claimed: false, refund_usd: null, refund_atoms: "0",
  claim_wallet_commitment_atoms: "0", claim_wallet_participated: true,
};

/** What the viewer has in the sale over all their linked wallets, as last read; "0" before a read. */
export function committedAtoms(client: QueryClient, presaleId: string): string {
  const read = client.getQueryData<SocialPresaleViewerResponse>(queryKeys.me.presaleViewer([presaleId]));
  return read?.presales[presaleId]?.mine?.commitment_atoms ?? "0";
}

/**
 * The active wallet's buy went in: from now on the viewer has at least `atLeast` in the sale, whatever is read. Not in a
 * sale with a hard cap: it gives back what is over the cap, and only the server's figure says how much it kept.
 */
export function recordLandedBuy(client: QueryClient, { presaleId, hardCapped }: Pick<CommitSale, "presaleId" | "hardCapped">, atLeast: bigint): void {
  if (hardCapped) return;
  client.setQueryData<Landed>(queryKeys.me.landedBuys, (last) => ({ ...last, [presaleId]: { atLeast: atLeast.toString(), until: Date.now() + BEHIND_MS } }));
  client.setQueriesData<SocialPresaleViewerResponse>({ queryKey: queryKeys.me.presaleViewerAll }, (read) => read && withLandedBuys(client, read));
}

/** The server's answer with the buys it does not count yet. */
export function withLandedBuys(client: QueryClient, read: SocialPresaleViewerResponse): SocialPresaleViewerResponse {
  const landed = client.getQueryData<Landed>(queryKeys.me.landedBuys);
  if (!landed) return read;
  const now = Date.now();
  const presales = Object.entries(read.presales).map(([presaleId, entry]) => {
    const buy = landed[presaleId];
    return [presaleId, buy && buy.until > now ? raised(entry, BigInt(buy.atLeast)) : entry] as const;
  });
  return { ...read, presales: Object.fromEntries(presales) };
}

function raised(entry: SocialPresaleViewerEntry, atLeast: bigint): SocialPresaleViewerEntry {
  const mine = entry.mine ?? NOTHING;
  const missing = atLeast - BigInt(mine.commitment_atoms);
  if (missing <= 0n) return entry;
  // A read that does not say what the paying wallet has must not start to: a refund would show only this buy.
  const wallet = mine.claim_wallet_commitment_atoms;
  return {
    ...entry,
    mine: {
      ...mine,
      // Its dollars were read without this buy: none are better than the old ones.
      commitment_usd: null,
      commitment_atoms: atLeast.toString(),
      ...(wallet !== undefined && { claim_wallet_commitment_atoms: (BigInt(wallet) + missing).toString(), claim_wallet_participated: true }),
    },
  };
}
