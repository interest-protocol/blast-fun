import { createHash } from "node:crypto";

import { Env, type AggregatorClientParams } from "@cetusprotocol/aggregator-sdk";
import { fromBase58, normalizeSuiAddress } from "@mysten/sui/utils";
import { ed25519 } from "@noble/curves/ed25519.js";
import { verifyMessage } from "ethers";
import { z } from "zod";

import { routeSegments } from "@blast/core/modules/backend-api/route-path.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { PresaleRouteError } from "@blast/core/modules/presale/route-kit/errors.ts";
import {
  bridgeOutApprovalForQuote,
  bridgeOutApprovalFromWire,
  MAYAN_BRIDGE_OUT_APPROVAL_MS,
  MAYAN_BRIDGE_OUT_PATH,
  MAYAN_BRIDGE_OUT_SETTLE_PATH,
  MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS,
  mayanBridgeOutMessage,
  mayanBridgeOutPrepare,
  mayanBridgeOutQuoteDisplay,
  type MayanBridgeOutTerms,
} from "@blast/core/modules/social/contracts/mayan-bridge-out.ts";
import { SocialRouteError } from "@blast/core/modules/social/route-kit/errors.ts";
import { DEFAULT_TRADE_PROVIDERS } from "@blast/core/modules/social/trades/cetus-route.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { claimWithdrawal, releaseWithdrawal } from "@blast/server/modules/social/bridge-withdraw/claims.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import {
  readSocialJsonWithSchema,
  type SocialRequestContext,
} from "@blast/server/modules/social/route-kit/route.ts";
import { sharedSocialRouteKit, socialMainnetClient } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { createCetusTradeRouter } from "@blast/server/modules/social/trades/aggregator.ts";
import { sponsorAccountKey } from "@blast/server/modules/sponsor/caller.ts";
import { PostgresSponsorExecutions } from "@blast/server/modules/sponsor/executions.ts";
import { KeyedSponsorRefusal } from "@blast/server/modules/sponsor/reservations.ts";
import { presaleSponsorTransactionLookup, sponsorService } from "@blast/server/modules/sponsor/runtime.ts";
import { requireSponsorConfig } from "@blast/server/modules/sponsor/service.ts";

import { quoteMayanBridgeOut } from "./quote.ts";
import { bridgeOutSource } from "./source.ts";
import { prepareMayanBridgeOutKind } from "./transaction.ts";

export function hasBridgeOutRecipientProof(terms: MayanBridgeOutTerms, proof: string, now: number): boolean {
  if (terms.expiresAtMs <= now || terms.expiresAtMs > now + MAYAN_BRIDGE_OUT_APPROVAL_MS) return false;
  try {
    const message = mayanBridgeOutMessage(terms);
    if (terms.ask.chain === "solana") {
      if (!/^0x[0-9a-f]{128}$/i.test(proof)) return false;
      return ed25519.verify(Buffer.from(proof.slice(2), "hex"), new TextEncoder().encode(message), fromBase58(terms.recipient), { zip215: false });
    }
    return verifyMessage(message, proof).toLowerCase() === terms.recipient;
  } catch {
    return false;
  }
}

function mainnet() {
  return socialMainnetClient("social.mayan-bridge-out-fullnode");
}

function sourceRouter() {
  return processSingleton("social.mayan-bridge-out-router", () => createCetusTradeRouter({
    aggregator: { env: Env.Mainnet, client: mainnet() as unknown as AggregatorClientParams["client"] },
    providers: DEFAULT_TRADE_PROVIDERS,
  }));
}

async function prepare(context: SocialRequestContext): Promise<Response> {
  const { request, caller } = context;
  if (!caller) throw new SocialRouteError("unauthorized");
  await context.consumeAccount("social_transfer");

  const { recipientProof, ...terms } = await readSocialJsonWithSchema(request, mayanBridgeOutPrepare);
  const { sender, recipient, ask } = terms;
  if (!hasBridgeOutRecipientProof(terms, recipientProof, Date.now())) throw new SocialRouteError("invalid_request");
  const callerAddress = await blastWalletOf(caller);
  if (callerAddress === null || normalizeSuiAddress(callerAddress) !== sender) {
    throw new SocialRouteError("invalid_request");
  }

  const details = JSON.stringify({ ...ask, recipient });
  const hash = createHash("sha256").update(mayanBridgeOutMessage(terms)).digest("hex");
  const claim = await claimWithdrawal(context, terms.idempotencyKey, hash, Date.now(), { details });
  const sponsor = sponsorService();
  const reservationId = claim.withdrawal_id;
  const signing = (sponsorship: Awaited<ReturnType<typeof sponsor.sponsorBridgeOut>>) => {
    if (sponsorship.expires_at_ms <= Date.now()) throw new SocialRouteError("bridge_unavailable");
    return context.json({ status: "ready", sponsorship });
  };

  try {
    const retained = await sponsor.recoverBridgeOut({ reservationId, accountKey: sponsorAccountKey(caller), sender });
    if (retained) return signing(retained);

    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(35_000)]);
    const source = await bridgeOutSource(ask, sourceRouter, signal);
    if (!source) return context.json({ status: "no_route" });
    const approval = bridgeOutApprovalFromWire(terms.approval);
    const quoted = await quoteMayanBridgeOut(source.bridgeAsk, { sender, recipient, approval }, { signal });
    if (quoted.kind === "unavailable") throw new SocialRouteError("bridge_unavailable");
    if (quoted.kind === "no_route") return context.json({ status: "no_route" });
    if (quoted.kind === "rate_changed") {
      return context.json({
        status: "rate_changed",
        approval: bridgeOutApprovalForQuote(quoted.facts),
        display: mayanBridgeOutQuoteDisplay.parse(quoted.quote),
      });
    }

    const { sponsorAddress: gasOwner } = requireSponsorConfig(runtimeConfig().sponsor);
    const kindBytes = await prepareMayanBridgeOutKind({ ask, ...source, quote: quoted.quote, approval, sender, recipient, gasOwner }, mainnet(), signal);
    signal.throwIfAborted();
    return signing(await sponsor.sponsorBridgeOut({
      caller, intent: "bridge_out", presaleId: null, sender, kindBytes,
      ip: context.client.rateKey, signal, reservationId,
      validBeforeMs: Math.min(terms.expiresAtMs, Number(quoted.quote.deadline64) * 1_000 - 15_000),
    }));
  } catch (error) {
    return refuseBridgePreparation(error);
  } finally {
    await releaseWithdrawal(context, claim, Date.now());
  }
}

function refuseBridgePreparation(error: unknown): never {
  if (error instanceof PresaleRouteError) {
    if (error.code === "budget_exceeded" || error.code === "rate_limited") {
      throw new SocialRouteError("rate_limited", { retryAfterSeconds: error.retryAfterSeconds ?? undefined });
    }
    throw new SocialRouteError("bridge_unavailable");
  }
  if (!(error instanceof KeyedSponsorRefusal)) throw error;
  if (error.reason === "open_reservations" || error.reason === "claim_busy") {
    throw new SocialRouteError("bridge_withdraw_conflict");
  }
  const now = new Date();
  const reset = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  throw new SocialRouteError("rate_limited", {
    retryAfterSeconds: error.reason === "presale_sponsor_ip" ? 60 : Math.ceil((reset - now.getTime()) / 1_000),
  });
}

async function recent(context: SocialRequestContext): Promise<Response> {
  const rows = await context.transaction(async (social) => {
    const result = await social.read<{ details: Record<string, unknown>; digest: string; state: string; submitted_at: Date }>(
      `SELECT c.bridge_details AS details, r.digest, r.state, r.submitted_at
       FROM social_bridge_withdraw_claims c JOIN presale_sponsor_reservations r ON r.id = c.withdrawal_id
       WHERE c.account_id = $1::uuid AND c.flow = 'mayan' AND r.intent = 'bridge_out'
         AND r.state IN ('submitted','unconfirmed','executed','failed_execution')
       ORDER BY r.submitted_at DESC LIMIT 5`,
      [context.account!.account_id],
    );
    return result.rows.map(({ details, digest, state, submitted_at }) => ({ ...details, digest, state, at: submitted_at.toISOString() }));
  }, { label: "social.mayan_bridge_out_recent" });
  return context.json(rows);
}

async function settle(context: SocialRequestContext): Promise<Response> {
  if (!context.caller) throw new SocialRouteError("unauthorized");
  const id = routeSegments(MAYAN_BRIDGE_OUT_SETTLE_PATH, new URL(context.request.url).pathname)?.reservation_id;
  if (!z.uuidv4().safeParse(id).success || id === undefined) throw new SocialRouteError("invalid_request");
  const account = sponsorAccountKey(context.caller);
  const store = new PostgresSponsorExecutions(databaseFor("write"));
  const row = await store.find(id, account);
  if (!row || row.intent !== "bridge_out") throw new SocialRouteError("not_found");

  const now = new Date();
  if (row.state === "reserved" && row.expiresAt <= now && await store.expire(id, account, now)) {
    return context.json({ digest: row.digest, state: "expired", canAcknowledge: false });
  }
  if (row.state === "submitted" || row.state === "unconfirmed") {
    const signal = AbortSignal.any([context.request.signal, AbortSignal.timeout(4_000)]);
    const effects = await presaleSponsorTransactionLookup().effects(row.digest, { signal }).catch(() => null);
    if (effects?.digest === row.digest) {
      await store.settle(id, { status: effects.status, gasUsed: effects.gasUsed }, now);
      return context.json({ digest: row.digest, state: effects.status === "success" ? "executed" : "failed_execution", canAcknowledge: false });
    }
  }
  const canAcknowledge = (row.state === "submitted" || row.state === "unconfirmed") &&
    now.getTime() >= row.expiresAt.getTime() + MAYAN_BRIDGE_OUT_SETTLEMENT_GRACE_MS;
  return context.json({ digest: row.digest, state: row.state, canAcknowledge });
}

export function mayanBridgeOutRoutes() {
  return processSingleton("social.mayan-bridge-out-routes", () => {
    const kit = sharedSocialRouteKit();
    return {
      prepare: kit.route({ name: `POST ${MAYAN_BRIDGE_OUT_PATH}`, auth: "account", account: "required", bucket: "social_mayan_bridge_out_ip", cache: "private" }, prepare),
      settle: kit.route({ name: `POST ${MAYAN_BRIDGE_OUT_SETTLE_PATH}`, auth: "account", account: "required", bucket: "social_transfer", cache: "private" }, settle),
      recent: kit.route({ name: `GET ${MAYAN_BRIDGE_OUT_PATH}`, auth: "account", account: "required", bucket: "social_read", cache: "private" }, recent),
    };
  });
}
