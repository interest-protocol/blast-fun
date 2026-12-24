import type { KitExample } from "../../kit/catalog/example.ts";
import { PaidDesktopRows, PaidLaunchesColumn, PaidPhoneRows } from "./PaidMark.example.client.tsx";
import { PaidMark } from "./PaidMark.tsx";
import { PhoneStage, StageSection } from "./phone/example-phone-stage.tsx";

const examples: KitExample[] = [
  { id: "paid-mark", title: "Tap the megaphone to explain the placement", frame: "both", height: 224,
    render: () => <PaidMark coin="Paper Moon" /> },
  { id: "paid-trending-desktop", title: "Trending with a paid second place and an expired third place", frame: "desktop", height: 384,
    render: () => <PaidDesktopRows /> },
  { id: "paid-launches-desktop", title: "A Launches column with a paid second place", frame: "desktop", height: 384,
    render: () => <PaidLaunchesColumn /> },
  { id: "paid-trending-phone", title: "Trending with a paid second place and an expired third place", frame: "phone", height: 844,
    render: () => <PhoneStage><StageSection><PaidPhoneRows /></StageSection></PhoneStage> },
];

export default examples;
