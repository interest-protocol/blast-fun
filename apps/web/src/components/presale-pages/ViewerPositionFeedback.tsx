import { KitButton } from "#web/components/blast-ui/kit/KitButton.tsx";
import type { useViewerPresalesRead } from "./presales-client";

export function ViewerPositionFeedback({ read }: Readonly<{ read: ReturnType<typeof useViewerPresalesRead> }>) {
  if (read.status === "loading") return <span className="sr" role="status" aria-label="Loading your position" />;
  if (read.status !== "error") return null;
  // The words alone are the alert: a button in it that says it tries again would interrupt a screen reader at each poll.
  return <div>
    <p role="alert">{read.data ? "Your position couldn’t refresh. These are the last figures we have." : "Your position couldn’t load."}</p>
    <KitButton size="xs" loading={read.trying} loadingLabel="Trying your position again" onClick={read.retry}>Try again</KitButton>
  </div>;
}
