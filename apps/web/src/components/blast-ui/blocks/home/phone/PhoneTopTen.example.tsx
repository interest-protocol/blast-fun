import type { KitExample } from "../../../kit/catalog/example.ts";
import { PaidPlaces } from "../PaidMark.tsx";
import { EXAMPLE_LEADERS } from "./example-phone-coins.ts";
import { PhoneTopTen } from "./PhoneTopTen.tsx";
import { TopTenToOpen } from "./PhoneTopTen.example.client.tsx";

const examples: KitExample[] = [
  { id: "phone-top-ten", title: "Home's Top 10 line, its name opens Trending", frame: "phone", height: 60, render: () => <PaidPlaces keys={new Set(["QNTM"])}><TopTenToOpen leaders={EXAMPLE_LEADERS} /></PaidPlaces> },
  { id: "phone-top-ten-loading", title: "Top 10 line, loading", frame: "phone", height: 60, render: () => <PhoneTopTen pending /> },
  { id: "phone-top-ten-start", title: "Top 10 line, a board with nothing on it", frame: "phone", height: 60, render: () => <PhoneTopTen leaders={[]} startHref="#create" /> },
];

export default examples;
