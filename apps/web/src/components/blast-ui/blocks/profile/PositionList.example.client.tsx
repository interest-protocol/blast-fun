"use client";

import { useState } from "react";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PositionList, type Position } from "./PositionList.tsx";
import { EmptyActivity } from "./ProfileBoard.tsx";
import { KitButton } from "../../kit/KitButton.tsx";
import { pnl } from "./example-pnl.ts";
import { PnlCardButton } from "./PnlCardButton.tsx";
import { SampleDialog } from "./PnlCardButton.example.client.tsx";

export function ExamplePositions({ coins, sold, opens = false }: Readonly<{ coins: readonly Position[]; sold?: SocialPnl["assets"]; opens?: boolean }>) {
  const [hidden, setHidden] = useState(true);
  const known = new Set([...coins.filter(coin => coin.gain).map(coin => coin.key), ...(sold ?? []).map(asset => asset.coin_type)]);
  return <SampleDialog>
    <PositionList
      sold={sold}
      coins={coins}
      action={opens ? () => <KitButton size="sm" variant="line">Sell</KitButton> : undefined}
      card={key => known.has(key) ? <PnlCardButton row snapshot={() => ({ callsign: "kai", figures: pnl.totals, period: "Since launch" })} /> : null}
      onOpen={opens ? () => undefined : undefined}
      empty={<EmptyActivity title="No positions" />}
      hideSmallBalances={hidden}
      onHideSmallBalancesChange={setHidden}
    />
  </SampleDialog>;
}
