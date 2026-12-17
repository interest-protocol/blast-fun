"use client";

import { useState, type ComponentProps } from "react";
import { ActiveWalletCard } from "./ActiveWalletCard.tsx";

/** The owner's card with a working visitors switch and eye. */
export function ExampleOwnerWallet(props: Omit<ComponentProps<typeof ActiveWalletCard>, "visibility" | "hidden" | "onHide"> & Readonly<{ shown?: boolean; locked?: boolean }>) {
  const { shown = false, locked = false, ...card } = props;
  const [on, setOn] = useState(shown);
  const [hidden, setHidden] = useState(false);
  return <ActiveWalletCard {...card} hidden={hidden} onHide={() => setHidden(!hidden)} value={hidden ? "••••" : card.value} visibility={{ on, locked, onChange: setOn }} />;
}
