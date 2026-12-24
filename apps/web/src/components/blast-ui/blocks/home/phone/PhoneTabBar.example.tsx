import type { KitExample } from "../../../kit/catalog/example.ts";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-tab-bar", title: "Tab bar on Home, as on the board", frame: "phone", height: 844, render: () => <LaunchesScreenExample /> },
  { id: "phone-tab-bar-search", title: "Tab bar on Search", frame: "phone", height: 844, render: () => <LaunchesScreenExample bare current="search" /> },
  { id: "phone-tab-bar-off-tab", title: "Tab bar on a page that is not a tab (nothing raised)", frame: "phone", height: 844, render: () => <LaunchesScreenExample bare current={null} /> },
];

export default examples;
