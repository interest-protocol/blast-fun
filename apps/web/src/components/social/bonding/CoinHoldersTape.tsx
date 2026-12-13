"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchCoinHolders } from "#web/components/social/blast-mode/workspace/panels/coin-market-reads.ts";
import { useLiveListening } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { PUBLIC_STALE_MS } from "#web/lib/query/client.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { queryKeys } from "#web/lib/query/keys.ts";
import { marketPoll } from "#web/components/presale-pages/sale-market-poll.ts";
import { HoldersSkeleton } from "./HoldersSkeleton.tsx";
import { HoldersTape } from "./HoldersTape.tsx";
import type { TapeSupply } from "./holders-tape.ts";

/**
 * The coin page's Holders tape, from the social holders read.
 *
 * This is a different read from the page's older holder list, which takes blast-infra's native
 * balance snapshot: that one answers who holds how much and nothing else, while the board's row
 * needs what each holder paid, what they are up and the thesis they wrote. Those live on
 * `GET /api/social/home/holders`, with `?why=1` for the thesis's post, its age and its rockets.
 *
 * Holders is the tape's default tab, so this read happens on every coin-page open rather than on a
 * click. That is a read the page did not previously make; it rides the same 15 s / 60 s market
 * cadence as the row of facts, so it adds one request per tab and no new timer shape.
 */
/**
 * The board's tape is eight rows long, and the read defaults to fifty. Asking for the fifty would
 * grow the card from its reserved height to about 2,800px the moment they landed, moving the whole
 * page under it -- so the tape asks for what it shows. Reading further down the list is its own
 * control (the board has none yet), not a side effect of the first read.
 */
const HOLDERS_SHOWN = 8;

/** `coinType` is never null here: the slot answers Unavailable without one rather than asking. */
export function CoinHoldersTape({ coinType, supply }: Readonly<{ coinType: string; supply: TapeSupply | null }>) {
  const client = useAppQueryClient();
  // Whether the stream is actually live, not whether the flag is on: a dead stream must not
  // slow this read to 60 s, which is how a page ends up showing numbers nobody is updating.
  const listening = useLiveListening();
  const { data, isPending, isError } = useQuery({
    queryKey: [...queryKeys.home.all, "coin-holders", coinType, HOLDERS_SHOWN],
    queryFn: ({ signal }) => fetchCoinHolders(coinType, signal, { limit: HOLDERS_SHOWN, why: true }),
    staleTime: PUBLIC_STALE_MS,
    refetchInterval: marketPoll(listening),
  }, client);
  // The skeleton is the tape's own shape, so the card is the same height before and after the rows
  // land and nothing below it moves (the panel reserves its height either way).
  if (isPending) return <HoldersSkeleton />;
  /*
   * A failed read is not an empty coin, and a failed *re*-read is not even a failed read: the rows
   * from the last good answer are still the best thing the page knows about this coin. Replacing
   * eight real holders with "could not load" because one poll in a hundred timed out is throwing
   * away the truth to announce a network event.
   *
   * So the message is for a page that has nothing: no answer has ever landed. With rows in hand the
   * tape keeps drawing them and says they are from the last read -- stale and honest about it,
   * rather than absent.
   */
  if (!data) return <HoldersTape holders={[]} nowMs={0} supply={supply} emptyNote="Holders could not load. They will appear on the next read." />;
  return <HoldersTape holders={data.holders} nowMs={data.as_of.timestamp_ms} supply={supply} stale={isError}
    emptyNote="Nobody holds it yet. The first buy puts a wallet here." />;
}
