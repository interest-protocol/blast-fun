import { diagnosticMessage } from "#web/lib/errors.ts";
import {
  SOCIAL_SETTINGS_PATH,
  socialSettingsResponseSchema,
  type SocialSettingsResponse,
} from "@blast/core/web/contracts/settings.ts";
import {
  SOCIAL_WALLET_CHALLENGE_PATH,
  SOCIAL_WALLET_LINK_PATH,
  SOCIAL_WALLET_SWITCH_PATH,
  type SocialLinkedWalletKind,
  type SocialWalletChallengePurpose,
  type SocialWalletUnlinkSigner,
  socialWalletAppSchema,
  socialWalletChallengeSchema,
  socialWalletLinkedSchema,
  socialWalletSwitchedSchema,
  socialWalletUnlinkedSchema,
  type SocialWalletUnlinkRequest,
  type SocialWalletChallenge,
  type SocialWalletLinked,
  type SocialWalletSwitched,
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

export function saveSettings(options: Options, patch: SettingsPatch): Promise<ApiResult<SocialSettingsResponse>> {
  return callSocialApi(options, SOCIAL_SETTINGS_PATH, { method: "PUT", body: patch }, socialSettingsResponseSchema);
}

/**
 * `purpose` "unlink" asks for the message that unlinks `address`; the default is a link. With `signer` "session" the
 * session's signing wallet signs it (the answer's `address`); without it the wallet being unlinked signs.
 */
export function requestWalletChallenge(
  options: Options,
  address: string,
  purpose?: SocialWalletChallengePurpose,
  signer?: SocialWalletUnlinkSigner,
): Promise<ApiResult<SocialWalletChallenge>> {
  const body = { address, ...(purpose ? { purpose } : {}), ...(signer ? { signer } : {}) };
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
  const app = socialWalletAppSchema.safeParse(walletApp);
  return callSocialApi(
    options,
    SOCIAL_WALLET_LINK_PATH,
    {
      method: "POST",
      body: {
        challenge_id: challenge.challenge_id,
        address: challenge.address,
        message: challenge.message,
        signature,
        wallet,
        ...(app.success ? { wallet_app: app.data } : {}),
      },
    },
    socialWalletLinkedSchema,
  );
}

/** Opens a wallet linked to the Privy caller's account as this browser's wallet session (sets its cookies); no signature. */
export function openLinkedWallet(options: Options, address: string): Promise<ApiResult<SocialWalletSwitched>> {
  return callSocialApi(options, SOCIAL_WALLET_SWITCH_PATH, { method: "POST", body: { address } }, socialWalletSwitchedSchema);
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
