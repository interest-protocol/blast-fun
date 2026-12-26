import { QrCode } from "./QrCode.tsx";
import type { KitExample } from "./kit/catalog/example.ts";
const examples: KitExample[] = [
  { id: "qr-public-url", title: "Public URL", frame: "both", render: () => <QrCode value="https://blast.fun" label="Blast" /> },
];
export default examples;
