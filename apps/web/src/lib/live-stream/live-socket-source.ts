import type { MarketEventSource } from "#web/components/launchpad/market-stream-hub.ts";

export const LIVE_TICKET_PATH = "/api/launchpad/market/ticket";
export const LIVE_PROTOCOL = "blast-live.v1";

/** The long wait for admission refusals and sustained outages, before jitter. */
export const LIVE_BACKOFF_MS = 60_000;
/** While the socket is off (the ticket route answers 204), the tab asks again after this long (times 1–1.5): one small request per tab per half hour. */
export const LIVE_OFF_MS = 30 * 60_000;
const FIRST_PROBE_FAILURE = 3;
/** A page's first ticket not answered by then is a failure, like a socket that never speaks. */
export const LIVE_TICKET_TIMEOUT_MS = 10_000;
/** A later ticket gives up sooner: a request sent into a dead network can stay lost after the network returns. */
export const LIVE_RETICKET_TIMEOUT_MS = 5_000;

/** A long wait stretched by a random 0–50%, so tabs that failed together do not return together. */
export function spreadWait(ms: number, random: () => number): number {
  return Math.round(ms * (1 + random() / 2));
}

/** The hub handles the first two drops. Then allow one probe per window,
 * spreading the first wave over eight seconds like a rolling restart. */
function probeWait(failures: number, random: () => number): number {
  switch (failures - FIRST_PROBE_FAILURE) {
    case 0: return 4_000 + Math.round(random() * 8_000);
    case 1: return 8_000 + Math.round(random() * 8_000);
    default: return spreadWait(20_000, random);
  }
}

/** About two minutes of tries that nothing answers, at up to 5 s each. */
const QUICK_TRIES = 30;

/** Nothing answered the ticket request, so the tab's own network is most likely down, and a try costs our
 * servers nothing until it is back. It could also be our edge that is down, for every tab at once: past the
 * quick tries they come less often, so all tabs do not return in the same three seconds. */
function unreachableWait(failures: number, random: () => number): number {
  const [least, most] = failures - FIRST_PROBE_FAILURE < QUICK_TRIES ? [1_000, 3_000] : [3_000, 7_000];
  return least + Math.round(random() * (most - least));
}

/** The site answered, with a status or a body this tab cannot use. */
class TicketAnswer extends Error {}

class TicketRefusal extends TicketAnswer {
  readonly retryMs: number;
  constructor(status: number, retryMs: number) {
    super(`ticket ${status}`);
    this.retryMs = retryMs;
  }
}

/** A server can give a delay in seconds or an HTTP date. */
function retryDelay(header: string | null): number {
  if (!header) return 0;
  const ms = /^\d+$/.test(header) ? Number(header) * 1_000 : Date.parse(header) - Date.now();
  return Number.isSafeInteger(ms) && ms > 0 ? ms : 0;
}

/** Drain (1012) and a full process (4503): the next ticket waits a random 1–9 s so tabs do not return together (under the hub's 10 s hello deadline). */
const SPREAD_CLOSES = new Set([1012, 4503]);
const POLICY_VIOLATION = 1008;
const PER_ADDRESS_REFUSAL = 4429;

export type LiveGrant = Readonly<{ url: string; ticket: string }>;

export type LiveSocketLike = {
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number }) => void) | null;
  close(): void;
  /** False unless the socket is open. */
  send(text: string): boolean;
};

export type LiveSourceDependencies = Readonly<{
  /** null: the socket is off. Throws when the ticket cannot be read. */
  fetchTicket: () => Promise<LiveGrant | null>;
  openSocket: (url: string, protocols: string[]) => LiveSocketLike;
  schedule: (run: () => void, ms: number) => () => void;
  now: () => number;
  online?: () => boolean;
  random: () => number;
}>;

/** Per tab: shared by every source the tab opens. `offUntil`: no ticket is asked for before this. */
export type LiveSourceState = { failures: number; offUntil: number; notBefore: number };

export function liveSourceState(): LiveSourceState {
  return { failures: 0, offUntil: 0, notBefore: 0 };
}

type Listener = (event: { data?: string }) => void;

/** Splits the socket's SSE blocks (`event: ` and `data: ` lines, `\n` endings); other lines and empty blocks are skipped. */
export function parseSseBlocks(text: string): { event: string; data: string }[] {
  const blocks: { event: string; data: string }[] = [];
  for (const block of text.split("\n\n")) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event: ")) event = line.slice(7);
      else if (line.startsWith("data: ")) data.push(line.slice(6));
      else if (line === "data:") data.push("");
    }
    if (data.length) blocks.push({ event, data: data.join("\n") });
  }
  return blocks;
}

/**
 * A `MarketEventSource` on the direct socket, which frames its events as SSE
 * blocks. Any close is an `error`, and the caller reconnects with its backoff.
 * While the socket is off, after a per-address refusal, or after three attempts
 * in a row that ended before their first frame, the tab asks for no ticket for a
 * while. The source that learns it, and each one opened meanwhile, sends `refused`,
 * whose data is the wait in milliseconds, and the tab has no stream until it ends.
 */
export function liveMarketSource(path: string, state: LiveSourceState, deps: LiveSourceDependencies): MarketEventSource {
  const listeners = new Map<string, Set<Listener>>();
  let socket: LiveSocketLike | null = null;
  let cancelWait: (() => void) | null = null;
  let closed = false;
  /** This attempt asked for a ticket but its socket sent nothing yet: a close now, by either side or at the caller's deadline, counts as a failure. */
  let silent = false;

  const emit = (type: string, event: { data?: string }) => {
    for (const listener of [...listeners.get(type) ?? []]) listener(event);
  };
  const refuse = () => {
    // A very long Retry-After must not overflow the browser timer.
    if (!closed) emit("refused", { data: String(Math.min(2_147_483_647, Math.max(0, state.offUntil - deps.now()))) });
  };
  const defer = (ms: number) => {
    state.offUntil = Math.max(state.offUntil, deps.now() + ms);
  };
  const admissionWait = (minimum = 0) => {
    state.failures = 0;
    defer(spreadWait(Math.max(minimum, LIVE_BACKOFF_MS), deps.random));
  };
  const fail = (from: "refusal" | "silence" | "unreachable" = "silence") => {
    if (deps.online?.() === false) return;
    if (++state.failures < FIRST_PROBE_FAILURE) return;
    if (from === "refusal") admissionWait();
    else defer(from === "unreachable" ? unreachableWait(state.failures, deps.random) : probeWait(state.failures, deps.random));
  };
  /** A wait already known is told at once: the caller's own backoff would only add to it. */
  const ended = () => {
    if (deps.now() < state.offUntil) refuse();
    else emit("error", {});
  };
  const rememberClose = (code: number) => {
    if (SPREAD_CLOSES.has(code)) state.notBefore = deps.now() + 1_000 + Math.round(deps.random() * 8_000);
    if (code === PER_ADDRESS_REFUSAL) admissionWait();
  };
  const open = async () => {
    cancelWait = null;
    if (deps.now() < state.offUntil) {
      // The caller adds its listeners after this source returns.
      await Promise.resolve();
      return refuse();
    }
    if (deps.online?.() === false) {
      await Promise.resolve();
      if (!closed) emit("error", {});
      return;
    }
    silent = true;
    let grant: LiveGrant | null;
    try {
      grant = await deps.fetchTicket();
    } catch (error) {
      silent = false;
      // The server's cooldown applies to the whole tab even after a handover.
      if (error instanceof TicketRefusal) {
        admissionWait(error.retryMs);
        return refuse();
      }
      if (closed) return;
      fail(error instanceof TicketAnswer ? "silence" : "unreachable");
      return ended();
    }
    if (grant === null) {
      silent = false;
      // The socket being off applies to the whole tab, even when this source closed while it asked.
      defer(spreadWait(LIVE_OFF_MS, deps.random));
      return refuse();
    }
    if (closed) return;
    let current: LiveSocketLike;
    try {
      current = deps.openSocket(`${grant.url}${path.slice(path.indexOf("?"))}`, [LIVE_PROTOCOL, `blast-ticket.${grant.ticket}`]);
    } catch {
      silent = false;
      fail();
      return ended();
    }
    socket = current;
    /** Render's edge delivers custom close codes as 1005, so the server names its code in a last `close` frame. */
    let named: number | null = null;
    current.onmessage = ({ data }) => {
      if (closed || typeof data !== "string") return;
      for (const block of parseSseBlocks(data)) {
        if (block.event === "close") {
          if (named === null) {
            named = closeCode(block.data);
            // An offline event can close the source before the native close arrives.
            if (named !== null) rememberClose(named);
          }
          continue;
        }
        // A pong answers our own clock ping, and `connecting` comes before the upstream answers: neither proves the stream works.
        if (block.event !== "pong" && !(block.event === "status" && isConnecting(block.data))) {
          silent = false;
          state.failures = 0;
        }
        emit(block.event, { data: block.data });
      }
    };
    current.onclose = (event) => {
      const code = named ?? event.code;
      if (socket !== current) return;
      socket = null;
      if (closed) return;
      if (named === null) rememberClose(code);
      if (code !== PER_ADDRESS_REFUSAL && silent) fail(code === POLICY_VIOLATION || code >= 4000 || SPREAD_CLOSES.has(code) ? "refusal" : "silence");
      silent = false;
      ended();
    };
  };

  const wait = state.notBefore - deps.now();
  if (wait > 0) cancelWait = deps.schedule(() => void open(), wait);
  else void open();

  return {
    addEventListener(type, listener) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(listener);
    },
    close(failed) {
      // The caller gave up on a socket that never spoke (a hello or heartbeat deadline): a hung network counts as a failure too.
      if (failed && silent && !closed) fail();
      silent = false;
      closed = true;
      cancelWait?.();
      const current = socket;
      socket = null;
      current?.close();
    },
    send: (text) => !closed && socket?.send(text) === true,
  };
}

function isConnecting(data: string): boolean {
  try {
    return (JSON.parse(data) as { state?: unknown }).state === "connecting";
  } catch {
    return false;
  }
}

function closeCode(data: string): number | null {
  try {
    const { code } = JSON.parse(data) as { code?: unknown };
    return Number.isInteger(code) ? (code as number) : null;
  } catch {
    return null;
  }
}

/** The browser's WebSocket behind the two handlers the source sets. */
export function browserSocket(url: string, protocols: string[]): LiveSocketLike {
  const ws = new WebSocket(url, protocols);
  const socket: LiveSocketLike = {
    onmessage: null,
    onclose: null,
    close: () => ws.close(),
    /** False unless the socket is open; the clock pings stop on false. */
    send: (text: string) => ws.readyState === WebSocket.OPEN && (ws.send(text), true),
  };
  ws.onmessage = (event) => socket.onmessage?.(event);
  ws.onclose = (event) => socket.onclose?.(event);
  return socket;
}

const TICKET = /^[A-Za-z0-9_-]{1,256}\.[A-Za-z0-9_-]{43}$/;

/** POSTs for a ticket; null on 204 (the socket is off). Throws after `timeoutMs` without an answer. */
export async function fetchLiveTicket(timeoutMs = LIVE_TICKET_TIMEOUT_MS): Promise<LiveGrant | null> {
  const response = await fetch(LIVE_TICKET_PATH, { method: "POST", cache: "no-store", signal: AbortSignal.timeout(timeoutMs) });
  if (response.status === 204) return null;
  if (!response.ok) {
    const retryMs = retryDelay(response.headers.get("retry-after"));
    if (retryMs || (response.status < 500 && response.status !== 408)) throw new TicketRefusal(response.status, retryMs);
    throw new TicketAnswer(`ticket ${response.status}`);
  }
  const body = await response.json().catch((error: unknown) => {
    throw error instanceof SyntaxError ? new TicketAnswer("ticket body") : error;
  }) as { url?: unknown; ticket?: unknown } | null;
  if (typeof body?.url !== "string" || !/^wss?:\/\/[^/?#]+\/v1\/socket$/.test(body.url) || typeof body.ticket !== "string" || !TICKET.test(body.ticket)) {
    throw new TicketAnswer("ticket body");
  }
  return { url: body.url, ticket: body.ticket };
}

export const browserConnectivity = {
  online: () => window.navigator.onLine !== false,
  subscribe(listener: () => void): () => void {
    window.addEventListener("online", listener);
    window.addEventListener("offline", listener);
    return () => {
      window.removeEventListener("online", listener);
      window.removeEventListener("offline", listener);
    };
  },
};

let tabState: LiveSourceState | null = null;
let firstTicket: (() => Promise<LiveGrant | null>) | undefined;

/** Overlap admission with loading the hub. An unclaimed refusal starts its
 * cooldown on receipt, even if the tab stays suspended past the deadline. */
export function prepareLiveTicket(state: LiveSourceState) {
  const started = Date.now();
  let unclaimed = true;
  const pending = fetchLiveTicket();
  const cooldown = (ms: number) => {
    if (!unclaimed) return; // A waiting source handles its own response.
    unclaimed = false;
    state.offUntil = Math.max(state.offUntil, Date.now() + spreadWait(ms, Math.random));
  };
  void pending.then(grant => {
    if (!grant) cooldown(LIVE_OFF_MS);
  }, error => {
    if (error instanceof TicketRefusal) cooldown(Math.max(LIVE_BACKOFF_MS, error.retryMs));
  });
  return () => {
    // The server grant lives for 60s. Allow for network time and clock skew.
    const age = Date.now() - started;
    const take = unclaimed && age >= 0 && age < 30_000;
    unclaimed = false;
    return take ? pending : fetchLiveTicket();
  };
}

export function preloadLiveTicket() {
  if (tabState || !browserConnectivity.online()) return;
  tabState = liveSourceState();
  firstTicket = prepareLiveTicket(tabState);
}

function claimTicket() {
  const take = firstTicket;
  firstTicket = undefined;
  return take ? take() : fetchLiveTicket(LIVE_RETICKET_TIMEOUT_MS);
}

/** A source on the browser's socket. Every source in the tab shares one failure count and wait. */
export function browserLiveSource(path: string, onSocket?: (socket: ReturnType<typeof browserSocket>) => void): MarketEventSource {
  return liveMarketSource(path, (tabState ??= liveSourceState()), {
    fetchTicket: claimTicket,
    openSocket: (url, protocols) => {
      const socket = browserSocket(url, protocols);
      onSocket?.(socket);
      return socket;
    },
    schedule: (run, ms) => {
      const timer = window.setTimeout(run, ms);
      return () => window.clearTimeout(timer);
    },
    now: Date.now,
    online: browserConnectivity.online,
    random: Math.random,
  });
}
