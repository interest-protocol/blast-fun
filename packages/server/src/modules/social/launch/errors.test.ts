import assert from "node:assert/strict";
import test from "node:test";

import { defineBlastDeployment, deploymentFingerprint, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";

import { errorLabel } from "@blast/core/lib/metrics.ts";
import { CREATE_SUI_QUOTE_TYPE } from "@blast/core/modules/social/contracts/create.ts";
import { blankLaunchDraft, type LaunchRules } from "@blast/core/modules/social/launch/model.ts";
import { launchStepTransaction, type LaunchStepInput } from "@blast/server/modules/social/launch/chain.ts";
import { LAUNCH_STEP_FAILURES, LaunchStepError } from "@blast/server/modules/social/launch/errors.ts";
import { publicationCoinOf, type PublishedTransaction } from "@blast/server/modules/social/launch/publication.ts";
import type { LaunchStepPlan } from "@blast/server/modules/social/launch/store.ts";
import { migrationManifest } from "../../../../../core/test/fixtures/modules/launch-migration/fixtures.ts";

const DEPLOYMENT = defineBlastDeployment(migrationManifest());
const DIGEST = "4vJ9JU1bJJE96FWSJKvHsmmFADCg4gpZQff4P3bkLKi";
const id = (tag: string) => `0x${tag.padStart(64, "0")}`;
const CREATOR = id("c1");

const RULES: LaunchRules = {
  meme_decimals: [6, 9], quote_fee_bps: 100, meme_fee_bps: 50,
  protocol_meme_bps: 250, protocol_quote_bps: 150, creation_fee: "0",
  protocol_fee_share_bps: 6_500, pool_fee_meme_bps: 5_000, pool_fee_quote_bps: 1_500,
  quotes: [CREATE_SUI_QUOTE_TYPE],
  cetus_tiers: { [CREATE_SUI_QUOTE_TYPE]: [[200, 10_000]] },
  bluefin_options: { status: "ready", min_tick: -443_636, max_tick: 443_636 },
};

const DRAFT = { ...blankLaunchDraft(CREATE_SUI_QUOTE_TYPE), virtual_quote: 1_694, graduation_target: 4_800, name: "Pip", symbol: "PIP", description: "The smallest seed on Sui.", first_buy: 100 };

const step = (change: Partial<LaunchStepInput>): LaunchStepInput => ({
  step: "create_launch", deployment: DEPLOYMENT, draft: DRAFT, rules: RULES,
  logoUrl: "https://blob.example/logo.png", creator: CREATOR, creatorRecipient: null,
  template: { bytecode: async () => "" }, coin: null, sponsored: true, ...change,
});

/** The stored first step, built against the deployment the process runs on. */
const savedPlan = (change: Partial<LaunchStepPlan["plan"]> = {}): LaunchStepPlan => ({
  digest: DIGEST,
  plan: {
    draft_id: id("d1"), version: 1,
    deployment_fingerprint: deploymentFingerprint(DEPLOYMENT),
    launchpad_original_package_id: DEPLOYMENT.packages.launchpad.originalPackageId,
    core_original_package_id: DEPLOYMENT.packages.core.originalPackageId,
    steps: [{ kind: "publish_coin", transaction: "{}" }],
    ...change,
  },
});

const failed = { $kind: "FailedTransaction" } as unknown as PublishedTransaction;
const confirmed = { $kind: "Transaction", Transaction: {} } as unknown as PublishedTransaction;

/** Answers the code a refusal logs, so a test reads what an operator would see. */
async function refusalCode(run: () => unknown): Promise<string> {
  try {
    await run();
  } catch (error) {
    assert.ok(error instanceof LaunchStepError, `not a LaunchStepError: ${String(error)}`);
    return errorLabel(error);
  }
  return assert.fail("the step was not refused");
}

test("every launch step guard logs the step that refused, never \"Error\"", async () => {
  // A step after the first, without the coin the first one published.
  assert.equal(
    await refusalCode(() => launchStepTransaction(step({ step: "register_currency", coin: null }))),
    "launch_step_coin_missing",
  );
  assert.equal(
    await refusalCode(() => launchStepTransaction(step({ step: "create_launch", coin: null }))),
    "launch_step_coin_missing",
  );

  // Registration with the shared currency instead of the publish's receiving reference.
  assert.equal(
    await refusalCode(() => launchStepTransaction(step({
      step: "register_currency",
      coin: { coin_type: `${id("abc")}::pip::PIP`, currency: { object_id: id("cc"), initial_shared_version: "12" } },
    }))),
    "launch_step_currency_ref_missing",
  );

  // Creation with the receiving reference instead of the shared currency.
  assert.equal(
    await refusalCode(() => launchStepTransaction(step({
      step: "create_launch",
      coin: { coin_type: `${id("abc")}::pip::PIP`, currency: { object_id: id("cc"), version: "12", digest: DIGEST } },
    }))),
    "launch_step_creation_refs_missing",
  );

  // The first step without a creator fee recipient.
  assert.equal(
    await refusalCode(() => launchStepTransaction(step({ step: "publish_coin", creatorRecipient: null }))),
    "launch_step_recipient_missing",
  );

  // Every code is a traceable label, and each one is declared with its reason.
  for (const code of Object.keys(LAUNCH_STEP_FAILURES)) assert.match(code, /^launch_[a-z_]+$/);
  assert.equal(errorLabel(new LaunchStepError("launch_node_unconfigured")), "launch_node_unconfigured");
  assert.equal(new LaunchStepError("launch_node_unconfigured").name, "LaunchStepError");
});

test("a stranded draft's publication says why it cannot be read, so the log names the cause", async () => {
  // The first step is on chain and failed, so it published no coin.
  assert.equal(
    await refusalCode(() => publicationCoinOf({ result: failed, saved: savedPlan(), deployment: DEPLOYMENT, creator: CREATOR })),
    "launch_publication_failed",
  );

  // Launching is off, so there is no deployment to read the publication against.
  assert.equal(
    await refusalCode(() => publicationCoinOf({ result: confirmed, saved: savedPlan(), deployment: null, creator: CREATOR })),
    "launch_publication_foreign_deployment",
  );

  // The stored step names another launchpad, another core package, or another deployment.
  for (const change of [
    { deployment_fingerprint: "another-deployment" },
    { launchpad_original_package_id: id("fa17") },
    { core_original_package_id: id("fa18") },
  ]) {
    assert.equal(
      await refusalCode(() => publicationCoinOf({ result: confirmed, saved: savedPlan(change), deployment: DEPLOYMENT, creator: CREATOR })),
      "launch_publication_foreign_deployment",
      JSON.stringify(change),
    );
  }

  // A publication on this deployment passes our guards and reaches the SDK's own
  // reader, which names its refusals itself, so the guard above is not a blanket one.
  assert.ok(launchpadDeployment(DEPLOYMENT).originalPackageId);
  assert.throws(
    () => publicationCoinOf({ result: confirmed, saved: savedPlan(), deployment: DEPLOYMENT, creator: CREATOR }),
    (error: unknown) => error instanceof Error && !(error instanceof LaunchStepError) && error.name !== "Error",
  );
});
