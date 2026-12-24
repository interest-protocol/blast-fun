import type { AnswerPart, ChatEvent, ChatRequest, Doing } from "@blast/core/modules/assistant/contract.ts";

/** Why a question got no answer. The last three come from the website: signed out, not invited, or the line broke. */
export type Failure = Readonly<{
  why: Extract<ChatEvent, { kind: "failed" }>["why"] | "signIn" | "notAdmitted" | "lost";
  retryAt?: number;
}>;

export type Turn = Readonly<{
  request: ChatRequest;
  askedAt: number;
  state: "answering" | "done" | "stopped" | "failed";
  doing: Doing;
  parts: readonly AnswerPart[];
  failure?: Failure;
}>;

export type Chat = Readonly<{ conversation: string | null; turns: readonly Turn[] }>;

export const EMPTY_CHAT: Chat = { conversation: null, turns: [] };

export type ChatChange =
  /** `again` is the failed turn this one takes the place of. */
  | Readonly<{ kind: "ask"; request: ChatRequest; at: number; again?: string }>
  | Readonly<{ kind: "event"; turn: string; event: ChatEvent }>
  | Readonly<{ kind: "stop"; turn: string }>
  | Readonly<{ kind: "fail"; turn: string; failure: Failure }>
  | Readonly<{ kind: "clear" }>;

/** The turn being answered. One at a time, and always the last. */
export function answering({ turns }: Chat): Turn | null {
  const last = turns.at(-1);
  return last?.state === "answering" ? last : null;
}

/** The same question once more. A broken line keeps the turn's id, so the agent gives the same answer and it is paid once. */
export function askedAgain({ request, failure }: Turn, newId: () => string): ChatRequest {
  return failure?.why === "lost" ? request : { ...request, turn: newId() };
}

function afterEvent(turn: Turn, event: ChatEvent): Turn {
  switch (event.kind) {
    case "started": return turn;
    case "doing": return { ...turn, doing: event.doing };
    case "answer": return { ...turn, parts: event.parts };
    case "done": return { ...turn, state: "done" };
    case "failed": return failed(turn, event);
  }
}

function failed(turn: Turn, { why, retryAt }: Failure): Turn {
  return { ...turn, state: "failed", parts: [], failure: { why, retryAt } };
}

/** Only the turn being answered changes: what arrives after Stop, or for another turn, is dropped. */
function changed(chat: Chat, id: string, change: (turn: Turn) => Turn): Chat {
  const turn = answering(chat);
  return turn?.request.turn === id ? { ...chat, turns: [...chat.turns.slice(0, -1), change(turn)] } : chat;
}

export function nextChat(chat: Chat, change: ChatChange): Chat {
  switch (change.kind) {
    case "ask": {
      if (answering(chat)) return chat;
      const turns = chat.turns.filter(({ request }) => request.turn !== change.again);
      return { ...chat, turns: [...turns, { request: change.request, askedAt: change.at, state: "answering", doing: { what: "thinking" }, parts: [] }] };
    }
    case "event": {
      const next = changed(chat, change.turn, (turn) => afterEvent(turn, change.event));
      return next !== chat && change.event.kind === "started" ? { ...next, conversation: change.event.conversation } : next;
    }
    case "stop": return changed(chat, change.turn, (turn) => ({ ...turn, state: "stopped" }));
    case "fail": return changed(chat, change.turn, (turn) => failed(turn, change.failure));
    case "clear": return EMPTY_CHAT;
  }
}
