"use client";

import { KitButton } from "./KitButton.tsx";
import { KitWindow, KitWindowPopup } from "./KitWindow.tsx";

export function KitWindowExample({ step = false }: Readonly<{ step?: boolean }>) {
  return (
    <KitWindow defaultOpen>
      <KitWindowPopup onBack={step ? () => undefined : undefined} sub={step ? undefined : "$0.00412 +3.1%"} title={step ? "Pay with" : "Buy JOEY"}>
        <KitButton block size="lg" variant="primary">{step ? "Use SUI" : "Buy"}</KitButton>
      </KitWindowPopup>
    </KitWindow>
  );
}
