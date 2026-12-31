"use client";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { createContext, useContext, useEffect, useState } from "react";
import { numShortExact } from "@blast/core/web/exact-amount.ts";
import { idleCode } from "#web/components/blast-ui/idle-code.ts";
import { launchThesesQuery } from "#web/components/launchpad/theses/launch-theses-query.ts";
import { discussionQuery } from "#web/components/social/coin-home/home-client.ts";
import { useThesisFeed } from "#web/components/social/theses/use-theses.ts";
import { useCoinOrders } from "#web/components/launchpad/trade/orders/use-orders.ts";
import { useActiveWallet } from "#web/components/social/use-active-wallet.ts";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useDirectory } from "#web/components/vesting/use-directory.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { WorkspaceDataUnavailable } from "#web/components/social/blast-mode/workspace/live-read.ts";
import { holderPosts, holderThesesQuery } from "./holder-theses-query.ts";

/** The holder count the coin's header shows, so its tab never says another one. Null while it is not known. */
export const CoinHolderCount = createContext<number | null>(null);

/** Where the theses written before the shared list are: on a launch, on a presale, or on a listed coin's trades. */
export type OlderTheses = Readonly<{ launch: string } | { presale: string } | { coin: string }>;

type Page = Readonly<{ items: number; more: boolean }>;

/** `3`, `2,031`, `14.2K`, and `20+` while there are more than were read. Not every page known is no number. */
export function countText(pages: readonly (Page | null)[]): string | undefined {
  if (pages.some(page => page === null)) return undefined;
  const known = pages as readonly Page[];
  const total = known.reduce((sum, page) => sum + page.items, 0);
  const text = total < 10_000 ? total.toLocaleString("en-US") : numShortExact({ n: BigInt(total), scale: 0 });
  return known.some(page => page.more) ? text + "+" : text;
}

/** False until the page has settled, so a count never competes with the chart and the trades for the first second. */
function useSettled() {
  const [settled, setSettled] = useState(false);
  const [settle] = useState(() => () => setSettled(true));
  useEffect(() => idleCode(settle), [settle]);
  return settled;
}

function useOlderTheses(older: OlderTheses | undefined, enabled: boolean): Page | null {
  const client = useAppQueryClient();
  const from = { launch: "", presale: "", coin: "", ...older };
  const launch = useInfiniteQuery({ ...launchThesesQuery(from.launch), enabled: enabled && !!from.launch }, client);
  const presale = useInfiniteQuery({ ...discussionQuery(from.presale), enabled: enabled && !!from.presale }, client);
  const holders = useQuery({ ...holderThesesQuery(from.coin), enabled: enabled && !!from.coin }, client);
  if (from.launch) return launch.data ? { items: new Set(launch.data.pages.flatMap(page => page.items.map(post => post.id))).size, more: launch.hasNextPage } : null;
  if (from.presale) return presale.data ? { items: presale.data.pages.flatMap(page => page.items).filter(item => item.actor && item.why).length, more: presale.hasNextPage } : null;
  // Nobody counts this coin's holders, so none of them wrote one.
  if (holders.error instanceof WorkspaceDataUnavailable) return { items: 0, more: false };
  return holders.data ? { items: holderPosts(holders.data.holders).length, more: false } : null;
}

/** The viewer's open orders in this coin. The limit orders of a wallet that never signed for them are not known: `2+`. */
function useOpenOrders(coinType: string | null): Page | null {
  const { amountsHidden } = useShellPrefs();
  const { wallet } = useActiveWallet(!amountsHidden);
  const { orders } = useCoinOrders(wallet?.address ?? null, coinType);
  return orders ? { items: orders.dca.length + (orders.limit?.length ?? 0), more: orders.limit === null } : null;
}

/**
 * How many each list holds, for its tab. The theses and vestings are the tabs' own reads made once the page is quiet,
 * so a tab with a number also opens at once.
 */
export function useActivityCounts(coinType: string | null, older: OlderTheses | undefined) {
  const enabled = useSettled() && !!coinType && !!older;
  const holders = useContext(CoinHolderCount);
  const vestings = useDirectory(enabled ? coinType : "");
  const { read, theses } = useThesisFeed("new", { coin: coinType ?? "" }, enabled);
  // The tab opens on Top, so that is here too once there is anything to put in it.
  useThesisFeed("top", { coin: coinType ?? "" }, enabled && !!theses?.length);
  const before = useOlderTheses(older, enabled);
  const orders = useOpenOrders(coinType);
  return {
    // None is no number here: the tab is the viewer's own, open orders or not.
    you: orders?.items ? countText([orders]) : undefined,
    holders: countText([holders === null ? null : { items: holders, more: false }]),
    posts: countText([theses ? { items: theses.length, more: read.hasNextPage } : null, before]),
    vestings: countText([vestings.data ? { items: vestings.data.pages.flatMap(page => page.schedules).length, more: vestings.hasNextPage } : null]),
  };
}
