import type { KitExample } from "./catalog/example.ts";
import { RetryButtonExample } from "./RetryButton.example.client.tsx";

const examples: KitExample[] = [
  { id: "retry-button", title: "A read that failed, alone and beside rows: press it to see it wait", frame: "both", height: 80, render: () => <RetryButtonExample /> },
];

export default examples;
