"use client";
import { CoinChart } from "#web/components/launchpad/chart/CoinChart.tsx";
import { CoinPriceCurrencyProvider, useCoinPriceCurrency } from "#web/components/launchpad/chart/CoinPriceCurrency.tsx";
import { Button } from "#web/components/blast-ui/Button.tsx";
import type { ChartControls } from "#web/components/launchpad/chart/chart-model.ts";

const now = Date.parse("2026-11-24T22:32:08Z");
const ids: Record<string, string> = { sparse: "0xdfd4a8b1eb960c90815cda6f4efef0715973c8e3b900c6706072c9abdc2b2b9b", liquid: "0x" + "12".repeat(32), new: "0x" + "13".repeat(32), missing: "0x" + "14".repeat(32), graduated: "0x" + "15".repeat(32) };
const launches: Record<string, number | undefined> = { sparse: 1795538675621, liquid: now - 60 * 86_400_000, new: now - 220_000, graduated: now - 60 * 86_400_000 };

function Currency() {
  const currency = useCoinPriceCurrency();
  return <Button size="sm" onClick={() => currency?.setCurrency(currency.currency === "quote" ? "usd" : "quote")}>{currency?.unit}</Button>;
}

export function ChartRangeProof({ controls, market, theme }: { controls: ChartControls; market: string; theme: string }) {
  const quoteType = "0x2::sui::SUI";
  const symbol = market === "sparse" ? "TITS" : market.toUpperCase();
  const launchAt = launches[market];
  const id = ids[market];
  const curvePoolKey = `blast_curve:${id}`;
  const venuePoolKey = market === "graduated" ? `cetus:0x${"16".repeat(32)}` : null;
  const migration = venuePoolKey ? { cursor: "348851000:0:0:0", timestampMs: now - 2 * 86_400_000, curvePoolKey, venuePoolKey } : null;
  const source = {
    expected: null, curvePoolKey, venuePoolKey, migration,
    symbol, quoteSymbol: "SUI", quoteType, memeDecimals: 9, quoteDecimals: 9, launchAt,
    opening: launchAt ? { timestampMs: launchAt, price: "0.000003836" } : undefined,
  };
  return <div data-blast-ui="" data-theme={theme} style={{ background: "var(--bg)", color: "var(--ink)", minHeight: "100vh", padding: "1rem" }}>
    <main style={{ width: "100%", maxWidth: market === "sparse" ? 575 : 930, margin: "auto" }}>
      <h1>{market === "sparse" ? "Adetitty · TITS" : symbol}</h1>
      <CoinPriceCurrencyProvider quoteType={quoteType} quoteSymbol="SUI">
        <Currency />
        <CoinChart key={id} coinType={`${id}::coin::COIN`} source={source} compact initialControls={controls} livePreset />
      </CoinPriceCurrencyProvider>
    </main>
  </div>;
}
