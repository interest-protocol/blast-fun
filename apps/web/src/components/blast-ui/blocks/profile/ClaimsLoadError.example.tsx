import { ClaimsLoadError } from "./ClaimsLoadError.tsx";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "claims-read-error", title: "Claims not available", frame: "both", render: () => <ClaimsLoadError title="Claims unavailable" /> },
  { id: "claims-read-compact", title: "Inline reward error", frame: "both", render: () => <ClaimsLoadError title="Rewards unavailable" compact /> },
];

export default examples;
