"use client";

import { useState } from "react";
import type { SocialPnl } from "@blast/core/web/contracts/pnl.ts";
import { PositionList, type Position } from "./PositionList.tsx";
import { EmptyActivity } from "./ProfileBoard.tsx";
import { KitButton } from "../../kit/KitButton.tsx";

export function ExamplePositions({ coins, sold, opens = false }: Readonly<{ coins: readonly Position[]; sold?: SocialPnl["assets"]; opens?: boolean }>) {
  const [hidden, setHidden] = useState(true);
  return (
    <PositionList
      sold={sold}
      coins={coins}
      action={opens ? () => <KitButton size="sm" variant="line">Sell</KitButton> : undefined}
      onOpen={opens ? () => undefined : undefined}
      empty={<EmptyActivity title="No positions" />}
      hideSmallBalances={hidden}
      onHideSmallBalancesChange={setHidden}
    />
  );
}
