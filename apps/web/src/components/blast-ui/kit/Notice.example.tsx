import type { KitExample } from "./catalog/example.ts";
import { Notice } from "./Notice.tsx";

const examples: KitExample[] = [
  { id: "notice-warn", title: "Warning", frame: "both", height: 80, render: () => <Notice>You can’t undo this.</Notice> },
  { id: "notice-down", title: "Failed", frame: "both", height: 80, render: () => <Notice role="alert" tone="down">The payment didn’t go through.</Notice> },
  { id: "notice-up", title: "Worked", frame: "both", height: 80, render: () => <Notice role="status" tone="up">Boosted for 24 hours.</Notice> },
];

export default examples;
