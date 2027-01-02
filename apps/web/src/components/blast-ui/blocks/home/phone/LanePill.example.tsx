import type { KitExample } from "../../../kit/catalog/example.ts";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "lane-pill", title: "Lane pill over Launches, New chosen, as on the board", frame: "phone", height: 844, render: () => <LaunchesScreenExample /> },
  { id: "lane-pill-graduated-fresh", title: "Graduated chosen, unseen coins on New (dot)", frame: "phone", height: 844, render: () => <LaunchesScreenExample fresh lane={2} /> },
];

export default examples;
