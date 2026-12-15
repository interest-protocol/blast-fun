import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { readBoundedText } from "@blast/server/lib/web-security/request-body.ts";
import { classify, prompt, proposal, responseFormat } from "./agent-model.ts";
import { validate } from "./assistant.ts";
import { clarify, grounded, ticker, type Plan } from "./chat/intent.ts";

export type PlannerKey = Readonly<{
  provider: "anthropic" | "openai" | "openrouter";
  apiKey: string;
}>;

const claude = "claude-haiku-5-5";
const gpt = "gpt-5.4-mini-2026-03-17";
const claudeApi = "https://api.anthropic.com";
const gptApi = "https://api.openai.com/v1";
// Use the planner's JSON schema directly across SDKs with different Zod peers.
// The provider APIs accept the object schema without a draft declaration.
const schema: Record<string, unknown> = { ...responseFormat.json_schema.schema };
delete schema.$schema;
const deadline = 8000;
const unavailable = "Your AI provider couldn’t answer. Check your key and provider access.";

class ProviderError extends Error {
  override readonly name = "ProviderError";
}

// The caller supplies one authorized account's stored key. There is no service
// credential, provider selection, or hosted credit reservation in this path.
export async function planWithKey(
  key: PlannerKey,
  message: string,
  lastCoin: string | null = null,
): Promise<Plan> {
  try {
    if (!matchesProvider(key)) {
      return clarify("Check the API key for your selected provider.");
    }
    const text = message.trim().replace(/ +/g, " ");
    const refused = validate(text, key.apiKey);
    if (refused) {
      return refused;
    }
    if (/\bsk-/i.test(text)) {
      return clarify("Never share API keys in chat.");
    }
    const coin =
      lastCoin && (ticker.test(lastCoin) || COIN_TYPE.test(lastCoin) || isSuiAddress(lastCoin))
        ? lastCoin
        : null;
    const candidate = await propose(key, text, !!coin, AbortSignal.timeout(deadline));
    const result = proposal.safeParse(candidate);
    return result.success ? grounded(text, result.data, coin) : clarify(unavailable);
  } catch {
    // SDK errors can include the original request, provider output or part of a key.
    return clarify(unavailable);
  }
}

export function matchesProvider({ provider, apiKey }: PlannerKey): boolean {
  if (typeof apiKey !== "string" || !/^sk-[A-Za-z0-9_-]{17,509}$/.test(apiKey)) {
    return false;
  }
  if (apiKey.startsWith("sk-ant-")) {
    return provider === "anthropic";
  }
  if (apiKey.startsWith("sk-or-")) {
    return provider === "openrouter";
  }
  return provider === "openai" && /^sk-proj-[A-Za-z0-9_-]{20,}$/.test(apiKey);
}

async function propose(
  { provider, apiKey }: PlannerKey,
  text: string,
  hasLastCoin: boolean,
  signal: AbortSignal,
) {
  if (provider === "openrouter") {
    const result = await classify(text, hasLastCoin, apiKey, signal, "haiku");
    return result?.candidate;
  }
  const input = JSON.stringify({ text, hasLastCoin });
  return provider === "anthropic"
    ? anthropic(apiKey, input, signal)
    : openai(apiKey, input, signal);
}

async function anthropic(apiKey: string, input: string, signal: AbortSignal) {
  const client = new Anthropic({
    apiKey,
    baseURL: claudeApi,
    webhookKey: null,
    openTelemetry: false,
    maxRetries: 0,
    timeout: deadline,
    logLevel: "off",
    fetch: providerFetch(claudeApi + "/v1/messages", apiKey, signal),
  });
  const result = await client.messages.create(
    {
      model: claude,
      max_tokens: 320,
      thinking: { type: "disabled" },
      system: prompt,
      messages: [{ role: "user", content: input }],
      output_config: { format: { type: "json_schema", schema } },
    },
    { signal },
  );
  if (
    result.model !== claude ||
    result.stop_reason !== "end_turn" ||
    result.content.length !== 1 ||
    result.content[0]?.type !== "text"
  ) {
    return null;
  }
  return parseCandidate(result.content[0].text);
}

async function openai(apiKey: string, input: string, signal: AbortSignal) {
  const client = new OpenAI({
    apiKey,
    baseURL: gptApi,
    organization: null,
    project: null,
    adminAPIKey: null,
    webhookSecret: null,
    maxRetries: 0,
    timeout: deadline,
    logLevel: "off",
    fetch: providerFetch(gptApi + "/responses", apiKey, signal),
  });
  const result = await client.responses.create(
    {
      model: gpt,
      store: false,
      max_output_tokens: 320,
      reasoning: { effort: "none" },
      instructions: prompt,
      input,
      text: { format: { type: "json_schema", name: "blast_plan", strict: true, schema } },
    },
    { signal },
  );
  const [message] = result.output;
  if (
    result.model !== gpt ||
    result.status !== "completed" ||
    result.error ||
    result.output.length !== 1 ||
    message?.type !== "message" ||
    message.status !== "completed" ||
    message.role !== "assistant" ||
    message.phase === "commentary" ||
    message.content.length !== 1 ||
    message.content[0]?.type !== "output_text"
  ) {
    return null;
  }
  return parseCandidate(message.content[0].text);
}

function parseCandidate(text: string): unknown {
  return text.length <= 1024 ? JSON.parse(text) : null;
}

// Both SDKs support custom headers via the process environment. Forward only
// the pinned SDK endpoint and this request's own credentials. Bound errors and
// successful bodies before the SDK has an opportunity to buffer them.
function providerFetch(endpoint: string, apiKey: string, signal: AbortSignal) {
  return async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    const authorization = request.headers.get("authorization");
    if (
      request.url !== endpoint ||
      request.method !== "POST" ||
      authorization !== "Bearer " + apiKey
    ) {
      throw new ProviderError();
    }
    const headers = new Headers({ authorization, "content-type": "application/json" });
    if (endpoint === claudeApi + "/v1/messages") {
      // Match the protocol used by the pinned Anthropic SDK.
      headers.set("anthropic-version", "2026-10-21");
    }
    const body = await readBoundedText(request, 4096, { signal, fatal: true });
    if (!body) {
      throw new ProviderError();
    }
    const response = await fetch(endpoint, {
      method: "POST",
      headers,
      body,
      signal,
      cache: "no-store",
      redirect: "error",
      credentials: "omit",
    });
    if (!response.ok || response.redirected) {
      await response.body?.cancel();
      throw new ProviderError();
    }
    const data = await readBoundedText(response, 16_384, { signal, fatal: true });
    if (!data) {
      throw new ProviderError();
    }
    return new Response(data, { headers: { "content-type": "application/json" } });
  };
}
