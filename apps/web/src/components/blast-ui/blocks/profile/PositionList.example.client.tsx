"use client";

import { useState } from "react";
import { PositionList, type Position } from "./PositionList.tsx";

export function ExamplePositions({ coins }: Readonly<{ coins: readonly Position[] }>) {
  const [hidden, setHidden] = useState(true);
  return <PositionList coins={coins} empty="No positions" hideSmallBalances={hidden} onHideSmallBalancesChange={setHidden} />;
}
