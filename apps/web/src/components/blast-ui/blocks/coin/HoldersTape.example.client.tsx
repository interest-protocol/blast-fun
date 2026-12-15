"use client";

import type { ReactNode } from "react";
import { VestedWallets } from "./vested-wallets.ts";

export function LockedHolderExample({ address, children }: Readonly<{ address: string; children: ReactNode }>) {
  return <VestedWallets.Provider value={new Set([address])}>{children}</VestedWallets.Provider>;
}
