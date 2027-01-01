/**
 * openHome(): one spec's browser context and page on Home, against `next dev` on loopback and the loopback stub.
 * Every request that would leave loopback is aborted and recorded, and fails the spec (see `net`). A signed-in
 * Home is the real thing: a stub wallet session cookie the stub accepts, and the stub wallet (lib/wallet.ts)
 * remembered for the viewer, so a trade reaches a real wallet-standard signing request.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, type TestContext } from "node:test";

import { TransactionDataBuilder } from "@mysten/sui/transactions";
import { explorerTransactionUrl } from "@blast/core/lib/explorer.ts";
import { SOCIAL_EXPLORERS, type SocialExplorer } from "@blast/core/modules/social/contracts/settings.ts";
import type { AppHomeColumn } from "@blast/core/modules/social/contracts/app-home.ts";
import { HOME_LANE_EVENT, homeLaneFrameSchema } from "@blast/core/modules/social/contracts/home-lanes.ts";
import { chromium, type Browser, type BrowserContext, type Locator, type Page, type Route } from "playwright-core";

import { COINS, CURVE_COIN, ONE_OF_EACH_KIND, PRESALE, PRESALE_COIN, VIEWER } from "../stub/board.ts";
import { chromePath } from "./chrome.ts";
import { BASE_URL, STUB_URL, stub, type StubMode } from "./stub.ts";
import { installStubWallet, rememberedWalletStorage, type SignRequest, type StubWallet } from "./wallet.ts";

export { BASE_URL, COINS, CURVE_COIN, ONE_OF_EACH_KIND, PRESALE_COIN, stub, VIEWER };
export type { StubWallet };

const HOST = new URL(BASE_URL).hostname;

export type Frame = "phone" | "desktop";
export type HomeOptions = {
  frame?: Frame;
  theme?: "dark" | "light";
  signedIn?: boolean;
  explorer?: SocialExplorer;
  transactionDelay?: boolean;
  holdWalletIdentity?: Promise<void>;
  /**
   * Signer reads answer a wallet the account does not list (a stale account or signer read). With
   * `until`, reads after the first wait for it and then answer the listed signer; with `failRereads`,
   * reads after the first fail (an outage); with neither, every read does.
   */
  unlistedSigner?: Readonly<{ until?: Promise<void>; failRereads?: boolean }>;
  reducedMotion?: boolean;
  /** localStorage seeded before the first load (a returning visitor's choices). */
  storage?: Record<string, string>;
  /** Cookies on the app origin before the first load (name → value). */
  cookies?: Record<string, string>;
  path?: string;
  /** The stub's board for this spec: freeze (default: the board's first frame, events only by hand) or walk. */
  stubMode?: StubMode;
  /** Keep the stub's automatic ticker buy on each new socket (default false under freeze, true under walk). */
  autoTicker?: boolean;
  legacyLaneMetrics?: boolean;
  laneMode?: "stale" | "new-only" | "no-lanes";
  homeHttpUnavailable?: boolean;
};

type LiveScope = "market" | "home_lanes" | `home:${AppHomeColumn}` | `pool:${string}`;

export type Home = {
  page: Page;
  context: BrowserContext;
  wallet: StubWallet;
  /** Non-loopback requests the harness aborted (any entry in `blocked` fails the spec at its end), the relay
   *  calls the harness answered from the stub because next dev's relay answered 503 (see RELAY below), and the
   *  Sui node calls the stub's fullnode answered ("Service/Method grpc-status", see FULLNODE below). */
  net: { blocked: string[]; inert: string[]; relayed: string[]; fullnode: string[] };
  /** The board row (phone card or desktop row) of a coin, by its ticker. */
  row(symbol: string): Locator;
  /** That row's one-tap ⚡ quick-buy pill. */
  buyButton(symbol: string): Locator;
  /** Taps that pill as a person would, once it is enabled: on desktop the pill floats in while the pointer is on
   *  the row, so the pointer goes to the row first. */
  quickBuy(symbol: string): Promise<void>;
  /** Waits for the socket's freshness status or for a specific Home lane's complete snapshot. */
  live(options?: Readonly<{ scope?: LiveScope; timeoutMs?: number }>): Promise<void>;
  expectNoDialog(): Promise<void>;
  readClipboard(): Promise<string>;
  setReducedMotion(on: boolean): Promise<void>;
};

export const FRAMES: Readonly<Record<Frame, { width: number; height: number }>> = {
  phone: { width: 390, height: 844 },
  desktop: { width: 1440, height: 900 },
};

/**
 * Hosts the dev app loads that the harness aborts without failing the spec: `next dev` serves Vercel Analytics
 * and Speed Insights' debug scripts from va.vercel-scripts.com (production serves them first-party). They are
 * still aborted and listed in `net.inert`. Ours: everything else fails.
 */
const INERT_HOSTS = new Set(["va.vercel-scripts.com"]);
const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);
const isLoopback = (url: string) => {
  if (url.startsWith("data:") || url.startsWith("blob:") || url.startsWith("about:") || url.startsWith("chrome")) return true;
  try {
    return LOOPBACK.has(new URL(url).hostname);
  } catch {
    return false;
  }
};

/*
 * RELAY: the app's relay (`/api/*` → backend) answers 503 service_unavailable when the request's origin is not
 * NEXT_PUBLIC_SITE_URL (packages/server/src/private/relay.ts, `source.origin !== config.siteOrigin`). Next reports
 * any loopback host as `localhost`, so the stack runs with http://localhost:3918 as the site origin and the browser
 * loads localhost (stub/start.mjs). Should the relay still answer that 503 (a stack started with another origin),
 * the stub answers directly, with the same method, path, body and cookies, and the call is listed in
 * `net.relayed`. E2E_RELAY=next turns this off.
 */
const RELAY_FALLBACK = process.env.E2E_RELAY !== "next";
const APP_ORIGIN = new URL(BASE_URL).origin;

/*
 * FULLNODE: the app's Sui node is a constant (`SUI_MAINNET_GRPC_URL`, packages/core/src/lib/sui-mainnet.ts), with
 * no setting to point it elsewhere. The harness answers the browser's gRPC-web calls to that host from the stub's
 * fullnode (stub/fullnode.ts: SuiNS names, the viewer's balances and coins); the real node is never reached.
 */
const FULLNODE_HOST = "fullnode.mainnet.sui.io";

/**
 * Waits for a coin that just came. A phone keeps it behind the pill until a tap, unless its list was drawn after it came.
 * A list nobody touched yet also takes a longer read as it is, and the pill leaves with it, perhaps under the tap.
 */
export async function showNewCoin(page: Page, coin: Locator) {
  const pill = page.getByRole("button", { name: /^\d+ new coins?$/ });
  await pill.or(coin).first().waitFor();
  // The list can be drawn anew just before the tap: the coin is in it then, and the pill is gone. A covered pill still fails.
  if (await pill.isVisible()) await pill.click({ timeout: 5_000 }).catch(async (error) => {
    const covered = String(error).includes("intercepts pointer events");
    if (covered || (await pill.isVisible()) || !(await coin.isVisible())) throw error;
  });
  await coin.waitFor();
}

/** A phone keeps its rows in place when they rank anew, until a tap. */
export const showNewOrder = (page: Page) => page.getByRole("button", { name: "New order", exact: true }).click();

let browser: Promise<Browser> | null = null;
const getBrowser = () => (browser ??= chromium.launch({ executablePath: chromePath(), headless: process.env.E2E_HEADED !== "1", args: ["--no-first-run", "--disable-features=Translate"] }));

/*
 * One e2e run drives the shared stub at a time: specs freeze it and send frames by hand. The lock is a directory
 * holding the owner's pid; a dead owner's lock is taken over. It is taken in a `before` hook with its own timeout,
 * so waiting for it never eats a test's time, held for the whole spec file, and released first thing at the end,
 * on exit, or on SIGINT/SIGTERM, so a test that timed out or a browser that hangs on close never keeps it.
 */
const LOCK_WAIT_MS = 10 * 60_000;
const LOCK = join(tmpdir(), "blast-e2e-stub.lock");
let locked = false;

/** The live pid holding the lock; 0 once a dead owner's lock is removed; -1 while the owner is still writing it. */
function lockOwner(): number {
  let owner = 0;
  try {
    owner = Number(readFileSync(join(LOCK, "pid"), "utf8").trim() || 0);
  } catch {
    return -1;
  }
  if (!owner) return -1;
  try {
    process.kill(owner, 0);
    return owner;
  } catch {
    rmSync(LOCK, { recursive: true, force: true });
    return 0;
  }
}

async function lockStub() {
  if (locked) return;
  const deadline = Date.now() + LOCK_WAIT_MS;
  let told = false;
  for (;;) {
    try {
      mkdirSync(LOCK);
      writeFileSync(join(LOCK, "pid"), String(process.pid));
      locked = true;
      return;
    } catch {
      const owner = lockOwner();
      if (owner === 0) continue;
      if (Date.now() > deadline) throw new Error(`the e2e stub is locked by pid ${owner} (${LOCK})`);
      if (owner > 0 && !told) process.stderr.write(`e2e: waiting for the stub lock (held by pid ${owner}, ${LOCK})\n`);
      told ||= owner > 0;
      await new Promise((resolve) => setTimeout(resolve, owner > 0 ? 1_000 : 100));
    }
  }
}

/** Drops the lock if this process still holds it (never another owner's). Synchronous, so it runs on exit. */
function unlockStub(): void {
  if (!locked) return;
  locked = false;
  try {
    if (readFileSync(join(LOCK, "pid"), "utf8").trim() === String(process.pid)) rmSync(LOCK, { recursive: true, force: true });
  } catch {
    // Already gone.
  }
}

before(lockStub, { timeout: LOCK_WAIT_MS + 30_000 });
process.once("exit", unlockStub);
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    unlockStub();
    process.exit(128 + (signal === "SIGINT" ? 2 : 15));
  });
}

/** Waits at most `ms` for `work`; a hung close must not hold up the lock's release. */
const bounded = (work: Promise<unknown> | undefined, ms: number) =>
  Promise.race([work?.catch(() => undefined), new Promise((resolve) => setTimeout(resolve, ms).unref())]);

after(async () => {
  if (locked) {
    // Leave the shared stub as everyone else expects it: walking, ticker on.
    await bounded(stub.reset("walk", { autoTicker: true }), 10_000);
    unlockStub();
  }
  await bounded(browser?.then((open) => open.close()), 20_000);
});

/** A request still in flight when the test closes its context: its response is gone, and nobody is waiting for it. */
function ignoreClosed(error: unknown): void {
  if (error instanceof Error && /disposed|has been closed|Target closed|Route is already handled/i.test(error.message)) return;
  throw error;
}

export async function openHome(t: TestContext, options: HomeOptions = {}): Promise<Home> {
  const frame = options.frame ?? "desktop";
  const mode = options.stubMode ?? "freeze";
  await lockStub();
  await stub.reset(mode, {
    autoTicker: options.autoTicker ?? mode === "walk",
    laneMode: options.laneMode ?? (options.legacyLaneMetrics ? "legacy" : "full"),
    homeHttpUnavailable: options.homeHttpUnavailable,
  });

  const context = await (await getBrowser()).newContext({
    viewport: FRAMES[frame],
    ...(frame === "phone" ? { isMobile: true, hasTouch: true, deviceScaleFactor: 3 } : { deviceScaleFactor: 1 }),
    colorScheme: options.theme ?? "dark",
    reducedMotion: options.reducedMotion ? "reduce" : "no-preference",
    serviceWorkers: "block",
    baseURL: BASE_URL,
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE_URL });

  const net = { blocked: [] as string[], inert: [] as string[], relayed: [] as string[], fullnode: [] as string[] };
  const refuse = (url: string) => {
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {
      // Unparseable: counted as blocked.
    }
    (INERT_HOSTS.has(host) ? net.inert : net.blocked).push(url);
  };
  await context.route((url) => !isLoopback(url.href), (route) => {
    refuse(route.request().url());
    return route.abort("blockedbyclient").catch(ignoreClosed);
  });
  // Serve the fixtures' coin pictures and curated logos entirely on loopback.
  await context.route((url) => url.href === "https://example.com/froggy.png" || url.hostname === "pictures.test"
    || (url.hostname === "statics.noodles.fi" && url.pathname.startsWith("/logo/")), (route) =>
    route.request().resourceType() === "image" ? route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="15" fill="#6278cf"/></svg>',
    }).catch(ignoreClosed) : route.fallback());
  // A signed-in screen reads the wallet's DCA orders and past limit orders straight from Aftermath: none here.
  await context.route(/^https:\/\/aftermath\.finance\/api\/(dca\/active|dca\/past|limit-orders\/past)$/, (route) => route.fulfill({ json: [] }).catch(ignoreClosed));
  // The venues' own router, which a wallet asks for the worth of a coin: no answer here. A spec that needs one brings its own.
  await context.route((url) => url.hostname === "api-sui.cetus.zone", (route) => route.fulfill({ status: 503, body: "" }).catch(ignoreClosed));
  // Registered after the block above, so it is matched first.
  await context.route((url) => url.hostname === FULLNODE_HOST, (route) => node(route).catch(ignoreClosed));
  async function node(route: Route) {
    const request = route.request();
    const url = new URL(request.url());
    const body = request.postDataBuffer();
    const answer = await fetch(`${STUB_URL}${url.pathname}`, {
      method: request.method(),
      headers: { "content-type": (await request.allHeaders())["content-type"] ?? "application/grpc-web+proto" },
      ...(body ? { body: new Uint8Array(body) } : {}),
    }).catch(() => null);
    if (!answer) return route.abort("failed");
    net.fullnode.push(`${url.pathname.slice(1).replace("sui.rpc.v2.", "")} ${answer.headers.get("grpc-status") ?? "0"}`);
    const headers: Record<string, string> = {
      "access-control-allow-origin": APP_ORIGIN,
      "access-control-allow-credentials": "true",
      "access-control-expose-headers": "grpc-status, grpc-message",
    };
    for (const name of ["content-type", "grpc-status", "grpc-message"]) {
      const value = answer.headers.get(name);
      if (value !== null) headers[name] = value;
    }
    return route.fulfill({ status: answer.status, headers, body: Buffer.from(await answer.arrayBuffer()) });
  }
  await context.routeWebSocket((url) => !isLoopback(url.href), (ws) => {
    refuse(ws.url());
    ws.close();
  });

  // next dev's HMR socket stays open and silent: other agents edit the app while specs run, and a hot update or
  // full reload in the middle of a spec is not what the spec checks. The page keeps the code it loaded.
  await context.routeWebSocket((url) => url.pathname.startsWith("/_next/webpack-hmr"), () => undefined);
  await context.route((url) => url.origin === APP_ORIGIN && url.pathname.startsWith("/api/"), (route) => relay(route).catch(ignoreClosed));
  async function relay(route: Route) {
    // Streams (the activity stream, SSE) pass straight through: a fetch here would wait for their end.
    if (!RELAY_FALLBACK || (await route.request().allHeaders()).accept?.includes("text/event-stream")) return route.continue().catch(() => undefined);
    const response = await route.fetch({ timeout: 15_000 }).catch(() => null);
    if (!response) return route.abort("failed").catch(() => undefined);
    if (response.status() !== 503 || !(await response.text().catch(() => "")).includes("service_unavailable")) return route.fulfill({ response });
    const request = route.request();
    const url = new URL(request.url());
    const sent = await request.allHeaders();
    const headers: Record<string, string> = {};
    for (const name of ["cookie", "content-type", "accept", "idempotency-key"]) if (sent[name]) headers[name] = sent[name]!;
    const body = request.postDataBuffer();
    const answer = await fetch(`${STUB_URL}${url.pathname}${url.search}`, { method: request.method(), headers, ...(body ? { body: new Uint8Array(body) } : {}) }).catch(() => null);
    if (!answer) return route.fulfill({ response });
    net.relayed.push(`${request.method()} ${url.pathname}${url.search} ${answer.status}`);
    const reply: Record<string, string> = { "content-type": answer.headers.get("content-type") ?? "application/json", "cache-control": "no-store" };
    const cookies = answer.headers.getSetCookie();
    if (cookies.length) reply["set-cookie"] = cookies.join("\n");
    return route.fulfill({ status: answer.status, headers: reply, body: Buffer.from(await answer.arrayBuffer()) });
  }

  const holdWalletIdentity = options.holdWalletIdentity;
  if (holdWalletIdentity) {
    await context.route((url) => url.origin === APP_ORIGIN && url.pathname === "/api/social/me/wallet" && url.searchParams.get("identity") === "1", async (route) => {
      await holdWalletIdentity;
      return route.fallback().catch(ignoreClosed);
    });
  }

  const unlisted = options.unlistedSigner;
  if (unlisted) {
    let firstRead = true;
    await context.route((url) => url.origin === APP_ORIGIN && url.pathname === "/api/social/me/wallet" && url.searchParams.get("identity") === "1", async (route) => {
      if (!firstRead && unlisted.failRereads) return route.fulfill({ status: 503, json: { error: "unavailable" } }).catch(ignoreClosed);
      if (!firstRead && unlisted.until) {
        await unlisted.until;
        return route.fallback().catch(ignoreClosed);
      }
      firstRead = false;
      const response = await fetch(`${STUB_URL}/api/social/me/wallet?identity=1`, { headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` } });
      assert.equal(response.status, 200);
      return route.fulfill({ json: { ...await response.json(), address: `0x${"b0b".padEnd(64, "0")}` } }).catch(ignoreClosed);
    });
  }

  if (options.explorer || options.transactionDelay !== undefined) {
    await context.route(`${APP_ORIGIN}/api/social/me/settings`, async (route) => {
      const response = await fetch(`${STUB_URL}/api/social/me/settings`, { headers: { cookie: `__Host-blast_wallet=${VIEWER.sessionToken}` } });
      assert.equal(response.status, 200);
      await route.fulfill({ json: { ...await response.json(), ...(options.explorer && { explorer: options.explorer }), withdrawal_undo: options.transactionDelay } });
    });
  }

  const wallet = await installStubWallet(context);
  const storage: Record<string, string> = {
    "blast.theme": JSON.stringify(options.theme ?? "dark"),
    ...(options.signedIn ? rememberedWalletStorage() : {}),
    ...options.storage,
  };
  // Seeds storage once per tab (a reload keeps what the app saved since).
  await context.addInitScript((seed: Record<string, string>) => {
    if (sessionStorage.getItem("__e2eSeeded")) return;
    sessionStorage.setItem("__e2eSeeded", "1");
    for (const [key, value] of Object.entries(seed)) localStorage.setItem(key, value);
  }, storage);

  const cookies = Object.entries(options.cookies ?? {}).map(([name, value]) => ({ name, value, url: BASE_URL }));
  if (options.signedIn) {
    cookies.push(
      { name: "blast_active_account", value: "wallet", domain: HOST, path: "/" } as never,
      { name: "__Host-blast_wallet", value: VIEWER.sessionToken, domain: HOST, path: "/", httpOnly: true, secure: true, sameSite: "Strict" } as never,
      { name: "__Host-blast_wallet_hint", value: "1", domain: HOST, path: "/", secure: true, sameSite: "Strict" } as never,
    );
  }
  if (cookies.length) await context.addCookies(cookies);

  // On CI's small machine `next dev` can take longer than that to build a part of a page the first time.
  context.setDefaultTimeout(process.env.CI ? 30_000 : 10_000);
  // A test that timed out stops driving the page (and through it the stub) at once.
  t.signal.addEventListener("abort", () => void context.close().catch(() => undefined), { once: true });
  const page = await context.newPage();
  t.after(async () => {
    const artifacts = process.env.E2E_ARTIFACTS;
    if (artifacts) {
      mkdirSync(artifacts, { recursive: true });
      await page.screenshot({ path: join(artifacts, `${t.fullName.replace(/[^\w.-]+/g, "_")}.png`) }).catch(() => undefined);
    }
    if (process.env.E2E_DEBUG) process.stderr.write("closing context\n");
    await context.close();
    if (process.env.E2E_DEBUG) process.stderr.write("closed context\n");
    assert.deepEqual(net.blocked, [], "requests left loopback (aborted)");
  });

  // The live socket opens a few seconds after the first paint under next dev; live() waits for it.
  const fresh = new Set<LiveScope>();
  const freshWaiters = new Map<LiveScope, Set<() => void>>();
  function markFresh(scope: LiveScope) {
    fresh.add(scope);
    const waiting = freshWaiters.get(scope);
    freshWaiters.delete(scope);
    for (const wake of waiting ?? []) wake();
  }
  const stubSocket = new URL(STUB_URL).host;
  const laneEvent = `event: ${HOME_LANE_EVENT}\ndata: `;
  // From the request for another page until that page is there, what arrives is still the old page's.
  let leaving = false;
  let sockets = new Set<unknown>();
  page.on("websocket", (ws) => {
    if (new URL(ws.url()).host !== stubSocket) return;
    sockets.add(ws);
    ws.on("framereceived", (frame) => {
      if (leaving || !sockets.has(ws)) return;
      const payload = String(frame.payload);
      if (payload.startsWith(laneEvent)) {
        const lane = homeLaneFrameSchema.parse(JSON.parse(payload.slice(laneEvent.length)));
        if (lane.part && lane.part[0] + 1 === lane.part[1]) markFresh(`home:${lane.lane}`);
        return;
      }
      if (payload.startsWith("event: status\ndata: ")) {
        const status = JSON.parse(payload.split("\n", 2)[1]!.slice(6));
        if (status.state === "live" && typeof status.pool_key === "string") markFresh(`pool:${status.pool_key}`);
      }
      if (!payload.includes('"state":"fresh"')) return;
      markFresh("market");
      if (payload.includes('"home_lanes":true')) markFresh("home_lanes");
    });
    ws.on("close", () => { if (sockets.has(ws)) fresh.clear(); });
  });
  page.on("request", (request) => {
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
    leaving = true;
    fresh.clear();
  });
  page.on("framenavigated", (frame) => {
    // A change of address within the page asks for nothing, and keeps its socket.
    if (!leaving || frame !== page.mainFrame()) return;
    leaving = false;
    sockets = new Set();
  });
  const live: Home["live"] = ({ scope = "market", timeoutMs = 20_000 } = {}) => fresh.has(scope) ? Promise.resolve() : new Promise<void>((resolve, reject) => {
    const waiting = freshWaiters.get(scope) ?? new Set<() => void>();
    const ready = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      waiting.delete(ready);
      reject(new Error(`the ${scope} stream was not fresh within ${timeoutMs} ms`));
    }, timeoutMs);
    waiting.add(ready);
    freshWaiters.set(scope, waiting);
  });

  await page.goto(options.path ?? "/", { waitUntil: "domcontentloaded" });
  await page.waitForLoadState("load");

  return {
    page,
    context,
    wallet,
    net,
    row: (symbol) => rowOf(page, symbol),
    buyButton: (symbol) => buyButtonOf(page, symbol),
    async quickBuy(symbol) {
      const pill = buyButtonOf(page, symbol);
      // The server paints a ready pill, so it can look ready before the page knows the session. Home drops the other
      // layout in the same commit that puts the wait on the pill: from there its state is true.
      await page.locator(frame === "desktop" ? "[data-phone-home]" : "[data-desktop-home]").waitFor({ state: "detached" });
      if (frame === "desktop") await waitForDesktopToolbar(page);
      // A ready desktop pill still describes its Shift-click shortcut. Only the wallet wait blocks this press.
      await pill.and(page.locator(':not([aria-disabled="true"]):not([data-wallet-pending])')).waitFor();
      if (frame === "desktop") await rowOf(page, symbol).hover();
      await pill.click();
    },
    live,
    expectNoDialog: () => expectNoDialog(page),
    readClipboard: () => page.evaluate(() => navigator.clipboard.readText()),
    setReducedMotion: (on) => page.emulateMedia({ reducedMotion: on ? "reduce" : "no-preference" }),
  };
}

/**
 * A coin's row: the visible desktop row (`.k-qb`) or card (`.gc`), phone row (`.m-qbw`) or card (`.lg-cw`) holding the link
 * to that coin's page. A coin a spec added (not in COINS) is found by its ticker text.
 */
export function rowOf(page: Page, symbol: string): Locator {
  const rows = page.locator(".k-qb, .m-qbw, .lg-cw, .gc");
  const coin = COINS[symbol];
  // A row links its coin page, or the presale coin's sale page.
  const href = symbol === PRESALE.symbol ? `a[href="/presale/${PRESALE.presaleId}"]`
    : coin && `a[href="/coin/${encodeURIComponent(coin.coinType)}"], a[href="/coin/${coin.coinType}"]`;
  const found = href
    ? rows.filter({ has: page.locator(href) })
    : rows.filter({ hasText: new RegExp(`(^|\\W)\\$?${symbol}(\\W|$)`) });
  return found.filter({ visible: true }).first();
}

export const buyButtonOf = (page: Page, symbol: string): Locator => rowOf(page, symbol).getByRole("button", { name: /quick buy/i }).first();

/** No dialog, alert dialog or open sheet is showing. */
export async function expectNoDialog(page: Page): Promise<void> {
  const open = page.locator("[role=dialog], [role=alertdialog], dialog[open]").filter({ visible: true });
  const labels = await open.evaluateAll((dialogs) => dialogs.map((dialog) => dialog.getAttribute("aria-label") ?? "?"));
  assert.deepEqual(labels, [], "no dialog should be open");
}

/** The server draws Home for both frames; once the page runs it keeps one of them. A press before that does nothing. */
export async function waitForPress(page: Page) {
  await page.waitForFunction(() => document.querySelectorAll("[data-phone-home], [data-desktop-home]").length === 1, undefined, { timeout: 30_000 });
}

/** The site takes a press on a main button within half a second of another for the second tap of a double tap, and ignores it. */
export const passDoubleTap = (page: Page) => page.waitForTimeout(600);

/** The server paints the toolbar before it handles input. Its ref measures the row on mount. */
export async function waitForDesktopToolbar(page: Page) {
  await page.locator('[data-desktop-home][style*="--home-tabs-height"]').waitFor({ timeout: 30_000 });
}

/** Resolves once the page's code holds this control. A press before that is lost, which a slow first build makes likely. */
export async function alive(control: Locator): Promise<void> {
  await eventually(() => control.evaluate((node) => Object.keys(node).some((key) => key.startsWith("__reactProps"))), "the control never came alive", 30_000);
}

/** Waits until `check` holds; `what` names it when it never does. */
export async function eventually(check: () => boolean | Promise<boolean>, what: string | (() => string | Promise<string>), timeout = 10_000) {
  const end = Date.now() + timeout;
  while (!(await check())) {
    if (Date.now() > end) assert.fail(`timed out waiting for ${typeof what === "string" ? what : await what()}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

/**
 * Moves a coin's price until the page shows it. A page that opens a tab or signs in joins the coin's prices anew and
 * misses a tick sent meanwhile; on the site the coin's next trade brings the same figures, and so does this.
 */
export async function tickUntil(input: Parameters<typeof stub.tick>[0], shown: () => Promise<boolean>, what: string): Promise<void> {
  const { cap, change } = await stub.tick(input);
  let last = Date.now();
  await eventually(async () => {
    if (await shown()) return true;
    if (Date.now() - last > 2_000) {
      await stub.tick({ symbol: input.symbol, cap, change: change / 100 });
      last = Date.now();
    }
    return false;
  }, what, 20_000);
}

/** The newest visible toast's text, waiting up to `timeout` ms for one matching `text`. A miss names every toast that came by. */
export async function waitForToast(page: Page, text: RegExp, timeout = 10_000): Promise<{ text: string; type: string | null }> {
  const toasts = page.locator("[data-sonner-toast]");
  const toast = toasts.filter({ hasText: text }).last();
  const seen = new Set<string>();
  await eventually(async () => {
    for (const line of await toasts.allInnerTexts()) seen.add(line.replace(/\s+/g, " ").trim());
    return toast.isVisible();
  }, () => `a toast like ${text}; toasts seen: ${JSON.stringify([...seen])}`, timeout);
  return { text: (await toast.innerText()).trim(), type: await toast.getAttribute("data-type") };
}

/**
 * STUB (ours): the swap's browser estimate asks the Cetus aggregator, which the loopback harness does not serve.
 * It answers "unavailable", and the dialog quotes from the backend as it does when the aggregator is down.
 */
export async function aggregatorDown(page: Page): Promise<void> {
  await page.route((url) => url.hostname === "api-sui.cetus.zone", (route) => route.fulfill({ status: 503, body: "" }));
}

/** The least a quote brings, every digit of it: the "You get at least" row's figure, which a press copies. */
export const leastOut = (form: Locator, symbol: string) => form.getByRole("button", { name: new RegExp(`^Copy full the least you get: [\\d.,]+\\s${symbol}$`) });

/** `leastOut` as a number's text, "212266.5", once the quote is in. */
export async function readLeastOut(form: Locator, symbol: string): Promise<string> {
  const row = leastOut(form, symbol);
  await row.waitFor({ timeout: 15_000 });
  return /: ([\d.,]+)\s/.exec((await row.getAttribute("aria-label"))!)![1]!.replaceAll(",", "");
}

/** Opens Details and types a slippage of the trader's own; gives its field. */
export async function typeSlippage(form: Locator, percent: string): Promise<Locator> {
  const field = form.getByRole("textbox", { name: "Max slippage" });
  if (await field.count() === 0) {
    const details = form.getByRole("button", { name: "Details", exact: true });
    if (await details.getAttribute("aria-expanded") !== "true") await details.click();
    await form.getByRole("button", { name: /^Edit max slippage/ }).click();
  }
  await field.fill(percent);
  return field;
}

/** Check the signed bytes against the explorer selected by the stub profile. */
export async function expectTradeReceipt(page: Page, text: RegExp, signed: SignRequest, explorer: SocialExplorer = SOCIAL_EXPLORERS[0]) {
  const toast = page.locator("[data-sonner-toast]").filter({ hasText: text }).filter({ visible: true }).last();
  await toast.waitFor({ timeout: 15_000 });
  // A sale draws a picture only for a coin that has one; the pretend coins have none.
  if (!text.source.startsWith("Sold")) await toast.locator("[data-coin-mark]").waitFor();
  const link = toast.getByRole("link", { name: "View transaction" });
  const digest = TransactionDataBuilder.getDigestFromBytes(Buffer.from(signed.bytes, "base64"));
  const expected = explorerTransactionUrl(explorer, digest);
  assert.equal(await link.getAttribute("href"), expected);
  assert.equal(await link.getAttribute("target"), "_blank");
  await link.click({ trial: true, timeout: 2500 });
  return toast;
}
