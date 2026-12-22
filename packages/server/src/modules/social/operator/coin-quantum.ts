import type { ModuleTransaction, ReadableDatabase } from "@blast/core/modules/database/transaction.ts";
import { OperatorError } from "@blast/server/modules/mission-control/operator/errors.ts";
import { socialOperatorCommand } from "./framework.ts";

/**
 * The quantum mark of a coin launched outside Blast, `social_coin_quantum_proof`
 * (0229). Only the admin website's route runs these (admin-quantum/route.ts),
 * after the chain showed the coin's publish was signed with a quantum-safe key,
 * so there is no CLI word: `parse` refuses every argument list.
 *
 * A Blast launch is refused (`OPERATOR_CONFLICT`): its mark follows the wallet
 * it was launched with, and nobody sets it by hand.
 */
type Change = Readonly<{ coinType: string; digest: string | null }>;

/**
 * Whether Blast launched this coin. It reads every origin, not the filtered list
 * discovery shows, so a test market or a launch the indexer has not reached yet counts.
 */
export async function isBlastLaunch(db: ReadableDatabase, coinType: string): Promise<boolean> {
  const { rows } = await db.read(
    `SELECT 1 FROM social_launch_drafts WHERE coin_type = $1 AND published_launch_id IS NOT NULL
     UNION ALL SELECT 1 FROM chain_read_v1.pools WHERE coin_type = $1 AND venue = 'blast_curve'
     UNION ALL SELECT 1 FROM chain_read_v1.presales WHERE sale_token = $1
     LIMIT 1`,
    [coinType],
  );
  return rows.length > 0;
}

async function change(
  { coinType, digest }: Change,
  { transaction, operatorId, reason }: Readonly<{ transaction: ModuleTransaction<"social">; operatorId: string; reason: string | null }>,
) {
  // Serializes writers of one coin, including the first, which has no row to lock.
  await transaction.read("SELECT pg_advisory_xact_lock(hashtext('social_coin_quantum_proof:' || $1))", [coinType]);
  const current = (await transaction.read<{ publish_digest: string }>(
    "SELECT publish_digest FROM social_coin_quantum_proof WHERE coin_type = $1", [coinType],
  )).rows[0]?.publish_digest ?? null;
  if (digest !== null && current === null) {
    if (await isBlastLaunch(transaction, coinType)) throw new OperatorError("OPERATOR_CONFLICT");
    await transaction.write(
      "social_coin_quantum_proof",
      `INSERT INTO social_coin_quantum_proof (coin_type, publish_digest, marked_by, marked_at_ms, note)
       VALUES ($1, $2, $3, (extract(epoch FROM now()) * 1000)::bigint, $4)`,
      [coinType, digest, operatorId, reason],
    );
  }
  if (digest === null && current !== null) {
    await transaction.write("social_coin_quantum_proof", "DELETE FROM social_coin_quantum_proof WHERE coin_type = $1", [coinType]);
  }
  const before = { publish_digest: current };
  const after = { publish_digest: digest === null ? null : current ?? digest };
  return {
    result: { coin_type: coinType, before, after, changed: before.publish_digest !== after.publish_digest },
    log: { action: digest === null ? "coin.quantum.clear" : "coin.quantum.set", target: coinType, before, after },
  };
}

export const coinQuantumChange = socialOperatorCommand<Change>({
  path: ["coin", "quantum"],
  usage: "coin quantum   (admin website only)",
  reasonRequired: true,
  parse: () => null,
  run: (input, { operator, transaction, reason }) => change(input, { transaction, operatorId: operator.operatorId, reason }),
});
