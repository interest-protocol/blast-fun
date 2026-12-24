import { readChatEvent, refusalSchema, type ChatEvent, type ChatRequest, type Refusal } from "@blast/core/modules/assistant/contract.ts";
import { createParser } from "eventsource-parser";

import { socialRequestAuth, type AccessTokenSource } from "#web/components/social/social-fetch.ts";
import { gatedFetch } from "#web/lib/api-gate-client.ts";

import type { Failure } from "./chat-state.ts";

export const CHAT_PATH = "/api/agent/chat";

/** The agent says something at least every 15 seconds (docs/social/assistant.md). Ours: twice missed is a dead line. */
const SILENCE_MS = 40_000;

const LOST: Failure = { why: "lost" };
/** The same turn would bring the same words again, so asking again starts a new one. */
const UNREADABLE: Failure = { why: "unavailable" };

const REFUSED: Partial<Record<Refusal, Failure["why"]>> = { unauthorized: "signIn", notAdmitted: "notAdmitted", busy: "busy" };

async function refusal(response: Response): Promise<Failure> {
  const refused = refusalSchema.safeParse(await response.json().catch(() => null));
  return { why: (refused.success && REFUSED[refused.data.kind]) || (response.status === 401 ? "signIn" : "unavailable") };
}

/** Hands on the events of a stream until its last one. Null when that came, else why there is no answer. */
async function readEvents(body: ReadableStream<Uint8Array>, onEvent: (event: ChatEvent) => void, heard: () => void): Promise<Failure | null> {
  let ended = false;
  let failure: Failure | null = null;
  const parser = createParser({
    onEvent({ data }) {
      if (ended) return;
      try {
        const event = readChatEvent(JSON.parse(data));
        if (!event) return;
        ended = event.kind === "done" || event.kind === "failed";
        onEvent(event);
      } catch {
        ended = true;
        failure = UNREADABLE;
      }
    },
  });
  const reader = body.getReader();
  const decoder = new TextDecoder();
  while (!ended) {
    const { done, value } = await reader.read();
    if (done) return LOST;
    heard();
    parser.feed(decoder.decode(value, { stream: true }));
  }
  return failure;
}

/**
 * Sends one question and hands on its events. Null once the agent ended the turn itself, else why there
 * is no answer. Aborting `signal` closes the stream, and that stops the agent's work.
 */
export async function askAgent(request: ChatRequest, { getAccessToken, onEvent, signal, fetcher = gatedFetch, silenceMs = SILENCE_MS }: Readonly<{
  getAccessToken?: AccessTokenSource;
  onEvent: (event: ChatEvent) => void;
  signal: AbortSignal;
  fetcher?: typeof fetch;
  silenceMs?: number;
}>): Promise<Failure | null> {
  const line = new AbortController();
  const hangUp = () => line.abort();
  let silence = setTimeout(hangUp, silenceMs);
  signal.addEventListener("abort", hangUp, { once: true });
  try {
    const auth = await socialRequestAuth(getAccessToken);
    if (!auth || signal.aborted) return LOST;
    const response = await fetcher(CHAT_PATH, {
      method: "POST",
      cache: "no-store",
      credentials: auth.credentials,
      headers: { ...auth.headers, accept: "text/event-stream", "content-type": "application/json" },
      body: JSON.stringify(request),
      signal: line.signal,
    });
    if (!response.ok) return await refusal(response);
    if (!response.body) return LOST;
    return await readEvents(response.body, onEvent, () => {
      clearTimeout(silence);
      silence = setTimeout(hangUp, silenceMs);
    });
  } catch {
    return LOST;
  } finally {
    clearTimeout(silence);
    signal.removeEventListener("abort", hangUp);
    line.abort();
  }
}
