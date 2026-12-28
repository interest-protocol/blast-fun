"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { PORTFOLIO_STALE_MS, portfolioQuery } from "./queries";
import { useSocialAccount } from "./use-social-account";

/** The balance the page's server read for the Privy sign-in it verified (`readHeaderWallet`), and whose it is. */
export type ServedWallet = Readonly<{ did: string; address: string; portfolio: SocialPortfolio; readAtMs: number }>;

const ServedWalletContext = createContext<ServedWallet | null>(null);

/** Display only, until the browser's own session answers. Orders, amounts and signers never read it (`useServedBalance`). */
export const useServedWallet = () => useContext(ServedWalletContext);

const noToken = async () => null;

/** Whether the answer is not, or no more, the reader's. A sign-in the server has ended keeps its name for a moment. */
function isSomeoneElse({ status, sessionIdentity }: Pick<ReturnType<typeof useSocialAccount>, "status" | "sessionIdentity">, reader: string | undefined, servedDid: string | undefined): boolean {
  if (status === "signed_out") return true;
  return reader ? sessionIdentity !== reader || servedDid !== reader : status !== "loading";
}

/**
 * Holds the balance that came with the page while the sign-in service is still starting. It goes away the moment
 * that service names someone else, or nobody, or the reader signs out. Once it names the same person, the answer
 * becomes the first entry of their own summary query, so the browser does not ask for it a second time.
 */
export function ServedWalletProvider({ read, signedOut, children }: Readonly<{ read?: Promise<ServedWallet | null>; signedOut: boolean; children: ReactNode }>) {
  const { account, status, sessionIdentity } = useSocialAccount();
  const hydrated = useHydrated();
  // A client-side layout remount, or a refresh in place, may still carry an earlier page's answer.
  const [first] = useState(() => hydrated ? undefined : read);
  const [served, setServed] = useState<ServedWallet | null>(null);
  const [ended, setEnded] = useState(false);
  const [named, setNamed] = useState<string>();
  useEffect(() => {
    if (!first) return;
    let left = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void first.then((wallet) => {
      const fresh = wallet ? PORTFOLIO_STALE_MS - Math.max(0, Date.now() - wallet.readAtMs) : 0;
      if (left || fresh <= 0) return;
      setServed(wallet);
      expiry = setTimeout(() => setServed(null), fresh);
    });
    return () => {
      left = true;
      clearTimeout(expiry);
    };
  }, [first]);

  // The first person the sign-in service names. From then on the answer is theirs, and only while they stay.
  const reader = named ?? sessionIdentity;
  if (reader && !named) setNamed(reader);
  const someoneElse = isSomeoneElse({ status, sessionIdentity }, reader, served?.did ?? reader);
  const over = ended || signedOut || someoneElse;
  // For good: an answer still on its way when the reader signs out or changes stays out as well.
  if (over && !ended) setEnded(true);
  const shown = over ? null : served;
  const confirmed = status === "ready" && sessionIdentity === shown?.did && account?.wallets.some(({ address }) => address === shown?.address);
  return (
    <ServedWalletContext value={shown}>
      {/* Before the page: its effect fills the cache ahead of the header's own read, which then has nothing to fetch. */}
      <FirstSummary wallet={confirmed ? shown : null} />
      {children}
    </ServedWalletContext>
  );
}

/**
 * After `useViewerQueryScope` has cleared the last viewer's reads in a layout effect, never before. Only into a query
 * with no read running and no answer: the browser's own answer, a refusal included, is the newer one.
 */
function FirstSummary({ wallet }: Readonly<{ wallet: ServedWallet | null }>) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (!wallet || Date.now() - wallet.readAtMs >= PORTFOLIO_STALE_MS) return;
    const { queryKey } = portfolioQuery(noToken, undefined, true, wallet.address);
    const own = client.getQueryState(queryKey);
    if (own && (own.fetchStatus !== "idle" || own.status !== "pending")) return;
    client.setQueryData(queryKey, wallet.portfolio, { updatedAt: Math.min(wallet.readAtMs, Date.now()) });
  }, [client, wallet]);
  return null;
}
