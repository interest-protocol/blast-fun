import type { KitExample } from "./kit/catalog/example.ts";
import { DateStamp } from "./DateStamp.tsx";

const at = Date.UTC(2026, 11, 18, 14, 32, 5);

const examples: KitExample[] = [
  { id: "date-stamp-copy", title: "Short date: hover shows the exact UTC time, a press copies it", frame: "both", render: () => <DateStamp at={at} label="trade time" /> },
  { id: "date-stamp-clock", title: "Date with time of day", frame: "both", render: () => <DateStamp at={at} label="candle time" clock /> },
  { id: "date-stamp-plain", title: "Inside another control", frame: "both", render: () => <DateStamp at={at} plain /> },
  { id: "date-stamp-missing", title: "No date", frame: "both", render: () => <DateStamp at={null} /> },
];

export default examples;
