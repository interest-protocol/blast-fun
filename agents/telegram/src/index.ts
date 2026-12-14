import { Agent, getAgentByName } from "agents";
import * as Effect from "effect/Effect";
import * as Data from "effect/Data";
import { readBoundedText } from "../../../packages/server/src/lib/web-security/request-body.ts";
import {
  answerTopics,
  streamAnswer,
} from "../../../packages/server/src/modules/social/telegram/answer-model.ts";
import {
  envelope,
  signatureDomain,
  type AnswerCommand,
  type AnswerFrame,
  type Wake,
} from "../../../packages/server/src/modules/social/telegram/agent-wire.ts";
import { classify } from "../../../packages/server/src/modules/social/telegram/agent-model.ts";

interface Env {
  ASSISTANTS: DurableObjectNamespace<BlastAssistant>;
  BLAST_AGENT_SECRET: string;
  BLAST_AGENT_REVOKE_SECRET: string;
  BLAST_AGENT_ACCESS_AUD: string;
  OPENROUTER_API_KEY: string;
}

type Topic = { at: number; tags: string[] };
type Memory = {
  launch: string | null;
  changed: number;
  revoked: boolean;
  epoch?: number;
  history?: Topic[];
};
const topicTtl = 300_000;
const unbilled = { candidate: null, usage: null, lastCoin: null };
const streamHeaders = {
  "content-type": "text/event-stream",
  "cache-control": "no-store, no-transform",
};
const event = (frame: AnswerFrame) => "data: " + JSON.stringify(frame) + "\n\n";

class WakeError extends Data.TaggedError("WakeError")<{ status: number }> {}
const reject = (status: number) => new WakeError({ status });

const validKey = (key: string) => /^[a-f0-9]{64}$/.test(key);
const authenticate = Effect.fnUntraced(function* (request: Request, env: Env) {
  const scope = request.headers.get("x-blast-scope");
  if (scope !== "poller" && scope !== "revoke") return yield* reject(401);
  const poller = env.BLAST_AGENT_SECRET;
  const revoke = env.BLAST_AGENT_REVOKE_SECRET;
  if (!validKey(poller) || !validKey(revoke) || poller === revoke) return yield* reject(503);
  const secret = scope === "poller" ? poller : revoke;
  const hex = request.headers.get("x-blast-signature");
  if (!hex || !validKey(hex)) return yield* reject(401);
  const raw = yield* Effect.tryPromise({
    try: (signal) => readBoundedText(request, 4096, { signal, fatal: true }),
    catch: () => reject(400),
  });
  if (!raw) return yield* reject(400);
  const valid = yield* Effect.tryPromise({
    try: async () => {
      const key = await crypto.subtle.importKey(
        "raw",
        Buffer.from(secret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["verify"],
      );
      return crypto.subtle.verify(
        "HMAC",
        key,
        Buffer.from(hex, "hex"),
        Buffer.from(signatureDomain(scope) + "\n" + raw),
      );
    },
    catch: () => reject(401),
  });
  if (!valid) return yield* reject(401);
  const wake = yield* Effect.try({
    try: () => envelope.parse(JSON.parse(raw)),
    catch: () => reject(400),
  });
  if (scope === "revoke" && wake.command.kind !== "revoke") return yield* reject(403);
  if (Math.abs(Date.now() - wake.at) > 30_000) return yield* reject(401);
  return wake;
});

export class BlastAssistant extends Agent<Env, Memory> {
  override initialState: Memory = { launch: null, changed: 0, revoked: false };

  // Only one upstream generation per grant. Forget and revoke can still interrupt a turn.
  private generating = false;

  // Commit a receipt before asynchronous work. Ambiguous failures never repeat a model call.
  private claim(wake: Wake) {
    const db = this.ctx.storage.sql;
    db.exec("CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, expires INTEGER NOT NULL)");
    db.exec("CREATE INDEX IF NOT EXISTS receipts_expiry ON receipts(expires)");
    db.exec("DELETE FROM receipts WHERE expires <= ?", Date.now());
    const retention = wake.command.kind === "launch" ? 86_400_000 : 300_000;
    return (
      db
        .exec(
          "INSERT OR IGNORE INTO receipts VALUES (?, ?) RETURNING id",
          wake.event,
          Date.now() + retention,
        )
        .toArray().length === 1
    );
  }

  expireFocus(changed: number) {
    if (this.state.changed === changed && this.state.launch)
      this.setState({ ...this.state, launch: null });
  }

  private async updateFocus(launch: string | null, at: number) {
    const epoch = this.state.epoch;
    if (at < this.state.changed) return { accepted: false };
    if (launch) await this.schedule(301, "expireFocus", at);
    if (
      this.state.revoked ||
      at < this.state.changed ||
      (at === this.state.changed && epoch !== this.state.epoch)
    )
      return { accepted: false };
    this.setState({ revoked: false, changed: at, launch, epoch: (this.state.epoch ?? 0) + 1 });
    return { accepted: true };
  }

  expireTopics() {
    const history = this.recentTopics();
    if (this.state.history && history.length !== this.state.history.length) {
      this.setState({ ...this.state, history });
    }
  }

  private recentTopics() {
    return (this.state.history ?? []).filter((entry) => Date.now() - entry.at < topicTtl);
  }

  private answer(command: AnswerCommand, at: number, apiKey: string) {
    const { changed, epoch } = this.state;
    const current = () => !this.state.revoked && this.state.epoch === epoch && at >= changed;
    const topics = this.recentTopics().map((entry) => entry.tags);
    const encoder = new TextEncoder();
    // At most eight bounded drafts and one terminal frame. A stalled reader must
    // not keep the actor alive waiting for a writer to drain after generation.
    let output: ReadableStreamDefaultController<Uint8Array> | undefined;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        output = controller;
      },
      cancel() {
        output = undefined;
      },
    });
    const transmit = (frame: AnswerFrame) => output?.enqueue(encoder.encode(event(frame)));

    const run = Effect.tryPromise({
      try: async (signal): Promise<AnswerFrame> => {
        if (!current()) {
          return { kind: "rejected" };
        }
        const result = await streamAnswer(command, topics, apiKey, signal, (text) => {
          if (current()) {
            transmit({ kind: "draft", text });
          }
        });
        if (!result.usage) {
          return { kind: "rejected" };
        }
        return { kind: "done", text: result.text, usage: result.usage };
      },
      catch: () => reject(502),
    }).pipe(Effect.timeout(18_000));

    this.generating = true;
    this.ctx.waitUntil(
      Effect.runPromise(run)
        .catch((): AnswerFrame => ({ kind: "unknown" }))
        .then(async (frame) => {
          this.generating = false;
          if (!output) return;
          if (frame.kind === "done" && !current()) {
            frame.text = null;
          }
          transmit(frame);
          output.close();

          // The caller needs EOF to settle the receipt. Memory is best effort after delivery.
          if (frame.kind !== "done" || !frame.text || !current()) {
            return;
          }
          const tags = answerTopics(command.text, frame.text);
          if (!tags.length) {
            return;
          }
          const savedAt = Date.now();
          await this.schedule(301, "expireTopics", null);
          if (current() && Date.now() - savedAt < topicTtl) {
            const history = [...this.recentTopics(), { at: savedAt, tags }].slice(-2);
            this.setState({ ...this.state, history });
          }
        })
        .catch(() => undefined),
    );
    return new Response(stream, { headers: streamHeaders });
  }

  async wake(input: Wake) {
    const { command, at } = input;
    if (command.kind === "ready") {
      const row = this.ctx.storage.sql.exec("SELECT 1 AS ok").one();
      return { accepted: row.ok === 1 && !!this.env.OPENROUTER_API_KEY?.trim() };
    }
    if (Math.abs(Date.now() - at) > 30_000) return { accepted: false };
    if (command.kind === "revoke") {
      // The persisted tombstone is the receipt. An authenticated retry can finish
      // cleanup after a lost response, even if this actor never had any turns.
      if (!this.state.revoked) this.setState({ revoked: true, changed: at, launch: null });
      this.ctx.storage.sql.exec("DROP TABLE IF EXISTS receipts");
      return { accepted: true };
    }
    if (this.state.revoked || !this.claim(input)) return { accepted: false };
    if (command.kind === "launch") return { accepted: true };
    if (command.kind === "focus") return this.updateFocus(command.launch, at);

    const apiKey = this.env.OPENROUTER_API_KEY?.trim();
    if (this.generating || at < this.state.changed || !apiKey || command.text.includes(apiKey)) {
      // Only a new, claimed request known never to have reached a provider can release a hold.
      return command.kind === "answer"
        ? new Response(event({ kind: "rejected" }), { headers: streamHeaders })
        : unbilled;
    }
    if (command.kind === "answer") return this.answer(command, at, apiKey);
    return this.plan(command, apiKey);
  }

  private async plan(command: Extract<Wake["command"], { kind: "plan" }>, apiKey: string) {
    const { launch, changed, epoch } = this.state;
    const lastCoin = Date.now() - changed < topicTtl ? launch : null;
    const plan = Effect.tryPromise({
      try: (signal) => classify(command.text, Boolean(lastCoin), apiKey, signal, command.model),
      catch: () => reject(502),
    }).pipe(
      Effect.timeout(8_000),
      Effect.catch(() => Effect.succeed(null)),
    );
    this.generating = true;
    const result = await Effect.runPromise(plan).finally(() => {
      this.generating = false;
    });
    if (!result) return { accepted: false };
    if (!result.usage) return unbilled;
    const current =
      !this.state.revoked &&
      this.state.epoch === epoch &&
      (!lastCoin || (this.state.launch === lastCoin && Date.now() - changed < topicTtl));
    return {
      ...result,
      candidate: current ? result.candidate : null,
      lastCoin: current ? lastCoin : null,
    };
  }
}

const dispatch = Effect.fnUntraced(function* (request: Request, env: Env) {
  const input = yield* authenticate(request, env).pipe(Effect.timeout(2_000));
  const result = yield* Effect.tryPromise({
    try: async () => {
      const agent = await getAgentByName(env.ASSISTANTS, input.actor);
      return agent.wake(input);
    },
    catch: () => reject(503),
  });
  if (result instanceof Response) {
    return result;
  }
  return Response.json(result, { headers: { "cache-control": "no-store" } });
});

export default {
  fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (
      request.method !== "POST" ||
      url.protocol !== "https:" ||
      url.pathname !== "/v1/wake" ||
      url.search
    )
      return new Response(null, { status: 404 });
    // Cloudflare supplies this context only for authenticated invocations. Never trust a client header.
    if (!env.BLAST_AGENT_ACCESS_AUD || ctx.access?.aud !== env.BLAST_AGENT_ACCESS_AUD)
      return new Response(null, { status: 403 });
    return Effect.runPromise(
      dispatch(request, env).pipe(
        Effect.catch((error) =>
          Effect.succeed(
            new Response(null, { status: error._tag === "WakeError" ? error.status : 408 }),
          ),
        ),
      ),
    );
  },
} satisfies ExportedHandler<Env>;
