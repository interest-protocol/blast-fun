import { PublicError } from "#web/lib/errors.ts";
import { toBase64 } from "@mysten/sui/utils";
import { match } from "ts-pattern";

import { fetchWalletIdentity } from "../coins/coins-client.ts";
import type { PrivyCoinSigner } from "../coins/signers.tsx";
import type { PublishSigner } from "../publish-transaction.ts";
import { walletCommitSigner } from "../commit/commit-signers.ts";
import type { CreateApiOptions } from "./create-client.ts";

/**
 * Publishing uses the canonical wallet, an embedded one or a wallet session's
 * alike. `fee` says who pays its gas: `"sponsored"` is Blast, as Create's
 * presale steps are (owner ruling 2026-11-20); `"wallet"` is the creator, as
 * launching is (owner ruling 2026-12-05).
 */
export async function loadPublishSigner(
  api: CreateApiOptions,
  expectedAddress: string | null,
  privy: PrivyCoinSigner | null,
  fee: PublishSigner["fee"] = "sponsored",
): Promise<PublishSigner> {
  const wallet = await fetchWalletIdentity(api);
  if (wallet.status !== "ok") throw new PublicError("Your publishing wallet couldn’t be verified. Try again.", wallet);
  if (!wallet.body.address || wallet.body.address !== expectedAddress) {
    throw new PublicError("Your publishing wallet couldn’t be verified. Check the selected wallet and try again.", { code: "wallet_missing" });
  }

  const address = wallet.body.address;
  return match(wallet.body.signer)
    .with("privy", () => embeddedPublishSigner(privy, address, fee))
    .with("wallet", () => externalPublishSigner(address, fee))
    .exhaustive();
}

/** The embedded signer answers a signature and nothing else, so it serves both fees; its own `fee` marks the signer, not the step. */
function embeddedPublishSigner(privy: PrivyCoinSigner | null, address: string, fee: PublishSigner["fee"]): PublishSigner {
  const embedded = privy?.signer(address);
  if (!embedded || embedded.fee !== "sponsored" || embedded.address !== address) {
    throw new PublicError("Your embedded wallet isn’t ready. Try again.");
  }

  return {
    address,
    fee,
    async sign(bytes) {
      return { bytes: toBase64(bytes), signature: await embedded.signTransaction(bytes) };
    },
  };
}

/** A wallet session's wallet signs the bytes it was handed; `sendPublishTransaction` refuses any it changed. */
function externalPublishSigner(address: string, fee: PublishSigner["fee"]): PublishSigner {
  const wallet = walletCommitSigner(address);
  return {
    address,
    fee,
    async sign(bytes) {
      const signed = await wallet.signTransaction(bytes);
      return typeof signed === "string" ? { bytes: toBase64(bytes), signature: signed } : signed;
    },
  };
}
