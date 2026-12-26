import { SUI_DECIMALS } from "@mysten/sui/utils";
import { createHash } from "node:crypto";

import { exactText } from "@blast/core/lib/exact-amount.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import type { AutoConfig } from "../auto-config.ts";
import type { TelegramBalance } from "../balance.ts";
import type { BotReply } from "../bot.ts";
import { supportsDirectSwap } from "../chat/intent.ts";
import type { TelegramLink } from "../store.ts";
import { createProvider, externalId } from "./provider.ts";
import type { PublishWallet, WalletProjection } from "./projection.ts";

/** The only public projection. No signer, grant or transaction authority. */
export type AiWallet = Readonly<{
  network: "sui:mainnet";
  address: string;
  balanceMist: string | null;
  depositEnabled: boolean;
  tradingEnabled: false;
}>;

type Consent = Readonly<{
  approved: true;
  grantId: string;
  telegramId: string;
}>;

type Options = Readonly<{
  enabled: boolean;
  depositEnabled?: boolean;
  auto?: Readonly<{
    config: AutoConfig;
    accountId: string;
    did: string;
    telegramId?: string;
  }>;
  appId: string;
  appSecret: string;
  maxConcurrency?: number;
  transport?: typeof fetch;
  projection?: Pick<WalletProjection, "begin">;
  ownerDid(link: TelegramLink): Promise<string | null>;
  balance(address: string): Promise<TelegramBalance>;
}>;

export function createAiWallet(options: Options) {
  if (options.enabled !== true || !options.appId?.trim() || !options.appSecret?.trim()) {
    return;
  }
  const provider = createProvider(options);

  async function owner(link: TelegramLink, expected?: string) {
    const did = await options.ownerDid(link);
    if (
      !did ||
      !/^did:privy:[A-Za-z0-9_-]{1,128}$/.test(did) ||
      (expected !== undefined && did !== expected)
    ) {
      throw new SocialRouteError("unauthorized");
    }
    return did;
  }

  async function project(
    link: TelegramLink,
    did: string,
    address: string,
    publish?: PublishWallet,
  ): Promise<AiWallet> {
    const balance = await options.balance(address).catch(() => null);
    await owner(link, did);
    if (publish && !(await publish(did, address))) throw new SocialRouteError("unauthorized");
    return {
      address,
      network: "sui:mainnet",
      balanceMist: balance?.total ?? null,
      depositEnabled: options.depositEnabled === true && balance !== null,
      tradingEnabled: false,
    };
  }

  // Owner-only lookup for the Privy UI. Does not require a bot grant or a subscription.
  function recover(accountId: string, did: string, main: string) {
    return provider.resolveIdentity(externalId(accountId), did, main);
  }

  async function begin(link: TelegramLink, did?: string) {
    const publish = await options.projection?.begin(link);
    if (publish === null) throw new SocialRouteError("unauthorized");
    const subject = await owner(link, did);
    return { publish, subject };
  }

  async function refresh(link: TelegramLink, did?: string) {
    const { publish, subject } = await begin(link, did);
    const target = await recover(link.accountId, subject, link.address);
    return { publish, subject, target };
  }

  // The delegated lookup is only for status and owner recovery. Ordinary
  // creation, recovery for signing, and wallet refresh still reject signers.
  function offlineAuto(accountId: string, did: string, main: string) {
    const auto = options.auto;
    if (!auto || auto.did !== did || auto.accountId !== accountId || auto.config.address === main)
      return;
    const { address, signerId, policyId, expiresAtMs, grantHash } = auto.config;
    const expected = auto.config;
    async function candidate() {
      // A stale policy can prevent enrollment. A fresh, strict zero-signer
      // lookup may still confirm removal, but can never offer enrollment.
      const target = await provider.resolveAutoCandidate(externalId(accountId), did, main, expected)
        .catch(async () => {
          const clean = await recover(accountId, did, main);
          return clean && { ...clean, enabled: false, revokeOnly: true };
        });
      if (!target || target.address !== address) throw new SocialRouteError("blast_wallet_missing");
      return target;
    }
    return {
      async read(link: TelegramLink | null) {
        const matched = link && link.address === main && link.accountId === accountId &&
          !!auto.telegramId && link.telegramId === auto.telegramId &&
          createHash("sha256").update(link.grantId).digest("hex") === grantHash;
        const proof = matched && link ? await begin(link, did) : null;
        const target = await candidate();
        const { walletId, enabled } = target;
        const aiWallet = proof && link ? await project(link, did, address, proof.publish) : undefined;
        return {
          aiWallet,
          offlineAuto: {
            ...(auto.config.supervised && { supervised: true as const }),
            walletId, address, signerId, policyId, expiresAtMs, enabled, coinType: auto.config.coinType,
            ...(auto.config.terms ? { terms: auto.config.terms } : {}),
            revokeOnly: !matched || (!!auto.config.terms && !supportsDirectSwap(auto.config.coinType.split("::")[2])) ||
              ("revokeOnly" in target && target.revokeOnly === true),
          },
        };
      },
      async recover() {
        const { walletId } = await candidate();
        return { walletId, address };
      },
    };
  }

  async function read(link: TelegramLink, did?: string): Promise<AiWallet | null> {
    const { publish, subject, target } = await refresh(link, did);
    return target ? project(link, subject, target.address, publish) : null;
  }

  async function create(link: TelegramLink, consent: Consent, did: string): Promise<AiWallet> {
    if (
      !did ||
      consent.approved !== true ||
      consent.grantId !== link.grantId ||
      consent.telegramId !== link.telegramId
    ) {
      throw new SocialRouteError("invalid_request");
    }
    const { publish, target } = await refresh(link, did);
    if (target) return project(link, did, target.address, publish);

    const { addresses } = await provider.linked(did, link.address);
    await owner(link, did);
    const address = await provider.create(externalId(link.accountId), did, link.address);
    if (addresses.includes(address)) {
      throw new SocialRouteError("invalid_request");
    }
    return project(link, did, address, publish);
  }

  return { read, create, recover, ...(options.auto ? { offlineAuto } : {}) };
}

type WalletReader = { read(link: TelegramLink): Promise<AiWallet | null> };

// A recent address can support display and paper previews only. Recheck the
// grant after the chain read, including when the user's balance is unavailable.
export function createBotWalletReader(
  projection: Pick<WalletProjection, "address">,
  balance: Options["balance"],
): WalletReader {
  return {
    async read(link) {
      const address = await projection.address(link);
      if (!address || address === link.address) return null;
      const funds = await balance(address).catch(() => null);
      if ((await projection.address(link)) !== address) return null;
      return {
        address,
        network: "sui:mainnet",
        balanceMist: funds?.total ?? null,
        depositEnabled: false,
        tradingEnabled: false,
      };
    },
  };
}

export async function walletReply(
  wallet: WalletReader | undefined,
  link: TelegramLink,
): Promise<BotReply> {
  const settings = "Open Telegram settings on Blast to view your AI wallet.";
  if (!wallet) {
    return { text: settings };
  }
  try {
    const status = await wallet.read(link);
    if (!status) {
      return {
        text: "Open Telegram settings on Blast to refresh or create your separate AI wallet.",
      };
    }
    const balance =
      status.balanceMist === null
        ? "Balance unavailable"
        : exactText({ n: BigInt(status.balanceMist), scale: SUI_DECIMALS }) + " SUI";
    const deposit = status.depositEnabled
      ? "Send SUI on Sui mainnet only.\n" + status.address
      : "Deposits are off.";
    return {
      text: ["Blast AI wallet · Sui mainnet", balance, deposit, "Trading is off."].join("\n"),
    };
  } catch {
    return { text: "Couldn’t verify your AI wallet. " + settings };
  }
}
