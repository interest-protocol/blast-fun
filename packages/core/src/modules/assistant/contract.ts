import { z } from "zod";

/**
 * What the website and the Blast Agent's API say to each other. The website draws these answers
 * and nothing else: no agent logic, no wording and no signing lives here. Routes, limits and who
 * may call them are in docs/social/assistant.md.
 *
 * Answers ignore fields they do not know, so the agent can add some without breaking an open tab.
 * Requests are strict, because the agent refuses a field it does not know.
 */

export const ASSISTANT_LIMITS = {
  /** One message, in characters. */
  message: 2_000,
  /** Rows in one table. */
  rows: 50,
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
const time = z.number().int().nonnegative();

/** Where the person is, so "this coin" means the coin on their screen. Never a wallet balance or a name. */
export const pageContextSchema = z.strictObject({
  page: z.enum(["home", "coin", "presale", "profile", "launch", "leaderboard", "agent", "other"]),
  coin: assistantCoinSchema.strict().optional(),
  /** The wallet of the profile on screen. */
  wallet: z.string().max(128).optional(),
});

export const chatRequestSchema = z.strictObject({
  /** Made by the browser. The same id sent twice is one turn and is paid once. */
  turn: z.uuid(),
  /** Null starts a new conversation. */
  conversation: z.uuid().nullable(),
  text: z.string().trim().min(1).max(ASSISTANT_LIMITS.message),
  context: pageContextSchema,
  /** "voice" when any of the words were spoken, also after the person edited them. */
  via: z.enum(["text", "voice"]),
});

/** A coin or wallet the answer names. `n` is its number in this turn, the one a person can type back. */
const namedSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("coin"), n: z.number().int().positive(), coin: assistantCoinSchema, symbol: z.string(), icon: z.url().nullable() }),
  z.object({ kind: z.literal("wallet"), n: z.number().int().positive(), address: z.string(), name: z.string().nullable() }),
]);

/** One table cell. The kind picks the format and the column's alignment; null is "not known", never zero. */
const cellSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("usd"), value: decimal.nullable() }),
  z.object({ kind: z.literal("amount"), value: decimal.nullable(), symbol: z.string() }),
  z.object({ kind: z.literal("count"), value: z.number().nullable() }),
  z.object({ kind: z.literal("change"), bps: z.number().int().nullable() }),
  z.object({ kind: z.literal("share"), bps: z.number().int().nullable() }),
  z.object({ kind: z.literal("time"), at: time.nullable() }),
  z.object({ kind: z.literal("word"), value: z.string().nullable() }),
]);

const tableSchema = z.object({
  kind: z.literal("table"),
  title: z.string(),
  columns: z.array(z.string()).max(6),
  rows: z.array(z.object({
    /** The coin or wallet the row is about, by its number under `names`. */
    n: z.number().int().positive().nullable(),
    label: z.string(),
    cells: z.array(cellSchema).max(6),
    warning: z.string().optional(),
  })).max(ASSISTANT_LIMITS.rows),
  /** What is missing, cut short or old. Always shown with the figures. */
  gaps: z.array(z.string()),
  at: time.optional(),
}).refine(({ columns, rows }) => rows.every(({ cells }) => cells.length === columns.length), "Every row fills every column.");

/** Names the coin and the measure. The website draws its own live chart, so no candles travel here. */
const chartSchema = z.object({
  kind: z.literal("chart"),
  n: z.number().int().positive(),
  measure: z.enum(["marketCap", "price"]),
  interval: z.enum(["1m", "5m", "15m", "1h", "4h", "1d"]),
});

/**
 * A trade the person asked for. It carries no route, price or bytes: a press opens the website's own
 * form with these fields filled in, and only that form quotes, confirms and signs.
 */
const tradeSchema = z.object({
  kind: z.literal("trade"),
  n: z.number().int().positive(),
  side: z.enum(["buy", "sell"]),
  amount: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("exact"), value: decimal, coin: assistantCoinSchema, symbol: z.string() }),
    z.object({ kind: z.literal("percent"), percent: z.number().int().min(1).max(100) }),
    z.object({ kind: z.literal("open") }),
  ]),
});

/** Ready answers. A press sends `say` as the person's next message. */
const choicesSchema = z.object({
  kind: z.literal("choices"),
  options: z.array(z.object({ label: z.string().max(40), say: z.string().max(ASSISTANT_LIMITS.message) })).min(1).max(4),
});

export const chatBlockSchema = z.discriminatedUnion("kind", [tableSchema, chartSchema, tradeSchema, choicesSchema]);

/**
 * One server-sent event of a turn, in this order: `started`, then any of the middle ones, then exactly
 * one `done` or `failed`. In `text`, "[3]" stands for number 3 under `names`, which comes first.
 */
export const chatEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("started"), conversation: z.uuid() }),
  /** What it is looking at, in a few words: "Reading holders of NOGAS". Replaces the one before. */
  z.object({ kind: z.literal("working"), label: z.string().max(80) }),
  z.object({ kind: z.literal("names"), names: z.array(namedSchema).max(ASSISTANT_LIMITS.rows) }),
  z.object({ kind: z.literal("text"), delta: z.string() }),
  z.object({ kind: z.literal("block"), block: chatBlockSchema }),
  z.object({ kind: z.literal("done"), at: time, usedUsd: decimal.nullable(), spoken: z.boolean() }),
  z.object({ kind: z.literal("failed"), why: z.enum(["busy", "noCredits", "keyRefused", "private", "unavailable"]), retryAt: time.optional() }),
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
    names: z.array(namedSchema),
    text: z.string(),
    blocks: z.array(chatBlockSchema),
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

export type AssistantCoin = z.infer<typeof assistantCoinSchema>;
export type PageContext = z.infer<typeof pageContextSchema>;
export type ChatRequest = z.infer<typeof chatRequestSchema>;
export type ChatEvent = z.infer<typeof chatEventSchema>;
export type ChatBlock = z.infer<typeof chatBlockSchema>;
export type ChatNamed = z.infer<typeof namedSchema>;
export type AssistantSettings = z.infer<typeof settingsSchema>;
export type AssistantMe = z.infer<typeof meSchema>;
