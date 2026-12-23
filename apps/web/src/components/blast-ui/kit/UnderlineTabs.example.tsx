import type { KitExample } from "./catalog/example.ts";
import { HintedTabs, HomeTabs } from "./UnderlineTabs.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "underline-tabs-home",
    title: "Home lists with unread posts",
    frame: "both",
    height: 80,
    render: () => <HomeTabs />,
  },
  {
    id: "underline-tabs-hints",
    title: "Names a newcomer may not know",
    frame: "both",
    height: 80,
    render: () => <HintedTabs />,
  },
];

export default examples;
