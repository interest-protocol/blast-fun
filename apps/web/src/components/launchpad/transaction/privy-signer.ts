import { findEmbeddedSuiWallet, type EmbeddedSuiWallet } from "#web/components/mission-control/privy-embedded-wallet.ts";
import { privySuiSigner, type SignRawHash } from "#web/components/mission-control/privy-sui-wallet.ts";

import type { LaunchpadSigner } from "./signer.ts";

/*
 * Sui's key and signature code comes with this file, so it loads with Privy's
 * own (`PrivySessionRuntime`) or the wallet bridge. A page reads it from the
 * session (`PrivyRuntime.suiSigner`) and takes only the type from here.
 */

export type PrivyUser = Parameters<typeof findEmbeddedSuiWallet>[0];

/** What a Privy key needs to sign: the network it signs for, and the session's own signing call. */
export type PrivyKeyState = Readonly<{
  network: string;
  signRawHash: SignRawHash;
  /** The session's current access token, for same-origin outcome links (`LaunchpadSigner.accessToken`). */
  accessToken?: () => Promise<string | null>;
}>;

/**
 * A Privy embedded wallet. Its key signs raw digests with no chain of its own,
 * so it signs for the network the app executes on.
 */
export function privySigner({
  wallet,
  signRawHash,
  network,
  accessToken,
}: Readonly<{
  wallet: EmbeddedSuiWallet;
  signRawHash: SignRawHash;
  network: string;
  accessToken?: () => Promise<string | null>;
}>): LaunchpadSigner {
  const signer = privySuiSigner(wallet, signRawHash);
  return {
    kind: "privy",
    label: "Privy wallet",
    address: signer.toSuiAddress(),
    chain: `sui:${network}`,
    signTransaction: (bytes) => signer.signTransaction(bytes),
    // Order services (Aftermath limit and DCA) take a wallet's signed message as its sign-in.
    signPersonalMessage: async (message) => (await signer.signPersonalMessage(message)).signature,
    ...(accessToken ? { accessToken } : {}),
  };
}

/** The signed-in user's embedded Sui wallet as a signer; null when there is none. */
export function currentPrivySigner(
  state: PrivyKeyState,
  user: PrivyUser,
  verifiedAddress: string | null,
): LaunchpadSigner | null {
  if (!verifiedAddress) {
    return null;
  }
  const wallet = findEmbeddedSuiWallet(user, verifiedAddress);
  return wallet && privySigner({ wallet, signRawHash: state.signRawHash, network: state.network, accessToken: state.accessToken });
}
