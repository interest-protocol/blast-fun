import type { KitExample } from "./catalog/example.ts";
import { CopySignExample } from "./CopySign.example.client.tsx";

const examples: KitExample[] = [
  { id: "copy-sign", title: "Copy sign: ready, copied and off", frame: "both", render: () => <CopySignExample /> },
];

export default examples;
