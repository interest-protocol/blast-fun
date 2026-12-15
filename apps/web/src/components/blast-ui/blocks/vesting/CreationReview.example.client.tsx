"use client";
import { useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import { CreationReview, ReviewContent } from "./CreationReview.tsx";
import { review } from "./example-data.ts";

export function DemoTrigger() {
  const [open, setOpen] = useState(false);
  return <>
    <KitButton onClick={() => setOpen(true)}>Review vesting</KitButton>
    <CreationReview review={open ? review : null} setReview={() => setOpen(false)}
      wallet={{ busy: false, phase: "idle" }} confirm={async () => setOpen(false)} error={null} />
  </>;
}

export function ReviewExample() {
  return <ReviewContent review={review} wallet={{ busy: false, phase: "idle" }} error={null} create={async () => {}} />;
}
