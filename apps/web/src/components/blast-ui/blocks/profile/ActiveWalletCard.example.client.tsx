"use client";

import { useState, type ComponentProps } from "react";
import { ActiveWalletCard } from "./ActiveWalletCard.tsx";

/** The owner's card with a working visitors switch. */
export function ExampleOwnerWallet(props: Omit<ComponentProps<typeof ActiveWalletCard>, "visibility"> & Readonly<{ shown?: boolean; locked?: boolean }>) {
  const { shown = false, locked = false, ...card } = props;
  const [on, setOn] = useState(shown);
  return <ActiveWalletCard {...card} visibility={{ on, locked, onChange: setOn }} />;
}
