/** A held Enter or Space repeats: only its first press counts. The key that opened a menu is still down when its first row takes the focus. */
export function pressMenuOnce(event: Readonly<{ key: string; repeat: boolean; preventDefault: () => void }>): void {
  if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
}

/** Keep printable keys from moving focus to a wallet. Space still presses the current row. */
export function preventMenuTypeahead(event: Readonly<{
  key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; preventBaseUIHandler: () => void;
}>) {
  if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventBaseUIHandler();
}
