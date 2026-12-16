/** Keep printable keys from moving focus to a wallet. Space still presses the current row. */
export function preventMenuTypeahead(event: Readonly<{
  key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean; preventBaseUIHandler: () => void;
}>) {
  if (event.key.length === 1 && event.key !== " " && !event.ctrlKey && !event.metaKey && !event.altKey) event.preventBaseUIHandler();
}
