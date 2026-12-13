"use client";

import { useContext, useMemo, useSyncExternalStore, type ReactNode } from "react";

import { WalletIcon } from "#web/components/blast-ui/Icons.tsx";
import { useShellPrefs } from "#web/components/blast-ui/use-shell-prefs.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";

import { useSocialViewer } from "../SignInGate";
import { SocialAccountContext } from "../use-social-account";
import { balanceSource, type WalletSource } from "./first-buy-balance";
import styles from "./launch-card.module.css";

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
  const amount = useSyncExternalStore(source.subscribe, source.snapshot, () => null);
  if (amount === null) return null;
  return (
    <span className={styles.balance} title="Wallet balance">
      <WalletIcon aria-hidden="true" /><span className="sr-only">Wallet balance </span>
      <span>{amount} {children}</span>
    </span>
  );
}
