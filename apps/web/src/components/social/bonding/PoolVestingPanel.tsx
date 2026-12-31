"use client";

import { useEffect, type ReactNode } from "react";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { VestedWallets } from "#web/components/blast-ui/blocks/coin/vested-wallets.ts";
import { useLockedFigure, VestingPanel, VestingRows } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";
import { EmptyState } from "#web/components/blast-ui/EmptyState.tsx";
import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { useRowsInView } from "#web/lib/use-rows-in-view.ts";
import { lockedRecipients, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { useDirectory, useReleaseClock } from "../../vesting/use-directory.ts";
import { useHidesOwn } from "../app-home/use-own-wallets.ts";
import { useCoinFigures } from "../app-home/posts/use-coin-figures.ts";
import { useActiveWallet } from "../use-active-wallet.ts";
import { UNKNOWN_PERSON } from "./coin-people.ts";
import { usePeople } from "./use-coin-people.ts";

/** Pages read without a press, so the totals can speak of all of them. Past these the reader asks for more. */
const WHOLE_PAGES = 5;

const schedules = (read: ReturnType<typeof useDirectory>): readonly DirectoryRow[] => read.data?.pages.flatMap(page => page.schedules) ?? [];

/** Marks the wallets of the coin's lists that a vesting still locks coins for. */
export function VestedHolders({ coinType, children }: Readonly<{ coinType: string; children: ReactNode }>) {
  const read = useDirectory(coinType);
  const rows = schedules(read);
  const now = useReleaseClock(rows, read.dataUpdatedAt, "amounts");
  return <VestedWallets value={lockedRecipients(read.isError ? [] : rows, now)}>{children}</VestedWallets>;
}

/** The people the schedules pay, named as in every other tab. `visible`: the schedules on screen, whose people alone are asked for. */
function useBeneficiaries(rows: readonly DirectoryRow[], visible: ReadonlySet<string> | null) {
  const wallets = [...new Set(rows.map(row => row.beneficiary))];
  const devs = new Set(rows.flatMap(row => row.developer ?? []));
  const asked: readonly PersonRow[] = wallets.map(wallet => ({ ...UNKNOWN_PERSON, key: wallet, wallet, rank: null, profile: null, tags: devs.has(wallet) ? ["deployer"] : [] }));
  return new Map(usePeople(asked, new Set(rows.flatMap(row => visible?.has(row.schedule_id) ? [row.beneficiary] : []))).map(({ key, profile, name, tags }) => [key, { profile, name, tags }]));
}

/** Everything Blast knows of a coin's vestings, one read for every tab that shows some. */
function useCoinVestings(coinType: string, presaleId: string | null, symbol: string | null) {
  const read = useDirectory(coinType);
  const rows = schedules(read);
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const { figures } = useCoinFigures(rows.length ? { coin_type: coinType, presale_id: presaleId } : null, read.dataUpdatedAt);
  const active = useActiveWallet(true), own = useHidesOwn();
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = read;
  const pages = read.data?.pages.length ?? 0;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError && pages < WHOLE_PAGES) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, pages, fetchNextPage]);
  return {
    read, rows, now, own, wallet: active.isError ? null : active.wallet?.address ?? null,
    coin: { symbol: symbol ?? rows[0]?.coin_symbol ?? "", priceUsd: figures?.priceUsd ?? null, marketCapUsd: figures?.marketCapUsd ?? null },
  };
}

export function CoinVesting({ coinType, presaleId = null, symbol }: Readonly<{ coinType: string; presaleId?: string | null; symbol: string }>) {
  const { read, rows, now, own, wallet, coin } = useCoinVestings(coinType, presaleId, symbol);
  const [visible, observe] = useRowsInView(true);
  const people = useBeneficiaries(rows, visible);
  return <VestingPanel rows={rows} now={now} partial={read.hasNextPage} people={people} observe={observe} coin={coin}
    vestCoin={{ coinType: indexedPoolCoin(coinType)?.coinType ?? coinType, symbol }} wallet={wallet} hides={own}
    error={read.isError} pending={read.isPending} loading={read.isFetchingNextPage} moreFailed={read.isFetchNextPageError}
    retry={() => void read.refetch()} more={() => void read.fetchNextPage()} />;
}

/**
 * The part of a coin's vestings that is about somebody, by their wallets. `locked`: what is still locked for them.
 * `list`: the schedules that pay them, and the ones they made for others or can take back, and whether some of the coin's
 * were not looked through; null when all were and there is none.
 */
export function useVestingsOf(wallets: ReadonlySet<string>, coinType: string, presaleId: string | null) {
  const { read, rows, coin, ...reader } = useCoinVestings(coinType, presaleId, null);
  const theirs = rows.filter(row => [row.beneficiary, row.creator, row.refund_recipient].some(wallet => wallet && wallets.has(wallet)));
  const [visible, observe] = useRowsInView(true);
  const people = useBeneficiaries(theirs, visible), rest = restOf(read);
  // The pages after the first may hold more of theirs, so until the last one nothing is added up.
  const locked = useLockedFigure(read.data && !read.hasNextPage && !read.isError ? theirs.filter(row => wallets.has(row.beneficiary)) : null, { ...reader, coin });
  return {
    // Not while it waits for a connection: what stands under it must not wait with it.
    pending: read.isLoading, locked,
    list: theirs.length || rest ? <>
      {theirs.length > 0 && <VestingRows rows={theirs} {...reader} coin={coin} people={people} observe={observe} />}
      {rest}
    </> : null,
  };
}

/** What of the coin's vestings was not looked through, and the way on: theirs may be among them. Null once all were. */
function restOf({ data, isError, hasNextPage, isFetching, isFetchNextPageError, refetch, fetchNextPage }: ReturnType<typeof useDirectory>) {
  const looked = data?.pages.length ?? 0;
  if (!isError && !(hasNextPage && looked >= WHOLE_PAGES)) return null;
  const count = data?.pages.reduce((sum, page) => sum + page.schedules.length, 0) ?? 0;
  return <EmptyState compact role={isError ? "alert" : undefined}
    title={isError ? "Not all of this coin’s vestings could load" : `Only this coin’s first ${count.toLocaleString("en-US")} vestings are checked`}
    action={<KitButton size="sm" loading={isFetching} loadingLabel="Loading vestings" onClick={() => void (isError && !isFetchNextPageError ? refetch() : fetchNextPage())}>{isError ? "Try again" : "Check more"}</KitButton>} />;
}
