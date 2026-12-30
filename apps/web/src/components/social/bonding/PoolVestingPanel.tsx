"use client";

import { useEffect, type ReactNode } from "react";
import { indexedPoolCoin } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { VestedWallets } from "#web/components/blast-ui/blocks/coin/vested-wallets.ts";
import { VestingPanel } from "#web/components/blast-ui/blocks/vesting/CoinVesting.tsx";
import type { PersonRow } from "#web/components/blast-ui/blocks/coin/people.ts";
import { lockedRecipients, type DirectoryRow } from "#web/lib/vesting/directory.ts";
import { useDirectory, useReleaseClock } from "../../vesting/use-directory.ts";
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

/** The people the schedules pay, named as in every other tab. */
function useBeneficiaries(rows: readonly DirectoryRow[]) {
  const wallets = [...new Set(rows.map(row => row.beneficiary))];
  const devs = new Set(rows.flatMap(row => row.developer ?? []));
  const asked: readonly PersonRow[] = wallets.map(wallet => ({ ...UNKNOWN_PERSON, key: wallet, wallet, rank: null, profile: null, tags: devs.has(wallet) ? ["deployer"] : [] }));
  return new Map(usePeople(asked, new Set(wallets)).map(({ key, profile, name, tags }) => [key, { profile, name, tags }]));
}

export function CoinVesting({ coinType, presaleId = null, symbol }: Readonly<{ coinType: string; presaleId?: string | null; symbol: string }>) {
  const read = useDirectory(coinType);
  const rows = schedules(read);
  const now = useReleaseClock(rows, read.dataUpdatedAt, "list");
  const { figures } = useCoinFigures({ coin_type: coinType, presale_id: presaleId }, read.dataUpdatedAt);
  const active = useActiveWallet(true);
  const people = useBeneficiaries(rows);
  const { hasNextPage, isFetchingNextPage, isError, fetchNextPage } = read;
  const pages = read.data?.pages.length ?? 0;
  useEffect(() => {
    if (hasNextPage && !isFetchingNextPage && !isError && pages < WHOLE_PAGES) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, isError, pages, fetchNextPage]);
  return <VestingPanel rows={rows} now={now} partial={hasNextPage} people={people}
    coin={{ symbol, priceUsd: figures?.priceUsd ?? null, marketCapUsd: figures?.marketCapUsd ?? null }}
    vestCoin={{ coinType: indexedPoolCoin(coinType)?.coinType ?? coinType, symbol }} wallet={active.isError ? null : active.wallet?.address ?? null}
    error={isError} pending={read.isPending} loading={isFetchingNextPage} moreFailed={read.isFetchNextPageError}
    retry={() => void read.refetch()} more={() => void fetchNextPage()} />;
}
