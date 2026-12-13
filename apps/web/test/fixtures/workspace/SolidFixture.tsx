"use client";

import clsx from "clsx";
import { useEffect, useState } from "react";
import { FeelProvider } from "#web/components/blast-feel/index.ts";
import { bricolage, geist, geistMono } from "#web/components/blast-ui/fonts.ts";
import { AppShell } from "#web/components/blast-ui/AppShell.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";
import { publishChartPrice } from "#web/components/launchpad/chart/chart-live-price.ts";
import { LiveScreen } from "#web/components/launchpad/coin/LiveScreen.tsx";
import { SaleView } from "#web/components/presale-pages/SaleView.tsx";
import { BondingCoinScreen, LegacyCoinScreen } from "#web/components/social/bonding/BondingCoinScreen.tsx";
import { DiscoverList } from "#web/components/social/coin-home/sources.tsx";
import { HOME_DEFAULT_FEED, discoverQueryOf } from "#web/components/social/coin-home/home-state.ts";
import { TableCard } from "#web/components/social/coin-home/TableFooter.tsx";
import homeStyles from "#web/components/social/coin-home/CoinHome.module.css";
import { QueryProvider } from "#web/lib/query/provider.tsx";
import { liveResponse } from "./live-fixtures.ts";
import { SUI, solidCases } from "./solid-fixture-data.ts";
import { coinScreenFixture } from "../social/bonding/coin-screen-fixtures.ts";

const cases = solidCases();
const modes = ["home", "blasty", "open", "listed", "graduated", "sui"];
const nothing = () => {};
const viewState = { ...HOME_DEFAULT_FEED, window: "24h" as const };
const streamUrl = () => location.hostname + ":3387";
function PreviewChart({ poolKey, price }: Readonly<{ poolKey: string; price: string }>) {
  useEffect(() => {
    const now = Date.now();
    publishChartPrice(poolKey, { poolKey, price, cursor: null, provenance: {
      source: "blast-infra", ...expected, checkpoint: 350570127, timestampMs: now, observedAt: now, lagMs: 0,
    } });
    return () => publishChartPrice(poolKey, null);
  }, [poolKey, price]);
  return <div style={{ minHeight: 210, padding: "1rem" }}>Chart history omitted from the replay fixture.</div>;
}

const bonding = coinScreenFixture("live");
const graduated = coinScreenFixture("migrated");
const expected = { network: "mainnet", deployment: "ab".repeat(32) } as const;
const slots = { discovery: null, market: null, overview: null, theses: null, activity: null, holders: null, execution: null };

function FixtureView({ view }: Readonly<{ view: string }>) {
  if (view === "home") return <div className={homeStyles.home}><PageHeader title="Home" /><TableCard>
    <DiscoverList initial={cases.rows} query={discoverQueryOf(viewState)}
      props={{ source: "discover", window: "24h", nowMs: 1_795_603_200_000, trading: false, streamPrices: true,
        stage: viewState.stage, sort: viewState.sort, defaultSort: viewState.sort, page: 1, rows: 10, onPage: nothing, onRows: nothing }} />
  </TableCard></div>;
  if (view === "open" || view === "listed") {
    return <SaleView detail={view === "open" ? cases.open : cases.listed} nowMs={1_795_603_200_000} viewerEntry={null} />;
  }
  if (view === "sui") return <LiveScreen enabled>
    <LegacyCoinScreen {...SUI} chart={<PreviewChart poolKey={SUI.poolKey} price="0.000002" />} trade={null} major />
  </LiveScreen>;
  const page = view === "graduated" ? graduated : bonding;
  const chart = page.source.poolKey ? <PreviewChart poolKey={page.source.poolKey} price="0.0000109" /> : null;
  return <LiveScreen enabled>
    <BondingCoinScreen page={page} slots={{ ...slots, chart }} details={null} expected={expected} />
  </LiveScreen>;
}

export function SolidFixture({ view }: Readonly<{ view: string }>) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const original = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (url.pathname === "/api/launchpad/market/ticket") return Promise.resolve(Response.json({
        url: "ws://" + streamUrl() + "/v1/socket", ticket: "solid." + "a".repeat(43),
      }));
      if (url.pathname.startsWith("/api/launchpad/market/pools/") && url.pathname.endsWith("/trades")) {
        const now = Date.now();
        return Promise.resolve(Response.json({ trades: [], provenance: {
          network: expected.network, deployment_fingerprint: expected.deployment, checkpoint: 350570127,
          timestamp_ms: now, observed_ms: now, lag_ms: 0,
        } }));
      }
      if (url.pathname === "/api/social/home") return Promise.resolve(Response.json(cases.rows));
      if (url.pathname === "/api/social/home/coins") return Promise.resolve(Response.json({ ...cases.rows, missing: [] }));
      if (url.pathname.startsWith("/api/")) return Promise.resolve(liveResponse(url.pathname + url.search));
      return original(input, init);
    };
    let active = true;
    queueMicrotask(() => { if (active) setMounted(true); });
    return () => {
      active = false;
      window.fetch = original;
    };
  }, []);

  function run(next: "small" | "large") {
    void fetch("http://" + streamUrl() + "/emit?size=" + next);
  }
  return <div className={clsx(geist.variable, geistMono.variable, bricolage.variable)} data-blast-ui="" data-theme="dark">
    <FeelProvider>
      <QueryProvider>
        <AppShell signedIn={false} viewer={null} portfolio={{ status: "unavailable" }} signInHref="/sign-in">
          <div style={{ maxWidth: 1120, margin: "auto", padding: "1rem" }}>
            <nav aria-label="Solid preview" style={{ display: "flex", flexWrap: "wrap", gap: "0.625rem", marginBottom: "1rem" }}>
              {modes.map((mode) => <a key={mode} href={"/solid-proof?view=" + mode} aria-current={mode === view ? "page" : undefined}>{mode === "sui" ? "SUI" : mode}</a>)}
            </nav>
            <div style={{ display: "flex", flexWrap: "wrap", gap: "0.5rem", marginBottom: "1rem" }}>
              <Button size="sm" onClick={() => run("small")}>Replay small activity</Button>
              <Button size="sm" onClick={() => run("large")}>Replay large activity</Button>
            </div>
            {mounted ? <FixtureView view={view} /> : null}
          </div>
        </AppShell>
      </QueryProvider>
    </FeelProvider>
  </div>;
}
