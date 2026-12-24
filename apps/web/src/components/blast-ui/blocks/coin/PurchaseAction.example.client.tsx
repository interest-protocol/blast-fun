"use client";

import type { ComponentProps } from "react";
import { SUI_PRICE } from "./CoinPrice.example.tsx";
import { PurchaseAction } from "./PurchaseAction.tsx";

export function PurchaseActionExample(props: Partial<Pick<ComponentProps<typeof PurchaseAction>, "signedIn" | "press" | "step" | "after" | "block">>) {
  return <PurchaseAction price={SUI_PRICE} signedIn press="pay" step="" after={null} onPress={() => undefined} {...props} />;
}
