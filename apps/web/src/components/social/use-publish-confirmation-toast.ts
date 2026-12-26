import { useCallback, useRef } from "react";

import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useCaptureViewerScope } from "./SignInGate";

/** One message for the whole publish. The steps before the last one show in the sheet that runs them. */
const titles = { create_launch: "Launch confirmed", create_presale: "Presale created" } as const;

/** Capture the creator so an in-flight step can confirm after leaving the page. */
export function usePublishConfirmationToast() {
  const captureViewer = useCaptureViewerScope();
  const toast = useToast();
  const seen = useRef(new Set<string>());
  // Kept over a paused publish: the message at its end names every swap it made, and none of a draft left behind.
  const swaps = useRef<string[]>([]);

  return useCallback(() => {
    const sameViewer = captureViewer();
    /** `detail`: both amounts of each swap the step made (`Fee: 4.10 USDC → 2 SUI`). */
    return (step: "publish_coin" | "register_currency" | keyof typeof titles, digest: string, detail?: string) => {
      if (!sameViewer() || seen.current.has(digest)) return;
      seen.current.add(digest);
      if (step === "publish_coin") swaps.current = [];
      if (detail) swaps.current.push(detail);
      if (step === "publish_coin" || step === "register_currency") return;
      const sub = swaps.current.splice(0).join(" · ");
      try {
        toast(titles[step], { transaction: { digest: digest, status: "confirmed" }, id: `publish:${digest}`, ...(sub ? { sub } : {}) });
      } catch {
        // Feedback cannot interrupt publishing after the step has confirmed.
      }
    };
  }, [captureViewer, toast]);
}

export type PublishConfirmation = ReturnType<ReturnType<typeof usePublishConfirmationToast>>;
