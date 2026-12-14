import { randomUUID } from "node:crypto";
import { createAgentClient } from "../../../packages/server/src/modules/social/telegram/agent-client.ts";

class ProbeFailure extends Error {}

function check(ok, step) {
  if (!ok) throw new ProbeFailure(step);
}

async function denied(transport, url, init, headers, status) {
  const response = await transport(url, { ...init, headers, signal: AbortSignal.timeout(5000) });
  await response.body?.cancel();
  check(response.status === status, "Unexpected authentication result");
}

// Real requests require an exact staging hostname and explicit mode on the command line.
// Neither credential values nor raw replies/errors are printed, including on failure.
export async function smoke(env, args, transport = fetch) {
  const [host, mode] = args;
  check(args.length === 2 && ["access", "haiku", "deepseek"].includes(mode), "Choose a mode");
  check(
    /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(host) &&
      env.BLAST_AGENT_URL === "https://" + host + "/v1/wake",
    "Host mismatch",
  );
  let ready;
  const client = createAgentClient(env, (url, init) => {
    ready ??= init;
    return transport(url, init);
  });
  check(client && (await client.ready()), "Agent unavailable");
  const url = env.BLAST_AGENT_URL;
  const { headers } = ready;
  await denied(
    transport,
    url,
    ready,
    {
      "content-type": "application/json",
      "x-blast-signature": headers["x-blast-signature"],
      "x-blast-scope": headers["x-blast-scope"],
    },
    403,
  );
  await denied(transport, url, ready, { ...headers, "x-blast-signature": "0".repeat(64) }, 401);

  const first = randomUUID();
  const second = randomUUID();
  const id = randomUUID();
  const usage = [];
  try {
    check(await client.launch(first, id), "First receipt failed");
    check(!(await client.launch(first, id)), "Replay accepted");
    check(await client.launch(second, id), "Peer grant collision");
    if (mode !== "access") {
      const coin = "0x" + "1".repeat(64);
      check(await client.focus(first, coin), "Focus failed");
      const plan = await client.plan(first, 1, "show latest launches", mode);
      check(
        plan.lastCoin === coin && plan.candidate?.kind === "launches" && plan.usage,
        "Plan unavailable",
      );
      usage.push(plan.usage);
      let drafts = 0;
      const answer = await client.answer(
        second,
        1,
        "Explain slippage in simple words.",
        "",
        async () => {
          drafts++;
        },
        mode,
      );
      check(
        answer.text && answer.usage && answer.usage.id !== plan.usage.id && drafts > 0,
        "Stream unavailable",
      );
      usage.push(answer.usage);
    }
  } finally {
    const revoked = await Promise.all([client.revoke(first), client.revoke(second)]);
    check(revoked.every(Boolean), "Cleanup incomplete");
  }
  check(!(await client.launch(first, randomUUID())), "Revoked actor accepted");
  return {
    mode,
    calls: usage.length,
    tokens: usage.reduce((sum, item) => sum + item.tokens, 0),
    costUsd: usage.reduce((sum, item) => sum + item.cost, 0),
  };
}

if (import.meta.main) {
  try {
    console.log("Agent smoke passed", await smoke(process.env, process.argv.slice(2)));
  } catch (error) {
    if (error instanceof ProbeFailure) console.error(error.message);
    console.error(
      "Agent smoke failed. Check Access, Worker readiness and provider receipts before retrying. Do not retry an uncertain generation automatically.",
    );
    process.exitCode = 1;
  }
}
