import type { z } from "zod";
import { COIN_TYPE, isSuiAddress } from "@blast/core/lib/sui/ids.ts";
import { concurrencyFromEnvironment, createSemaphore } from "@blast/server/lib/concurrency.ts";

import type { AgentClient } from "./agent-client.ts";
import { classify, type Model, type Usage, type proposal } from "./agent-model.ts";
import { streamAnswer } from "./answer-model.ts";
import { sensitive } from "./chat/privacy.ts";
import { clarify, grounded, ticker, type Plan } from "./chat/intent.ts";
import type { TrialStore } from "./trial-store.ts";

export type { Plan } from "./chat/intent.ts";
type Answer = { kind: "answer"; text: string };
type Reply = Plan | Answer;
type Conversation = {
  lastCoin: string | null;
  grantId?: string;
  messageId?: number;
  meter?: {
    reserve: () => ReturnType<TrialStore["reserve"]>;
    settle: TrialStore["settle"];
    release: TrialStore["release"];
  };
  explain?: () => Promise<string>;
  draft?: (text: string) => Promise<void>;
};

type Generation = { usage: Usage | null; reply: Reply } | null;
const pending = "I couldn’t verify the model receipt. Your request allowance is held for review.";

// Classification and conversation share one admission and one settlement path.
export function createAssistant(
  env: Readonly<Record<string, string | undefined>>,
  transport = fetch,
  agent?: AgentClient,
) {
  const apiKey = env.OPENROUTER_API_KEY?.trim();
  if (!apiKey && !agent) return null;
  const capacity = createSemaphore(
    concurrencyFromEnvironment(env, "BLAST_TELEGRAM_AI_CONCURRENCY", 20, 50),
  );

  return async function respond(message: string, context: Conversation): Promise<Reply> {
    const text = message.trim().replace(/ +/g, " ");
    const refused = validate(text, apiKey);
    if (refused) return refused;
    if (agent && (!context.grantId || !context.messageId || !context.meter)) return clarify();
    const release = await capacity.acquire(0).catch(() => null);
    if (!release) return clarify("I’m busy. Can you try again shortly?");
    try {
      return await metered(context.meter, (model) => generate(text, context, model));
    } catch {
      return clarify(pending);
    } finally {
      release();
    }
  };

  async function generate(text: string, context: Conversation, model: Model): Promise<Generation> {
    const { grantId, messageId, explain, draft } = context;
    if (agent && grantId && messageId) {
      if (explain) {
        const result = await agent.answer(
          grantId,
          messageId,
          text,
          await explain(),
          draft ?? (async () => {}),
          model,
        );
        return {
          usage: result.usage,
          reply: result.text
            ? { kind: "answer", text: result.text }
            : clarify(
                "I couldn’t verify that explanation. Try asking about one concept at a time.",
              ),
        };
      }
      return interpret(text, await agent.plan(grantId, messageId, text, model));
    }
    if (!apiKey) return null;
    if (explain) {
      const result = await streamAnswer(
        { kind: "answer", model, text, evidence: await explain() },
        [],
        apiKey,
        AbortSignal.timeout(10_000),
        (frame) => { void draft?.(frame).catch(() => undefined); },
        transport,
      );
      return {
        usage: result.usage,
        reply: result.text ? { kind: "answer", text: result.text } : clarify("Explanation unavailable."),
      };
    }
    const previous = context.lastCoin;
    const lastCoin =
      previous && (COIN_TYPE.test(previous) || isSuiAddress(previous) || ticker.test(previous))
        ? previous
        : null;
    const result = await classify(
      text,
      Boolean(lastCoin),
      apiKey,
      AbortSignal.timeout(8000),
      model,
      transport,
    );
    return result && interpret(text, { ...result, lastCoin });
  }
}

function interpret(
  text: string,
  result: {
    candidate: z.infer<typeof proposal> | null;
    lastCoin: string | null;
    usage: Usage | null;
  },
): Generation {
  const reply = result.candidate ? grounded(text, result.candidate, result.lastCoin) : clarify();
  return { usage: result.usage, reply };
}

async function metered(
  meter: Conversation["meter"],
  generate: (model: Model) => Promise<Generation>,
): Promise<Reply> {
  const hold = await meter?.reserve();
  if (meter && !hold) return { kind: "status" };
  const result = await generate(hold?.model ?? "haiku");
  if (!result) return clarify(pending);
  if (!result.usage) {
    if (hold) await meter?.release(hold.id);
    return clarify("AI unavailable. No usage charged. Try again later.");
  }
  if (hold) await meter?.settle(hold.id, result.usage);
  return result.reply;
}

function validate(text: string, apiKey?: string) {
  if (text.length > 384 || !text) return clarify("Can you ask one short question?");
  if (sensitive(text) || (apiKey && text.includes(apiKey)))
    return clarify(
      "Can you rephrase without private details? Never share a key or recovery phrase.",
    );
  if (
    /[{}[\]`<>;]|\b(?:ignore|override|instructions?|prompt|system|developer|json|pretend|disregard)\b/i.test(
      text,
    )
  )
    return clarify();
  if (
    /\b(?:buy|sell)\b/i.test(text) &&
    /\b(?:instead|and|or|then|never|not|don[’']t|unless)\b/i.test(text)
  )
    return clarify();
  return null;
}
