"use client";

import { CreatorStepCard } from "./CreatorStepCard.tsx";

const share = () => undefined;

/** Raising: Share is the creator's one lever. */
export function CreatorStepLive() {
  return <CreatorStepCard onShare={share} stage="Live" tone="open">Share it to fill it. At the target Blast launches the pool on Cetus; under it, backers are refunded.</CreatorStepCard>;
}

/** Before it opens: share so backers are ready. */
export function CreatorStepUpcoming() {
  return <CreatorStepCard onShare={share} stage="Opens soon" tone="upcoming">Opens Dec 19, 18:00. Share it so backers are ready.</CreatorStepCard>;
}
