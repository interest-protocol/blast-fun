import type { PartnerCapacity } from "./capacity.ts";
import { RecognitionUnavailable } from "./recognition-store.ts";

type Waiter = {
  signal: AbortSignal;
  operation: () => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
  timer: ReturnType<typeof setTimeout>;
  abort: () => void;
};
type TenantQueue = { keys: Map<string, Waiter[]>; lastKey?: string };

const INTERNAL_LANE = Symbol("internal partner responses");
type ResponseLane = string | typeof INTERNAL_LANE;
type ResponseWaiter = { tenantId: string; keyId: string; grant: () => void };

/**
 * How long an authorized request may wait for its tenant's response slot. A
 * waiter holds no database connection and no visitor's place, and the wait
 * leaves half of the 4 s request deadline for the answer. A constant, because
 * the capacity document's fingerprint must match on every live server:
 * changing the document would refuse partners during a rolling release.
 */
const RESPONSE_WAIT_MS = 2_000;

export class PartnerResponseUnavailable extends RecognitionUnavailable {
  override name = "PartnerResponseUnavailable";
  readonly reason: "response_queue_full" | "response_queue_timeout" | "response_cancelled";

  constructor(reason: PartnerResponseUnavailable["reason"]) {
    super();
    this.reason = reason;
  }
}

/** Two primary workers; fair tenant/key quanta and bounded aggregate queues. */
export class PartnerScheduler {
  #active = 0;
  #cursor = 0;
  #queues = new Map<string, TenantQueue>();
  #activeByTenant = new Map<string, number>();
  #lanes = new Map<ResponseLane, number>();
  #responseQueues = new Map<ResponseLane, Set<ResponseWaiter>>();
  #classifier = 0;
  readonly capacity: PartnerCapacity;
  constructor(capacity: PartnerCapacity) {
    this.capacity = capacity;
    for (const tenant of capacity.tenants)
      this.#queues.set(tenant.id, { keys: new Map() });
  }
  classifier(): () => void {
    if (this.#classifier >= this.capacity.classifierInflight)
      throw new RecognitionUnavailable();
    this.#classifier++;
    let released = false;
    return () => {
      if (!released) {
        released = true;
        this.#classifier--;
      }
    };
  }
  async lane(
    tenantId: string,
    keyId: string,
    signal: AbortSignal,
    internal = false,
  ): Promise<() => void> {
    const tenant = this.capacity.tenants.find((item) => item.id === tenantId);
    if (!tenant) throw new RecognitionUnavailable();
    if (signal.aborted) throw new PartnerResponseUnavailable("response_cancelled");
    const lane = internal ? INTERNAL_LANE : tenantId;
    const maxInflight = Math.floor(
      (internal ? this.capacity.internalMaxInflight : tenant.maxInflight) /
        this.capacity.maxReplicas,
    );
    if ((this.#lanes.get(lane) ?? 0) < maxInflight) return this.#takeLane(lane);

    const queue = this.#responseQueues.get(lane) ?? new Set<ResponseWaiter>();
    let tenantWaiting = 0;
    let keyWaiting = 0;
    for (const waiter of queue) {
      if (waiter.tenantId !== tenantId) continue;
      tenantWaiting++;
      if (waiter.keyId === keyId) keyWaiting++;
    }
    // The shared internal backlog is at most one wave of response work per replica.
    if (
      (internal && queue.size >= maxInflight) ||
      tenantWaiting >= tenant.queueLimit ||
      keyWaiting >= Math.max(1, Math.floor(tenant.queueLimit / 2))
    ) {
      throw new PartnerResponseUnavailable("response_queue_full");
    }

    return new Promise((resolve, reject) => {
      const remove = () => {
        queue.delete(waiter);
        if (!queue.size) this.#responseQueues.delete(lane);
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      };
      const abort = () => {
        remove();
        reject(new PartnerResponseUnavailable("response_cancelled"));
      };
      const waiter = {
        tenantId,
        keyId,
        grant: () => {
          remove();
          resolve(this.#takeLane(lane));
        },
      };
      const timer = setTimeout(() => {
        remove();
        reject(new PartnerResponseUnavailable("response_queue_timeout"));
      }, RESPONSE_WAIT_MS);
      signal.addEventListener("abort", abort, { once: true });
      queue.add(waiter);
      this.#responseQueues.set(lane, queue);
    });
  }

  #takeLane(lane: ResponseLane): () => void {
    this.#lanes.set(lane, (this.#lanes.get(lane) ?? 0) + 1);
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const remaining = this.#lanes.get(lane)! - 1;
      if (remaining) this.#lanes.set(lane, remaining);
      else this.#lanes.delete(lane);
      this.#responseQueues.get(lane)?.values().next().value?.grant();
    };
  }
  run<T>(
    tenantId: string,
    keyId: string,
    signal: AbortSignal,
    operation: () => Promise<T>,
  ): Promise<T> {
    const tenant = this.capacity.tenants.find((item) => item.id === tenantId);
    const tenantQueue = this.#queues.get(tenantId);
    if (!tenant || !tenantQueue || signal.aborted)
      return Promise.reject(new RecognitionUnavailable());
    const queued = [...tenantQueue.keys.values()].reduce(
      (sum, queue) => sum + queue.length,
      0,
    );
    const keyQueue = tenantQueue.keys.get(keyId) ?? [];
    // One key cannot occupy every waiting slot. Distinct keys never multiply the tenant bound.
    if (
      queued >= tenant.queueLimit ||
      keyQueue.length >= Math.max(1, Math.floor(tenant.queueLimit / 2))
    )
      return Promise.reject(new RecognitionUnavailable());
    return new Promise<T>((resolve, reject) => {
      const remove = () => {
        const index = keyQueue.indexOf(waiter);
        if (index < 0) return;
        keyQueue.splice(index, 1);
        if (!keyQueue.length) tenantQueue.keys.delete(keyId);
        this.#dispose(waiter);
        reject(new RecognitionUnavailable());
      };
      const waiter: Waiter = {
        signal,
        operation,
        resolve: (value) => resolve(value as T),
        reject,
        abort: remove,
        timer: setTimeout(remove, this.capacity.queueWaitMs),
      };
      signal.addEventListener("abort", remove, { once: true });
      tenantQueue.keys.set(keyId, keyQueue);
      keyQueue.push(waiter);
      this.#pump();
    });
  }
  #dispose(waiter: Waiter): void {
    clearTimeout(waiter.timer);
    waiter.signal.removeEventListener("abort", waiter.abort);
  }
  #next(tenantId: string): Waiter | undefined {
    const queue = this.#queues.get(tenantId)!;
    const keys = [...queue.keys.keys()];
    if (!keys.length) return;
    const index =
      queue.lastKey === undefined
        ? 0
        : (keys.indexOf(queue.lastKey) + 1) % keys.length;
    const key = keys[index];
    const waiting = queue.keys.get(key)!;
    const selected = waiting.shift();
    if (!waiting.length) queue.keys.delete(key);
    queue.lastKey = key;
    return selected;
  }
  #pump(): void {
    const tenants = this.capacity.tenants;
    while (this.#active < 2) {
      let selected: Waiter | undefined;
      let tenantId: string | undefined;
      for (let checked = 0; checked < tenants.length; checked++) {
        const tenant = tenants[this.#cursor++ % tenants.length];
        if (
          (this.#activeByTenant.get(tenant.id) ?? 0) >=
          Math.floor(tenant.maxInflight / this.capacity.maxReplicas)
        )
          continue;
        selected = this.#next(tenant.id);
        if (selected) {
          tenantId = tenant.id;
          break;
        }
      }
      if (!selected || tenantId === undefined) return;
      this.#dispose(selected);
      if (selected.signal.aborted) {
        selected.reject(new RecognitionUnavailable());
        continue;
      }
      this.#active++;
      const owner = tenantId;
      this.#activeByTenant.set(
        owner,
        (this.#activeByTenant.get(owner) ?? 0) + 1,
      );
      const waiter = selected;
      Promise.resolve()
        .then(waiter.operation)
        .then(waiter.resolve, waiter.reject)
        .finally(() => {
          this.#active--;
          this.#activeByTenant.set(
            owner,
            (this.#activeByTenant.get(owner) ?? 1) - 1,
          );
          this.#pump();
        });
    }
  }
  snapshot(): {
    active: number;
    queued: number;
    lanes: number;
    internal: number;
    classifier: number;
  } {
    const internal = this.#lanes.get(INTERNAL_LANE) ?? 0;
    return {
      active: this.#active,
      queued: [...this.#queues.values()].reduce(
        (sum, tenant) =>
          sum +
          [...tenant.keys.values()].reduce((n, queue) => n + queue.length, 0),
        0,
      ),
      lanes: [...this.#lanes.values()].reduce((sum, count) => sum + count, 0) - internal,
      internal,
      classifier: this.#classifier,
    };
  }
}
