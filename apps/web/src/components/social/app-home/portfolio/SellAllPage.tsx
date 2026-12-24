"use client";

import { lazy, Suspense, useEffect, useEffectEvent, useState, type ComponentType } from "react";

import { SellAllHead, SellAllPayout } from "#web/components/blast-ui/blocks/home/portfolio/SellAll.tsx";
import { quickPayCoin } from "#web/components/blast-ui/coin-brand.ts";
import { SpinnerRow } from "#web/components/blast-ui/kit/Spinner.tsx";
import { showToast } from "#web/components/blast-ui/show-toast.tsx";

import type { QuickPay } from "../app-home-model";
import type { SellAllSource } from "./sell-all-model.ts";
import type { SellAllPanelProps } from "./SellAllPanel.tsx";
import { usePortfolioSales } from "./use-portfolio-sales.tsx";

// The prices bring the chain client, so they are no part of a page's first load.
const loadPanel = () => import("./SellAllPanel.tsx");
const SellAllPanel = lazy<ComponentType<SellAllPanelProps>>(() => loadPanel().then(
  ({ SellAllPanel }) => ({ default: SellAllPanel }),
  () => ({ default: SellAllUnavailable }),
));

const SellAllFigure = lazy<ComponentType<Pick<SellAllPanelProps, "source">>>(() => loadPanel().then(
  ({ SellAllFigure }) => ({ default: SellAllFigure }),
  // Without its code the button says "Sell all" alone.
  () => ({ default: () => null }),
));

/** What the button says you get; nothing while it is read. */
export function SellAllWorth({ source }: Readonly<{ source: SellAllSource }>) {
  return <Suspense fallback={null}><SellAllFigure source={source} /></Suspense>;
}

/** Its code is here before the press: once the coins it sells are on screen. */
export function warmSellAll(): void {
  loadPanel().catch(() => undefined);
}

/** Only a failed download reaches this. */
function SellAllUnavailable({ onBack }: SellAllPanelProps) {
  const leave = useEffectEvent(onBack);
  useEffect(() => {
    showToast("Sell all couldn’t load", { tone: "error", action: { label: "Reload page", onClick: () => window.location.reload() }, id: "sell-all-code" });
    leave();
  }, []);
  return null;
}

/** Sell all: every coin you hold into SUI or USDC, in the desktop drawer or the phone's sheet. `source` is null while the coins are read. */
export function SellAllPage({ source, live, phone = false, onBack }: Readonly<{ source: SellAllSource | null; live: boolean; phone?: boolean; onBack: () => void }>) {
  const { manySale } = usePortfolioSales();
  const [choice, setChoice] = useState<QuickPay | null>(null);
  // A sale outlives the page: opened again, it shows the sale still on its way.
  const running = source !== null && manySale?.owner === source.owner ? manySale : null;
  const payout = running?.payout ?? choice ?? source?.payout ?? "sui";
  const wait = <SpinnerRow label="Loading your coins" />;
  return (
    <>
      <SellAllHead onBack={onBack} phone={phone}>
        <SellAllPayout disabled={source === null || running !== null} onChange={(coin) => setChoice(coin === "SUI" ? "sui" : "usdc")} value={quickPayCoin(payout).symbol} />
      </SellAllHead>
      <Suspense fallback={wait}>
        {source === null ? wait : <SellAllPanel key={source.owner} live={live} onBack={onBack} payout={payout} phone={phone} running={running} source={source} />}
      </Suspense>
    </>
  );
}
