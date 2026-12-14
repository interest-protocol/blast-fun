import type { KitExample } from "./catalog/example.ts";
import { HomeTabs } from "./UnderlineTabs.example.client.tsx";

const examples: KitExample[] = [
  {
    id: "underline-tabs-home",
    title: "Home lists with unread posts",
    frame: "both",
    height: 80,
    render: () => <HomeTabs />,
  },
];

export default examples;
