import { recoverPrepayments } from "./prepayment.ts";
import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { deploymentFingerprint, evaluateProtocolAccess, launchpadDeployment, observeDeploymentRuntime } from "@interest-protocol/blast-sdk/deployments";
import { getLaunch, LAUNCHPAD_PAUSE_BITS } from "@interest-protocol/blast-sdk/launchpad";
import { ObjectError, TransactionError } from "@mysten/sui/client";

import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";

import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { nameSuiError, withNamedSuiErrors } from "@blast/core/lib/sui/errors.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { databaseFor } from "@blast/core/modules/read-routing/databases.ts";
import { findBlockedTerm } from "@blast/core/modules/social/config/reader.ts";
import { createQuotes } from "@blast/core/modules/social/contracts/create.ts";
import { LAUNCH_FEE_CAPABILITY, launchPostQuantumDeliverySchema, type LaunchPageContext } from "@blast/core/modules/social/contracts/launch.ts";
import type { LaunchRules, LaunchVenue } from "@blast/core/modules/social/launch/model.ts";
import { runtimeConfig } from "@blast/server/config/runtime-config.ts";
import { settledAll } from "@blast/server/lib/settled-all.ts";
import { reserveLaunchMediaCleanup } from "./media.ts";
import { configuredLaunchReadChain } from "@blast/server/modules/launchpad-coin/chain.ts";
import { createCreatorCapsChain } from "@blast/server/modules/social/creator-claims/chain.ts";
import { creatorXLookup } from "@blast/server/modules/social/launch/creator-x.ts";
import { LaunchStepError } from "@blast/server/modules/social/launch/errors.ts";
import { publicationCoinOf } from "@blast/server/modules/social/launch/publication.ts";
import { launchAssetStore } from "@blast/server/modules/launch-assets/store.ts";
import { expireUnsubmittedCreation } from "@blast/server/modules/sponsor/reservations.ts";
import { sponsorService } from "@blast/server/modules/sponsor/runtime.ts";
import { createBluefinOptions, createCetusTiers, createNode } from "@blast/server/modules/social/create/runtime.ts";
import { creatorCommitmentOf, readCreatorCommitment } from "@blast/server/modules/social/creator-claims/commitment.ts";
import { planFence, readLandedPlan, readPublishedLaunch, resolveSupersededPlan, walletPlanFailed, type ReadPublishedLaunch } from "@blast/server/modules/social/launch/reconcile.ts";
import { deploymentIdentity, sweepSupersededPlans } from "./superseded.ts";
import { launchMemeTemplate } from "@blast/server/modules/social/launch/meme-template.ts";
import { createSocialLaunchRoutes, type SocialLaunchRoutes } from "@blast/server/modules/social/launch/route.ts";
import { launchDeployment, launchRulesForClient, readLaunchRules } from "@blast/server/modules/social/launch/rules.ts";
import type { LaunchStepPlan } from "@blast/server/modules/social/launch/store.ts";
import { launchFeeMistAt, postQuantumTermsAt, readSalePrice, type SaleProduct } from "@blast/server/modules/social/sale-prices/prices.ts";
import { createPostQuantumPublisher, readWorkerHandoff, readWorkerPublication } from "./post-quantum.ts";
import { waitForStep } from "@blast/server/modules/social/route-kit/after-step.ts";
import { sharedSocialRouteKit, socialAccounts } from "@blast/server/modules/social/route-kit/shared-runtime.ts";
import { blastWalletOf } from "@blast/server/modules/social/coins/runtime.ts";
import { socialTradeChain, socialTradeQuoteKey, socialTradeRouter } from "@blast/server/modules/social/trades/runtime.ts";

const RULES_TTL_MS = 60_000;

/**
 * The deployed launchpad's rules for the process, read at most once a
 * minute; a failed read keeps the last good one, else fails.
 */
export function launchRules(): Promise<LaunchRules> {
  const cache = processSingleton("social.launch-rules", () => ({ at: 0, rules: null as LaunchRules | null, pending: null as Promise<LaunchRules> | null }));
  if (cache.rules && Date.now() - cache.at < RULES_TTL_MS) return Promise.resolve(cache.rules);
  if (cache.pending) return cache.pending;
  const client = createNode();
  const deployment = launchDeployment();
  if (!client || !deployment) return Promise.reject(new LaunchStepError("launch_launchpad_unreachable"));
  cache.pending = readLaunchRules({ client, deployment, cetusTiers: () => createCetusTiers(createQuotes()), bluefinOptions: createBluefinOptions })
    .then((rules) => {
      cache.rules = rules;
      cache.at = Date.now();
      return rules;
    })
    .catch((error: unknown) => {
      if (cache.rules) return cache.rules;
      throw error;
    })
    .finally(() => {
      cache.pending = null;
    });
  return cache.pending;
}

async function canPublish(deployment: NonNullable<ReturnType<typeof launchDeployment>>, venue: LaunchVenue) {
  const client = createNode();
  if (!client) return false;
  const runtime = await observeDeploymentRuntime(client, deployment).catch(() => null);
  if (!runtime) return false;
  const access = evaluateProtocolAccess({ manifest: deployment, mode: "production", runtime });
  return access.signing === "enabled" && access.venues[venue].available && (access.paused.launchpad & LAUNCHPAD_PAUSE_BITS.Create) === 0;
}

const postQuantumPublisher = () => processSingleton("social.launch.post-quantum", () => {
  const config = runtimeConfig().launchPostQuantum;
  const client = config && createNode();
  return { worker: client && config ? createPostQuantumPublisher(client, config.signer, config.terms, runtimeConfig().social.launchFeeTreasury) : null };
}).worker;

/** The admin website's price, read when it is agreed: a page naming an older one is told the current price once, not twice. */
const launchPrice = (product: SaleProduct) =>
  readSalePrice(autocommitReader(databaseFor("write"), "launchpad-sale-prices", { label: "social.launch_price" }), product);

const launchFee = () => {
  const treasury = runtimeConfig().social.launchFeeTreasury;
  return treasury ? { treasury, currentMist: async () => launchFeeMistAt(await launchPrice("coin_launch")) } : null;
};

/** What `/launch` renders with before a draft loads: the rules, or why launching is off. */
export async function launchPageContext(params: URLSearchParams): Promise<LaunchPageContext> {
  if (!launchDeployment() || !createNode()) return { rules: null, publish: { available: false, reasons: ["launchpad_not_deployed"] } };
  try {
    const rules = launchRulesForClient(await launchRules(), params);
    if (rules.quotes.length === 0) return { rules, publish: { available: false, reasons: ["quote_not_admitted"] } };
    const config = runtimeConfig();
    const publisher = postQuantumPublisher();
    const [fee, terms] = await settledAll([
      params.get(LAUNCH_FEE_CAPABILITY) === "1" ? launchFee()?.currentMist() ?? 0n : null,
      publisher && launchPrice("post_quantum").then((price) => postQuantumTermsAt(publisher.terms, price)),
    ]);
    return {
      rules: fee ? { ...rules, creation_fee: String(BigInt(rules.creation_fee) + fee) } : rules,
      ...(fee === null ? {} : { launch_fee: fee.toString() }),
      creator_x_available: Boolean(config.launchCreatorXSocialDataKey && config.creatorClaimSigner),
      ...(terms ? { post_quantum: terms } : {}),
      publish: { available: true, reasons: [] },
    };
  } catch {
    return { rules: null, publish: { available: false, reasons: ["launch_config"] } };
  }
}

export const confirmedLaunchPublication: ReadPublishedLaunch = (saved, signal) => {
  const client = createNode();
  if (!client) throw new LaunchStepError("launch_node_unconfigured");
  return withNamedSuiErrors(readPublishedLaunch(client, { digest: saved.digest, launchpadOriginalPackageId: saved.plan.launchpad_original_package_id }, signal));
};

async function missingPublicationStatus(client: NonNullable<ReturnType<typeof createNode>>, saved: LaunchStepPlan, creator: string, accountKey: string | null, revokeUnsubmitted: boolean): Promise<"failed" | "pending"> {
  const sponsorship = saved.plan.steps[0].sponsorship;
  if (sponsorship && accountKey) {
    const expired = await withTransaction(primaryPool(), (transaction) => expireUnsubmittedCreation(transaction.forModule("presale-sponsor"), { reservationId: sponsorship.reservation_id, privyDid: accountKey, sender: creator }, revokeUnsubmitted ? null : new Date()), { label: "social.launch_expire" });
    if (expired) return "failed";
  }
  if (!sponsorship && await withNamedSuiErrors(walletPlanFailed(client, { digest: saved.digest, fence: planFence(saved.plan.steps[0].transaction) }))) return "failed";
  return "pending";
}

/**
 * The production Launch routes over the shared social kit: drafts on the
 * primary, logos and covers in the launch-asset Blob store, the released
 * mainnet deployment, and the presale's sponsor service for Blast wallets.
 */
export function socialLaunchRoutes(): SocialLaunchRoutes {
  return processSingleton("social.launch-routes", () => {
    const accounts = socialAccounts();
    const config = runtimeConfig();
    const database = () => autocommitReader(primaryPool(), "social", { label: "social.launch" });
    return createSocialLaunchRoutes({
      kit: sharedSocialRouteKit(),
      rules: launchRules,
      postQuantumPublisher: postQuantumPublisher(),
      postQuantumTerms: async (terms) => postQuantumTermsAt(terms, await launchPrice("post_quantum")),
      launchFee: launchFee(),
      requirePrepayment: config.launchPostQuantum?.requirePrepayment,
      deployment: launchDeployment,
      canPublish,
      logoStore: () => launchAssetStore(runtimeConfig().launchAssetBlobToken),
      coverStore: () => launchAssetStore(runtimeConfig().launchAssetBlobToken),
      reserveMediaCleanup: reserveLaunchMediaCleanup,
      template: launchMemeTemplate,
      wallets: async (accountId) => (await accounts.wallets(accountId)).map((wallet) => wallet.address),
      async commitment(context, accountId) {
        return (await readCreatorCommitment(database(), accountId))
          ?? context.transaction((social) => creatorCommitmentOf(social, accountId), { label: "social.creator_commitment" });
      },
      readPublishedLaunch: confirmedLaunchPublication,
      readLandedPlan(row, signal) {
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        return withNamedSuiErrors(readLandedPlan(client, row, signal));
      },
      resolveCreatorX: creatorXLookup(config.launchCreatorXSocialDataKey, config.launchCreatorXLookupConcurrency),
      async canAssignCreatorX(signal) {
        const signer = config.creatorClaimSigner;
        if (!config.launchCreatorXSocialDataKey || !signer) return false;
        const chain = await configuredLaunchReadChain();
        if (!chain) return false;
        const keys = await createCreatorCapsChain(chain).signerPublicKeys({ signal }).catch((): readonly string[] => []);
        return keys.includes(Buffer.from(signer.publicKey).toString("hex"));
      },
      async launchMemeType(launchId) {
        const client = createNode();
        const deployment = launchDeployment();
        if (!client || !deployment) throw new LaunchStepError("launch_launchpad_unreachable");
        try {
          return (await getLaunch(client, launchId, launchpadDeployment(deployment).originalPackageId)).memeType;
        } catch (error) {
          if (error instanceof ObjectError && error.reason === "notFound") return null;
          throw error;
        }
      },
      /** The ticket's and sealed cap's live references for `create_launch` (`verifiedCoin`); null for one gone or not address-owned. */
      async ownedObjectRefs(objectIds, signal) {
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        const { objects } = await withNamedSuiErrors(client.core.getObjects({ objectIds: [...objectIds], signal }));
        return objects.map((object) => object instanceof Error || object.owner.$kind !== "AddressOwner" ? null
          : { object_id: object.objectId, version: object.version, digest: object.digest, owner: object.owner.AddressOwner });
      },
      /**
       * What the creating wallet holds of one coin, or null when the node
       * cannot say. Null never blocks a launch: the step's own build still
       * refuses a wallet that is short.
       */
      async ownedBalance(owner, coinType, signal) {
        const client = createNode();
        if (!client) return null;
        try {
          const answer = await client.core.getBalance({ owner, coinType, signal });
          const text = answer?.balance?.balance;
          return /^(0|[1-9][0-9]*)$/.test(text ?? "") ? BigInt(text!) : null;
        } catch {
          return null;
        }
      },
      async stepShown(digest, signal) {
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        await waitForStep(client, digest, signal);
      },
      async preparePublication(transaction) {
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        const bytes = await withNamedSuiErrors(transaction.build({ client }));
        return { transaction: await Transaction.from(bytes).toJSON(), digest: TransactionDataBuilder.getDigestFromBytes(bytes) };
      },
      async publicationStatus(saved, creator, accountKey, revokeUnsubmitted = false) {
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        try {
          const result = await client.core.getTransaction({ digest: saved.digest });
          return result.$kind === "FailedTransaction" ? "failed" : "confirmed";
        } catch (error) {
          if (!(error instanceof TransactionError && error.reason === "notFound")) throw nameSuiError(error);
          return missingPublicationStatus(client, saved, creator, accountKey, revokeUnsubmitted);
        }
      },
      async publicationCoin(publication) {
        const saved = publication.steps.publish_coin;
        if (!saved) throw new LaunchStepError("launch_publication_missing");
        const deployment = launchDeployment();
        const worker = publication.postQuantum;
        if (worker?.delivery) {
          if (!deployment || (deploymentFingerprint(deployment) !== saved.plan.deployment_fingerprint &&
              !(worker.prepayment?.state === "paid" &&
                saved.plan.launchpad_original_package_id === deployment.packages.launchpad.originalPackageId &&
                saved.plan.core_original_package_id === deployment.packages.core.originalPackageId))) {
            throw new LaunchStepError("launch_ticket_not_delivered");
          }
          return launchPostQuantumDeliverySchema.parse(worker.delivery).coin;
        }
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        const result = await withNamedSuiErrors(client.core.getTransaction({ digest: saved.digest, include: { effects: true, objectTypes: true } }));
        if (!worker) return publicationCoinOf({ result, saved, deployment, creator: publication.creator });
        if (!deployment || !worker.handoff || result.$kind !== "Transaction") throw new LaunchStepError("launch_ticket_not_delivered");
        const delivered = await withNamedSuiErrors(client.core.getTransaction({
          digest: worker.handoff.digest, include: { effects: true, objectTypes: true },
        }));
        if (delivered.$kind !== "Transaction") throw new LaunchStepError("launch_ticket_not_delivered");
        const coin = readWorkerPublication({ deployment, fingerprint: saved.plan.deployment_fingerprint, terms: worker, published: result.Transaction });
        return readWorkerHandoff(coin, worker.handoff, delivered.Transaction, publication.creator).coin;
      },
      findBlockedTerm,
      async sponsorCreation({ transaction, validBeforeMs, ...request }) {
        const client = createNode();
        if (!client) throw new LaunchStepError("launch_node_unconfigured");
        const kindBytes = await withNamedSuiErrors(transaction.build({ client, onlyTransactionKind: true }));
        const sponsored = await sponsorService().sponsor({ ...request, kindBytes, intent: "create", presaleId: null, ...(validBeforeMs === undefined ? {} : { validBeforeMs }) });
        return { reservation_id: sponsored.reservation_id, transaction_bytes: sponsored.transaction_bytes };
      },
      database,
      // Pay-any-coin for `create_launch`: the trade routes' router, mainnet node and quote key.
      routedPayment: { router: () => socialTradeRouter(), chain: socialTradeChain, quoteKey: () => socialTradeQuoteKey(), blastWallet: blastWalletOf },
    });
  });
}

export async function recoverLaunchPayments() {
  const publisher = postQuantumPublisher();
  const deployment = launchDeployment();
  if (!publisher || !deployment) return;
  await recoverPrepayments({
    transaction: (run, options) => withTransaction(primaryPool(), (tx) => run(tx.forModule("social"), tx), options),
  }, publisher, deployment, canPublish);
}

/**
 * The superseded-digest sweep (`superseded.ts`): whenever a deployment and a
 * node exist, settles due rows of `social_launch_superseded_plans`, attaching
 * one that landed to its draft when the draft can take it.
 */
export async function recoverSupersededPlans() {
  const client = createNode();
  const deployment = launchDeployment();
  if (!client || !deployment) return;
  await sweepSupersededPlans({
    transaction: (run, options) => withTransaction(primaryPool(), (tx) => run(tx.forModule("social"), tx), options),
  }, (row, signal) => withNamedSuiErrors(resolveSupersededPlan(client, row, signal)), deploymentIdentity(deployment));
}
