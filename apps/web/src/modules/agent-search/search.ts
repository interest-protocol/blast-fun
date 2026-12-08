import { recordMetric } from "@blast/core/lib/metrics.ts";
import { processSingleton } from "@blast/core/lib/process-singleton.ts";
import { configuredRedis } from "@blast/core/lib/redis.ts";
import { createRatePolicyRegistry } from "@blast/core/lib/web-security/rate-limits.ts";
import { RedisRateLimitEnforcer } from "@blast/core/lib/web-security/redis-rate-limits.ts";
import { frontendClientAddress } from "@blast/core/modules/backend-api/frontend-ingress.ts";
import { webConfig } from "#web/lib/server-config.ts";
import { z } from "zod";

import { DOCS_ORIGIN } from "./config.ts";
import { guideFromIndexKey } from "./guides.ts";

const cloudflareResult = z.object({
  success: z.literal(true),
  result: z.object({
    chunks: z.array(z.object({
      text: z.string(),
      item: z.object({ key: z.string() }).optional(),
    })),
  }),
});

export async function searchBlastDocs(request: Request): Promise<Response> {
  const { agentSearch: config, relay: { ingress, quotaNamespace } } = webConfig();
  if (!config || !quotaNamespace) {
    return markdown("Blast documentation search is unavailable.", 404);
  }

  const parameters = new URL(request.url).searchParams;
  const query = parameters.get("q")?.trim();
  if (!query || query.length > 300 || parameters.getAll("q").length !== 1) {
    return markdown("Supply one search query (q) of 1–300 characters.", 400);
  }

  const ip = frontendClientAddress(request, ingress);
  if (!ip) {
    return markdown("Unable to verify the request address.", 403);
  }

  try {
    const redis = configuredRedis("quota");
    if (!redis) {
      return markdown("Blast documentation search is temporarily unavailable.", 503);
    }

    const limiter = processSingleton("agent-search-limiter", () => new RedisRateLimitEnforcer({
      redis,
      namespace: quotaNamespace,
      subjectPepper: config.subjectPepper,
      policies: createRatePolicyRegistry({ agentSearchDailyCap: config.dailyCap }),
    }));
    const admission = await limiter.consumeAll(["agent_search_ip", "agent_search_global"], { ip });
    if (!admission.allowed) {
      return markdown("Blast documentation search limit reached. Try again later.", 429, {
        "Retry-After": String(admission.retryAfterSeconds),
      });
    }

    const response = await fetch(`${config.instanceUrl}/search`, {
      method: "POST",
      headers: { Authorization: config.authorization, "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: query }],
        ai_search_options: {
          retrieval: { retrieval_type: "vector", match_threshold: 0.6, max_num_results: 6 },
          query_rewrite: { enabled: false },
        },
      }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(5_000),
    });
    if (!response.ok) {
      recordMetric("agent_search.unavailable", { upstreamStatus: response.status });
      return markdown("Blast documentation search is temporarily unavailable.", 503);
    }

    const result = cloudflareResult.parse(await response.json());
    const excerpts = new Map<string, string>();
    for (const { item, text } of result.result.chunks.slice(0, 6)) {
      const guide = item && guideFromIndexKey(item.key);
      if (guide && !excerpts.has(guide.path) && text.trim()) {
        const link = `${DOCS_ORIGIN}${guide.path}`;
        excerpts.set(guide.path, `## [${guide.title}](${link})\n\n${text.trim().slice(0, 1_600)}`);
      }
    }

    return markdown(excerpts.size ? [...excerpts.values()].join("\n\n") : "No matching Blast guides found.");
  } catch {
    recordMetric("agent_search.unavailable", { outcome: "request_failed" });
    return markdown("Blast documentation search is temporarily unavailable.", 503);
  }
}

function markdown(body: string, status = 200, headers?: Record<string, string>): Response {
  return new Response(`${body}\n`, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "text/markdown; charset=utf-8",
      "X-Content-Type-Options": "nosniff",
      ...headers,
    },
  });
}
