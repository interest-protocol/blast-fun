"use client";

import { useState } from "react";
import { PositionList, type Position } from "./PositionList.tsx";
import { ProfileListNote } from "./ProfileBoard.tsx";
import { KitButton } from "../../kit/KitButton.tsx";

export function ExamplePositions({ coins, opens = false }: Readonly<{ coins: readonly Position[]; opens?: boolean }>) {
  const [hidden, setHidden] = useState(true);
  return (
    <PositionList
      coins={coins}
      action={opens ? () => <KitButton size="sm" variant="line">Sell</KitButton> : undefined}
      onOpen={opens ? () => undefined : undefined}
      empty={<ProfileListNote>No positions</ProfileListNote>}
      hideSmallBalances={hidden}
      onHideSmallBalancesChange={setHidden}
    />
  );
}
