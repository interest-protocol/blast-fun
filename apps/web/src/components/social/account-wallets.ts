import { useCallback } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import type { SocialAccountWallet, SocialWalletKind } from "@blast/core/web/contracts/me.ts";
import { shortAddress } from "@blast/core/web/format.ts";

import { usePrivySession, type PrivySession } from "#web/components/auth/privy-session.ts";
import { rememberedWalletName } from "#web/components/sign-in/wallet-sign-in-client.ts";
import { queryKeys } from "#web/lib/query/keys.ts";
import { useAppQueryClient } from "#web/lib/query/provider.tsx";
import { resolveDefaultSuiName } from "#web/lib/sui-address-input.ts";

import type { AccountSession } from "./account-selection";
import { walletName } from "./settings/settings-model";
import { useSocialViewer } from "./SignInGate";
import { requirePrivyAccessToken } from "./use-active-privy-session";
import { walletIdentityScope } from "./queries";
import { useSocialAccount } from "./use-social-account";
import { useWalletSession } from "./WalletSession";
import { viewerSession } from "./viewer-session";

export const walletCookie = async () => null;

export function signInMethodName(user: PrivySession["user"]): string {
  const names = { twitter_oauth: "X", google_oauth: "Google", email: "Email" } as const;
  let name = user?.twitter ? names.twitter_oauth : user?.google ? names.google_oauth : user?.email ? names.email : "Blast account";
  let latest = 0;
  for (const account of user?.linkedAccounts ?? []) {
    const method = account.type === "twitter_oauth" || account.type === "google_oauth" || account.type === "email" ? names[account.type] : null;
    const verified = account.latestVerifiedAt?.getTime() ?? 0;
    if (method && verified > latest) {
      name = method;
      latest = verified;
    }
  }
  return name;
}

/** Private menu label only. A connected X username does not grant a public verification badge. */
export function walletXHandle(provider: string, verified: string | null, user: PrivySession["user"]): string | null {
  if (provider !== "X") return null;
  const linked = user?.linkedAccounts?.find(link => link.type === "twitter_oauth");
  return verified || linked?.username || user?.twitter?.username || null;
}

/** A wallet's name: the app the server recorded, the app this browser remembers, then its kind's name. */
export function walletSessionName(address?: string | null, kind?: SocialWalletKind | null, app?: string): string {
  return app || (address && rememberedWalletName(address)) || (kind ? walletName({ kind }) : "Sui wallet");
}

/** `app` is the wallet app the server recorded for the link, absent when it never did. */
export type OutsideWalletRow = Readonly<{ address: string; kind: SocialWalletKind | null; app?: string }>;

export function listsWallet(wallets: readonly SocialAccountWallet[], address: string): boolean {
  const canonical = normalizeSuiAddress(address);
  return wallets.some(row => normalizeSuiAddress(row.address) === canonical);
}

/** Only the account's server-provided list grants membership. */
export function outsideWalletRows(
  wallets: readonly SocialAccountWallet[],
  privyAddress: string | null | undefined,
): readonly OutsideWalletRow[] {
  const privy = privyAddress ? normalizeSuiAddress(privyAddress) : null;
  const rows = new Map<string, OutsideWalletRow>();
  for (const { address, kind, app } of wallets) {
    const canonical = normalizeSuiAddress(address);
    if (kind !== "embedded" && canonical !== privy && !rows.has(canonical)) rows.set(canonical, app ? { address: canonical, kind, app } : { address: canonical, kind });
  }
  return [...rows.values()];
}

/** A menu row: the Privy wallet, or an outside wallet by its canonical address. */
export type RowValue = "privy" | `wallet:${string}`;
/** The live wallet session's row while its address is still loading. */
export const LIVE_WALLET: RowValue = "wallet:session";

export function walletValue(address: string): RowValue {
  return `wallet:${normalizeSuiAddress(address)}`;
}

export type WalletMenuRows = Readonly<{
  liveValue: RowValue | null;
  activeValue: RowValue;
  outside: readonly OutsideWalletRow[];
  /** The live session's address is still loading: a linked row may be that session, so none opens yet. */
  sessionLoading: boolean;
  /** A generic disconnect control while the current wallet has no verified row. */
  placeholderRow: boolean;
  /** Some row has Disconnect: every row keeps its column, so copy icons and checks line up down the menu. */
  disconnectSlot: boolean;
}>;

/**
 * The Wallets menu's rows. Only a Privy session can open a linked wallet, so without one the
 * menu lists the live wallet session alone. A failed session read settles: the linked rows open
 * (picking one replaces a dead session); alone, the stand-in row offers Disconnect.
 */
export function walletMenuRows({ active, walletActive, readAddress, readPending, privySignedIn, wallets, privyAddress, resolveExternal }: Readonly<{
  active: AccountSession;
  walletActive: boolean;
  readAddress: string | null | undefined;
  readPending: boolean;
  privySignedIn: boolean;
  resolveExternal: (address: string) => string | null;
  wallets: readonly SocialAccountWallet[];
  privyAddress: string | null | undefined;
}>): WalletMenuRows {
  const walletAddress = walletActive ? readAddress : undefined;
  let liveValue: RowValue | null = null;
  if (walletActive) liveValue = walletAddress ? walletValue(walletAddress) : LIVE_WALLET;
  const outside = outsideWalletRows(wallets, privyAddress).flatMap<OutsideWalletRow>((row) => {
    if (!privySignedIn && walletValue(row.address) !== liveValue) return [];
    // A live session always keeps its Disconnect action. Other external links
    // belong in Settings until this browser knows how to open them.
    if (row.kind !== "external" || walletValue(row.address) === liveValue) return [row];
    const app = resolveExternal(row.address);
    return app ? [{ ...row, app }] : [];
  });
  const sessionUnknown = liveValue === LIVE_WALLET;
  const placeholderRow = active === "wallet" && !outside.some(row => walletValue(row.address) === liveValue);
  return {
    liveValue,
    activeValue: active === "privy" ? "privy" : placeholderRow ? LIVE_WALLET : liveValue ?? LIVE_WALLET,
    outside,
    sessionLoading: sessionUnknown && readPending,
    placeholderRow,
    disconnectSlot: placeholderRow || outside.some(({ address }) => walletValue(address) === liveValue),
  };
}

/** The account lists a wallet a browser wallet signs for (Slush or an outside wallet). */
export function hasOutsideWallet(wallets: readonly SocialAccountWallet[] | undefined): boolean {
  return wallets?.some(({ kind }) => kind !== "embedded") ?? false;
}

/** The header Wallets trigger's words: the sign-in's name, the shown label, and its accessible text. */
export function walletTriggerText({ active, activeWallet, user, phone, verifiedHandle }: Readonly<{
  active: AccountSession;
  activeWallet: Readonly<{ address: string; label: string }> | undefined;
  user: PrivySession["user"];
  phone: boolean;
  verifiedHandle?: string | null;
}>): Readonly<{ name: string; label: string; description: string; ariaLabel: string; title: string }> {
  const name = active === "wallet" ? walletSessionName(activeWallet?.address) : signInMethodName(user);
  if (!activeWallet) return { name, label: "Wallets", description: name, ariaLabel: "Wallets", title: name };
  const handle = active === "privy" ? walletXHandle(name, verifiedHandle ?? null, user) : null;
  const short = phone && activeWallet.label === shortAddress(activeWallet.address);
  return {
    name,
    label: short ? `…${activeWallet.address.slice(-4)}` : activeWallet.label,
    description: `${handle ? "@" + handle : name} · ${activeWallet.address}`,
    ariaLabel: `Wallets, active: ${activeWallet.label}`,
    title: activeWallet.address,
  };
}

export function useWalletSuiName(address?: string | null) {
  return useQuery({
    queryKey: queryKeys.suiName(address ?? null),
    queryFn: address ? () => resolveDefaultSuiName(address) : skipToken,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: false,
  }, useAppQueryClient()).data ?? null;
}

/** A menu row's SuiNS name: the live lookup, or a catalog row's given name (null for none), which makes no request. */
export function useRowSuiName(address: string | null | undefined, known: string | null | undefined): string | null {
  const lookedUp = useWalletSuiName(known === undefined ? address : null);
  return known === undefined ? lookedUp : known;
}

/** Keep the two credentials explicit. A missing OAuth token cannot fall back to the wallet cookie. */
export function useAccountWallets() {
  const viewer = useSocialViewer();
  const { account, linkedSession } = useSocialAccount();
  const privy = usePrivySession();
  const wallet = useWalletSession();
  const requireToken = useCallback(() => requirePrivyAccessToken(privy.getAccessToken), [privy.getAccessToken]);
  const activeSession: AccountSession = viewerSession(viewer) === "wallet" ? "wallet" : "privy";
  const otherSession: AccountSession = activeSession === "wallet" ? "privy" : "wallet";
  return {
    activeSession,
    activeScope: walletIdentityScope(viewer),
    activeToken: viewer.getAccessToken ?? walletCookie,
    otherSession,
    otherScope: walletIdentityScope({ sessionIdentity: otherSession === "privy" ? privy.user?.id : "wallet", callsign: null }),
    otherToken: otherSession === "privy" ? requireToken : walletCookie,
    account,
    hasOther: linkedSession === true && viewer.signedIn && !viewer.sessionPending && (otherSession === "privy" ? privy.authenticated : wallet.active),
    oauthName: signInMethodName(privy.user),
  };
}
