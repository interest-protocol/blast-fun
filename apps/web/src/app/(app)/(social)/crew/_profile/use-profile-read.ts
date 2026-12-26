"use client";

import { useEffect } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import type { PortfolioCoin, SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import type { SocialWalletPage } from "@blast/core/web/contracts/wallet-page.ts";
import type { RecordPeriod } from "#web/components/blast-ui/blocks/profile/ProfileRecordCard.tsx";
import type { Position } from "#web/components/blast-ui/blocks/profile/PositionList.tsx";
import { portfolioValue, type PortfolioSummary } from "#web/components/blast-ui/portfolio.ts";
import { worthDollars } from "#web/components/social/app-home/desktop/desktop-home-model.ts";
import type { Portfolio } from "#web/components/social/app-home/portfolio/index.ts";
import { useLastFinished } from "#web/components/social/app-home/portfolio/use-last-finished.ts";
import { portfolioQuery } from "#web/components/social/queries.ts";
import { useSocialViewer } from "#web/components/social/SignInGate.tsx";
import { position, useMarkedHoldings, useWalletHoldings } from "#web/components/social/profile/use-marked-holdings.ts";
import { useAccountRecord, usePeriodPnl, usePublicPnl, usePublicPortfolio, useWalletPnl } from "#web/components/social/profile/use-profile-data.ts";
import { useWalletPeriod } from "#web/components/social/profile/use-wallet-period.ts";
import { markWallet } from "#web/components/social/profile/wallet-mark.ts";
import { walletPageQuery } from "#web/components/social/profile/wallet-page-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { loadableOf, type Loadable } from "#web/lib/query/seed.ts";
import type { ProfileWallets } from "./use-profile-wallets.ts";

/** What the chosen wallets hold now. `sources` are the same coins as the server names them. */
export type Holdings =
  | Readonly<{ status: "loading" | "none" | "syncing" }>
  | Readonly<{ status: "error"; message?: string; retry?: () => void }>
  | Readonly<{ status: "ready"; rows: readonly Position[]; sources: readonly PortfolioCoin[] }>;

/** One scope's whole answer: the record, what it is worth now and its positions, always of the same wallets. */
export type ProfileRead = Readonly<{
  pnl: Loadable<SocialPnl>;
  retry?: () => void;
  period?: RecordPeriod;
  worth: string | null;
  holdings: Holdings;
  /** This account keeps its money to itself. */
  withheld?: boolean;
  /** The figures are the header wallet's own, and the account has not linked it. */
  unlinked?: boolean;
}>;

/** An account that shares no portfolio: whatever the browser still holds stays off the page. */
export const PRIVATE_READ: ProfileRead = { pnl: { status: "none" }, worth: null, holdings: { status: "none" }, withheld: true };
export const LOADING_READ: ProfileRead = { pnl: { status: "loading" }, worth: null, holdings: { status: "loading" } };

function worthOf(summary: PortfolioSummary | null, hidden: boolean) {
  const total = summary && !hidden ? portfolioValue(summary) : null;
  return total === null ? null : worthDollars(total);
}

function marked(pnl: Loadable<SocialPnl>, live: readonly PortfolioCoin[] | null): Loadable<SocialPnl> {
  return pnl.status === "ready" ? { status: "ready", value: markWallet(pnl.value, live) } : pnl;
}

/** An account's holdings, once its wallets are read. */
function accountHoldings(read: Loadable<SocialPortfolio>, held: ReturnType<typeof useMarkedHoldings>, retry: () => void): Holdings {
  if (read.status === "loading" || read.status === "none") return { status: read.status };
  if (read.status === "error") return { status: "error", message: read.message, retry };
  const { coins, wallet_sync } = read.value;
  if (wallet_sync?.status === "syncing") return { status: "syncing" };
  if (!coins || (wallet_sync && wallet_sync.status !== "ready")) return { status: "error", retry };
  return { status: "ready", rows: held.coins, sources: held.live };
}

export type OwnPortfolio = Pick<Portfolio, "coins" | "positions" | "hidden" | "retryHoldings" | "quickSell" | "holdingsMessage" | "state" | "address" | "liveMarks">;

function ownHoldings(portfolio: OwnPortfolio): Holdings {
  if (portfolio.positions === "unavailable") return { status: "error", message: portfolio.holdingsMessage ?? undefined, retry: portfolio.retryHoldings };
  if (portfolio.positions === "pending" || !portfolio.coins) return { status: "loading" };
  return { status: "ready", rows: portfolio.coins.map(coin => position(coin, portfolio.hidden)), sources: portfolio.coins };
}

const noToken = async () => null;

type RetryableRecord = Loadable<SocialPnl> & Readonly<{ retry: () => void }>;

/** Which record the card shows: the chosen wallet's, or the whole account's at the prices of what it holds. */
function ownRecord({ selected, inHeader, header, other, account, portfolio, held }: Readonly<{
  selected: boolean; inHeader: boolean; header: RetryableRecord; other: RetryableRecord; account: RetryableRecord;
  portfolio: OwnPortfolio; held: readonly PortfolioCoin[];
}>): Pick<ProfileRead, "pnl" | "retry"> {
  if (selected && inHeader) return { pnl: marked(header, portfolio.liveMarks), retry: header.retry };
  if (selected) return { pnl: marked(other, held), retry: other.retry };
  // No wallet to read at all: there is no record to wait for, only the wallet to try again.
  if (account.status === "none") {
    const lost = !portfolio.address && portfolio.positions === "unavailable";
    return { pnl: lost ? { status: "error" } : account, retry: portfolio.retryHoldings };
  }
  return { pnl: inHeader ? account : marked(account, held), retry: account.retry };
}

/** What the shown wallets hold: the header's from the shell, any other choice from a read of its own. */
function useOwnHoldings(portfolio: OwnPortfolio, inHeader: boolean, selected: string | undefined, scope: string, hidden: boolean) {
  const viewer = useSocialViewer();
  const read = useQuery({
    ...portfolioQuery(viewer.getAccessToken ?? noToken, undefined, false, selected),
    enabled: !inHeader && viewer.signedIn, refetchInterval: 60_000,
  }, useAppQueryClient());
  const { data } = read;
  const current = data?.coins && (!data.wallet_sync || data.wallet_sync.status === "ready") ? data : null;
  const finished = useLastFinished(inHeader ? null : current, scope);
  const held = useMarkedHoldings(inHeader ? null : finished ?? data ?? null, hidden);
  if (inHeader) {
    const summary = portfolio.state.status === "ready" ? portfolio.state.summary : null;
    return { live: held.live, worth: worthOf(summary, hidden), holdings: ownHoldings(portfolio) };
  }
  return { live: held.live, worth: worthOf(held.summary, hidden), holdings: accountHoldings(finished ? { status: "ready", value: finished } : loadableOf(read, true), held, () => void read.refetch()) };
}

function pagePnl(page: Loadable<SocialWalletPage>): Loadable<SocialPnl> {
  return page.status === "ready" ? { status: "ready", value: page.value.pnl } : page;
}

/**
 * Your own page. The header's wallet reads from the shell, live, as the header does. Another linked
 * wallet, or all of several together, has a read of its own. The account's reads refuse a wallet it
 * has not linked, so that one's record comes from its public page.
 */
export function useOwnRead(portfolio: OwnPortfolio, { addresses, selected, unlinked }: ProfileWallets, hidden: boolean): ProfileRead {
  const { address } = portfolio;
  const inHeader = selected ? selected === address : addresses.length < 2;
  const stranger = inHeader ? unlinked : undefined;
  const page = useQuery({ ...walletPageQuery(stranger ?? ""), enabled: !!stranger }, useAppQueryClient());
  const header = useWalletPnl(unlinked ? undefined : address);
  const own = marked(header, portfolio.liveMarks);
  const account = useAccountRecord(address, { ...own, retry: header.retry }, !address && portfolio.positions === "pending");
  const accountPeriod = usePeriodPnl(hidden);
  const walletPeriod = useWalletPeriod(stranger ?? selected, { enabled: !hidden });
  const other = useWalletPnl(selected && !inHeader ? selected : undefined);
  const { live, worth, holdings } = useOwnHoldings(portfolio, inHeader, selected || undefined, selected || addresses.toSorted().join(), hidden);
  if (stranger) return {
    pnl: marked(pagePnl(loadableOf(page, true)), portfolio.liveMarks), retry: () => void page.refetch(),
    period: walletPeriod, worth, holdings, unlinked: true,
  };
  return {
    ...ownRecord({ selected: !!selected, inHeader, header, other, account, portfolio, held: live }),
    period: selected ? walletPeriod : accountPeriod, worth, holdings,
  };
}

function walletHoldings(page: Loadable<SocialWalletPage>, held: ReturnType<typeof useWalletHoldings>, retry: () => void): Holdings {
  if (page.status === "loading" || page.status === "none") return { status: page.status };
  if (page.status === "error") return { status: "error", message: page.message, retry };
  return page.value.coins ? { status: "ready", rows: held.coins, sources: held.live } : { status: "error", retry };
}

/** One wallet as anyone sees it: its page's read, at live prices. */
export function useWalletRead(page: Loadable<SocialWalletPage>, retry: () => void, hidden: boolean): Omit<ProfileRead, "period"> {
  const held = useWalletHoldings(page.status === "ready" ? page.value : undefined, hidden);
  return {
    pnl: marked(pagePnl(page), held.live),
    retry, worth: held.worth, holdings: walletHoldings(page, held, retry),
  };
}

/** A wallet joined or left the account, now or since the last visit: its totals count the new set. True while they still count the old one. */
function useRecount(callsign: string, { addresses, pending, failed }: ProfileWallets) {
  const client = useAppQueryClient();
  const members = addresses.join();
  // Kept beside the totals it counted, so both are forgotten together.
  const counted = useQuery<string>({ queryKey: queryKeys.profiles.read(callsign, "members"), queryFn: skipToken }, client).data;
  useEffect(() => {
    if (pending || members === counted) return;
    const read = (part: string) => queryKeys.profiles.read(callsign, part);
    // No list says whose totals these are, so the next one counts them again.
    if (failed) {
      if (counted === undefined) client.setQueryData(read("members"), "unread");
      return;
    }
    client.setQueryData(read("members"), members);
    if (counted === undefined) return;
    for (const part of ["pnl", "portfolio"]) void client.resetQueries({ queryKey: read(part) });
  }, [callsign, client, counted, members, pending, failed]);
  return counted !== undefined && !failed && (pending || members !== counted);
}

/** Someone else's page, or your own as they see it: only the public reads, and only while they share. */
export function usePublicRead(callsign: string, sharing: boolean, wallets: ProfileWallets, hidden: boolean): ProfileRead {
  const { selected } = wallets;
  const recount = useRecount(callsign, wallets);
  const portfolio = usePublicPortfolio(callsign, sharing);
  const pnl = usePublicPnl(callsign, sharing);
  const page = useQuery({ ...walletPageQuery(selected), enabled: sharing && !!selected }, useAppQueryClient());
  const one = useWalletRead(loadableOf(page, !!selected), () => void page.refetch(), hidden);
  const period = useWalletPeriod(selected, { enabled: !hidden });
  const snapshot = !selected && portfolio.status === "ready" && portfolio.value.wallet_sync?.status === "ready" ? portfolio.value : null;
  const held = useMarkedHoldings(snapshot, hidden);
  if (!sharing) return PRIVATE_READ;
  if (selected) return { ...one, period };
  if (recount || wallets.choosing) return LOADING_READ;
  return sharedRead(portfolio, pnl, held, hidden);
}

/** What an account shares of all its wallets. */
function sharedRead(portfolio: ReturnType<typeof usePublicPortfolio>, pnl: ReturnType<typeof usePublicPnl>, held: ReturnType<typeof useMarkedHoldings>, hidden: boolean): ProfileRead {
  const retry = () => { portfolio.retry(); pnl.retry(); };
  // One refusal covers both: a profile that stopped sharing shows neither.
  const failure = portfolio.status === "error" ? portfolio : pnl.status === "error" ? pnl : null;
  // An older portfolio read says nothing of its sync. It is not proof of what they hold.
  const unknown = portfolio.status === "ready" && !portfolio.value.wallet_sync;
  return {
    pnl: failure ?? marked(pnl, held.live), retry, worth: failure ? null : worthOf(held.summary, hidden),
    holdings: unknown ? { status: "error", retry } : accountHoldings(failure ?? portfolio, held, retry),
  };
}
