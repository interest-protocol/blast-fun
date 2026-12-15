import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { socialRequestIdSchema } from "@blast/core/modules/social/contracts/primitives.ts";

type Environment = Readonly<Record<string, string | undefined>>;

export type TelegramConfig = Readonly<{
  clientId: string;
  botUsername: string;
  ownerAccountId?: string;
  ownerDid?: string;
  providerGrantId?: string;
  ownerBuy?: Readonly<{ launchId: string; coinType: string }>;
}>;

export function telegramConfig(env: Environment): TelegramConfig | null {
  const clientId = env.BLAST_TELEGRAM_CLIENT_ID;
  const botUsername = env.BLAST_TELEGRAM_BOT_USERNAME;
  if (env.BLAST_TELEGRAM_ENABLED !== "true" || !clientId || !botUsername ||
      !/^[1-9]\d{0,14}$/.test(clientId) || !/^[a-z][a-z0-9_]{1,28}bot$/i.test(botUsername)) return null;
  // Keep the bot identity for revocation, but never accept a partial owner.
  const ownerAccountId = socialRequestIdSchema.safeParse(env.BLAST_TELEGRAM_OWNER_ACCOUNT_ID).data;
  const ownerDid = env.BLAST_TELEGRAM_OWNER_DID;
  if (!ownerAccountId || !ownerDid || !/^did:privy:[A-Za-z0-9_-]{1,128}$/.test(ownerDid))
    return { clientId, botUsername };
  // The API needs the scoped entitlement only. The key stays with the bot.
  const providerGrantId = env.BLAST_TELEGRAM_PROVIDER_ACCOUNT_ID === ownerAccountId
    ? socialRequestIdSchema.safeParse(env.BLAST_TELEGRAM_PROVIDER_GRANT_ID).data
    : undefined;
  const config = { clientId, botUsername, ownerAccountId, ownerDid, providerGrantId };
  const coinType = env.BLAST_TELEGRAM_OWNER_COIN_TYPE;
  const launchId = env.BLAST_TELEGRAM_OWNER_LAUNCH_ID;
  const invite = env.BLAST_TELEGRAM_TRIAL_IDS?.trim();
  if (!invite || !/^[1-9][0-9]{0,15}$/.test(invite) || !Number.isSafeInteger(Number(invite)))
    return config;
  if (!coinType || !COIN_TYPE.test(coinType) || !isSuiAddress(launchId)) return config;
  return { ...config, ownerBuy: { launchId, coinType } };
}

/** Bot-only. The API needs the public client ID and username, never the token. */
export function telegramBotToken(env: Environment) {
  const config = telegramConfig(env);
  const token = env.BLAST_TELEGRAM_BOT_TOKEN;
  if (!config || !token || !/^\d+:[\w-]{30,64}$/.test(token) || !token.startsWith(config.clientId + ":")) return null;
  return token;
}
