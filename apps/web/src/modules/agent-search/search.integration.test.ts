import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { takeProcessSingleton } from "@blast/core/lib/process-singleton.ts";
import type { createRedisConnection } from "@blast/core/lib/redis.ts";
import { GET, HEAD } from "#web/app/.well-known/search/route.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { siteMetadata } from "#web/lib/site-metadata.ts";

test("public agent search cites only Blast guides and enforces the shared daily quota", {
  skip: !process.env.BLAST_TEST_REDIS_URL && "Run with disposable loopback Redis",
}, async (t) => {
  const redisUrl = process.env.BLAST_TEST_REDIS_URL;
  assert.ok(redisUrl && new URL(redisUrl).hostname === "127.0.0.1");

  const config = {
    VERCEL: "1",
    VERCEL_ENV: "preview",
    BLAST_AGENT_SEARCH_ACCOUNT_ID: "f".repeat(32),
    BLAST_AGENT_SEARCH_INSTANCE: "blast-docs-test",
    BLAST_AGENT_SEARCH_TOKEN: "fixture-token",
    BLAST_AGENT_SEARCH_DAILY_CAP: "2",
    BLAST_QUOTA_REDIS_URL: redisUrl,
    BLAST_REDIS_NAMESPACE: `agent-search-test:${randomUUID()}`,
    RATE_LIMIT_SUBJECT_PEPPER: "fixture-agent-search-subject-pepper",
  };
  const previous = Object.entries(config).map(([key]) => [key, process.env[key]] as const);
  Object.assign(process.env, config);
  t.after(() => {
    takeProcessSingleton("webConfig");
    takeProcessSingleton("agent-search-limiter");
    takeProcessSingleton<ReturnType<typeof createRedisConnection>>("redis.quota")?.close();
    for (const [key, value] of previous) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  });

  const fetch = t.mock.method(globalThis, "fetch", (_url: RequestInfo | URL, init?: RequestInit) => {
    const { messages: [{ content }] } = JSON.parse(String(init?.body));
    return Response.json({
      success: true,
      result: {
        chunks: content === "how do I join a presale?" ? [
          { item: { key: "join-presale-0123456789abcdef.md" }, text: "Open the sale page." },
          { item: { key: "unrelated-index-item-0123456789abcdef.md" }, text: "Exclude this." },
        ] : [],
      },
    });
  });
  delete process.env.BLAST_AGENT_SEARCH_TOKEN;
  assert.equal(siteMetadata(undefined, webConfig().agentSearch !== null).other?.["agent:endpoint"], undefined);
  process.env.BLAST_AGENT_SEARCH_TOKEN = config.BLAST_AGENT_SEARCH_TOKEN;
  takeProcessSingleton("webConfig");
  assert.match(String(siteMetadata(undefined, webConfig().agentSearch !== null).other?.["agent:endpoint"]), /\/\.well-known\/search\?q=\{query\}$/);

  const request = (path: string, ip = "198.51.100.1") => new Request(`https://www.blast.fun/.well-known/search${path}`, {
    headers: { "x-vercel-forwarded-for": ip },
  });
  assert.equal(HEAD().status, 405);
  assert.equal((await GET(request("?q=one&q=two"))).status, 400);

  const found = await GET(request("?q=how+do+I+join+a+presale%3F"));
  assert.equal(found.status, 200);
  assert.equal(found.headers.get("content-type"), "text/markdown; charset=utf-8");
  assert.equal(await found.text(), "## [Joining a sale](https://docs.blast.fun/users/joining/)\n\nOpen the sale page.\n");
  assert.equal(await (await GET(request("?q=stargazing"))).text(), "No matching Blast guides found.\n");

  const limited = await GET(request("?q=partner+api", "198.51.100.2"));
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get("retry-after")) >= 1);
  assert.equal(fetch.mock.callCount(), 2);
});
