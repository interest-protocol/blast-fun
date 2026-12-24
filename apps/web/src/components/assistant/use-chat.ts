"use client";

import type { ChatRequest, PageContext } from "@blast/core/modules/assistant/contract.ts";
import { useEffect, useReducer, useRef } from "react";

import type { AccessTokenSource } from "#web/components/social/social-fetch.ts";

import { askAgent } from "./agent-client.ts";
import { answering, askedAgain, EMPTY_CHAT, nextChat, type Turn } from "./chat-state.ts";

/** One person's chat in this tab. It asks nothing until they send a question, and leaving the site stops the answer. */
export function useChat(getAccessToken?: AccessTokenSource) {
  const [chat, change] = useReducer(nextChat, EMPTY_CHAT);
  const line = useRef<AbortController | null>(null);
  useEffect(() => () => line.current?.abort(), []);

  async function send(request: ChatRequest, again?: string) {
    line.current?.abort();
    const { signal } = line.current = new AbortController();
    const { turn } = request;
    change({ kind: "ask", request, at: Date.now(), again });
    const failure = await askAgent(request, { getAccessToken, signal, onEvent: (event) => change({ kind: "event", turn, event }) });
    if (failure) change({ kind: "fail", turn, failure });
  }

  return {
    chat,
    ask(text: string, context: PageContext, via: ChatRequest["via"] = "text") {
      if (!answering(chat)) void send({ turn: crypto.randomUUID(), conversation: chat.conversation, text, context, via });
    },
    askAgain(turn: Turn) {
      if (!answering(chat)) void send(askedAgain(turn, () => crypto.randomUUID()), turn.request.turn);
    },
    stop() {
      const turn = answering(chat);
      if (turn) change({ kind: "stop", turn: turn.request.turn });
      line.current?.abort();
    },
    clear() {
      change({ kind: "clear" });
      line.current?.abort();
    },
  };
}

export type ChatControls = ReturnType<typeof useChat>;
