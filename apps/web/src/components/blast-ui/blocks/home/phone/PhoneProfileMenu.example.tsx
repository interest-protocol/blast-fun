import type { KitExample } from "../../../kit/catalog/example.ts";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-profile-menu", title: "Profile menu open, as on the board", frame: "phone", height: 844, render: () => <LaunchesScreenExample menuOpen /> },
  { id: "phone-profile-menu-low", title: "Profile menu, wallet below the quick-buy amount", frame: "phone", height: 844, render: () => <LaunchesScreenExample low menuOpen /> },
];

export default examples;
