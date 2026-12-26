"use client";

import type { ComponentType } from "react";

/** Bind a coin-scoped read at the panel boundary so inactive tabs never subscribe. */
export function coinPanel<Model extends object, Source = never>(View: ComponentType<Model>, useModel: (coinType: string, source?: Source) => Model) {
  return function CoinPanel({ coinType, source }: Readonly<{ coinType: string; source?: Source }>) {
    const model = useModel(coinType, source);
    return <View {...model} />;
  };
}
