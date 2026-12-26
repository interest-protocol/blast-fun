import type { MadeCard } from "./use-card-file.ts";

/** What a card's Share sends beside the picture. `what` names the link where it is copied: "Coin link". */
export type ShareTarget = Readonly<{ symbol: string; url: string; what?: string }>;

/** The PNG and link for the system share sheet, or null where this browser cannot share them. */
export function sharePayload(made: MadeCard | null, card: ShareTarget): ShareData | null {
  if (!made?.file || typeof navigator === "undefined" || typeof navigator.canShare !== "function") return null;
  const data = { files: [made.file], title: `$${card.symbol} on Blast`, url: card.url };
  return navigator.canShare(data) ? data : null;
}

export async function shareOrCopy(made: MadeCard | null, card: ShareTarget): Promise<string> {
  const payload = sharePayload(made, card);
  try {
    if (payload) {
      await navigator.share(payload);
      return "";
    }
    await navigator.clipboard.writeText(card.url);
    return `${card.what ?? "Coin link"} copied.`;
  } catch (error) {
    return error instanceof DOMException && error.name === "AbortError" ? "" : "Sharing failed. Try again.";
  }
}

export const copiesImages = () => typeof ClipboardItem === "function" && typeof navigator !== "undefined" && typeof navigator.clipboard?.write === "function";

/** The picture on the clipboard, to paste into a post. */
export async function copyImage(made: MadeCard | null): Promise<string> {
  if (!made?.file) return "";
  try {
    await navigator.clipboard.write([new ClipboardItem({ "image/png": made.file })]);
    return "Image copied. Paste it in your post.";
  } catch {
    return "Copying isn’t allowed here. Download it instead.";
  }
}

export function download(made: MadeCard | null, name: string): string {
  if (!made?.url) return "";
  const a = document.createElement("a");
  a.download = name;
  a.href = made.url;
  a.click();
  return "Download started.";
}
