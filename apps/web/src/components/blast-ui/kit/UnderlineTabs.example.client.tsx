"use client";

import { useState } from "react";
import { UnderlineTabs } from "./UnderlineTabs.tsx";

const tabs = ["launches", "trending", "posts"] as const;
const names = { launches: "Launches", trending: "Trending", posts: "Theses" };

const orders = ["market", "limit", "dca"] as const;
const orderNames = { market: "Market", limit: "Limit", dca: "DCA" };

export function OrderTabs() {
  return <UnderlineTabs label="Order type" locked names={orderNames} onTab={() => undefined} tab="limit" tabs={orders} />;
}

export function HomeTabs() {
  const [tab, setTab] = useState<(typeof tabs)[number]>("launches");
  return <UnderlineTabs label="Home lists" names={names} onTab={setTab} tab={tab} tabs={tabs} unread={{ posts: true }} />;
}
