import type { KitExample } from "../../../kit/catalog/example.ts";
import { LaunchesScreenExample } from "./example-phone-screen.tsx";

const examples: KitExample[] = [
  { id: "phone-profile-menu", title: "Profile menu open, as on the board", frame: "phone", height: 844, render: () => <LaunchesScreenExample menuOpen /> },
];

export default examples;
