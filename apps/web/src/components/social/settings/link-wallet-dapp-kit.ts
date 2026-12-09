"use client";

import { SLUSH_WALLET_NAME } from "@mysten/slush-wallet";
import { normalizeSuiAddress } from "@mysten/sui/utils";
import {
  getWallets,
  isWalletWithRequiredFeatureSet,
  StandardConnect,
  SUI_MAINNET_CHAIN,
  SuiSignPersonalMessage,
  type SuiSignPersonalMessageFeature,
} from "@mysten/wallet-standard";
import { getWalletForHandle } from "@wallet-standard/ui-registry";

import { rememberLinkedWallet, socialDAppKit, subscribeWalletChoices } from "#web/components/sign-in/sui-wallet-signer.ts";
import { suiWalletDisplayName } from "#web/components/sign-in/wallet-sign-in-client.ts";

import {
  WalletNotInstalledError,
  type ConnectedWallet,
  type LinkWalletChoice,
  type WalletAdapter,
} from "./link-wallet-flow";

/** Calls back with the wallets this browser can link now, and again whenever one is added or removed. */
export function subscribeLinkWallets(onWallets: (wallets: readonly LinkWalletChoice[]) => void): () => void {
  return subscribeWalletChoices(
    socialDAppKit().stores.$wallets,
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

/**
 * Settings shares wallet discovery with sign-in. Each proof keeps its own
 * provider and account so it does not change sign-in's selected wallet. Wallet
 * Standard disconnect can revoke the provider's authorization for the whole site.
 */
export const dappKitWalletAdapter: WalletAdapter = {
  async connect(choice: LinkWalletChoice): Promise<ConnectedWallet> {
    if (!choice.wallet) throw new WalletNotInstalledError(choice.name);
    const provider = getWalletForHandle(choice.wallet);
    const wallet = socialDAppKit().stores.$wallets.get().find((candidate) => getWalletForHandle(candidate) === provider);
    if (!wallet) throw new WalletNotInstalledError(choice.name);

    if (!isWalletWithRequiredFeatureSet<SuiSignPersonalMessageFeature>(provider, [SuiSignPersonalMessage])) {
      throw new Error(`${choice.name} does not support signing a message.`);
    }
    const { accounts } = await provider.features[StandardConnect].connect({});
    const account = accounts.find(({ chains }) => chains.includes(SUI_MAINNET_CHAIN));
    if (!account) throw new Error(`${choice.name} returned no mainnet account.`);
    const { address } = account;
    return {
      address,
      rememberLinkedApp(linkedAddress) {
        if (normalizeSuiAddress(linkedAddress) === normalizeSuiAddress(address)) rememberLinkedWallet(address, wallet);
      },
      async sign(message) {
        if (!getWallets().get().includes(provider)) throw new WalletNotInstalledError(choice.name);
        const current = provider.accounts.find((candidate) => candidate.address === address);
        if (!current?.chains.includes(SUI_MAINNET_CHAIN) || !current.features.includes(SuiSignPersonalMessage)) {
          throw new Error(`${choice.name} has no authorized mainnet account that can sign for this address.`);
        }
        const { signature } = await provider.features[SuiSignPersonalMessage].signPersonalMessage({
          account: current,
          chain: SUI_MAINNET_CHAIN,
          message,
        });
        return signature;
      },
    };
  },
};
