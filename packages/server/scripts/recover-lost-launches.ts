// One-off (#323, owner decision 4): attaches launches lost before 0218 recorded
// replaced digests to the drafts that made them. ONLY JOSE RUNS THIS.
//
//   npm run social:recover-lost-launches              (dry run: reads, writes nothing)
//   npm run social:recover-lost-launches -- --execute (asks for a typed confirmation)
//
// It prints one line per draft without a launch whose coin has one: what it
// would attach, or why it skips it; the other drafts are counted. The dry run is one READ ONLY transaction. It never
// asks a node, signs or sends. `--execute` refuses without a terminal, and
// writes only after the phrase it prints, naming the database and the number of
// drafts, is typed back. Each draft is its own transaction with one
// social_operator_log row, so a second run finds only what is left.
//
// Authenticated like `social:operator` (MISSION_CONTROL_OPERATOR_ALLOWED_ID and
// MISSION_CONTROL_OPERATOR_TOKEN_SHA256; BLAST_OPERATOR_ID and
// BLAST_OPERATOR_TOKEN presented), against DATABASE_URL, the owner, with
// BLAST_NETWORK and BLAST_DEPLOYMENT_FINGERPRINT naming the deployment.

import { createInterface } from "node:readline/promises";

import { createPool } from "@blast/core/modules/database/pool.ts";
import { OperatorAuthenticator } from "@blast/server/modules/mission-control/operator/auth.ts";
import { OperatorError } from "@blast/server/modules/mission-control/operator/errors.ts";
import { LostLaunchRefusal, recoverLostLaunches } from "../src/modules/social/launch/lost-launches.ts";
import { launchDeployment } from "../src/modules/social/launch/rules.ts";
import { deploymentIdentity } from "../src/modules/social/launch/superseded.ts";

// Stdout carries the report; the database's metric lines go to stderr.
console.info = (...lines: unknown[]) => console.error(...lines);

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new LostLaunchRefusal(`${name} is not set.`);
  return value;
}

async function ask(question: string): Promise<string> {
  const terminal = createInterface({ input: process.stdin, output: process.stdout });
  try {
    return await terminal.question(question);
  } finally {
    terminal.close();
  }
}

/** A database failure's SQLSTATE, e.g. `42501` for a missing grant on the projection; null for an outage. */
function postgresCode(error: unknown): string | null {
  for (let cause = error; cause instanceof Error; cause = cause.cause) {
    const { code } = cause as { code?: unknown };
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
  }
  return null;
}

let pool: ReturnType<typeof createPool> | null = null;

try {
  const args = process.argv.slice(2);
  if (args.some((arg) => arg !== "--execute") || args.length > 1) throw new LostLaunchRefusal("usage: npm run social:recover-lost-launches [-- --execute]");
  const operator = new OperatorAuthenticator({
    operatorId: required("MISSION_CONTROL_OPERATOR_ALLOWED_ID"),
    tokenHash: required("MISSION_CONTROL_OPERATOR_TOKEN_SHA256"),
  }).authenticate(required("BLAST_OPERATOR_ID"), required("BLAST_OPERATOR_TOKEN"));
  const deployment = launchDeployment();
  if (!deployment) throw new LostLaunchRefusal("BLAST_NETWORK and BLAST_DEPLOYMENT_FINGERPRINT do not name the released deployment.");
  const url = required("DATABASE_URL");
  const { host, pathname } = new URL(url);
  pool = createPool(url, { max: 1 });
  await recoverLostLaunches({
    pool, operator, target: `${host}${pathname}`, deployment: deploymentIdentity(deployment), execute: args.length === 1,
    terminal: { interactive: process.stdin.isTTY === true && process.stdout.isTTY === true, ask }, print: (text) => console.log(text),
  });
} catch (error) {
  // A driver error can quote its connection: only our own words and the Postgres code are printed.
  const code = postgresCode(error);
  console.error(error instanceof LostLaunchRefusal || error instanceof OperatorError ? error.message
    : `The recovery is unavailable${code ? ` (Postgres ${code})` : ""}. Run the dry run again to see what is left.`);
  process.exitCode = 1;
} finally {
  await pool?.end();
}
