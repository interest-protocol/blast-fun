import { z } from "zod";
import { proposal, usage } from "./agent-model.ts";

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const launch = z.string().regex(/^0x[a-f0-9]{64}$/);
const command = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("ready") }),
  z.strictObject({
    kind: z.literal("answer"),
    model: z.enum(["haiku", "deepseek"]),
    text: z.string().min(1).max(384),
    evidence: z.string().max(1200),
  }),
  z.strictObject({
    kind: z.literal("plan"),
    model: z.enum(["haiku", "deepseek"]),
    text: z.string().min(1).max(384),
  }),
  z.strictObject({ kind: z.literal("focus"), launch: launch.nullable() }),
  z.strictObject({ kind: z.literal("launch") }),
  z.strictObject({ kind: z.literal("revoke") }),
]);

export type WakeScope = "poller" | "revoke";
export const signatureDomain = (scope: WakeScope) => "wake-v2/" + scope;

export const envelope = z.strictObject({
  version: z.literal(2),
  actor: digest,
  event: digest,
  at: z.int().positive(),
  command,
});
export const planReply = z.union([
  z.strictObject({ candidate: proposal.nullable(), usage, lastCoin: launch.nullable() }),
  z.strictObject({ candidate: z.null(), usage: z.null(), lastCoin: z.null() }),
]);
export const accepted = z.strictObject({ accepted: z.boolean() });
export type Command = z.infer<typeof command>;
export type Wake = z.infer<typeof envelope>;

const answerText = z.string().min(1).max(1800);
export const answerFrame = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("draft"), text: answerText }),
  z.strictObject({ kind: z.literal("rejected") }),
  z.strictObject({ kind: z.literal("unknown") }),
  z.strictObject({
    kind: z.literal("done"),
    text: answerText.nullable(),
    usage,
  }),
]);
export type AnswerFrame = z.infer<typeof answerFrame>;
export type AnswerCommand = Extract<Command, { kind: "answer" }>;
