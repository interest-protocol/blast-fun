import type { ShowToast } from "#web/components/blast-ui/Toasts.tsx";

/** Opens the system share sheet for a sale's link, or copies the link where there is none. A dismissed sheet says nothing. */
export async function shareSale(url: string, name: string, toast: ShowToast): Promise<void> {
  if (typeof navigator.share !== "function") {
    try {
      await navigator.clipboard.writeText(url);
      toast("Link copied");
    } catch {
      toast("Copying isn't allowed here", { tone: "error" });
    }
    return;
  }
  try {
    await navigator.share({ url, title: `${name} on Blast` });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError")) toast("Sharing isn't allowed here", { tone: "error" });
  }
}
