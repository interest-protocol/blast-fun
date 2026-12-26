import type { Pool } from "pg";

import { assertChainReadThroughViews } from "@blast/core/modules/database/modules.ts";
import { withTransaction, type ModuleTransaction } from "@blast/core/modules/database/transaction.ts";
import type { AuthorizedOperator } from "@blast/server/modules/mission-control/operator/auth.ts";
import { appendSocialOperatorLog } from "@blast/server/modules/social/operator/framework.ts";
import { creationAdoption, recordLaunchPublished, sameDeployment, type DeploymentIdentity, type LaunchPublication } from "./store.ts";

/**
 * The one-off recovery of launches lost before replaced digests were recorded
 * (0218): a draft whose coin is published and that still looks unfinished,
 * although the coin has launched. Its digest is gone, so the launch is found by
 * its coin in blast-infra's projection. Nothing here asks the node, signs or
 * sends. Reading is one READ ONLY transaction. Attaching takes a typed
 * confirmation, then per draft locks it, judges it again and records the launch
 * as `/published` does (`recordLaunchPublished`).
 */

type LostDraft = Readonly<{
  draft_id: string;
  account_id: string;
  coin_type: string;
  published_launch_id: string | null;
  creator_x_subject: string | null;
  publication: LaunchPublication | null;
  /** Every curve launch of this coin, and the wallet that launched it. */
  launches: readonly string[];
  launcher: string | null;
  /** A draft already holding one of those launches, and how many other drafts hold this coin. */
  held_by: string | null;
  coin_drafts: number;
}>;

const DRAFTS_SQL = `SELECT d.draft_id::text, d.account_id::text, d.coin_type, d.published_launch_id, d.creator_x_subject, d.publication,
    ARRAY(SELECT p.pool_id FROM chain_read_v1.pools p WHERE p.venue = 'blast_curve' AND p.coin_type = d.coin_type ORDER BY p.pool_id) AS launches,
    (SELECT c.launcher FROM chain_read_v1.coins c WHERE c.coin_type = d.coin_type) AS launcher,
    (SELECT h.draft_id::text FROM social_launch_drafts h JOIN chain_read_v1.pools p ON p.pool_id = h.published_launch_id
      WHERE p.venue = 'blast_curve' AND p.coin_type = d.coin_type ORDER BY h.draft_id LIMIT 1) AS held_by,
    (SELECT count(*)::int FROM social_launch_drafts o WHERE o.coin_type = d.coin_type AND o.draft_id <> d.draft_id) AS coin_drafts
  FROM social_launch_drafts d
  WHERE d.coin_type IS NOT NULL AND d.published_launch_id IS NULL AND ($1::uuid IS NULL OR d.draft_id = $1::uuid)
  ORDER BY d.created_at, d.draft_id`;
assertChainReadThroughViews(DRAFTS_SQL);

type Verdict = Readonly<{ launchId: string }> | Readonly<{ skip: string }>;

/** Most drafts skipped are simply not launched yet, so they are counted rather than listed. */
const NOT_LAUNCHED = "its coin has no indexed launch";
/** The amount that executed is recorded nowhere this reads: the draft keeps the one it shows. */
const FIRST_BUY_NOTE = "first buy shown is unverified";

/** The launch a draft lost, or why none is attached. The last two checks are adoption's own. */
export function judgeLostDraft(draft: LostDraft, deployment: DeploymentIdentity): Verdict {
  const [launchId] = draft.launches;
  if (!launchId) return { skip: NOT_LAUNCHED };
  if (draft.held_by) return { skip: `its launch is already attached to draft ${draft.held_by}` };
  if (draft.launches.length > 1) return { skip: `ambiguous: its coin has ${draft.launches.length} launches` };
  if (draft.coin_drafts > 0) return { skip: "ambiguous: another draft holds its coin" };
  const plan = draft.publication?.steps.publish_coin?.plan;
  if (!draft.publication || !plan) return { skip: "it has no stored publication to check" };
  if (draft.launcher !== draft.publication.creator) return { skip: draft.launcher ? "its coin was launched by another wallet" : "the launching wallet is not indexed" };
  const built = {
    deployment_fingerprint: plan.deployment_fingerprint ?? null,
    launchpad_original_package_id: plan.launchpad_original_package_id,
    core_original_package_id: plan.core_original_package_id ?? null,
  };
  if (!sameDeployment(built, deployment)) return { skip: "its coin was published for another deployment" };
  if (creationAdoption(draft, draft.coin_type, launchId) !== "launch") return { skip: "an X recipient or post-quantum launch is verified by its own creation" };
  return { launchId };
}

/** What the command needs of its terminal. `ask` is never called without one. */
export type LostLaunchTerminal = Readonly<{ interactive: boolean; ask: (question: string) => Promise<string> }>;

export type LostLaunchRun = Readonly<{
  pool: Pool;
  /** Where the pool writes, as `host/database`: shown and typed back. Never a connection string. */
  target: string;
  deployment: DeploymentIdentity;
  operator: AuthorizedOperator;
  execute: boolean;
  terminal: LostLaunchTerminal;
  print: (line: string) => void;
}>;

export class LostLaunchRefusal extends Error {
  override name = "LostLaunchRefusal";
}

const line = (draft: LostDraft, verdict: Verdict, verb: string): string =>
  `${draft.draft_id}  ${draft.coin_type}  ${"skip" in verdict ? `skip: ${verdict.skip}` : `${verb} ${verdict.launchId}: the only launch of its coin, by its creator on this deployment; ${FIRST_BUY_NOTE}`}`;

/** Prints one line per unfinished draft whose coin has launched, a count of the others and the totals; with `execute` and the typed confirmation, attaches the matches. */
export async function recoverLostLaunches(run: LostLaunchRun): Promise<Readonly<{ matched: number; attached: number; skipped: number }>> {
  const { pool, print, deployment } = run;
  if (run.execute && !run.terminal.interactive) throw new LostLaunchRefusal("--execute needs a terminal to confirm in. Nothing was read or written.");
  const drafts = await readLostDrafts(pool);
  const judged = drafts.map((draft) => ({ draft, verdict: judgeLostDraft(draft, deployment) }));
  const launched = judged.filter(({ verdict }) => !("skip" in verdict && verdict.skip === NOT_LAUNCHED));
  for (const { draft, verdict } of launched) print(line(draft, verdict, "would attach"));
  if (launched.length < judged.length) print(`${judged.length - launched.length} drafts skipped: ${NOT_LAUNCHED}.`);
  const matches = judged.flatMap(({ draft, verdict }) => ("launchId" in verdict ? [{ draft, launchId: verdict.launchId }] : []));
  const matched = matches.length;
  print(`${run.target}: ${drafts.length} unfinished drafts with a coin, ${matched} to attach, ${drafts.length - matched} skipped.`);
  if (!run.execute || matched === 0) {
    print("Nothing was written.");
    return { matched, attached: 0, skipped: drafts.length - matched };
  }
  const phrase = `attach ${matched} drafts in ${run.target}`;
  if ((await run.terminal.ask(`Type "${phrase}" to continue: `)).trim() !== phrase) throw new LostLaunchRefusal("The confirmation did not match. Nothing was written.");
  let attached = 0;
  for (const match of matches) {
    const verdict = await withTransaction(pool, (tx) => attachLostLaunch(tx.forModule("social"), match, deployment, run.operator), { label: "social.launch_lost" });
    if ("launchId" in verdict) attached += 1;
    print(line(match.draft, verdict, "attached"));
  }
  print(`${run.target}: ${attached} attached, ${drafts.length - attached} skipped.`);
  return { matched, attached, skipped: drafts.length - attached };
}

async function readLostDrafts(pool: Pool): Promise<LostDraft[]> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN READ ONLY");
    const { rows } = await client.query<LostDraft>(DRAFTS_SQL, [null]);
    await client.query("COMMIT");
    client.release();
    return rows;
  } catch (error) {
    client.release(true);
    throw error;
  }
}

/** One draft under its row lock, judged again: it is attached only if it still reads as it did when it was confirmed. */
async function attachLostLaunch(social: ModuleTransaction<"social">, match: Readonly<{ draft: LostDraft; launchId: string }>, deployment: DeploymentIdentity, operator: AuthorizedOperator): Promise<Verdict> {
  const { draft_id: draftId, account_id: accountId } = match.draft;
  await social.read("SELECT 1 FROM social_launch_drafts WHERE draft_id = $1 FOR UPDATE", [draftId]);
  const { rows } = await social.read<LostDraft>(DRAFTS_SQL, [draftId]);
  if (!rows[0]) return { skip: "it changed since it was listed" };
  const verdict = judgeLostDraft(rows[0], deployment);
  if ("skip" in verdict) return verdict;
  if (verdict.launchId !== match.launchId) return { skip: "it changed since it was listed" };
  const outcome = await recordLaunchPublished(social, accountId, draftId, match.launchId);
  if (outcome.kind !== "recorded") return { skip: "it changed since it was listed" };
  await appendSocialOperatorLog(social, operator, { action: "launch.recover_lost", target: draftId, before: { published_launch_id: null }, after: { published_launch_id: match.launchId, note: FIRST_BUY_NOTE } }, "one-off recovery of launches lost before 0218");
  return verdict;
}
