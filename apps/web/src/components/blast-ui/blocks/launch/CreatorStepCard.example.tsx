import type { KitExample } from "../../kit/catalog/example.ts";
import { CreatorStepCard } from "./CreatorStepCard.tsx";

const share = () => undefined;

const examples: KitExample[] = [
  { id: "creator-step-live", title: "Raising: share to fill it", frame: "both", render: () => <CreatorStepCard onShare={share} stage="Live" tone="open">Share it to fill it. At the target Blast launches the pool on Cetus; under it, backers are refunded.</CreatorStepCard> },
  { id: "creator-step-upcoming", title: "Before it opens", frame: "both", render: () => <CreatorStepCard onShare={share} stage="Opens soon" tone="upcoming">Opens Dec 19, 18:00. Share it so backers are ready.</CreatorStepCard> },
  { id: "creator-step-funded", title: "Funded: the keeper launches", frame: "both", render: () => <CreatorStepCard stage="Funded" tone="funded">Blast launches the pool on Cetus for you. Backers claim once it trades.</CreatorStepCard> },
  { id: "creator-step-closed", title: "Closed: settling", frame: "both", render: () => <CreatorStepCard stage="Closed" tone="closed">Blast is settling it on Sui. A funded sale launches by itself; a missed one refunds backers.</CreatorStepCard> },
];

export default examples;
