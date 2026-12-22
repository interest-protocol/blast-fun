import { SuiGraphQLClient } from "@mysten/sui/graphql";
import type { Pool } from "pg";
import { z } from "zod";

import { publicJson } from "@blast/core/lib/http-errors.ts";
import { autocommitReader, withTransaction } from "@blast/core/modules/database/transaction.ts";
import { ADMIN_CONSOLE_OPERATOR } from "@blast/server/modules/mission-control/operator/auth.ts";
import { OperatorError } from "@blast/server/modules/mission-control/operator/errors.ts";
import { coinQuantumChange, isBlastLaunch } from "../operator/coin-quantum.ts";
import { coinTypeOf } from "../operator/coin-trust.ts";
import { runSocialOperatorInvocation } from "../operator/framework.ts";
import { readCoinPublisher, type CoinPublisher } from "./publisher.ts";

/**
 * The admin website's quantum mark for coins launched outside Blast (Jose
 * 2026-12-22). Blast's own launches get the mark from the wallet they were
 * launched with. For any other coin the operator asks and the chain decides:
 * the coin's publish transaction has to be signed with a quantum-safe key.
 *
 *   GET                             every coin marked by hand, newest first
 *   POST {target, marked, reason}   adds the mark (after the chain check) or removes it
 */
const HEADERS = { "Cache-Control": "no-store" };
const LIST_LIMIT = 200;
const MAX_BODY = 2_048;
const CHAIN_TIMEOUT_MS = 6_000;

const changeSchema = z.strictObject({
  target: z.string().max(1_100),
  marked: z.boolean(),
  reason: z.string().trim().min(1).max(500).refine((value) => !/[\u0000-\u001f\u007f]/.test(value)),
});

function failure(status: number, code: string, message: string): Response {
  return publicJson({ error: { code, message } }, { status, headers: HEADERS });
}

async function list(pool: Pool): Promise<Response> {
  const { rows } = await autocommitReader(pool, "social", { label: "social.admin_quantum" }).read<{
    target: string; publish_digest: string; marked_by: string; marked_at_ms: string; note: string;
  }>(
    `SELECT coin_type AS target, publish_digest, marked_by, marked_at_ms::text AS marked_at_ms, note
       FROM social_coin_quantum_proof
      ORDER BY social_coin_quantum_proof.marked_at_ms DESC, coin_type
      LIMIT $1`,
    [LIST_LIMIT + 1],
  );
  return publicJson({
    coins: rows.slice(0, LIST_LIMIT).map((row) => ({ ...row, marked_at_ms: Number(row.marked_at_ms) })),
    truncated: rows.length > LIST_LIMIT,
  }, { headers: HEADERS });
}

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  try {
    return text.length <= MAX_BODY ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

type ReadPublisher = (coinType: string) => Promise<CoinPublisher>;
type FromBlast = (coinType: string) => Promise<boolean>;

const blastLaunch = () => failure(409, "BLAST_LAUNCH", "This coin was launched on Blast. Its quantum mark is automatic.");

/** The publish digest that proves the mark, or why this coin cannot have it. */
async function proofOf(coinType: string, publisherOf: ReadPublisher, fromBlast: FromBlast): Promise<string | Response> {
  if (await fromBlast(coinType)) return blastLaunch();
  const publisher = await publisherOf(coinType).catch(() => null);
  if (publisher === null) return failure(503, "CHAIN_UNAVAILABLE", "Sui didn’t answer, so nothing changed. Try again in a minute.");
  if (publisher.status === "unknown_coin") return failure(404, "not_found", "Sui doesn’t know that coin.");
  if (publisher.status === "ordinary") return failure(422, "NOT_QUANTUM", "This coin was launched with a normal wallet, so it can’t have the quantum mark.");
  return publisher.digest;
}

async function change(request: Request, pool: () => Pool, publisherOf: ReadPublisher, fromBlast: FromBlast): Promise<Response> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    return failure(415, "CONTENT_TYPE_INVALID", "Expected JSON.");
  }
  const parsed = changeSchema.safeParse(await readBody(request));
  if (!parsed.success) return failure(400, "ADMIN_REQUEST_INVALID", "Expected a coin, whether it has the mark, and a reason (1 to 500 characters).");
  const { marked, reason } = parsed.data;
  const coinType = coinTypeOf(parsed.data.target);
  if (!coinType) return failure(400, "ADMIN_REQUEST_INVALID", "Enter a full coin type (0x…::module::NAME).");

  const digest = marked ? await proofOf(coinType, publisherOf, fromBlast) : null;
  if (digest instanceof Response) return digest;
  try {
    const outcome = await runSocialOperatorInvocation(
      { command: coinQuantumChange, input: { coinType, digest }, reason },
      ADMIN_CONSOLE_OPERATOR,
      (operation, options) => withTransaction(pool(), operation, { label: "social.admin_quantum", ...options }),
    );
    const { changed } = outcome.result as { changed: boolean };
    return publicJson({ target: coinType, marked, changed, publish_digest: digest, log_id: outcome.logId }, { headers: HEADERS });
  } catch (error) {
    if (error instanceof OperatorError && error.code === "OPERATOR_CONFLICT") return blastLaunch();
    throw error;
  }
}

/** Mysten's public GraphQL keeps every transaction; a full node drops old publishes. */
function archivePublisherOf(): ReadPublisher {
  const client = new SuiGraphQLClient({ network: "mainnet", url: "https://graphql.mainnet.sui.io/graphql" });
  return (coinType) => readCoinPublisher(client, coinType, AbortSignal.timeout(CHAIN_TIMEOUT_MS));
}

/** Called only by the admin website's server; its bearer never reaches the browser. */
export function createAdminQuantumMarkRoute(
  pool: () => Pool,
  publisherOf: ReadPublisher = archivePublisherOf(),
  fromBlast: FromBlast = (coinType) => isBlastLaunch(autocommitReader(pool(), "social", { label: "social.admin_quantum_origin" }), coinType),
) {
  return async (request: Request): Promise<Response> => {
    try {
      if (request.method === "GET") return await list(pool());
      if (request.method === "POST") return await change(request, pool, publisherOf, fromBlast);
      return publicJson(
        { error: { code: "METHOD_NOT_ALLOWED", message: "Use GET or POST for this request." } },
        { status: 405, headers: { ...HEADERS, Allow: "GET, POST" } },
      );
    } catch {
      return failure(503, "ADMIN_UNAVAILABLE", "The quantum mark is unavailable. Refresh to check the saved state.");
    }
  };
}
