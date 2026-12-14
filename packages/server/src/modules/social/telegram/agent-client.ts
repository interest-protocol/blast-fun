import { readAnswer, unknownAnswer, type Answer } from "./answer-stream.ts";
import type { Model } from "./agent-model.ts";
import { createHmac, randomUUID } from "node:crypto";
import { readBoundedText } from "../../../lib/web-security/request-body.ts";
import { accepted, envelope, planReply, type Command } from "./agent-wire.ts";

export type AgentClient = NonNullable<ReturnType<typeof createAgentClient>>;

export function createAgentClient(
  env: Readonly<Record<string, string | undefined>>,
  transport = fetch,
) {
  const url = env.BLAST_AGENT_URL;
  const secret = env.BLAST_AGENT_SECRET;
  const clientId = env.BLAST_AGENT_ACCESS_CLIENT_ID;
  const clientSecret = env.BLAST_AGENT_ACCESS_CLIENT_SECRET;
  if (!url && !secret && !clientId && !clientSecret) return undefined;
  if (
    !clientId ||
    !/^[a-zA-Z0-9_.-]{1,256}$/.test(clientId) ||
    !clientSecret ||
    !/^[!-~]{16,256}$/.test(clientSecret) ||
    clientSecret === secret ||
    clientId === clientSecret ||
    !secret ||
    !/^[a-f0-9]{64}$/.test(secret) ||
    !url ||
    !/^https:\/\/[a-z0-9.-]+\/v1\/wake$/.test(url)
  ) {
    throw new Error("INVALID_AGENT_CONFIGURATION");
  }
  const sign = (purpose: string, input: string) =>
    createHmac("sha256", secret)
      .update(purpose + "\n" + input)
      .digest("hex");
  async function request(grant: string, key: string, command: Command) {
    const actor = sign("actor", grant);
    // One Telegram message can generate either a plan or an answer, never both.
    const action = command.kind === "answer" ? "plan" : command.kind;
    const body = JSON.stringify(
      envelope.parse({
        version: 1,
        actor,
        event: sign("event", actor + "/" + action + "/" + key),
        at: Date.now(),
        command,
      }),
    );
    if (Buffer.byteLength(body) > 4096) {
      throw new Error("INVALID_AGENT_INPUT");
    }
    const signal = AbortSignal.timeout(
      command.kind === "answer" ? 25_000 : command.kind === "plan" ? 11_000 : 2_500,
    );
    const response = await transport(url!, {
      method: "POST",
      redirect: "error",
      cache: "no-store",
      signal,
      body,
      headers: {
        "content-type": "application/json",
        "x-blast-signature": sign("wake-v1", body),
        "cf-access-client-id": clientId!,
        "cf-access-client-secret": clientSecret!,
      },
    });
    if (!response.ok || response.redirected) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error("AGENT_UNAVAILABLE");
    }
    return { response, signal };
  }

  async function send(grant: string, key: string, command: Command): Promise<unknown> {
    const { response, signal } = await request(grant, key, command);
    const result = await readBoundedText(response, 4096, { signal, fatal: true });
    if (!result) throw new Error("INVALID_AGENT_REPLY");
    return JSON.parse(result);
  }

  return {
    async ready() {
      return accepted.parse(await send("health", randomUUID(), { kind: "ready" })).accepted;
    },
    async plan(grant: string, messageId: number, text: string, model: Model) {
      return planReply.parse(await send(grant, String(messageId), { kind: "plan", text, model }));
    },
    async answer(
      grant: string,
      messageId: number,
      text: string,
      evidence: string,
      onDraft: (text: string) => Promise<void>,
      model: Model,
    ): Promise<Answer> {
      try {
        const { response, signal } = await request(grant, String(messageId), {
          kind: "answer",
          text,
          evidence,
          model,
        });
        return await readAnswer(response, signal, onDraft);
      } catch {
        return unknownAnswer();
      }
    },
    async focus(grant: string, launch: string | null) {
      return accepted.parse(await send(grant, randomUUID(), { kind: "focus", launch })).accepted;
    },
    async launch(grant: string, id: string) {
      return accepted.parse(await send(grant, id, { kind: "launch" })).accepted;
    },
    async revoke(grant: string) {
      return accepted.parse(await send(grant, "disconnect", { kind: "revoke" })).accepted;
    },
  };
}
