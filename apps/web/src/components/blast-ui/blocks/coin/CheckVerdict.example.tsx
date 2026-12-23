import type { KitExample } from "../../kit/catalog/example.ts";
import { CheckVerdict } from "./CheckVerdict.tsx";
import { CheckVerdictFrame } from "./CheckVerdict.example.client.tsx";

const examples: KitExample[] = [
  { id: "check-verdict-clean", title: "Risk beside Buy: low, no bundle", frame: "both", render: () => <CheckVerdictFrame level="low" /> },
  { id: "check-verdict-mixed", title: "Risk beside Buy: medium (a graduated sale, no dev wallet), a small bundle", frame: "both", render: () => <CheckVerdictFrame level="medium" /> },
  { id: "check-verdict-risky", title: "Risk beside Buy: high, dev sold, bundle found", frame: "both", render: () => <CheckVerdictFrame level="high" /> },
  { id: "check-verdict-unavailable", title: "Risk beside Buy: high, the linked-wallets read failed, so no Bundle row", frame: "both", render: () => <CheckVerdictFrame level="unavailable" /> },
  { id: "check-verdict-checking", title: "Risk beside Buy: Top 10 and Dev are read again", frame: "both", render: () => <CheckVerdictFrame level="checking" /> },
  { id: "check-verdict-unrated", title: "Risk beside Buy: not enough data for a level", frame: "both", render: () => <CheckVerdictFrame level="unrated" /> },
  { id: "check-verdict-waiting", title: "Checks still reading: a skeleton holds the chip's room", frame: "both", render: () => <CheckVerdict verdict="pending" /> },
];

export default examples;
