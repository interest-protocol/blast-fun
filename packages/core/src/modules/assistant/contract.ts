import { z } from "zod";

import { socialAddressSchema } from "../social/contracts/primitives.ts";

/**
 * What the website and the Blast Agent's API say to each other. The website draws these answers and
 * nothing else: no agent logic and no signing lives here. Routes, limits and who may call them are in
 * docs/social/assistant.md.
 *
 * Answers ignore fields they do not know, so the agent can add some without breaking an open tab.
 * Requests are strict, because the agent refuses a field it does not know.
 */

export const ASSISTANT_LIMITS = {
  /** One message, in characters. */
  message: 2_000,
  /** Pieces of one answer. */
  parts: 60,
  /** What a person can teach it, in characters. */
  memory: 280,
  /** One voice clip. A browser's recording does not say how long it is, so its size is the real limit. */
  clipSeconds: 60,
  clipBytes: 1024 * 1024,
  clipBitsPerSecond: 32_000,
} as const;

const network = z.union([z.enum(["sui:mainnet", "solana:mainnet"]), z.templateLiteral(["eip155:", z.number().int().positive()])]);

/** A coin is always its chain and its id there: a full type on Sui, an address elsewhere. */
export const assistantCoinSchema = z.object({ network, id: z.string().min(1).max(512) });

/** Exact decimal text, never a float. The website shortens it for display only. */
const decimal = z.string().regex(/^-?\d+(?:\.\d+)?$/);
/** Milliseconds since 1970. */
const time = z.number().int().nonnegative();

/** Where the person is, so "this coin" means the coin on their screen. Never a wallet balance or a name. */
export const pageContextSchema = z.strictObject({
  page: z.enum(["home", "coin", "presale", "profile", "launch", "leaderboard", "agent", "other"]),
  /** On Sui the id is what the coin page's own address holds: a full type, or a Blast launch id. */
  coin: assistantCoinSchema.strict().optional(),
});

export const chatRequestSchema = z.strictObject({
  /** Made by the browser. The same id sent twice is one turn and is paid once. */
  turn: z.uuid(),
  /** Null starts a new conversation. */
  conversation: z.uuid().nullable(),
  text: z.string().trim().min(1).max(ASSISTANT_LIMITS.message),
  context: pageContextSchema,
  /**
   * "voice" when any of the words were spoken, also after the person edited them. "choice" when they
   * pressed a ready answer: the agent wrote those words, so they never run an order by themselves.
   */
  via: z.enum(["text", "voice", "choice"]),
});

/**
 * One figure as people read it: "Market cap", "$4.2M". The agent rounds it, because it also says how sure
 * the figure is. `move` colours what went up or down, or what was won or lost.
 */
const factSchema = z.object({ name: z.string(), value: z.string(), move: z.enum(["up", "down"]).optional() });

/**
 * What the answer found about one coin or wallet, the figure that matters most first. It names no
 * picture: the browser loads any address it is given, and one the agent wrote could carry out what it read.
 */
const factsSchema = z.object({
  kind: z.literal("facts"),
  /** The number a person can type back, "open 2". Left out when it stands alone. */
  n: z.number().int().positive().optional(),
  name: z.string(),
  /** The list it is a row of: "Top holders of JOEY". */
  over: z.string().optional(),
  coin: assistantCoinSchema.optional(),
  /** On Sui only: it links to the wallet's page and can be copied. */
  wallet: socialAddressSchema.optional().catch(undefined),
  facts: z.array(factSchema).max(12),
});

/** What a person must know whatever the answer says: a coin's warning, what is missing, or that figures are old. */
const noteSchema = z.object({ kind: z.literal("note"), about: z.enum(["warning", "missing", "old"]), text: z.string() });

/**
 * A trade the person asked for. It carries no route, price or bytes: a press opens the website's own
 * form, and only that form quotes, confirms and signs.
 */
const tradeSchema = z.object({
  kind: z.literal("trade"),
  side: z.enum(["buy", "sell"]),
  coin: assistantCoinSchema,
  symbol: z.string(),
  amount: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("exact"), value: decimal, coin: assistantCoinSchema, symbol: z.string() }),
    z.object({ kind: z.literal("percent"), percent: z.number().int().min(1).max(100) }),
    z.object({ kind: z.literal("open") }),
  ]),
});

/** Ready answers. A press sends `say` as the person's next message. */
const choicesSchema = z.object({
  kind: z.literal("choices"),
  options: z.array(z.object({ label: z.string().max(40), say: z.string().max(ASSISTANT_LIMITS.message) })).min(1).max(3),
});

/** One piece of an answer, in the order people read them. */
export const answerPartSchema = z.discriminatedUnion("kind", [
  /** The answer itself in one sentence. */
  z.object({ kind: z.literal("headline"), text: z.string() }),
  z.object({ kind: z.literal("words"), text: z.string() }),
  /** Names the facts under it. */
  z.object({ kind: z.literal("title"), text: z.string() }),
  factsSchema,
  noteSchema,
  tradeSchema,
  choicesSchema,
]);

const partKinds: ReadonlySet<unknown> = new Set(answerPartSchema.options.map((option) => option.shape.kind.value));

/** Leaves out a kind of piece this tab is too old to know. A known one that is wrong still fails the answer. */
const answerPartsSchema = z.preprocess(
  (parts) => Array.isArray(parts) ? parts.filter((part) => partKinds.has(part?.kind) || typeof part?.kind !== "string") : parts,
  z.array(answerPartSchema).max(ASSISTANT_LIMITS.parts),
);

/** What it is doing now, as on Telegram. The website words it: "Checking JOEY". */
const doingSchema = z.object({
  what: z.enum(["thinking", "coin", "coins", "own", "wallet", "web", "data", "writing"]).catch("data"),
  /** The coin's ticker. */
  name: z.string().max(17).optional(),
});

/**
 * One server-sent event of a turn: `started`, then any of the middle ones, then exactly one `done` or
 * `failed`. A trade or a choice comes only with the last `answer`.
 */
export const chatEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("started"), conversation: z.uuid() }),
  z.object({ kind: z.literal("doing"), doing: doingSchema }),
  /**
   * The whole answer so far, so it replaces the one before. A shorter one takes words back that failed a
   * later check, and an empty one takes back all of them.
   */
  z.object({ kind: z.literal("answer"), parts: answerPartsSchema }),
  z.object({ kind: z.literal("done"), at: time, usedUsd: decimal.nullable(), spoken: z.boolean() }),
  /** Nothing of the answer stands. */
  z.object({ kind: z.literal("failed"), why: z.enum(["busy", "noCredits", "keyRefused", "private", "unavailable"]).catch("unavailable"), retryAt: time.optional() }),
]);

const providerSchema = z.enum(["openrouter", "anthropic", "openai"]);

export const modelChoiceSchema = z.object({ provider: providerSchema, model: z.string().min(1).max(192) });
export const modelsSchema = z.object({ models: z.array(modelChoiceSchema), next: z.string().nullable() });

const spokenSchema = z.enum(["off", "whenISpeak"]);

export const settingsSchema = z.object({
  /** Its own name, null for "Blast". */
  name: z.string().max(28).nullable(),
  tone: z.enum(["concise", "detailed", "beginner"]),
  buttons: z.boolean(),
  slippageBps: z.number().int().min(1).max(5_000).nullable(),
  /** Null is the model Blast pays for. */
  model: modelChoiceSchema.nullable(),
  /** Spoken replies, one choice with Telegram. A value added later reads as off, so an old tab never plays sound unasked. */
  spoken: spokenSchema.catch("off"),
});

/** Only what changes. */
export const settingsChangeSchema = settingsSchema.extend({ spoken: spokenSchema }).partial().strict();

/**
 * A key travels once, from the field to the agent. No answer ever holds it or part of it, so the
 * page can only say that one is saved and since when.
 */
export const saveKeySchema = z.strictObject({ key: z.string().trim().min(16).max(512) });
export const keyStateSchema = z.object({ provider: providerSchema, addedAt: time, working: z.boolean() });

export const creditsSchema = z.object({
  freeToday: z.object({ used: z.number().int().nonnegative(), limit: z.number().int().nonnegative(), resetsAt: time }),
  leftUsd: decimal,
  /** Newest first, one row a day. */
  days: z.array(z.object({ day: z.iso.date(), messages: z.number().int().nonnegative(), usedUsd: decimal })).max(31),
});

/** Everything the panel and the page open with, in one read. */
export const meSchema = z.object({
  settings: settingsSchema,
  keys: z.array(keyStateSchema),
  credits: creditsSchema.omit({ days: true }),
});

const conversationSchema = z.object({ id: z.uuid(), title: z.string(), from: z.enum(["web", "telegram"]), at: time });

export const historySchema = z.object({ conversations: z.array(conversationSchema), next: z.string().nullable() });

export const conversationTurnsSchema = z.object({
  conversation: conversationSchema,
  turns: z.array(z.object({
    turn: z.string(),
    said: z.string(),
    parts: answerPartsSchema,
    at: time,
  })),
  next: z.string().nullable(),
});

export const toolsSchema = z.object({
  groups: z.array(z.object({
    title: z.string(),
    tools: z.array(z.object({
      name: z.string(),
      about: z.string(),
      /** A message that shows it. A press puts it in the message box and sends nothing. */
      example: z.string(),
      usesCredits: z.boolean(),
    })),
  })),
});

export const memoryItemSchema = z.object({
  id: z.string(),
  text: z.string(),
  /** Told by the person, or picked up from what they said. */
  source: z.enum(["told", "learned"]),
  at: time,
});
export const memorySchema = z.object({ items: z.array(memoryItemSchema) });
export const memoryChangeSchema = z.strictObject({ text: z.string().trim().min(1).max(ASSISTANT_LIMITS.memory) });

/** What a clip said. The words go into the message box; `needsAI` is an account without Blast AI. */
export const heardSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("heard"), text: z.string() }),
  z.object({ kind: z.literal("limit"), resetsAt: time }),
  z.object({ kind: z.enum(["quiet", "tooLong", "needsAI", "unavailable"]) }),
]);

/** Every refusal outside a chat turn. `notAdmitted` is an account without an invite. */
export const refusalSchema = z.object({
  kind: z.enum(["unauthorized", "notAdmitted", "invalid", "missing", "busy", "unavailable", "unconfirmed"]),
});

const eventKinds: ReadonlySet<unknown> = new Set(chatEventSchema.options.map((option) => option.shape.kind.value));

/** Null for a kind of event this tab is too old to know. Throws on a known one that is wrong. */
export function readChatEvent(value: unknown): ChatEvent | null {
  const kind = z.object({ kind: z.string() }).parse(value).kind;
  return eventKinds.has(kind) ? chatEventSchema.parse(value) : null;
}

export type AssistantCoin = z.infer<typeof assistantCoinSchema>;
export type PageContext = z.infer<typeof pageContextSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatEvent = z.infer<typeof chatEventSchema>;
export type AnswerPart = z.infer<typeof answerPartSchema>;
export type Doing = z.infer<typeof doingSchema>;
export type Refusal = z.infer<typeof refusalSchema>["kind"];
export type AssistantSettings = z.infer<typeof settingsSchema>;
export type AssistantMe = z.infer<typeof meSchema>;
