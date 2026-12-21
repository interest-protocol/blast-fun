"use client";

import { useState } from "react";
import { TabOrder } from "./DesktopTabs.tsx";
import { DESKTOP_TAB_ORDER, type DesktopHomeTab } from "./desktop-tabs.ts";

export function ExampleTabOrder() {
  const [tabs, setTabs] = useState<readonly DesktopHomeTab[]>(DESKTOP_TAB_ORDER);
  return <TabOrder tabs={tabs} changed={tabs.some((id, i) => id !== DESKTOP_TAB_ORDER[i])}
    onMove={(id, to) => {
      const next = tabs.filter((tab) => tab !== id);
      next.splice(to, 0, id);
      setTabs(next);
    }}
    onReset={() => setTabs(DESKTOP_TAB_ORDER)} />;
}
