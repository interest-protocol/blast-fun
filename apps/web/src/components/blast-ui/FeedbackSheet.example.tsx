import { FeedbackExample } from "./FeedbackSheet.example.client.tsx";
import type { KitExample } from "./kit/catalog/example.ts";

const examples: KitExample[] = [
  { id: "feedback-request", title: "Feature request", frame: "both", height: 560, render: () => <FeedbackExample state="empty" /> },
  { id: "feedback-message", title: "Feedback draft", frame: "both", height: 560, render: () => <FeedbackExample state="feedback" /> },
  { id: "feedback-sending", title: "Sending", frame: "both", height: 560, render: () => <FeedbackExample state="sending" /> },
  { id: "feedback-error", title: "Failed send and retry", frame: "both", height: 560, render: () => <FeedbackExample state="error" /> },
  { id: "feedback-sent", title: "Confirmation", frame: "both", height: 560, render: () => <FeedbackExample state="sent" /> },
];

export default examples;
