"use client";

import { useContext, useMemo } from "react";

import type { SocialMeAccount } from "@blast/core/modules/social/contracts/me.ts";

import { SocialAccountContext } from "../use-social-account";

/**
 * The addresses of the viewer's wallets, as the account reports them. One derivation, shared by every
 * surface that asks whose trade this is (the Home tape, the shell's followed-buy alerts).
 *
 * The addresses are canonical (`socialAddressSchema`), so callers compare them raw, as the rest of the
 * app does.
 */
export function ownWalletAddresses(wallets: SocialMeAccount["wallets"] | undefined): readonly string[] {
  return wallets?.map((wallet) => wallet.address) ?? [];
}

/**
 * The viewer's own wallet addresses from the page's shared account (`SocialSession`, which every social
 * page mounts). Empty while signed out, before the account loads, and in any tree without that session,
 * so a surface that skips the viewer's own trades shows every trade until it knows which are the
 * viewer's. It reads the context directly rather than `useSocialAccount`, so it can never start a second
 * `me` read of its own.
 */
export function useOwnWallets(): ReadonlySet<string> {
  const wallets = useContext(SocialAccountContext)?.account?.wallets;
  return useMemo(() => new Set(ownWalletAddresses(wallets)), [wallets]);
}
