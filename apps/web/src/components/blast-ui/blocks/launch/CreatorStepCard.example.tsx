import type { KitExample } from "../../kit/catalog/example.ts";
import { CreatorStepCard } from "./CreatorStepCard.tsx";
import { CreatorStepLive, CreatorStepUpcoming } from "./CreatorStepCard.example.client.tsx";

const examples: KitExample[] = [
  { id: "creator-step-live", title: "Raising: share to fill it", frame: "both", render: () => <CreatorStepLive /> },
  { id: "creator-step-upcoming", title: "Before it opens", frame: "both", render: () => <CreatorStepUpcoming /> },
  { id: "creator-step-funded", title: "Funded: the keeper launches", frame: "both", render: () => <CreatorStepCard stage="Funded" tone="funded">Blast launches the pool on Cetus for you. Backers claim once it trades.</CreatorStepCard> },
  { id: "creator-step-closed", title: "Closed: settling", frame: "both", render: () => <CreatorStepCard stage="Closed" tone="closed">Blast is settling it on Sui. A funded sale launches by itself; a missed one refunds backers.</CreatorStepCard> },
];

export default examples;
