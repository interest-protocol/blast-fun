import type { RedisCommands } from "@blast/core/lib/redis.ts";
import {
  HOME_RANK_MAX_FRAME_BYTES,
  homeRankEvent,
  homeRankKind,
  homeRankSnapshotKey,
  homeRankSnapshotSchema,
  type HomeRankWindow,
} from "@blast/core/modules/social/contracts/home-rank.ts";

type Listener = (frame: Uint8Array) => void;
const unavailable = new TextEncoder().encode("event: home_rank_unavailable\ndata: {}\n\n");

/** One bounded read in flight per hints process, independent of the number of visible tabs. */
export class HomeRankFeed {
  readonly #listeners = new Set<Listener>();
  readonly #redis: RedisCommands;
  readonly #key: string;
  readonly #pollMs: number;
  readonly #kind: ReturnType<typeof homeRankKind>;
  #timer?: ReturnType<typeof setTimeout>;
  #stopped = false;
  #available = false;
  #latest?: { revision: number; json: string; frame: Uint8Array };

  constructor(redis: RedisCommands, namespace: string, pollMs = 1_000, window: HomeRankWindow = "1h") {
    this.#redis = redis;
    this.#key = homeRankSnapshotKey(namespace, window);
    this.#kind = homeRankKind(window);
    this.#pollMs = pollMs;
    void this.#poll();
  }

  subscribe(listener: Listener): void {
    if (this.#stopped || this.#listeners.has(listener)) return;
    this.#listeners.add(listener);
    if (this.#available && this.#latest) listener(this.#latest.frame);
  }

  unsubscribe(listener: Listener): void {
    this.#listeners.delete(listener);
  }

  stop(): void {
    this.#stopped = true;
    clearTimeout(this.#timer);
    this.#listeners.clear();
    this.#available = false;
    this.#latest = undefined;
  }

  async #poll(): Promise<void> {
    try {
      // GETRANGE bounds bytes returned even if a malformed writer stored a huge string.
      const json = await this.#redis.execute(["GETRANGE", this.#key, "0", String(HOME_RANK_MAX_FRAME_BYTES)]);
      if (this.#stopped) return;
      const latest = this.#latest;
      if (latest && json === latest.json) {
        if (!this.#available) this.#deliver(latest.frame);
        return;
      }
      if (typeof json !== "string" || !json || Buffer.byteLength(homeRankEvent(json)) > HOME_RANK_MAX_FRAME_BYTES) {
        return this.#lose();
      }
      const result = homeRankSnapshotSchema.safeParse(JSON.parse(json));
      if (!result.success || result.data.kind !== this.#kind || (latest && result.data.revision <= latest.revision)) return this.#lose();
      // Re-encode the validated projection: only declared public fields cross the socket.
      const frame = new TextEncoder().encode(homeRankEvent(JSON.stringify(result.data)));
      if (frame.byteLength > HOME_RANK_MAX_FRAME_BYTES) return this.#lose();
      this.#latest = { revision: result.data.revision, json, frame };
      this.#deliver(frame);
    } catch {
      this.#lose();
    } finally {
      if (!this.#stopped) this.#timer = setTimeout(() => void this.#poll(), this.#pollMs).unref();
    }
  }

  #lose(): void {
    if (!this.#available) return;
    this.#available = false;
    for (const listener of this.#listeners) listener(unavailable);
  }

  #deliver(frame: Uint8Array): void {
    this.#available = true;
    for (const listener of this.#listeners) listener(frame);
  }
}
