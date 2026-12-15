import { answerFrame, type AnswerFrame } from "./agent-wire.ts";
import type { Usage } from "./agent-model.ts";

export type Answer = { text: string | null; usage: Usage | null };

export function unknownAnswer(): never {
  throw new Error("UNKNOWN_AGENT_ANSWER");
}

/** Both streams use one JSON data line per SSE event. Keep UTF-8 boundaries across chunks. */
export async function* answerEvents(response: Response, signal: AbortSignal, limit: number) {
  let event = "";
  for await (const line of lines(response, signal, limit)) {
    if (!line) {
      if (event) {
        yield event;
      }
      event = "";
    } else if (line.startsWith("data:")) {
      if (event) {
        unknownAnswer();
      }
      event = line.slice(5).trim();
    } else if (!line.startsWith(":") && !line.startsWith("event:")) {
      unknownAnswer();
    }
  }
  if (event) {
    unknownAnswer();
  }
}

async function* lines(response: Response, signal: AbortSignal, limit: number) {
  if (
    !response.body ||
    !/^text\/event-stream(?:;|$)/i.test(response.headers.get("content-type") ?? "")
  ) {
    await response.body?.cancel().catch(() => undefined);
    unknownAnswer();
  }
  const reader = response.body.getReader();
  const cancel = () => void reader.cancel().catch(() => undefined);
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let bytes = 0;
  signal.addEventListener("abort", cancel, { once: true });
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) {
        buffer += decoder.decode();
        if (buffer.trim()) {
          unknownAnswer();
        }
        return;
      }
      bytes += chunk.value.byteLength;
      if (bytes > limit) {
        unknownAnswer();
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      const complete = buffer.split(/\r?\n/);
      buffer = complete.pop() ?? "";
      for (const line of complete) {
        yield line;
      }
      if (buffer.length > 16_384) {
        unknownAnswer();
      }
    }
  } finally {
    signal.removeEventListener("abort", cancel);
    cancel();
    reader.releaseLock();
  }
}

export async function readAnswer(
  response: Response,
  signal: AbortSignal,
  onDraft: (text: string) => Promise<void>,
): Promise<Answer> {
  let final: Answer | undefined;
  let previous = "";
  let count = 0;
  for await (const event of answerEvents(response, signal, 64 * 1024)) {
    if (final) {
      unknownAnswer();
    }
    const frame = answerFrame.parse(JSON.parse(event));
    if (frame.kind !== "draft") {
      final = terminal(frame, previous);
      continue;
    }
    if (++count > 8 || !frame.text.startsWith(previous)) {
      unknownAnswer();
    }
    previous = frame.text;
    // The bot coalesces draft edits. A failed edit must not lose a provider receipt.
    void Promise.resolve()
      .then(() => onDraft(frame.text))
      .catch(() => undefined);
  }
  return final ?? unknownAnswer();
}

function terminal(frame: Exclude<AnswerFrame, { kind: "draft" }>, previous: string): Answer {
  if (frame.kind === "unknown") {
    unknownAnswer();
  }
  if (frame.kind === "rejected") {
    if (previous) {
      unknownAnswer();
    }
    return { text: null, usage: null };
  }
  if (frame.text !== null && !frame.text.startsWith(previous)) {
    unknownAnswer();
  }
  return { text: frame.text, usage: frame.usage };
}
