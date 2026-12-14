"use client";

import { useState } from "react";
import { PositionList, type Position } from "./PositionList.tsx";
import { ProfileListNote } from "./ProfileBoard.tsx";

export function ExamplePositions({ coins }: Readonly<{ coins: readonly Position[] }>) {
  const [hidden, setHidden] = useState(true);
  return (
    <PositionList
      coins={coins}
      empty={<ProfileListNote>No positions</ProfileListNote>}
      hideSmallBalances={hidden}
      onHideSmallBalancesChange={setHidden}
    />
  );
}
