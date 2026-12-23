"use client";

import { useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";

import { createQuoteOf } from "@blast/core/web/contracts/create.ts";
import { LaunchBalance } from "#web/components/blast-ui/blocks/launch/LaunchBalance.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useSocialViewer } from "../SignInGate";
import { SocialAccountContext } from "../use-social-account";
import { balanceSource, type WalletSource } from "./first-buy-balance";

type BalanceProps = Readonly<{ address: string | null; accountId: string | null; checkSigner: boolean; quote: string; children: ReactNode }>;

export function FirstBuyBalance({ address, accountId, checkSigner, quote, children }: BalanceProps) {
  const session = useContext(SocialAccountContext);
  const viewer = useSocialViewer();
  const { amountsHidden } = useShellPrefs();
  if (amountsHidden || !address || !viewer.signedIn || viewer.sessionPending || !viewer.getAccessToken) return null;
  if (session?.status !== "ready" || session.account?.account_id !== accountId) return null;
  const { wallets } = session.account;
  if (!wallets.some(wallet => wallet.address === address)) return null;
  return <WalletAmount address={address} checkSigner={checkSigner} quote={quote} single={wallets.length === 1} token={viewer.getAccessToken}>{children}</WalletAmount>;
}

function WalletAmount({ address, checkSigner, quote, single, token, children }: WalletSource & { children: ReactNode }) {
  const client = useAppQueryClient();
  const source = useMemo(() => balanceSource(client, { address, checkSigner, quote, single, token }), [client, address, checkSigner, quote, single, token]);
  const atoms = useSyncExternalStore(source.subscribe, source.snapshot, () => null);
  const currency = createQuoteOf(quote);
  if (!currency) return null;
  // Holds the line, so the name beside it does not move when the balance comes.
  if (atoms === null) return "\u00a0";
  return <LaunchBalance atoms={atoms} decimals={currency.decimals} symbol={currency.symbol}>{children}</LaunchBalance>;
}
