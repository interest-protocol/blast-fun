"use client";

import type { ComponentType } from "react";

/** Bind a coin-scoped read at the panel boundary so inactive tabs never subscribe. */
export function coinPanel<Model extends object>(View: ComponentType<Model>, useModel: (coinType: string) => Model) {
  return function CoinPanel({ coinType }: Readonly<{ coinType: string }>) {
    const model = useModel(coinType);
    return <View {...model} />;
  };
}
