import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { after, before, test } from "node:test";
import { JSDOM } from "jsdom";
import sharp from "sharp";
import { cloneElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { prerender } from "react-dom/static";
import { renderToStaticMarkup } from "react-dom/server";
import { AppRouterContext, type AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime.js";

import { CoinScreenBoundary, TradeBoundary } from "#web/components/blast-ui/blocks/coin/CoinLoading.tsx";
import {
  getAccessFallbackHTTPStatus,
  isHTTPAccessFallbackError,
} from "next/dist/client/components/http-access-fallback/http-access-fallback.js";

import { BondingCoinScreen } from "#web/components/social/bonding/BondingCoinScreen.tsx";
import type { ComponentProps } from "react";
import { chartKey, chartRequest, type ChartControls } from "#web/components/launchpad/chart/chart-model.ts";
import type { ChartSnapshot } from "#web/components/launchpad/chart/chart-client.ts";
import type { CoinActionSlots } from "#web/components/launchpad/coin/CoinSlots.tsx";
import { isRedirectError } from "next/dist/client/components/redirect-error.js";
import { getURLFromRedirectError } from "next/dist/client/components/redirect.js";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { installCoinCatalog, listedCoins, withSitePictures } from "@blast/core/modules/social/coins/coin-catalog.ts";
import { LISTED_COIN_ROWS, listedType } from "../../../../../../../../packages/core/test/fixtures/modules/social/listed-coins.ts";
import { COIN_FIXTURE } from "../../../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixtures.ts";
import { FOREIGN_OBJECT_ID, startCoinFixtureServer, type CoinFixtureServer } from "../../../../../../../../packages/core/test/fixtures/modules/launchpad-coin/fixture-server.ts";
import { BLAST_INFRA_KEY_HEADER } from "@blast/core/modules/read-routing/blast-infra.ts";
import { TEST_BLAST_INFRA_KEY } from "../../../../../../test/fixtures/modules/launchpad-market/testing.ts";
import { waitFor } from "../../../../../../test/fixtures/social/test-dom.ts";

// The page reads through the private backend relay. This presentation test keeps the
// real Web reader and the canonical backend handler, and skips only the signed
// transport (native relay parity is exercised by the backend integration suites).
const webReader = import.meta.resolve("#web/lib/backend-api/coin-page.ts");
const backendHandler = import.meta.resolve("@blast/server/private/coin-page.ts");
const runtime = import.meta.resolve("@blast/server/modules/launchpad-coin/runtime.ts");
const serverRead = import.meta.resolve("@blast/server/modules/launchpad-coin/read.ts");
const initialMarket = import.meta.resolve("#web/modules/launchpad-coin/initial-market.ts");
const serverConfig = import.meta.resolve("#web/lib/server-config.ts");
const coinPageUrl = import.meta.resolve("./page.tsx");
const shareImageCache = import.meta.resolve("#web/modules/launchpad-coin/share-image-cache.ts");
const shareRate = import.meta.resolve("#web/modules/launchpad-coin/share-rate.ts");
const SALE_TYPE = `0x${"12".repeat(32)}::sale::SALE`;
// In the coin catalog, with no pool Blast tracks.
const OUTSIDE_TYPE = `0x${"34".repeat(32)}::outside::OUTSIDE`;
const MARKED_TYPE = listedType("BROOK");
const MARK = "6gJ7oVjq42Gw4LQ9nnts9zHk6HQpsXkn1VJWbMKyZ38L";
const UNTRACKED_TYPE = listedType("HARBOR");
const SALE_ID = `0x${"24".repeat(32)}`;
const UNAVAILABLE_SALE_ID = `0x${"42".repeat(32)}`;
registerHooks({
  resolve(specifier, context, nextResolve) {
    // Match the App Router. Plain Node resolves next/dynamic to the Pages Router.
    if (specifier === "next/dynamic") return { shortCircuit: true, url: import.meta.resolve("next/dist/shared/lib/app-dynamic.js") };
    if (specifier === "next/headers")
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`
          export const headers = async () => new Headers(globalThis.coinPageHeaders);
          export const cookies = async () => new Map(globalThis.coinPageChartControls
            ? [["blast-chart-controls", { value: globalThis.coinPageChartControls }]]
            : []);
        `)}`,
      };
    // The list is installed as the process starts; a refresh needs a running Next server.
    if (specifier === "#web/lib/listed-coins.server.ts") return { shortCircuit: true, url: "data:text/javascript,export const keepListedCoins = async () => {}" };
    if (specifier === "server-only") return { shortCircuit: true, url: "data:text/javascript,export {}" };
    if (specifier === "#web/lib/server-config.ts" && context.parentURL === coinPageUrl)
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`
          import { webConfig as configured } from ${JSON.stringify(serverConfig)};
          export const webConfig = () => ({ ...configured(), canonicalDev: globalThis.coinPageCanonicalDev ?? false });
        `)}`,
      };
    if (specifier === "#web/lib/backend-api/coin-page.ts")
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`
          import { coinObjectBackendPageRead, coinTypeBackendPageRead } from ${JSON.stringify(webReader)};
          import { coinPageReadHandler } from ${JSON.stringify(backendHandler)};
          import { coinPageDependencies, coinPageExplorer } from ${JSON.stringify(runtime)};
          import { readCoinPage } from ${JSON.stringify(serverRead)};
          const relay = coinPageReadHandler({
            read: readCoinPage, configured: coinPageDependencies, explorer: coinPageExplorer,
            creatorName: async (address) => address === ${JSON.stringify(COIN_FIXTURE.creator)} ? "creator.sui" : null,
            presaleExists: async (id) => {
              if (id === ${JSON.stringify(UNAVAILABLE_SALE_ID)}) throw new Error("Presale lookup unavailable");
              return id === ${JSON.stringify(SALE_ID)};
            },
            resolve: async (coinType) => {
              if (coinType === ${JSON.stringify(COIN_FIXTURE.coinType)}) return { kind: "launch", coinType, launchId: ${JSON.stringify(COIN_FIXTURE.launchId)} };
              if (coinType === ${JSON.stringify(SALE_TYPE)}) return { kind: "presale", coinType, presaleId: ${JSON.stringify(SALE_ID)} };
              if (coinType === ${JSON.stringify(SUI_COIN_TYPE)}) return { kind: "generic", coinType, name: "Sui", symbol: "SUI" };
              if (coinType === ${JSON.stringify(OUTSIDE_TYPE)}) return { kind: "generic", coinType, name: "Outside", symbol: "OUT", iconUrl: "https://example.com/outside.png", postQuantum: ${JSON.stringify(MARK)} };
              if (coinType === ${JSON.stringify(MARKED_TYPE)}) return { kind: "generic", coinType, name: "Brook", symbol: "BROOK", postQuantum: ${JSON.stringify(MARK)} };
              if (coinType === ${JSON.stringify(UNTRACKED_TYPE)}) return { kind: "generic", coinType, name: "Harbor Token", symbol: "HARBOR" };
              return { kind: "not-found", coinType };
            },
          });
          const dependencies = { origin: "https://www.blast.fun", headers: async () => new Headers(), relay };
          const objectRead = coinObjectBackendPageRead(dependencies);
          const typeRead = coinTypeBackendPageRead(dependencies);
          // While a test sets \`coinPageSharedOnly\`, a viewer-scoped read fails: only the shared copy's readers may answer.
          const viewer = (read) => (key) => {
            if (globalThis.coinPageSharedOnly) throw new Error("A shared copy read through the viewer's relay");
            return read(key);
          };
          export const readCoinObjectPageFromBackend = viewer(objectRead);
          export const readCoinTypePageFromBackend = viewer(typeRead);
          export const readSharedCoinObjectPage = objectRead;
          export const readSharedCoinTypePage = typeRead;
        `)}`,
      };
    // The test has no prices relay; while a test sets \`coinPageShareRate\`, the unfurl image takes that quote rate.
    if (specifier === "./share-rate.ts" && context.parentURL === shareImageCache)
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`
          import { shareQuoteRate as read } from ${JSON.stringify(shareRate)};
          export const shareQuoteRate = (type) => globalThis.coinPageShareRate ?? read(type);
        `)}`,
      };
    // The page's first market read goes through the backend relay, which this test has not; while a test sets
    // `globalThis.coinPageMarket` to the fixture's origin, it reads the keyed fixture directly instead.
    if (specifier === "#web/modules/launchpad-coin/initial-market.ts")
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(`
          import * as relayed from ${JSON.stringify(initialMarket)};
          export const { wantsInitialMarket, withinMarketTimeout } = relayed;
          export const initialQuoteRate = async () => null;
          export function initialMarketDependencies(expected, headers) {
            const origin = globalThis.coinPageMarket;
            if (!origin) return relayed.initialMarketDependencies(expected, headers);
            const keyed = async (input, init) => {
              await globalThis.coinPageMarketGate?.(new URL(input));
              const response = await fetch(input, { ...init, headers: { ${JSON.stringify(BLAST_INFRA_KEY_HEADER)}: ${JSON.stringify(TEST_BLAST_INFRA_KEY)} } });
              if (globalThis.coinPageFullMinutePage && new URL(input).searchParams.get("interval") === "1m") {
                const body = await response.json();
                const row = body.candles[0];
                body.candles = Array.from({ length: 2000 }, (_, i) => ({ ...row, open: row.close, bucket_start: row.bucket_start + i * 60_000 }));
                return Response.json(body);
              }
              if (globalThis.coinPageExpiredInterval !== new URL(input).searchParams.get("interval")) return response;
              const body = await response.json();
              body.provenance.timestamp_ms -= 60_000;
              body.provenance.observed_ms -= 60_000;
              return Response.json(body);
            };
            return { origin, fetch: keyed, now: Date.now, timeoutMs: 3000, statusCacheMs: 0, expected };
          }
        `)}`,
      };
    return nextResolve(specifier, context);
  },
});

let fixture: CoinFixtureServer;
type CoinRoute = typeof import("./page.tsx").default;
let CoinPage: (input: Parameters<CoinRoute>[0]) => Promise<ReactElement>;
let shareImage: typeof import("#web/app/(app)/(social)/coin/[coinKey]/share-image/route.ts").GET;
let generateMetadata: typeof import("#web/app/(app)/(social)/coin/[coinKey]/page.tsx").generateMetadata;

before(async () => {
  // A keyed blast-infra: the server's reads must carry BLAST_INFRA_API_KEY.
  fixture = await startCoinFixtureServer({ apiKey: TEST_BLAST_INFRA_KEY, now: () => Date.now() });
  // The page's process-wide dependencies read these once, on first use.
  Object.assign(process.env, {
    NODE_ENV: "development",
    BLAST_INFRA_ORIGIN: fixture.origin,
    BLAST_INFRA_API_KEY: TEST_BLAST_INFRA_KEY,
  });
  const route = await import("#web/app/(app)/(social)/coin/[coinKey]/page.tsx");
  generateMetadata = route.generateMetadata;
  CoinPage = async input => {
    const frame = route.default(input);
    const page = await (frame.props as { children: Promise<ReactElement> }).children;
    if (page.type !== CoinScreenBoundary) return page;
    // Inspect the resolved terminal. Routing failures must reject before this boundary.
    const { children, fallback } = page.props as { children: Promise<typeof page>; fallback: ReactElement };
    const pending = JSDOM.fragment(renderToStaticMarkup(fallback));
    assert.ok(pending.querySelector('[aria-label="Opening coin"][aria-busy="true"]'));
    // The way back works while the coin opens. Nothing else can be pressed: the figures on their way are inert.
    assert.equal(pending.querySelector(":is(a, button, input):not([data-coin-back] *, [inert] *)"), null);
    return children;
  };
  ({ GET: shareImage } = await import("#web/app/(app)/(social)/coin/[coinKey]/share-image/route.ts"));
});

after(() => fixture.close());

function screenOf(element: ReactElement): ReactElement<ComponentProps<typeof BondingCoinScreen>> {
  const [boundary] = (element as ReactElement<{ children: ReactElement[] }>).props.children;
  assert.ok(isValidElement<{ children: ReactNode }>(boundary));
  const screen = boundary.props.children;
  assert.ok(isValidElement<ComponentProps<typeof BondingCoinScreen>>(screen) && screen.type === BondingCoinScreen);
  return screen;
}

function terminalOf<P>(element: ReactElement): ReactElement<P> {
  const screen = screenOf(element);
  return { ...screen, props: screen.props.slots as P };
}

function params(coinKey: string, search: Record<string, string | string[]> = {}) {
  return { params: Promise.resolve({ coinKey }), searchParams: Promise.resolve(search) };
}

/** The HTTP status a page-level throw answers with, or null when the page rendered. */
async function pageStatus(launchId: string): Promise<number | null> {
  try {
    await CoinPage(params(launchId));
    return null;
  } catch (error) {
    if (isHTTPAccessFallbackError(error)) return getAccessFallbackHTTPStatus(error);
    throw error;
  }
}

test("navigation can load the live screen code before the coin resolves, without committing a success fallback", { timeout: 5000 }, async () => {
  const { default: route } = await import("./page.tsx");
  const { LiveScreen } = await import("#web/components/launchpad/coin/LiveScreen.tsx");
  const pending = Promise.withResolvers<{ coinKey: string }>();
  const frame = route({ params: pending.promise });
  assert.equal(frame.type, LiveScreen);
  const screen = (frame.props as { children: Promise<ReactElement> }).children;
  pending.resolve({ coinKey: "not-a-launch" });
  await assert.rejects(screen, error => isHTTPAccessFallbackError(error) && getAccessFallbackHTTPStatus(error) === 404);
});

test("malformed, unknown and foreign launch IDs answer 404 from the page itself, before any slot", async () => {
  for (const id of ["not-a-launch", "0x2%3", COIN_FIXTURE.launchId.toUpperCase(), "0x2", COIN_FIXTURE.unknownLaunchId, FOREIGN_OBJECT_ID]) {
    assert.equal(await pageStatus(id), 404, id);
  }
  assert.equal((await generateMetadata(params(COIN_FIXTURE.unknownLaunchId))).title, "Page not found");
});

test("the same launch URL renders every lifecycle as one page", async () => {
  for (const lifecycle of ["opening_round", "live", "migration_ready", "migrated"] as const) {
    Object.assign(fixture.state, { indexed: lifecycle, fresh: lifecycle });
    const element = (await CoinPage(params(COIN_FIXTURE.launchId))) as ReactElement<{ children: ReactElement[] }>;
    assert.ok(isValidElement(element));
    const [, live] = element.props.children as ReactElement<Record<string, unknown>>[];
    const terminal = terminalOf<Record<string, unknown>>(element);
    assert.ok(terminal && live);
    assert.equal(live.props.launchId, COIN_FIXTURE.launchId);
    assert.equal(live.props.tradable, false, `${lifecycle}: indexed data cannot enable signing without a released deployment`);
    assert.ok(terminal.props.chart && terminal.props.activity && terminal.props.execution);
    for (const key of ["market", "overview", "discovery"]) assert.equal(terminal.props[key], null);
  }
  const meta = await generateMetadata(params(COIN_FIXTURE.launchId));
  const canonical = `/coin/${encodeURIComponent(COIN_FIXTURE.coinType)}`;
  assert.deepEqual(meta.title, { absolute: "FROGGY | Blast" });
  assert.equal(meta.alternates?.canonical, canonical);
  assert.equal(meta.openGraph?.title, "Froggy (FROGGY)");
  assert.equal(meta.openGraph?.url, `https://www.blast.fun${canonical}`);
  assert.deepEqual(meta.openGraph?.images, [{
    url: `https://www.blast.fun${canonical}/share-image?v=3`,
    alt: "Froggy on Blast",
    width: 1200,
    height: 630,
    type: "image/png",
  }]);
  assert.ok(meta.twitter && "card" in meta.twitter);
  assert.equal(meta.twitter.card, "summary_large_image");
  assert.deepEqual(meta.twitter.images, meta.openGraph?.images);
});

test("in-app coin navigation keeps the previous screen until the terminal is ready", async () => {
  const { default: route } = await import("./page.tsx");
  const tests = globalThis as typeof globalThis & { coinPageHeaders?: Record<string, string> };
  const screen = async () => {
    const frame = route(params(COIN_FIXTURE.coinType));
    return (frame.props as { children: Promise<ReactElement> }).children;
  };
  Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue: "ok" });
  try {
    tests.coinPageHeaders = { "sec-fetch-dest": "empty" };
    const refreshed = await screen();
    assert.equal(refreshed.type, CoinScreenBoundary, "refresh keeps the document boundary and mounted holder rows");
    const { children, fallback } = refreshed.props as { children: ReactElement; fallback: ReactElement | null };
    assert.equal(fallback, null, "a cold client chunk must not replace Home with a skeleton");
    assert.ok(isValidElement(children), "the navigation boundary receives a resolved terminal");
    assert.ok(terminalOf(children));
  } finally {
    delete tests.coinPageHeaders;
  }
  const document = await screen();
  assert.equal(document.type, CoinScreenBoundary);
  await (document.props as { children: Promise<ReactElement> }).children;
});

test("a type tag opens the same Blast launch before trading and after graduation", async () => {
  for (const lifecycle of ["opening_round", "migrated"] as const) {
    Object.assign(fixture.state, { indexed: lifecycle, fresh: lifecycle, infra: "ok", venue: "ok" });
    const element = (await CoinPage(params(encodeURIComponent(COIN_FIXTURE.coinType)))) as ReactElement<{ children: ReactElement<{ launchId: string }>[] }>;
    assert.equal(element.props.children[1]?.props.launchId, COIN_FIXTURE.launchId);
  }
  assert.equal((await generateMetadata(params(COIN_FIXTURE.coinType))).alternates?.canonical, `/coin/${encodeURIComponent(COIN_FIXTURE.coinType)}`);
});

test("a presale coin type forwards to the presale and preserves the query", async () => {
  await assert.rejects(CoinPage(params(SALE_TYPE, { from: "home" })), (error) =>
    isRedirectError(error) && getURLFromRedirectError(error) === `/presale/${SALE_ID}?from=home`);
});

test("a presale object ID redirects even when launch data is unavailable", async () => {
  Object.assign(fixture.state, { infra: "down", fresh: "down" });
  try {
    await assert.rejects(CoinPage(params(SALE_ID, { from: "home", tab: ["sale", "claims"], ref: "" })), (error) =>
      isRedirectError(error) && getURLFromRedirectError(error) === `/presale/${SALE_ID}?from=home&tab=sale&tab=claims&ref=`);
  } finally {
    Object.assign(fixture.state, { infra: "ok", fresh: "live" });
  }
});

test("an unavailable presale lookup does not turn a possible sale into a 404", async () => {
  await assert.rejects(pageStatus(UNAVAILABLE_SALE_ID), { message: "Coin read unavailable" });
});

test("a known coin without a tracked market says it has no chart yet and offers Buy while trading is on", async () => {
  const previous = process.env.BLAST_TRADING_ENABLED;
  try {
    for (const [flag, buttons] of [["true", 1], ["false", 0]] as const) {
      process.env.BLAST_TRADING_ENABLED = flag;
      const dom = JSDOM.fragment(renderToStaticMarkup(await CoinPage(params(encodeURIComponent(UNTRACKED_TYPE)))));
      assert.equal(dom.querySelector("h1 .ticker")?.textContent, "$HARBOR");
      assert.equal(dom.querySelector("[data-coin-type-tag] code")?.textContent, "0xfc00…00c3::HARBOR");
      assert.match(dom.querySelector("[data-empty-state]")?.textContent ?? "", /^No price or chart yet/);
      assert.equal(dom.querySelectorAll('button[aria-label="Buy HARBOR"]').length, buttons, `trading ${flag}`);
    }
  } finally {
    if (previous === undefined) delete process.env.BLAST_TRADING_ENABLED;
    else process.env.BLAST_TRADING_ENABLED = previous;
  }
});

test("a coin outside the catalog keeps its own picture and quantum mark, and offers no Buy", async () => {
  const markup = renderToStaticMarkup(await CoinPage(params(encodeURIComponent(OUTSIDE_TYPE))));
  const dom = JSDOM.fragment(markup);
  assert.match(dom.querySelector("[data-coin-identity] img")?.getAttribute("src") ?? "", /outside\.png/);
  assert.match(dom.querySelector("h1 a.coinPostQuantumLink")?.getAttribute("href") ?? "", new RegExp(`${MARK}$`));
  assert.match(dom.querySelector("[data-empty-state]")?.textContent ?? "", /^No price or chart yet/);
  assert.equal(dom.querySelector('button[aria-label^="Buy"]'), null);
});

test("a short coin type opens an ordinary coin and an unknown type returns 404", async (t) => {
  const now = new Date();
  const original = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) =>
    String(input) === "https://sui-circulation.suiexplorer.com/api/current_month_sui_circulation"
      ? Promise.resolve(Response.json({ year: now.getUTCFullYear(), month: now.getUTCMonth() + 1, circulatingSupplyValue: 4_000_000_000, circulatingSupplyPercentage: .4 }))
      : original(input, init));
  const element = await CoinPage(params("0x2::sui::SUI"));
  assert.ok(isValidElement<{ suiCirculation: { atoms: string } }>(element));
  assert.equal(element.props.suiCirculation.atoms, "4000000000000000000");
  const dom = JSDOM.fragment(renderToStaticMarkup(element));
  assert.equal(dom.querySelector("h1")?.textContent, "$SUI");
  assert.equal(dom.querySelector('h1 [aria-label="Verified"]'), null);
  assert.match(dom.textContent ?? "", /\$SUI/);
  assert.equal(dom.querySelector("[data-coin-type-tag] code")?.textContent, "0x0000…0002::SUI");
  assert.ok(dom.querySelector('[data-coin-type-tag] button[aria-label$="Copy full coin address"]'));
  const meta = await generateMetadata(params("0x2::sui::SUI"));
  const canonical = `/coin/${encodeURIComponent(SUI_COIN_TYPE)}`;
  assert.equal(meta.alternates?.canonical, canonical);
  const pageUrl = `https://www.blast.fun${canonical}`;
  assert.equal(meta.openGraph?.url, pageUrl);
  const imageUrl = `${pageUrl}/share-image?v=3`;
  const image = { url: imageUrl, alt: "Sui on Blast", width: 1200, height: 630, type: "image/png" };
  assert.deepEqual(meta.openGraph?.images, [image]);
  assert.deepEqual(meta.twitter?.images, [image]);
  const response = await shareImage(new Request(imageUrl), params(encodeURIComponent(SUI_COIN_TYPE)));
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Content-Type"), "image/png");
  const png = Buffer.from(await response.arrayBuffer());
  assert.equal(png.readUInt32BE(16), 1200);
  assert.equal(png.readUInt32BE(20), 630);
  // A curated pool coin states its identity only: its own mark on the right, the lockup's pink on the left.
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300, s-maxage=300, stale-while-revalidate=600");
  const [, , logoBlue] = [...await sharp(png).extract({ left: 940, top: 300, width: 1, height: 1 }).removeAlpha().raw().toBuffer()];
  assert.ok(logoBlue! > 200, "the SUI mark fills the coin disc");
  const lockup = await sharp(png).extract({ left: 66, top: 62, width: 1, height: 1 }).removeAlpha().raw().toBuffer();
  assert.deepEqual([...lockup], [255, 76, 152]);
  assert.equal(await pageStatus("0x2::sui::UNKNOWN"), 404);
});

test("a launch link unfurls the page's own figures through the share card's model, read with no viewer's headers", async () => {
  const { coinUnfurl } = await import("#web/modules/launchpad-coin/share-image-cache.ts");
  const { readSharedCoinRoute } = await import("#web/modules/launchpad-coin/read.ts");
  const { coinShareIdentity } = await import("#web/modules/launchpad-coin/share.ts");
  for (const [lifecycle, stage] of [["live", "bonding"], ["migration_ready", "graduating"], ["migrated", "graduated"]] as const) {
    Object.assign(fixture.state, { indexed: lifecycle, fresh: lifecycle, infra: "ok", venue: "ok" });
    const resolved = await readSharedCoinRoute({ kind: "launch-id", launchId: COIN_FIXTURE.launchId });
    assert.ok(resolved.kind === "launch" && resolved.transfer.read.kind === "coin");
    const identity = coinShareIdentity(resolved);
    assert.ok(identity);
    const { card, complete } = coinUnfurl(resolved.transfer.read.page, identity, { rate: "2", known: true }, 0);
    assert.equal(card.stage, stage, lifecycle);
    assert.equal(card.symbol, "FROGGY");
    assert.equal(card.quote?.symbol, "SUI");
    assert.match(card.cap ?? "", /^\$[\d.]+[KMB]?$/, `${lifecycle}: the cap is in dollars with a rate`);
    assert.equal(typeof card.holders, "number");
    if (stage === "bonding") assert.ok(card.progress !== null && card.progress >= 0 && card.progress <= 100, "a bonding coin shows its progress");
    assert.ok(complete);
    // Without a rate the cap is stated in the quote coin, as the coin page does, never invented in dollars.
    assert.match(coinUnfurl(resolved.transfer.read.page, identity, { rate: null, known: true }, 0).card.cap ?? "", /\u00a0SUI$/);
    assert.equal(coinUnfurl(resolved.transfer.read.page, identity, { rate: null, known: false }, 0).complete, false);
  }
  // A graduated coin whose venue pool is not indexed yet has no market cap: drawn, never shared.
  // (A venue read that fails after an earlier answer is served Stale, with its figures: that picture is complete.)
  for (const venue of ["untracked"] as const) {
    Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue });
    const resolved = await readSharedCoinRoute({ kind: "launch-id", launchId: COIN_FIXTURE.launchId });
    assert.ok(resolved.kind === "launch" && resolved.transfer.read.kind === "coin");
    const { card, complete } = coinUnfurl(resolved.transfer.read.page, coinShareIdentity(resolved)!, { rate: "2", known: true }, 0);
    assert.equal(card.cap, null, venue);
    assert.equal(complete, false, venue);
  }
  const tests = globalThis as typeof globalThis & { coinPageSharedOnly?: boolean; coinPageShareRate?: unknown };
  const image = async (lifecycle: "live" | "migrated") => {
    Object.assign(fixture.state, { indexed: lifecycle, fresh: lifecycle, infra: "ok", venue: "ok" });
    return shareImage(new Request("https://www.blast.fun/coin/x/share-image?v=3"), params(COIN_FIXTURE.launchId));
  };
  try {
    // Only the shared copy's readers answer: a viewer-scoped read (with that visitor's headers) would throw.
    tests.coinPageSharedOnly = true;
    // No prices relay here, so the quote's rate is unknown: the picture is drawn but never shared.
    const unknown = await image("live");
    assert.equal(unknown.status, 200);
    assert.equal(unknown.headers.get("Content-Type"), "image/png");
    assert.equal(unknown.headers.get("Cache-Control"), "private, no-store");
    const png = Buffer.from(await unknown.arrayBuffer());
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    // With every figure read, the same picture serves everyone and the edge may share it.
    tests.coinPageShareRate = { rate: "2", known: true };
    // The process keeps an incomplete picture briefly; a coin key it has not drawn yet shows the complete answer.
    Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue: "ok" });
    const complete = await shareImage(new Request("https://www.blast.fun/coin/x/share-image?v=3"), params(encodeURIComponent(COIN_FIXTURE.coinType)));
    assert.equal(complete.status, 200);
    assert.equal(complete.headers.get("Cache-Control"), "public, max-age=300, s-maxage=300, stale-while-revalidate=600");
  } finally {
    delete tests.coinPageSharedOnly;
    delete tests.coinPageShareRate;
  }
});

// Read complete SSR output, including lazy chart and ticket boundaries, without
// depending on the order in which the modules happened to load in earlier tests.
async function settledHtml(element: ReactNode) {
  const { prelude } = await prerender(element);
  // A completed stream can still contain placement scripts that a static JSDOM
  // fragment cannot run. Resolve the imports, then inspect the settled tree.
  await new Response(prelude).text();
  return renderToStaticMarkup(element);
}

async function settledMarkup(element: ReactNode) {
  return JSDOM.fragment(await settledHtml(element));
}

test("a coin of the first Blast renders the inline swap with no open sheet before market data arrives", async () => {
  const coinType = listedType("Visor");
  const previous = process.env.BLAST_TRADING_ENABLED;
  process.env.BLAST_TRADING_ENABLED = "true";
  try {
    const input = params(encodeURIComponent(coinType));
    const page = await CoinPage(input);
    const pending = await settledMarkup(page);
    const placeholder = pending.querySelector('#coin-trade [aria-label="Loading trading"][aria-busy="true"]');
    assert.ok(placeholder);
    assert.equal(pending.querySelector('#coin-trade :is(button, input):not([inert] *), [role="dialog"]'), null);
    // Inspect the same page with the ticket passed through its client boundary, before any quote.
    assert.ok(isValidElement<{ trade: ReactNode }>(page));
    const { trade } = page.props;
    assert.ok(isValidElement<ComponentProps<typeof TradeBoundary>>(trade) && trade.type === TradeBoundary);
    const dom = await settledMarkup(cloneElement(page, { trade: trade.props.children }));
    assert.equal(dom.querySelector("h1 button")?.getAttribute("aria-label"), "$Visor. Blast Visor. Copy the full name");
    assert.equal(dom.querySelector("h1 .ticker")?.textContent, "$Visor");
    // How Blast built the coin is not something a trader decides on: no version badge.
    assert.doesNotMatch(dom.querySelector("h1")?.textContent ?? "", /V1/);
    assert.equal((dom.querySelector("[data-coin-chart-header]")?.textContent ?? "").match(/Graduated/g)?.length, 1, "said once, in the venue's chip");
    assert.equal(dom.querySelector('.status[data-tone="live"]'), null);
    assert.match(dom.querySelector('aside[id="coin-trade"]')?.textContent ?? "", /Buy \$Visor.*You pay.*You get/);
    assert.match(dom.querySelector('[aria-label="Market overview"]')?.textContent ?? "", /DEXCetus/);
    assert.equal(dom.querySelector('[role="dialog"]'), null);
    const tabs = dom.querySelectorAll('section[aria-label="Trading activity"] [role="tab"]');
    assert.deepEqual([...tabs].map(tab => tab.textContent), ["Trades", "Top traders", "Holders", "Theses", "Vestings"]);
    assert.equal(tabs[0]?.getAttribute("aria-selected"), "true");
    const tradeDetails = [...dom.querySelectorAll("#coin-trade button")].find((button) => button.textContent === "Details");
    assert.equal(tradeDetails?.getAttribute("aria-expanded"), "false", "details start collapsed before the first quote");
    const costs = dom.querySelector('#coin-trade [aria-label="Costs and terms"]');
    assert.ok(costs);
    assert.deepEqual([...costs.querySelectorAll("dt")].map(label => label.textContent), [
      "You get at least", "Blast fee", "Network fee",
    ]);
    assert.equal(costs.querySelector("dd")?.textContent, "—", "reserve the minimum without inventing a quote");
    assert.equal(dom.querySelector("#coin-trade [data-trade]")?.textContent, "Sign in");
    assert.deepEqual((await generateMetadata(input)).title, { absolute: "Visor | Blast" });
  } finally {
    if (previous === undefined) delete process.env.BLAST_TRADING_ENABLED;
    else process.env.BLAST_TRADING_ENABLED = previous;
  }
});

function marketDexName(dom: DocumentFragment) {
  const labels = dom.querySelectorAll('[aria-label="Market overview"] dt');
  return Array.from(labels).find(label => label.textContent === "DEX")?.nextElementSibling?.textContent;
}

test("a listed coin's first draw opens on the viewer's saved range", async (t) => {
  const state = globalThis as { coinPageChartControls?: string };
  t.after(() => { delete state.coinPageChartControls; });
  state.coinPageChartControls = "range=7d&interval.7d=4h";
  const open = async (search = {}) => {
    const screen = await CoinPage(params(encodeURIComponent(listedType("Visor")), search));
    assert.ok(isValidElement<{ chartLoading: ReactElement<{ controls: ChartControls }> }>(screen));
    const legacy = screen.props.chartLoading ? screen : (screen.props as unknown as { children: ReactElement<{ chartLoading: ReactElement<{ controls: ChartControls }> }> }).children;
    return legacy.props.chartLoading.props.controls;
  };
  assert.deepEqual(await open(), { range: "7d", interval: "4h" });
  assert.deepEqual(await open({ range: "24h" }), { range: "24h", interval: "5m" });
});

test("every legacy coin page show the verified check, shared chart and their DEX", async () => {
  const expected = ["Oldie/Bluefin", "Blast Visor/Cetus"];
  const actual = await Promise.all(listedCoins().filter((coin) => coin.kind === "blast_v1").map(async ({ coinType, name, symbol, dev = "" }) => {
    const dom = await settledMarkup(await CoinPage(params(encodeURIComponent(coinType))));
    assert.ok(dom.querySelector(`[data-coin-chart-header] .addresses > .coinAddress + .creator button[aria-label="Dev ${dev.slice(0, 6)}…${dev.slice(-4)}. Copy dev wallet address"]`), name);
    const chart = dom.querySelector('section[aria-label="Price chart"]');
    // Desktop markup: one menu shows the selected interval and the range is the return tile under the plot.
    assert.equal(chart?.querySelector("[data-interval-menu]")?.textContent, "15m");
    assert.equal(chart?.querySelector('[data-coin-returns] [aria-pressed="true"]')?.getAttribute("data-return-window"), "all");
    assert.ok(chart?.querySelector("[data-coin-returns]"));
    assert.match(dom.querySelector("[data-coin-type-tag] code")?.textContent ?? "", /^0x[\da-f]{4}…[\da-f]{4}::\w+(?:::\w+)?$/);
    assert.ok(dom.querySelector('[data-coin-type-tag] button[aria-label$="Copy full coin address"]'));
    const heading = dom.querySelector("h1")!;
    const badge = heading.querySelector('[role="img"][aria-label="Verified"]');
    assert.ok(badge, name);
    const displayName = name.toLowerCase() === symbol.toLowerCase() ? "" : name;
    // Static markup includes both responsive labels; the accessible identity is shared.
    if (displayName) assert.equal(heading.querySelector("button")?.getAttribute("aria-label"), `$${symbol}. ${name}. Copy the full name`);
    else assert.equal(heading.textContent, `$${symbol}${badge.textContent}`);
    assert.equal(heading.querySelector(".ticker")?.textContent, `$${symbol}`);
    assert.doesNotMatch(heading.textContent ?? "", /V1/);
    return `${name}/${marketDexName(dom)}`;
  }));
  assert.deepEqual(actual, expected);
});

test("a community coin shows its mark and a Cetus chart without a deployer badge", async () => {
  const coinType = listedType("BELL");
  const dom = await settledMarkup(await CoinPage(params(encodeURIComponent(coinType))));
  const heading = dom.querySelector("h1");
  assert.equal(heading?.querySelector(".ticker")?.textContent, "$BELL");
  assert.ok(heading?.querySelector('[aria-label="Verified community"]'));
  assert.equal(dom.querySelector('button[aria-label$="Copy dev wallet address"]'), null);
  assert.equal(dom.querySelector('[aria-label="Verified"]'), null);
  assert.ok(dom.querySelector('section[aria-label="Price chart"]'));
  assert.equal(marketDexName(dom), "Cetus");
});

test("a tracked coin's quantum mark is in the first markup, before any market read", async () => {
  const dom = JSDOM.fragment(renderToStaticMarkup(await CoinPage(params(encodeURIComponent(MARKED_TYPE)))));
  assert.equal(dom.querySelector("h1 a.coinPostQuantumLink")?.getAttribute("href")?.endsWith(MARK), true);
});

test("a community coin links to its post-quantum publication, when it has one", async () => {
  for (const symbol of ["BELL", "MEOW"]) {
    const dom = await settledMarkup(await CoinPage(params(encodeURIComponent(listedType(symbol)))));
    const heading = dom.querySelector("h1");
    assert.equal(heading?.querySelector(".ticker")?.textContent, `$${symbol}`);
    assert.ok(heading?.querySelector('[aria-label="Verified community"]'));
    assert.equal(dom.querySelector('[aria-label="Verified"]'), null);
    const publication = heading?.querySelector(".coinPostQuantumLink");
    if (symbol === "BELL") assert.equal(publication, null);
    else assert.match(publication?.getAttribute("href") ?? "", /MeowProof1+$/);
    assert.equal(marketDexName(dom), "Cetus");
  }
});

test("a coin with another name on chain has a Cetus chart and is marked as a verified community", async () => {
  const coinType = listedType("SOLO");
  const dom = await settledMarkup(await CoinPage(params(encodeURIComponent(coinType))));
  const heading = dom.querySelector("h1");
  assert.match(heading?.textContent ?? "", /Just One Coin\$SOLO/);
  assert.ok(dom.querySelector('button[aria-label="Coin SOLO · 0xfc00…00c6. Copy full coin address"]'));
  assert.ok(heading?.querySelector('[aria-label="Verified community"]'));
  assert.equal(heading?.querySelector('[aria-label="Verified"]'), null);
  assert.ok(dom.querySelector('section[aria-label="Price chart"]'));
  assert.equal(marketDexName(dom), "Cetus");
});

test("a launched coin that our list calls a verified community wears that check on its own page", async (t) => {
  t.after(() => installCoinCatalog(withSitePictures(LISTED_COIN_ROWS)));
  installCoinCatalog(withSitePictures([...LISTED_COIN_ROWS, { ...LISTED_COIN_ROWS.find((row) => row.symbol === "HARBOR")!, coin_type: COIN_FIXTURE.coinType, position: LISTED_COIN_ROWS.length, verified_community: true }]));
  Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok" });
  const screen = screenOf(await CoinPage(params(COIN_FIXTURE.launchId)) as ReactElement);
  const slot = <p>Slot fixture</p>;
  const heading = JSDOM.fragment(renderToStaticMarkup(cloneElement(screen, { slots: { ...screen.props.slots, chart: slot, execution: slot, activity: slot, holders: slot, theses: slot } }))).querySelector("h1");
  assert.ok(heading?.querySelector('[aria-label="Verified community"]'));
  assert.equal(heading?.querySelector('[aria-label="Verified"]'), null);
});

test("WP2: the browser's market slots are handed neither blast-infra’s origin nor its key", async () => {
  Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok" });
  const element = (await CoinPage(params(COIN_FIXTURE.launchId))) as ReactElement<{ children: ReactElement[] }>;
  const terminal = terminalOf<Record<string, ReactElement<Record<string, unknown>>>>(element);
  for (const slot of ["chart", "holders", "activity"] as const) {
    const props = JSON.stringify(terminal.props[slot].props, (_, value) => (typeof value === "bigint" ? String(value) : value));
    assert.ok(!props.includes(fixture.origin), `${slot}: ${props.slice(0, 200)}`);
    assert.ok(!props.includes(TEST_BLAST_INFRA_KEY), slot);
  }
  // Wallet cursors validate the same public deployment as the chart. The relay owns its origin and key.
  const holders = terminal.props.holders.props;
  assert.deepEqual(Object.keys(holders).sort(), ["holderNode", "initialActivity", "market", "page"]);
  if (holders.holderNode) assert.deepEqual(Object.keys(holders.holderNode).sort(), ["baseUrl", "network"]);
  assert.deepEqual(Object.keys(holders.market as object), ["expected"]);
  assert.deepEqual(holders.market, terminal.props.chart.props.market);
});

test("a blast-infra outage keeps a known launch's page instead of a 404", async () => {
  Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok" });
  assert.equal(await pageStatus(COIN_FIXTURE.launchId), null);
  for (const infra of ["down", "starting", "lagging"] as const) {
    fixture.state.infra = infra;
    assert.equal(await pageStatus(COIN_FIXTURE.launchId), null, infra);
  }
  fixture.state.infra = "ok";
});

test("in a total outage an unconfirmed ID renders noindex, never an indexable coin page", async () => {
  Object.assign(fixture.state, { indexed: "live", fresh: "down", infra: "down", venue: "ok" });
  try {
    assert.equal(await pageStatus(COIN_FIXTURE.unknownLaunchId), null, "cannot be called not found either");
    const metadata = await generateMetadata(params(COIN_FIXTURE.unknownLaunchId));
    assert.deepEqual(metadata.robots, { index: false, follow: false });
    assert.equal(metadata.title, "Launch not confirmed");
  } finally {
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  }
});

test("the deferred migration slot shows the recorded venue and stays disabled without signing configuration", async () => {
  const { CoinMigration } = await import("#web/components/launchpad/migration/CoinMigrationEntry.tsx");
  const router = { refresh: () => assert.fail("no migration completed") } as unknown as AppRouterInstance;
  const dom = JSDOM.fragment(await settledHtml(
    <AppRouterContext value={router}>
      <CoinMigration launchId={COIN_FIXTURE.launchId} venue="bluefin" config={null} privyAppId={null} nonce="" />
    </AppRouterContext>,
  ));
  const section = dom.querySelector('[aria-label="Complete migration"]');
  assert.match(section?.textContent ?? "", /Bluefin/);
  const action = section?.querySelector("button");
  assert.match(action?.textContent ?? "", /Migration isn’t open here yet/);
  assert.equal(action?.getAttribute("aria-disabled"), "true");
});

test("a MigrationReady launch on a supported route renders the public Complete migration action for its recorded venue", async () => {
  Object.assign(fixture.state, { indexed: "migration_ready", fresh: "migration_ready", infra: "ok", venue: "ok" });
  try {
    const element = (await CoinPage(params(COIN_FIXTURE.launchId))) as ReactElement<{ children: ReactElement[] }>;
    type ActionSlot = ReactElement<{ actions?: CoinActionSlots }>;
    type Ticket = ReactElement<{ children: ActionSlot }>;
    const terminal = terminalOf<{ execution: ReactElement<{ children: Ticket }> }>(element);
    const execution = terminal.props.execution.props.children;
    const migration = execution.props.children.props.actions?.migration;
    assert.ok(migration, "the page wires the migration slot");
    const slot = migration({
      launchId: COIN_FIXTURE.launchId,
      route: { venue: "bluefin", tickSpacing: 60, feeRate: 3000n, supported: true, reason: null },
    }) as ReactElement<{ launchId: string; venue: string }>;
    const { CoinMigrationSlot } = await import("#web/components/launchpad/migration/CoinMigrationSlot.tsx");
    assert.equal(slot.type, CoinMigrationSlot);
    assert.deepEqual(slot.props, { launchId: COIN_FIXTURE.launchId, venue: "bluefin" });
  } finally {
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  }
});

test("indexed lifecycle data never enables execution before the launch can be read from a released deployment", async () => {
  for (const lifecycle of ["opening_round", "live", "migration_ready", "migrated"] as const) {
    Object.assign(fixture.state, {indexed: lifecycle, fresh: lifecycle});
    const element = await CoinPage(params(COIN_FIXTURE.launchId)) as ReactElement<{children: ReactElement<{execution: ReactNode}>[]}>;
    const execution = terminalOf<{execution: ReactElement}>(element).props.execution;
    // Check both the non-interactive first frame and the fully streamed execution slot.
    assert.match(renderToStaticMarkup(execution), /data-availability="unverified"/);
    const html = await settledHtml(execution);
    assert.match(html, /data-availability="unverified"/);
    assert.match(html, /Nothing can be signed until the launch object can be read/);
    assert.doesNotMatch(html, /<button(?![^>]*disabled)[^>]*>(Buy|Sell|Review|Join)/);
  }
  Object.assign(fixture.state, {indexed: "live", fresh: "live"});
});

test("the confirmed coin route is ready while entry chart and activity reads wait", { timeout: 15_000 }, async () => {
  Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue: "ok" });
  const market = globalThis as { coinPageMarket?: string; coinPageMarketGate?: (url: URL) => Promise<void> };
  let activityStarted = false;
  const chartGate = Promise.withResolvers<void>();
  const activityGate = Promise.withResolvers<void>();
  market.coinPageMarket = fixture.origin;
  market.coinPageMarketGate = ({ pathname }) => {
    if (pathname.endsWith("/activity")) {
      activityStarted = true;
      return activityGate.promise;
    }
    return pathname.endsWith("/candles") ? chartGate.promise : Promise.resolve();
  };
  let ready: Awaited<ReturnType<typeof CoinPage>> | undefined;
  const destination = CoinPage(params(COIN_FIXTURE.launchId)).then((rendered) => (ready = rendered));
  const pending: Promise<unknown>[] = [];
  try {
    const first = await waitFor(() => activityStarted && ready, "the route with market reads pending", 5000);
    assert.ok(isValidElement(first), "the route returned a screen without waiting for the market reads");
    const { chart, activity, execution } = screenOf(first).props.slots;
    assert.ok(isValidElement<{ initialSnapshot: Promise<unknown> }>(chart));
    assert.ok(isValidElement<{ initialActivity: Promise<unknown> }>(activity));
    assert.ok(execution);
    pending.push(chart.props.initialSnapshot, activity.props.initialActivity);
    assert.match(renderToStaticMarkup(chart), /Loading price history/);
    assert.match(renderToStaticMarkup(activity), /Reading trades/);
    let chartReady = false;
    void chart.props.initialSnapshot.then((snapshot) => { chartReady = Boolean(snapshot); });
    chartGate.resolve();
    await waitFor(() => chartReady, "the chart with Activity still pending", 5000);
  } finally {
    chartGate.resolve();
    activityGate.resolve();
    await Promise.all([destination, ...pending]);
    delete market.coinPageMarket;
    delete market.coinPageMarketGate;
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  }
});

test("a direct link's chart interval and range reach the chart, so a reload reads the same history", async (t) => {
  t.mock.method(Date, "now", () => 1_790_200_000_000 + 22 * 86_400_000);
  Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue: "ok" });
  const chart = async (search: Record<string, string>) => {
    const element = (await CoinPage(params(COIN_FIXTURE.launchId, search))) as ReactElement;
    return terminalOf<{ chart: ReactElement<{ controls: ChartControls }> }>(element).props.chart;
  };
  try {
    const linked = await chart({ interval: "1h", range: "7d" });
    assert.deepEqual(linked.props.controls, { interval: "1h", range: "7d" });
    const details = JSDOM.fragment(renderToStaticMarkup(linked)).querySelector('button[aria-label="Source details"]');
    assert.equal(details, null);
    // A failed read preserves the age-based overview, rather than inventing activity.
    const plain = await chart({ interval: "bogus" });
    assert.deepEqual(plain.props.controls, { interval: "1h", range: "all" }, "a failed chart read keeps the chosen default");
    assert.deepEqual((await chart({ range: "all" })).props.controls, { interval: "1h", range: "all" });
    assert.deepEqual((await chart({ range: "live", interval: "1h" })).props.controls, { interval: "1s", range: "live" });
    Object.assign(fixture.state, { indexed: "live", fresh: "live" });
    assert.deepEqual((await chart({})).props.controls, { interval: "1h", range: "all" });
  } finally {
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  }
});

test("fresh graduated entries start with an overview and a linked range stays", async (t) => {
  t.mock.method(Date, "now", () => 1_790_200_000_000 + 22 * 86_400_000);
  // Old trades remain in the opening overview; an explicit 24-hour link remains bounded.
  Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue: "ok" });
  (globalThis as { coinPageMarket?: string }).coinPageMarket = fixture.origin;
  const chart = async (search: Record<string, string>) => {
    const element = (await CoinPage(params(COIN_FIXTURE.launchId, search))) as ReactElement;
    return terminalOf<{ chart: ReactElement<{ controls: ChartControls }> }>(element).props.chart;
  };
  try {
    assert.deepEqual((await chart({})).props.controls, { interval: "1h", range: "all" }, "the unsaved default retains recent price structure");
    assert.deepEqual((await chart({ range: "24h" })).props.controls, { interval: "5m", range: "24h" }, "a linked range is what the link asked for");
  } finally {
    delete (globalThis as { coinPageMarket?: string }).coinPageMarket;
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  }
});

test("a sparse launch opens at the finer interval with its candles, without overriding a link", async t => {
  let days = 5;
  t.mock.method(Date, "now", () => 1_790_200_000_000 + days * 86_400_000);
  const state = globalThis as { coinPageFullMinutePage?: boolean; coinPageExpiredInterval?: string; coinPageMarket?: string; coinPageMarketGate?: (url: URL) => Promise<void> };
  state.coinPageMarket = fixture.origin;
  const intervals: (string | null)[] = [];
  let fine: "ready" | "slow" | "offline" = "ready";
  const gate = Promise.withResolvers<void>();
  state.coinPageMarketGate = async url => {
    if (!url.pathname.endsWith("/candles")) return;
    const interval = url.searchParams.get("interval");
    intervals.push(interval);
    if (interval !== "1m") return;
    if (fine === "slow") await gate.promise;
    if (fine !== "ready") throw new Error("offline");
  };
  t.after(() => {
    delete state.coinPageMarket;
    delete state.coinPageMarketGate;
    delete state.coinPageExpiredInterval;
    delete state.coinPageFullMinutePage;
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  });
  const entry = async (search: Record<string, string>) => {
    intervals.length = 0;
    const page = await CoinPage(params(COIN_FIXTURE.launchId, search));
    assert.ok(isValidElement(page));
    const { chart, activity } = screenOf(page).props.slots;
    assert.ok(isValidElement<{ initialSnapshot: Promise<{ controls: ChartControls; snapshot: ChartSnapshot }> }>(chart));
    assert.ok(isValidElement<{ initialActivity: Promise<unknown> }>(activity));
    const [seed] = await Promise.all([chart.props.initialSnapshot, activity.props.initialActivity]);
    assert.ok(seed);
    assert.equal(seed.snapshot.key, chartKey(seed.controls));
    return seed;
  };
  Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok" });
  const linked = await entry({ interval: "15m", range: "all" });
  assert.equal(linked.controls.interval, "15m");
  assert.deepEqual(intervals, ["15m"]);
  const direct = await entry({});
  assert.deepEqual(direct.controls, { range: "all", interval: "1m" });
  assert.deepEqual(intervals, ["1m"], "the curve has only 38 lifetime trades, so skip the coarse read");
  assert.ok(direct.snapshot.pools[0]![1].page!.candles.length > linked.snapshot.pools[0]![1].page!.candles.length);
  fine = "offline";
  const backup = await entry({});
  assert.deepEqual(backup.controls, linked.controls);
  assert.deepEqual(intervals, ["1m", "15m"]);
  fine = "ready";
  state.coinPageFullMinutePage = true;
  const full = await entry({});
  assert.deepEqual(intervals, ["1m", "15m"]);
  assert.equal(full.snapshot.pools[0]![1].page?.candles.length, 2000, "a partial coarse response cannot replace known trades");
  delete state.coinPageFullMinutePage;
  // An older coin still compares the two histories and can recover from a failed detail read.
  days = 10;
  const coarse = await entry({ interval: "1h", range: "all" });
  const automatic = await entry({});
  assert.deepEqual(automatic.controls, { range: "all", interval: "1m" });
  assert.deepEqual(intervals, ["1h", "1m"]);
  assert.ok(automatic.snapshot.pools[0]![1].page!.candles.length > coarse.snapshot.pools[0]![1].page!.candles.length);
  assert.equal(automatic.snapshot.densityChecked, true);
  for (const expired of ["1h", "1m"]) {
    state.coinPageExpiredInterval = expired;
    const delayed = await entry({});
    assert.equal(delayed.controls.interval, "1h");
    assert.ok(!delayed.snapshot.densityChecked, "expired history must not spend the browser's recovery check");
    assert.deepEqual(intervals, expired === "1h" ? ["1h"] : ["1h", "1m"]);
  }
  delete state.coinPageExpiredInterval;
  fine = "slow";
  try {
    let ready: Awaited<ReturnType<typeof entry>> | undefined;
    const pending = entry({}).then(seed => { ready = seed; });
    const stalled = await waitFor(() => ready, "the usable chart while detail is stalled", 1_500);
    await pending;
    assert.deepEqual(stalled.controls, coarse.controls);
    assert.ok(!stalled.snapshot.densityChecked, "the browser can recover if the server probe times out");
  } finally {
    gate.resolve();
  }
  fine = "offline";
  const fallback = await entry({});
  assert.deepEqual(fallback.controls, coarse.controls);
  assert.deepEqual(fallback.snapshot.pools, coarse.snapshot.pools);
  fine = "ready";
  Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", venue: "ok" });
  const migrated = await entry({ range: "all" });
  assert.deepEqual(migrated.snapshot.pools.map(([, read]) => read.page?.interval), ["1m", "1m"]);
});

test("the first quiet saved chart retains verified older trades, while a linked range stays narrow", async (t) => {
  // 76 minutes after the fixture's first trade; the newest hour has one traded bucket.
  const now = 1_790_229_600_000 + 76 * 60_000;
  t.mock.method(Date, "now", () => now);
  Object.assign(fixture.state, { indexed: "migrated", fresh: "migrated", infra: "ok", venue: "ok" });
  const testPage = globalThis as {
    coinPageMarket?: string;
    coinPageChartControls?: string;
    coinPageMarketGate?: (url: URL) => Promise<void>;
  };
  const intervals = new Set<string | null>();
  testPage.coinPageMarket = fixture.origin;
  testPage.coinPageChartControls = "range=1h";
  testPage.coinPageMarketGate = async (url) => {
    if (url.pathname.endsWith("/candles")) intervals.add(url.searchParams.get("interval"));
  };
  type Entry = Readonly<{ controls: ChartControls; snapshot: ChartSnapshot }>;
  const chart = async (search: Record<string, string>) => {
    const page = await CoinPage(params(COIN_FIXTURE.launchId, search));
    assert.ok(isValidElement(page));
    const { chart, activity } = screenOf(page).props.slots;
    assert.ok(isValidElement<{ initialSnapshot: Promise<Entry> }>(chart));
    assert.ok(isValidElement<{ initialActivity: Promise<unknown> }>(activity));
    const [entry] = await Promise.all([chart.props.initialSnapshot, activity.props.initialActivity]);
    assert.ok(entry);
    return entry;
  };
  try {
    const saved = await chart({});
    assert.deepEqual(saved.controls, { range: "all", interval: "1m" });
    assert.equal(saved.snapshot.key, chartKey(saved.controls));
    const from = chartRequest({ range: "1h", interval: "1m" }, now).from!;
    const candles = saved.snapshot.pools.flatMap(([, read]) => read.page?.candles ?? []);
    assert.ok(candles.some((candle) => candle.bucketStart < from && candle.volumeQuote > 0n), "older trades are real data");
    assert.ok(candles.some((candle) => candle.bucketStart >= from && candle.volumeQuote > 0n), "recent trades are retained");
    assert.deepEqual(intervals, new Set(["1m"]));

    testPage.coinPageChartControls = `range=1h&coin.${COIN_FIXTURE.launchId.slice(-10)}=all~15m`;
    const own = await chart({});
    assert.deepEqual(own.controls, { range: "all", interval: "15m" }, "this coin's own choice opens as it was left");
    assert.equal(own.snapshot.key, chartKey(own.controls));
    testPage.coinPageChartControls = "range=1h";

    intervals.clear();
    const linked = await chart({ range: "1h" });
    assert.deepEqual(linked.controls, { range: "1h", interval: "1m" });
    assert.equal(linked.snapshot.key, chartKey(linked.controls));
    assert.deepEqual(intervals, new Set(["1m"]), "the link skips the extra history read");
  } finally {
    delete testPage.coinPageMarket;
    delete testPage.coinPageChartControls;
    delete testPage.coinPageMarketGate;
    Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok", venue: "ok" });
  }
});

test("only canonical Dev coin entry emits timing fields", async (t) => {
  const tests = globalThis as {
    coinPageMarket?: string;
    coinPageHeaders?: Record<string, string>;
    coinPageCanonicalDev?: boolean;
  };
  tests.coinPageMarket = fixture.origin;
  tests.coinPageCanonicalDev = true;
  t.after(() => {
    delete tests.coinPageMarket;
    delete tests.coinPageHeaders;
    delete tests.coinPageCanonicalDev;
  });

  const events: Record<string, unknown>[] = [];
  t.mock.method(console, "info", (line: unknown) => {
    if (typeof line === "string" && line.includes('"metric":"launchpad.coin_entry"')) events.push(JSON.parse(line));
  });
  const navigate = async (host: string) => {
    tests.coinPageHeaders = { host };
    const screen = screenOf(await CoinPage(params(COIN_FIXTURE.launchId)));
    const { chart, activity } = screen.props.slots;
    assert.ok(isValidElement<{ initialSnapshot: Promise<unknown> }>(chart));
    assert.ok(isValidElement<{ initialActivity: Promise<unknown> }>(activity));
    await Promise.all([chart.props.initialSnapshot, activity.props.initialActivity]);
  };

  await navigate("dev.blast.fun");
  assert.equal(events.length, 1);
  const event = events[0]!;
  assert.deepEqual(Object.keys(event).sort(), [
    "at", "canonicalWaitMs", "chartMs", "chartSeeded", "chartWidened", "level", "metric",
    "quoteMs", "quoteSeeded", "request", "setupMs", "shellReadWaitMs",
  ]);
  assert.equal(event.request, "document");
  for (const field of ["canonicalWaitMs", "chartMs", "quoteMs", "setupMs", "shellReadWaitMs"]) {
    assert.ok(typeof event[field] === "number" && Number.isFinite(event[field]), field);
  }

  await navigate("dev.blast.fun.example.com");
  tests.coinPageCanonicalDev = false;
  await navigate("dev.blast.fun");
  assert.equal(events.length, 1);
});

test("a durable activity link opens Activity at its record, with the configured explorer", async () => {
  Object.assign(fixture.state, { indexed: "live", fresh: "live" });
  const open = async (activity?: string | string[]) => {
    const element = (await CoinPage({ ...params(COIN_FIXTURE.launchId), searchParams: Promise.resolve(activity === undefined ? {} : { activity }) })) as ReactElement<{
      children: ReactElement[];
    }>;
    const terminal = terminalOf<Record<string, unknown>>(element);
    const slot = terminal.props.activity as ReactElement<{ source: { anchor: string | null; explorer: unknown } }>;
    return { terminal: terminal.props, source: slot.props.source };
  };
  const linked = await open("325910100:0:1:1");
  // The Blast page keeps Trades visible on every viewport, with the same durable anchor.
  assert.equal(linked.source.anchor, "325910100:0:1:1");
  assert.equal(linked.source.explorer, null, "no explorer is invented without a released deployment");
  for (const ignored of [undefined, "not-a-position", "12:1:3", ["1:2:3:4", "5:6:7:8"]]) {
    const plain = await open(ignored);
    assert.equal(plain.terminal.initialDestination, undefined, String(ignored));
    assert.equal(plain.source.anchor, null, String(ignored));
  }
  // The page without search params still renders.
  assert.ok(isValidElement(await CoinPage({ params: Promise.resolve({ coinKey: COIN_FIXTURE.launchId }) })));
  // One query carries both URL-held choices: the chart's controls and the activity link.
  const both = await CoinPage(params(COIN_FIXTURE.launchId, { interval: "1h", activity: "325910100:0:1:1" })) as ReactElement;
  const terminal = terminalOf<{
    activity: ReactElement<{ source: { anchor: string | null } }>;
    chart: ReactElement<{ controls: ChartControls }>;
  }>(both).props;
  assert.equal(terminal.activity.props.source.anchor, "325910100:0:1:1");
  assert.equal(terminal.chart.props.controls.interval, "1h");
});


test("the Blast coin page uses quote and venue icons, preserves cover and links, and mounts trading once", async () => {
  Object.assign(fixture.state, { indexed: "live", fresh: "live", infra: "ok" });
  const element = await CoinPage(params(COIN_FIXTURE.launchId)) as ReactElement<{ children: ReactElement[] }>;
  const screen = screenOf(element);
  const html = renderToStaticMarkup(cloneElement(screen, {
    details: {
      tagline: "A permanent launch",
      cover: { url: "https://example.com/cover.webp", width: 1536, height: 512 },
      links: ["Website", "Docs", "Audit", "X", "Telegram"].map(label => ({ label, url: "https://example.com/" + label.toLowerCase() })),
    },
    slots: { ...screen.props.slots, chart: <p>Chart fixture</p>, execution: <p>Trading fixture</p>, activity: <p>Trades fixture</p>, holders: <p>Holders fixture</p>, theses: <p>Theses fixture</p> },
  }));
  const words = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  const document = JSDOM.fragment(html);
  const identity = document.querySelector("[data-coin-identity]");
  assert.equal(identity?.querySelector("h1 .ticker")?.textContent, "$FROGGY");
  const progress = document.querySelector('[role="progressbar"][aria-label="Bonding progress"]');
  assert.equal(progress?.getAttribute("aria-valuenow"), "8.66");
  assert.match(words, /8[.]7% bonded 2,740 SUI left of 3,000 SUI/);
  assert.match(words, /Dev creator\.sui/);
  assert.match(words, /A permanent launch/);
  assert.match(html, /https:\/\/example.com\/cover.webp/);
  assert.match(html, /href="https:\/\/example.com\/docs"/);
  const icons = ["Website", "Docs", "Audit", "X", "Telegram"].map(label => {
    // The name says where the link goes too: "Website: example.com/website".
    const icon = document.querySelector(`a[aria-label="${label}: example.com/${label.toLowerCase()}"] svg`);
    assert.ok(icon, label + " has an accessible link with an icon");
    return icon.innerHTML;
  });
  assert.equal(new Set(icons).size, icons.length, "each project destination has a distinct icon");
  // Every quote amount names its ticker right after the quote's icon (#1004); no bare ticker, no other quote.
  const suiIconThenTicker = /<span aria-hidden="true" class="mk-sui"[^>]*><svg[^>]*>(?:(?!<\/svg>).)*href="\/blast-ui\/coins\/sui\.svg"(?:(?!<\/svg>).)*<\/svg><\/span><span>SUI<\/span>/g;
  const currencyOptions = document.querySelectorAll('[aria-label="Price currency"] button');
  const tickerOptions = Array.from(currencyOptions).filter((button) => button.textContent === "SUI").length;
  const tickers = (words.match(/\bSUI\b/g) ?? []).length - tickerOptions;
  assert.ok(tickers > 0);
  assert.equal((html.match(suiIconThenTicker) ?? []).length, tickers);
  assert.doesNotMatch(words, /\bUSDC\b/);
  assert.match(html, /src="\/blast-ui\/dex\/bluefin\.svg"/);
  assert.equal((words.match(/Trading fixture/g) ?? []).length, 1);
});
