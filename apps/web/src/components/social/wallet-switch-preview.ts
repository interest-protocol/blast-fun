import type { QueryClient } from "@tanstack/react-query";
import type { SocialPortfolio } from "@blast/core/modules/social/contracts/portfolio.ts";
import { queryKeys } from "#web/lib/query/keys.ts";

// Only public display fields survive one round trip. Never seed a spendable
// balance, quote, order, P&L or authenticated account from a preview.
export type PendingSwitch = SwitchPreview & Readonly<{
  source: QueryClient;
  sourceSession: string;
  sourceAccount: string;
  target: QueryClient;
  user?: string;
}>;

export type SwitchPreview = Readonly<{
  address: string;
  sessionIdentity: string;
  snapshot?: Readonly<{ sui: string; positions?: readonly string[]; expiresAt: number }>;
}>;

const lifetime = 30_000;

export function rememberWallet(
  source: QueryClient, target: QueryClient, user: string, session: string, address: string,
) {
  function recent(summary: boolean) {
    const key = [...queryKeys.me.portfolioRead(undefined, summary), "wallet", address];
    const state = source.getQueryState<SocialPortfolio>(key);
    if (state?.status !== "success" || state.isInvalidated || state.data?.wallet_sync?.status !== "ready") return;
    if (Date.now() >= state.dataUpdatedAt + lifetime) return;
    return { data: state.data, updated: state.dataUpdatedAt };
  }
  const summary = recent(true);
  if (!summary?.data.balances) return;
  const full = recent(false);
  const latest = summary.data.wallet_sync?.checkpoint;
  const received = full?.data.wallet_sync?.checkpoint;
  const caughtUp = !latest || !received || BigInt(received) >= BigInt(latest);
  const positions = full && caughtUp && full.updated >= summary.updated
    ? full.data.coins?.filter(coin => BigInt(coin.balance) > BigInt(0)).map(coin => coin.coin_type)
    : undefined;
  const key = queryKeys.me.walletPreview(user, session, address);
  const expiresAt = summary.updated + lifetime;
  target.setQueryDefaults(key, { gcTime: expiresAt - Date.now() });
  target.setQueryData(key, { sui: summary.data.balances.sui.atoms, positions, expiresAt }, { updatedAt: summary.updated });
}

export function previewWallet(client: QueryClient, user: string | undefined, sessionIdentity: string, address: string): SwitchPreview {
  const state = user && client.getQueryState<SwitchPreview["snapshot"]>(queryKeys.me.walletPreview(user, sessionIdentity, address));
  const snapshot = state && !state.isInvalidated && state.data && state.data.expiresAt > Date.now() ? state.data : undefined;
  return { address, sessionIdentity, snapshot };
}
