import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "esbuild";
import { Miniflare, convertV4MiniflareOptions } from "miniflare";
import { createAgentClient } from "../../../packages/server/src/modules/social/telegram/agent-client.ts";

export const secret = randomBytes(32).toString("hex");
const audience = randomBytes(32).toString("hex");
export const env = {
  BLAST_AGENT_SECRET: secret,
  BLAST_AGENT_URL: "https://agent.example/v1/wake",
  BLAST_AGENT_ACCESS_CLIENT_ID: randomBytes(16).toString("hex") + ".access",
  BLAST_AGENT_ACCESS_CLIENT_SECRET: randomBytes(32).toString("hex"),
};
export const apiEnv = {
  BLAST_AGENT_REVOKE_SECRET: randomBytes(32).toString("hex"),
  BLAST_AGENT_URL: env.BLAST_AGENT_URL,
  BLAST_AGENT_ACCESS_CLIENT_ID: randomBytes(16).toString("hex") + ".access",
  BLAST_AGENT_ACCESS_CLIENT_SECRET: randomBytes(32).toString("hex"),
};
const bundle = await build({
  entryPoints: ["src/index.ts"],
  write: false,
  format: "esm",
  platform: "node",
  bundle: true,
  external: ["cloudflare:*"],
});
export function simulator(
  persist,
  outboundService,
  { aud = audience, key = "test-only", revokeKey = apiEnv.BLAST_AGENT_REVOKE_SECRET } = {},
) {
  return new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      host: "127.0.0.1",
      port: 0,
      script: bundle.outputFiles[0].text,
      compatibilityDate: "2026-12-01",
      compatibilityFlags: ["nodejs_compat", "fetch_redirect_error"],
      resourcePersistencePath: persist,
      cf: false,
      durableObjects: { ASSISTANTS: { className: "BlastAssistant", useSQLite: true } },
      access: aud ? { aud } : undefined,
      bindings: {
        BLAST_AGENT_SECRET: secret,
        BLAST_AGENT_REVOKE_SECRET: revokeKey,
        BLAST_AGENT_ACCESS_AUD: audience,
        OPENROUTER_API_KEY: key,
      },
      outboundService,
    }),
  );
}

export async function runtime(t, streamProvider) {
  const persist = await mkdtemp(join(tmpdir(), "blast-assistant-"));
  const events = [];
  const calls = [];
  let worker;
  async function restart({
    aud = audience,
    key = "test-only",
    revokeKey = apiEnv.BLAST_AGENT_REVOKE_SECRET,
  } = {}) {
    await worker?.dispose();
    worker = simulator(
      persist,
      async (request) => {
        calls.push({ url: request.url, body: await request.json() });
        if (calls.at(-1).body.stream) return streamProvider(calls.at(-1).body);
        const { text } = JSON.parse(calls.at(-1).body.messages[1].content);
        if (text === "check provider") return new Response(null, { status: 402 });
        const content = JSON.stringify(
          text === "show latest launches"
            ? { kind: "launches", query: "", amount: "" }
            : { kind: "buy", query: "@", amount: "0.1" },
        );
        return Response.json({
          model: calls.at(-1).body.model,
          id: "gen-test-" + calls.length,
          usage: { total_tokens: 500, cost: 0.00006 },
          choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
        });
      },
      { aud, key, revokeKey },
    );
    await worker.ready;
  }
  t.after(async () => {
    await worker?.dispose();
    await rm(persist, { recursive: true, force: true });
  });
  await restart();
  const post = (url, init) => {
    events.push(init);
    return worker.dispatchFetch(url, init);
  };
  return { post, calls, events, restart, client: createAgentClient(env, post) };
}
