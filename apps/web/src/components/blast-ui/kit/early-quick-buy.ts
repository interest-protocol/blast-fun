/** The presses a running Buy took. */
const heard = new WeakSet<Event>();

/** Every Buy reports each press it takes, also one it refuses because it is busy. */
export function hearBuy({ nativeEvent }: Readonly<{ nativeEvent: Event }>) {
  heard.add(nativeEvent);
}

/**
 * The server paints Buy ready, because a guest must not see it grey, so a trader can press it before React runs it.
 * React takes a click while the browser dispatches it, or never: it keeps none for later. `answer` speaks for a press
 * no running Buy took, and hears when it was made. The press itself is left alone, so a mistake here costs a message
 * and never a buy.
 */
export function watchEarlyBuy(answer: (pressedAt: number) => void) {
  window.addEventListener("click", (event) => {
    if (!(event.target instanceof Element) || !event.target.closest("[data-quick-buy]")) return;
    setTimeout(() => { if (!heard.has(event)) answer(event.timeStamp); });
  }, { capture: true });
}
