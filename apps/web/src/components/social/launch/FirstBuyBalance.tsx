"use client";

import { hashKey, type QueryClient } from "@tanstack/react-query";
import { useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";

import { amtExact } from "@blast/core/lib/exact-amount.ts";
import { SUI_COIN_TYPE, USDC_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import type { SocialPortfolio } from "@blast/core/web/contracts/portfolio.ts";
import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { portfolioQuery } from "../queries";
import { useSocialViewer } from "../SignInGate";
import { SocialAccountContext } from "../use-social-account";
import styles from "./launch-card.module.css";

type BalanceProps = Readonly<{ address: string | null; accountId: string | null; quote: string; children: ReactNode }>;

export function FirstBuyBalance({ address, accountId, quote, children }: BalanceProps) {
  const session = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const { amountsHidden } = useShellPrefs();
  if (amountsHidden || !address || !viewer.signedIn || viewer.sessionPending || !viewer.getAccessToken) return null;
  if (session?.status !== "ready" || session.account?.account_id !== accountId) return null;
  const { wallets } = session.account;
  if (!wallets.some(wallet => wallet.address === address)) return null;
  return <WalletAmount address={address} quote={quote} single={wallets.length === 1} token={viewer.getAccessToken}>{children}</WalletAmount>;
}

function firstBuyBalance(portfolio: SocialPortfolio | undefined, quote: string) {
  const currency = createQuoteOf(quote);
  if (!currency || portfolio?.wallet_sync?.status !== "ready") return null;
  const atoms = quote === SUI_COIN_TYPE ? portfolio.balances?.sui.atoms
    : quote === USDC_COIN_TYPE ? portfolio.balances?.usdc.atoms
    : portfolio.coins?.find(coin => coin.coin_type === quote)?.balance;
  return atoms == null ? null : amtExact({ n: BigInt(atoms), scale: currency.decimals }, "floor");
}

type WalletSource = Readonly<{
  address: string; quote: string; single: boolean; token: Parameters<typeof portfolioQuery>[0];
}>;

/** Read the header cache passively. An observer with enabled:false would keep old
 * holdings alive and miss invalidation when the retained data itself is unchanged. */
export function balanceSource(client: QueryClient, { address, quote, single, token }: WalletSource) {
  const cash = quote === SUI_COIN_TYPE || quote === USDC_COIN_TYPE;
  const scoped = portfolioQuery(token, undefined, cash, address).queryKey;
  // Only a sole wallet can use the phone's combined summary.
  const fallback = cash && single ? portfolioQuery(token).queryKey : null;
  const hashes = new Set([hashKey(scoped), fallback && hashKey(fallback)]);
  return {
    subscribe: (notify: () => void) => client.getQueryCache().subscribe(({ query }) => {
      if (hashes.has(query.queryHash)) notify();
    }),
    snapshot: () => {
      const read = client.getQueryState(scoped) ?? (fallback && client.getQueryState(fallback));
      if (read?.status !== "success" || read.isInvalidated) return null;
      return firstBuyBalance(read.data, quote);
    },
  };
}

function WalletAmount({ address, quote, single, token, children }: WalletSource & { children: ReactNode }) {
  const client = useAppQueryClient();
  const source = useMemo(() => balanceSource(client, { address, quote, single, token }), [client, address, quote, single, token]);
  const amount = useSyncExternalStore(source.subscribe, source.snapshot, () => null);
  if (amount === null) return null;
  return (
    <span className={styles.balance} title="Wallet balance">
      <WalletIcon aria-hidden="true" /><span className="sr-only">Wallet balance </span>
      <span>{amount} {children}</span>
    </span>
  );
}
