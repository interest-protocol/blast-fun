"use client";

import { createDAppKit } from "@mysten/dapp-kit-react";
import { SuiGrpcClient } from "@mysten/sui/grpc";
import { SLUSH_WALLET_NAME } from "@mysten/slush-wallet";

import { SUI_MAINNET_GRPC_URL } from "@blast/core/lib/sui-mainnet.ts";

import { rememberWallet, SLUSH_METADATA_PATH, subscribeWalletChoices } from "#web/components/sign-in/sui-wallet-signer.ts";
import { suiWalletDisplayName } from "#web/components/sign-in/wallet-sign-in-client.ts";

import {
  WalletNotInstalledError,
  type ConnectedWallet,
  type LinkWalletChoice,
  type WalletAdapter,
} from "./link-wallet-flow";

/**
 * The browser wallets behind "Link a Sui wallet": a dApp Kit instance of its
 * own (mainnet only, no auto-connect, its own storage key), apart from the
 * sign-in kit, because linking disconnects when it is done. It offers every
 * Wallet Standard wallet that can sign a personal message, the same set
 * homepage sign-in offers, with Slush's web wallet last. Loaded only when the
 * sheet opens.
 */
let kit: ReturnType<typeof createSocialLinkDAppKit> | null = null;

function createSocialLinkDAppKit() {
  return createDAppKit({
    networks: ["mainnet"],
    defaultNetwork: "mainnet",
    autoConnect: false,
    createClient: (network) => new SuiGrpcClient({ network, baseUrl: SUI_MAINNET_GRPC_URL }),
    // The Slush web wallet's metadata from this origin, as the sign-in kit loads it: the CSP refuses api.slush.app.
    slushWalletConfig: { appName: "BLAST.FUN", metadataApiUrl: SLUSH_METADATA_PATH },
    storageKey: "blast:social:link-wallet:v1",
  });
}

function instance() {
  kit ??= createSocialLinkDAppKit();
  return kit;
}

/** Calls back with the wallets this browser can link now, and again whenever one is added or removed. */
export function subscribeLinkWallets(onWallets: (wallets: readonly LinkWalletChoice[]) => void): () => void {
  return subscribeWalletChoices(
    instance().stores.$wallets,
    (wallet, id) => ({
      id,
      name: suiWalletDisplayName(id, wallet.name),
      kind: wallet.name === SLUSH_WALLET_NAME ? ("slush" as const) : ("external" as const),
      icon: wallet.icon,
      wallet,
    }),
    onWallets,
  );
}

export const dappKitWalletAdapter: WalletAdapter = {
  async connect(choice: LinkWalletChoice): Promise<ConnectedWallet> {
    const dAppKit = instance();
    // The exact registration the row showed, and only while it is still installed: never another wallet with its id.
    const wallet = dAppKit.stores.$wallets.get().find((candidate) => candidate === choice.wallet);
    if (!wallet) throw new WalletNotInstalledError(choice.name);
    const { accounts } = await dAppKit.connectWallet({ wallet });
    const account = accounts[0];
    if (!account) throw new Error(`${choice.name} returned no account.`);
    // The Wallets menu names this address's row and asks this app to sign for it.
    rememberWallet(account.address, wallet);
    return {
      address: account.address,
      async sign(message) {
        return (await dAppKit.signPersonalMessage({ account, message })).signature;
      },
    };
  },
  async release() {
    if (kit?.stores.$connection.get().isConnected) await kit.disconnectWallet();
  },
};
