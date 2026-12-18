"use client";

import { useState, type ComponentProps } from "react";
import { ActiveWalletCard } from "./ActiveWalletCard.tsx";

/** The owner's card with a working eye. */
export function ExampleOwnerWallet(props: Omit<ComponentProps<typeof ActiveWalletCard>, "hidden" | "onHide">) {
  const card = props;
  const [hidden, setHidden] = useState(false);
  return <ActiveWalletCard {...card} hidden={hidden} onHide={() => setHidden(!hidden)} value={hidden ? "••••" : card.value} />;
}
