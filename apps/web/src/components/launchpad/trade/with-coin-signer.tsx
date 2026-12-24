"use client";

import type { ComponentProps, ComponentType } from "react";
import { CoinTradeSignerProvider } from "./CoinTradeSignerProvider.tsx";

type Props = ComponentProps<typeof CoinTradeSignerProvider>;

/** Keep the signing session inside each lazy admin panel. */
export function withCoinSigner<P extends object>(Panel: ComponentType<P>, setup: (props: P) => Omit<Props, "children">) {
  return function SignedPanel(props: P) {
    return <CoinTradeSignerProvider {...setup(props)}><Panel {...props} /></CoinTradeSignerProvider>;
  };
}
