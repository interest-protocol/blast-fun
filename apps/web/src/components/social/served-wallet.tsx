"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { useHydrated } from "#web/components/ui-libraries/use-hydrated.tsx";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { PORTFOLIO_STALE_MS, portfolioQuery } from "./queries";
import { useSocialViewer } from "./SignInGate";
import { useSocialAccount } from "./use-social-account";

/** The balance the page's server read for the Privy sign-in it verified (`readHeaderWallet`), and whose it is. */
export type ServedWallet = Readonly<{ did: string; address: string; portfolio: SocialPortfolio; readAtMs: number }>;

const ServedWalletContext = createContext<ServedWallet | null>(null);

/** Display only, until the browser's own session answers. Orders, amounts and signers never read it (`useServedBalance`). */
export const useServedWallet = () => useContext(ServedWalletContext);

const noToken = async () => null;

/**
 * Holds the balance that came with the page while the sign-in service is still starting. It goes away the moment
 * that service names someone else, or nobody, or the reader signs out. Once it names the same person, the answer
 * becomes the first entry of their own summary query, so the browser does not ask for it a second time.
 */
export function ServedWalletProvider({ read, children }: Readonly<{ read?: Promise<ServedWallet | null>; children: ReactNode }>) {
  const { account, status, sessionIdentity } = useSocialAccount();
  const { signingOut } = useSocialViewer();
  const hydrated = useHydrated();
  // A client-side layout remount, or a refresh in place, may still carry an earlier page's answer.
  const [first] = useState(() => hydrated ? undefined : read);
  const [served, setServed] = useState<ServedWallet | null>(null);
  useEffect(() => {
    if (!first) return;
    let left = false;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    void first.then((wallet) => {
      if (left || !wallet) return;
      setServed(wallet);
      expiry = setTimeout(() => setServed(null), PORTFOLIO_STALE_MS);
    });
    return () => {
      left = true;
      clearTimeout(expiry);
    };
  }, [first]);

  const someoneElse = sessionIdentity ? sessionIdentity !== served?.did : status !== "loading";
  const refused = served !== null && (signingOut === true || someoneElse);
  if (refused) setServed(null);
  const shown = refused ? null : served;
  const confirmed = status === "ready" && sessionIdentity === shown?.did && account?.wallets.some(({ address }) => address === shown?.address);
  return (
    <ServedWalletContext value={shown}>
      {/* Before the page: its effect fills the cache ahead of the header's own read, which then has nothing to fetch. */}
      <FirstSummary wallet={confirmed ? shown : null} />
      {children}
    </ServedWalletContext>
  );
}

/** After `useViewerQueryScope` has cleared the last viewer's reads in a layout effect, never before. */
function FirstSummary({ wallet }: Readonly<{ wallet: ServedWallet | null }>) {
  const client = useAppQueryClient();
  useEffect(() => {
    if (!wallet) return;
    const { queryKey } = portfolioQuery(noToken, undefined, true, wallet.address);
    client.setQueryData(queryKey, (current) => current ? undefined : wallet.portfolio, { updatedAt: Math.min(wallet.readAtMs, Date.now()) });
  }, [client, wallet]);
  return null;
}
