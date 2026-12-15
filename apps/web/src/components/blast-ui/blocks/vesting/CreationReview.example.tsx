import { CreationReview, ReviewContent } from "./CreationReview.tsx";
import { DemoTrigger } from "./CreationReview.example.client.tsx";
import { review } from "./example-data.ts";
import type { KitExample } from "../../kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "vesting-dialog", title: "Confirmation dialog", frame: "both", render: () =>
    <DemoTrigger render={(open, close) => <CreationReview review={open ? review : null} setReview={close}
      wallet={{ busy: false, phase: "idle" }} confirm={async () => close()} error={null} />} /> },
  { id: "vesting-creation-review", title: "Review before signing", frame: "both", render: () => <ReviewContent review={review} wallet={{ busy: false, phase: "idle" }} error={null} create={async () => {}} /> },
];
export default examples;
