"use client";

import { useState } from "react";
import { UnderlineTabs } from "./UnderlineTabs.tsx";

const tabs = ["launches", "trending", "posts"] as const;
const names = { launches: "Launches", trending: "Trending", posts: "Activity" };

const orders = ["market", "limit", "dca"] as const;
const orderNames = { market: "Market", limit: "Limit", dca: "DCA" };
const orderHints = { market: "Now", limit: "At your target", dca: "Over time" };

export function HintedTabs() {
  const [tab, setTab] = useState<(typeof orders)[number]>("limit");
  return <UnderlineTabs label="Order type" hints={orderHints} names={orderNames} onTab={setTab} tab={tab} tabs={orders} />;
}

export function HomeTabs() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("launches");
  return <UnderlineTabs label="Home lists" names={names} onTab={setTab} tab={tab} tabs={tabs} unread={{ posts: true }} />;
}
