"use client";

import { useState } from "react";

import { SWAP_VIEWS } from "./example-swap.tsx";
import { SwapPanel } from "./SwapDialog.tsx";

const none = () => undefined;

/** The swap form in the card it has on the Trade page. */
export function SwapPanelExample() {
  const [detailsOpen, setDetailsOpen] = useState(false);
  return <SwapPanel onAmount={none} onBack={none} onChoose={none} onDetailsOpen={setDetailsOpen} onFlip={none} onPick={none} onPreset={none}
    onPress={none} onQuery={none} onQueryEnter={none} onSlippage={none} view={{ ...SWAP_VIEWS.buy, detailsOpen }} />;
}
