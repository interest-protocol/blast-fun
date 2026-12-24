/**
 * Puts `text` on the clipboard. A text still being read is handed over as the promise itself: Safari takes a copy only
 * while the press is handled, not after a wait.
 */
export function copyText(text: string | Promise<string>): Promise<void> {
  if (typeof text === "string") return navigator.clipboard.writeText(text);
  if (typeof ClipboardItem === "undefined") return text.then((ready) => navigator.clipboard.writeText(ready));
  return navigator.clipboard.write([new ClipboardItem({ "text/plain": text.then((ready) => new Blob([ready], { type: "text/plain" })) })]);
}
