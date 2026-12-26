"use client";

import { useState } from "react";
import { FeedbackSheetView } from "./FeedbackSheet.tsx";
import { KitButton } from "./kit/KitButton.tsx";

export function FeedbackExample({ state }: Readonly<{
  state: "empty" | "feedback" | "sending" | "error" | "sent";
}>) {
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState({
    kind: state === "feedback" ? "feedback" as const : "feature_request" as const,
    message: state === "empty" ? "" : state === "feedback" ? "The new Hotkeys panel is easier to read." : "Let me pin a coin to the top of my list.",
    sent: state === "sent",
  });
  const [error, setError] = useState(state === "error" ? "Your message couldn’t be sent. Try again." : "");
  return (
    <>
      <KitButton onClick={() => {
        if (draft.sent) setDraft({ kind: "feature_request", message: "", sent: false });
        setOpen(true);
      }}>Send feedback</KitButton>
      <FeedbackSheetView
        open={open}
        onClose={() => setOpen(false)}
        draft={draft}
        sending={state === "sending"}
        error={error}
        onEdit={(next) => { setError(""); setDraft(next); }}
        onSend={() => { setError(""); setDraft({ ...draft, sent: true }); }}
      />
    </>
  );
}
