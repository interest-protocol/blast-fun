import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  models,
  providerLimits,
} from "../../../packages/server/src/modules/social/telegram/agent-model.ts";
import { createAgentClient } from "../../../packages/server/src/modules/social/telegram/agent-client.ts";
import { smoke } from "./hosted-smoke.mjs";

const provider = "https://openrouter.ai/api/v1/chat/completions";
class Refused extends Error {}

async function verifyCap(authorization, transport) {
  const res = await transport("https://openrouter.ai/api/v1/key", {
    method: "GET",
    headers: { authorization },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  });
  const key = res.ok ? (await res.json()).data : null;
  if (
    !Number.isFinite(key?.limit) ||
    key.limit <= 0 ||
    key.limit_reset != null ||
    !Number.isFinite(key.limit_remaining) ||
    key.limit_remaining < 0.002
  ) {
    throw new Refused("Use a nonrenewing capped OpenRouter key with at least $0.002 remaining.");
  }
}

function providerGate(mode, authorization, placeholder, transport) {
  let requests = 0;
  return async (request) => {
    if (
      mode === "access" ||
      request.url !== provider ||
      request.method !== "POST" ||
      request.headers.get("authorization") !== "Bearer " + placeholder
    )
      return new Response(null, { status: 403 });
    const body = await request.text();
    const data = JSON.parse(body);
    const stream = data.stream === true;
    if (
      requests >= 2 ||
      Buffer.byteLength(body) > 3000 ||
      data.model !== models[mode] ||
      !isDeepStrictEqual(data.provider, providerLimits) ||
      data.max_tokens !== (stream ? 512 : 320) ||
      data.reasoning?.effort !== "none" ||
      (requests === 0 ? stream : !stream)
    )
      return new Response(null, { status: 403 });
    requests++;
    try {
      const result = await transport(provider, {
        method: "POST",
        body,
        headers: { authorization, "content-type": "application/json" },
        redirect: "error",
        cache: "no-store",
        signal: AbortSignal.timeout(stream ? 17000 : 7500),
      });
      // Pass only the provider stream and MIME type back into Miniflare.
      return new Response(result.body, {
        status: result.status,
        headers: { "content-type": result.headers.get("content-type") ?? "" },
      });
    } catch {
      return new Response(null, { status: 503 });
    }
  };
}

// A single probe's two generations are independent of any account or billing ledger.
export async function createLocalAgent({ mode, key, allowPaid }, transport = fetch) {
  if (mode !== "access" && (!Object.hasOwn(models, mode) || allowPaid !== "yes" || !key?.trim())) {
    throw new Refused("Choose access, or explicitly authorize a capped haiku or deepseek probe.");
  }
  const authorization = mode === "access" ? "" : "Bearer " + key.trim();
  if (mode !== "access") await verifyCap(authorization, transport);
  const { env, simulator } = await import("./runtime.mjs");
  const persist = await mkdtemp(join(tmpdir(), "blast-local-probe-"));
  const placeholder = randomBytes(32).toString("hex");
  let worker;
  async function close() {
    try {
      await worker?.dispose();
    } finally {
      await rm(persist, { recursive: true, force: true });
    }
  }
  try {
    worker = simulator(persist, providerGate(mode, authorization, placeholder, transport), {
      key: placeholder,
    });
    const url = await worker.ready;
    if (url.hostname !== "127.0.0.1") throw new Refused("Expected loopback only.");
    function post(url, init) {
      const headers = new Headers(init.headers);
      if (
        url !== env.BLAST_AGENT_URL ||
        headers.get("cf-access-client-id") !== env.BLAST_AGENT_ACCESS_CLIENT_ID ||
        headers.get("cf-access-client-secret") !== env.BLAST_AGENT_ACCESS_CLIENT_SECRET
      )
        return Promise.resolve(new Response(null, { status: 403 }));
      return worker.dispatchFetch(url, init);
    }
    return {
      agent: createAgentClient(env, post),
      probe: () => smoke(env, ["agent.example", mode], post),
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}

if (import.meta.main) {
  const key = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  try {
    if (process.argv.length !== 3) throw new Refused("Pass exactly one mode.");
    const local = await createLocalAgent({
      mode: process.argv[2],
      key,
      allowPaid: process.env.BLAST_AGENT_LOCAL_PROBE_ALLOW_PAID,
    });
    try {
      console.log("Loopback agent smoke passed", await local.probe());
    } finally {
      await local.close();
    }
  } catch (error) {
    if (error instanceof Refused) console.error(error.message);
    console.error("Local probe failed. Reconcile any provider charges before retrying.");
    process.exitCode = 1;
  }
}
