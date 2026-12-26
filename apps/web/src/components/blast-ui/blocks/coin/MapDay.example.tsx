import type { KitExample } from "../../kit/catalog/example.ts";
import { MapDayExample } from "./MapDay.example.client.tsx";
import { LINKED_DAYS } from "./linked-holders.example-data.ts";

const examples: KitExample[] = [
  { id: "map-day-now", title: "The map's date slider on now", frame: "both", render: () => <MapDayExample /> },
  { id: "map-day-past", title: "On a past day", frame: "both", render: () => <MapDayExample start={LINKED_DAYS.last - 9} /> },
];
export default examples;
