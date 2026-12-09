import { diagnosticMessage } from "#web/lib/errors.ts";
import {
  SOCIAL_SETTINGS_PATH,
  socialSettingsResponseSchema,
  type SocialSettingsResponse,
} from "@blast/core/web/contracts/settings.ts";
import {
  SOCIAL_WALLET_CHALLENGE_PATH,
  SOCIAL_WALLET_LINK_PATH,
  type SocialLinkedWalletKind,
  type SocialWalletChallengePurpose,
  socialWalletChallengeSchema,
  socialWalletLinkedSchema,
  socialWalletUnlinkedSchema,
  type SocialWalletUnlinkRequest,
  type SocialWalletChallenge,
  type SocialWalletLinked,
  type SocialWalletUnlinked,
} from "@blast/core/web/contracts/wallets.ts";

import type { SettingsPatch } from "./settings-model";
import { callSocialApi, exactSocialResponse, type ApiResult, type SocialApiOptions } from "../social-api.ts";

/**
 * Settings and wallet actions use the current viewer's authenticated session.
 */
type Options = SocialApiOptions;

export function fetchSettings(options: Options): Promise<ApiResult<SocialSettingsResponse>> {
  return callSocialApi(options, SOCIAL_SETTINGS_PATH, { method: "GET" }, socialSettingsResponseSchema);
}

/** `keepalive`: the write outlives the page, for a preference saved as the reader leaves. */
export function saveSettings(options: Options, patch: SettingsPatch, keepalive = false): Promise<ApiResult<SocialSettingsResponse>> {
  return callSocialApi(options, SOCIAL_SETTINGS_PATH, { method: "PUT", body: patch, keepalive }, socialSettingsResponseSchema);
}

/** `purpose` "unlink" asks for the message that proves the wallet agrees to leave; the default is a link. */
export function requestWalletChallenge(
  options: Options,
  address: string,
  purpose?: SocialWalletChallengePurpose,
): Promise<ApiResult<SocialWalletChallenge>> {
  const body = purpose ? { address, purpose } : { address };
  // Read exactly as declared: this is what the reader signs.
  return callSocialApi(options, SOCIAL_WALLET_CHALLENGE_PATH, { method: "POST", body }, exactSocialResponse(socialWalletChallengeSchema));
}

export function linkWallet(
  options: Options,
  challenge: SocialWalletChallenge,
  signature: string,
  wallet: SocialLinkedWalletKind,
  walletApp: string,
): Promise<ApiResult<SocialWalletLinked>> {
  return callSocialApi(
    options,
    SOCIAL_WALLET_LINK_PATH,
    {
      method: "POST",
      body: { challenge_id: challenge.challenge_id, address: challenge.address, message: challenge.message, signature, wallet, wallet_app: walletApp },
    },
    socialWalletLinkedSchema,
  );
}

export function unlinkWallet(options: Options, body: SocialWalletUnlinkRequest): Promise<ApiResult<SocialWalletUnlinked>> {
  return callSocialApi(options, SOCIAL_WALLET_LINK_PATH, { method: "DELETE", body }, socialWalletUnlinkedSchema);
}

/** The page's words for a refused or failed save; each says nothing changed and how to recover. */
export function saveFailureMessage(result: Exclude<ApiResult<unknown>, { status: "ok" }>): string {
  if (result.status === "refused") {
    switch (result.code) {
      case "onboarding_required":
        return diagnosticMessage("Finish setting up your account first. Nothing was saved.", result);
      case "unauthorized":
        return diagnosticMessage("Your session ended. Sign in again. Nothing was saved.", result);
      case "rate_limited":
        return diagnosticMessage(result.retryAfterSeconds
          ? `Too many changes. Try again in ${result.retryAfterSeconds} s. Nothing was saved.`
          : "Too many changes. Try again shortly. Nothing was saved.", result);
      default:
        break;
    }
  }
  return diagnosticMessage("Couldn't save that. Nothing was changed. Try again.", result);
}
