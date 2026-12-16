import { randomUUID } from "node:crypto";

import { holders, linkProvenWallet, listedWalletKind, lockActiveWalletAccount } from "./store.ts";
import { listsLinkedWallet, unlinkLinkedWallet } from "./unlink.ts";
import { recordMetric, timed } from "@blast/core/lib/metrics.ts";
import type { WalletRateSubject } from "@blast/core/lib/web-security/rate-limits.ts";
import {
  canonicalSuiAddress,
  WalletChallengeError,
  type IssueWalletChallengeRequest,
  type IssuedWalletChallenge,
  type VerifyWalletChallengeRequest,
  type WalletControlProof,
} from "@blast/server/modules/mission-control/wallet-challenges/index.ts";
import {
  SOCIAL_WALLET_CHALLENGE_ROUTE,
  SOCIAL_WALLET_LINK_ROUTE,
  SOCIAL_WALLET_SWITCH_ROUTE,
  SOCIAL_WALLET_UNLINK_ROUTE,
  socialWalletChallengeRequestSchema,
  socialWalletLinkRequestSchema,
  socialWalletSwitchRequestSchema,
  socialWalletUnlinkRequestSchema,
  type SocialWalletChallenge,
  type SocialWalletLinked,
  type SocialWalletSwitched,
} from "@blast/core/modules/social/contracts/wallets.ts";
import { SOCIAL_WALLET_SESSION_TTL_MS } from "@blast/core/modules/social/contracts/wallet-sign-in.ts";
import {
  createWalletSession,
  createWalletSessionToken,
  readWalletSessionToken,
  walletSessionCookies,
} from "@blast/core/modules/social/wallet-sign-in/sessions.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { readSocialJsonWithSchema, withClearedWalletCookies, type SocialRouteKit } from "@blast/server/modules/social/route-kit/route.ts";

/** Mission Control's wallet-challenge service (`WalletChallengeService`), as the link routes use it. */
export interface SocialWalletChallenges {
  issue(request: IssueWalletChallengeRequest, subject: WalletRateSubject): Promise<IssuedWalletChallenge>;
  verify(request: VerifyWalletChallengeRequest, subject: WalletRateSubject): Promise<WalletControlProof>;
}

export type SocialWalletRoutesDependencies = Readonly<{
  kit: SocialRouteKit;
  /** Resolved per request, so a missing setting fails that request only (`service_unavailable`). */
  challenges: () => SocialWalletChallenges;
  /** The site origin: a challenge binds it, and only this site's challenges link. */
  origin: string;
}>;

function addressOf(address: string): string {
  try {
    return canonicalSuiAddress(address);
  } catch {
    throw new SocialRouteError("invalid_request");
  }
}

/** A challenge-service refusal as a published social code. */
function fromChallengeError(error: unknown): never {
  if (error instanceof WalletChallengeError) {
    switch (error.code) {
      case "WALLET_PROOF_INVALID":
        throw new SocialRouteError("invalid_signature");
      case "WALLET_CHALLENGE_RATE_LIMITED":
        throw new SocialRouteError("rate_limited", { retryAfterSeconds: error.retryAfterSeconds });
      case "WALLET_CHALLENGE_REQUEST_INVALID":
        throw new SocialRouteError("invalid_request");
      case "WALLET_PROOF_UNAVAILABLE":
        throw new SocialRouteError("service_unavailable", { retryAfterSeconds: error.retryAfterSeconds });
    }
  }
  throw error;
}

/**
 * `POST /api/social/me/wallets/challenge`, `POST /api/social/me/wallets` and
 * `DELETE /api/social/me/wallets` (T-017; contract in `contracts/wallets.ts`).
 * All: account required, bucket `social_wallet_link`, `private, no-store`.
 * The challenge service also applies Mission Control's per-IP-and-address
 * `wallet` limit. Every read and the write run on the primary in the kit's
 * transactions.
 *
 * Linking order: closed body, ownership (`wallet_taken` before the
 * signature is checked), the signature (which consumes the challenge, so a
 * signature never links twice), then one transaction that inserts the proven
 * wallet and re-checks every source, so a concurrent link of the same
 * address by another account is `wallet_taken` and writes nothing.
 *
 * Unlinking order: closed body, the account, the removed wallet's signature
 * over an `unlink_wallet` challenge (consumed, so it never unlinks twice),
 * then the unlink transaction, which re-checks that the account still lists
 * the wallet.
 */
export function createSocialWalletRoutes(dependencies: SocialWalletRoutesDependencies) {
  const { kit, challenges, origin } = dependencies;
  const siteOrigin = new URL(origin).origin;
  const spec = (name: string) =>
    ({ name, auth: "account", account: "required", bucket: "social_wallet_link", cache: "private" }) as const;
  const contextFor = (accountId: string) => ({ kind: "account" as const, id: `social:${accountId}` });

  return Object.freeze({
    challenge: Object.freeze({
      POST: kit.route(spec(SOCIAL_WALLET_CHALLENGE_ROUTE), async (context) => {
        const body = await readSocialJsonWithSchema(context.request, socialWalletChallengeRequestSchema);
        const address = addressOf(body.address);
        const accountId = context.account!.account_id;
        const unlink = body.purpose === "unlink";
        const metric = unlink ? "social.wallet_unlink" : "social.wallet_link";
        if (unlink) {
          // Only a wallet this account lists as linked can sign its own removal.
          const listed = await context.transaction((social) => listsLinkedWallet(social, accountId, address), {
            label: "social.wallet_listed",
          });
          if (!listed) {
            recordMetric(metric, { step: "challenge", outcome: "not_linked" });
            throw new SocialRouteError("wallet_unlink_changed");
          }
        } else {
          const owners = await context.transaction((social) => holders(social, address, accountId), {
            label: "social.wallet_holders",
          });
          if (owners.taken) {
            recordMetric(metric, { step: "challenge", outcome: "taken" });
            throw new SocialRouteError("wallet_taken");
          }
        }
        let issued: IssuedWalletChallenge;
        try {
          issued = await challenges().issue(
            { action: unlink ? "unlink_wallet" : "link_wallet", address, origin, context: contextFor(accountId) },
            { ip: context.client.rateKey, address },
          );
        } catch (error) {
          fromChallengeError(error);
        }
        recordMetric(metric, { step: "challenge", outcome: "issued" });
        const answer: SocialWalletChallenge = {
          challenge_id: issued.challengeId,
          address: issued.address,
          message: issued.message,
          expires_at_ms: Date.parse(issued.expiresAt),
        };
        return context.json(answer, 201);
      }),
    }),
    unlink: Object.freeze({
      DELETE: kit.route(spec(SOCIAL_WALLET_UNLINK_ROUTE), async (context) => {
        const body = await readSocialJsonWithSchema(context.request, socialWalletUnlinkRequestSchema);
        if (body.account_id !== context.account!.account_id) {
          throw new SocialRouteError("wallet_unlink_changed");
        }
        const address = addressOf(body.address);
        const accountId = context.account!.account_id;
        // The wallet being removed signs, as it did to link; the proof is consumed, so it never unlinks twice.
        try {
          await challenges().verify(
            {
              action: "unlink_wallet",
              address,
              origin,
              context: contextFor(accountId),
              challengeId: body.challenge_id,
              message: body.message,
              signature: body.signature,
            },
            { ip: context.client.rateKey, address },
          );
        } catch (error) {
          fromChallengeError(error);
        }
        const result = await context.transaction(
          (_social, transaction) =>
            unlinkLinkedWallet(transaction, accountId, context.caller!, address, body.confirm_account_deletion),
          { label: "social.wallet_unlink" },
        );
        const answer = context.json(result);
        // This wallet session just ended: clear its cookie and hint here, so the page the trader reloads into
        // never treats the dead session as live.
        return result.signed_out && context.caller?.kind === "wallet" ? withClearedWalletCookies(answer) : answer;
      }),
    }),
    session: Object.freeze({
      POST: kit.route(
        { name: SOCIAL_WALLET_SWITCH_ROUTE, auth: "account", account: "required", bucket: "social_account_update", cache: "private" },
        async (context) => {
          // The answer sets a cookie: only this site's own pages may ask for it.
          const site = context.request.headers.get("sec-fetch-site");
          if (context.request.headers.get("origin") !== siteOrigin || (site !== null && site !== "same-origin")) {
            throw new SocialRouteError("origin_invalid");
          }
          // A wallet session cannot open another wallet: unlinking it must end every session it led to.
          if (context.caller!.kind !== "privy") {
            recordMetric("social.wallet_sign_in", { step: "switch", outcome: "wallet_caller" });
            throw new SocialRouteError("invalid_request");
          }
          const body = await readSocialJsonWithSchema(context.request, socialWalletSwitchRequestSchema);
          const address = addressOf(body.address);
          const accountId = context.account!.account_id;
          const token = createWalletSessionToken();
          // Under the account's wallet lock, as link and unlink take it: a concurrent unlink cannot leave a live session behind.
          const session = await context.transaction(async (social) => {
            await lockActiveWalletAccount(social, accountId, context.caller!);
            const kind = await listedWalletKind(social, address, accountId);
            const owners = await holders(social, address, accountId);
            // An embedded wallet has no browser wallet to sign its trades; an address another account also holds resolves to neither.
            if (kind === null || kind === "embedded" || owners.taken) {
              recordMetric("social.wallet_sign_in", { step: "switch", outcome: "not_linked" });
              throw new SocialRouteError("wallet_unlink_changed");
            }
            return createWalletSession(social, { token, previousToken: readWalletSessionToken(context.request), address, challengeId: randomUUID(), now: new Date() });
          }, { label: "social.wallet_switch" });
          recordMetric("social.wallet_sign_in", { step: "switch", outcome: "created" });
          const answer: SocialWalletSwitched = { expires_at_ms: session.expiresAt.getTime() };
          const response = context.json(answer, 201);
          const headers = new Headers(response.headers);
          for (const cookie of walletSessionCookies(token, Math.floor(SOCIAL_WALLET_SESSION_TTL_MS / 1_000))) headers.append("Set-Cookie", cookie);
          return new Response(response.body, { status: response.status, headers });
        },
      ),
    }),
    link: Object.freeze({
      POST: kit.route(spec(SOCIAL_WALLET_LINK_ROUTE), async (context) => {
        const body = await readSocialJsonWithSchema(context.request, socialWalletLinkRequestSchema);
        const { challenge_id: challengeId, message, signature, wallet: kind = "external", wallet_app: walletApp } = body;
        const address = addressOf(body.address);
        const accountId = context.account!.account_id;

        return timed("social.wallet_link", async () => {
          const before = await context.transaction((social) => holders(social, address, accountId), {
            label: "social.wallet_holders",
          });
          if (before.taken) throw new SocialRouteError("wallet_taken");
          try {
            await challenges().verify(
              { action: "link_wallet", address, origin, context: contextFor(accountId), challengeId, message, signature },
              { ip: context.client.rateKey, address },
            );
          } catch (error) {
            fromChallengeError(error);
          }
          const linked = await context.transaction(
            async (social) => {
              return linkProvenWallet(social, address, accountId, kind, walletApp, context.caller!);
            },
            { label: "social.wallet_link" },
          );
          const answer: SocialWalletLinked = { wallet: linked.wallet };
          return context.json(answer, linked.created ? 201 : 200);
        }, { step: "link" });
      }),
    }),
  });
}
