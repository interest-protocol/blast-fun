/**
 * Puts the line of `UnderlineTabs` where a swipe between the tabs' pages has got to, from 0 to the last tab. At its own tab it is back
 * under its word. `bar` holds the tabs.
 */
export function followSwipe(bar: HTMLElement | null, position: number) {
  const line = bar?.querySelector<HTMLElement>("[data-tab-line]");
  const words = Array.from(bar?.querySelectorAll<HTMLElement>('[role="tab"] > span') ?? [], (word) => ({ own: word.contains(line ?? null), box: word.getBoundingClientRect() }));
  const from = words[Math.floor(position)];
  const to = words[Math.ceil(position)];
  const home = words.find(({ own }) => own);
  if (!line || !from || !to || !home?.box.width) return;
  const between = (a: number, b: number) => a + (b - a) * (position % 1);
  const left = between(from.box.left, to.box.left) - home.box.left;
  const width = between(from.box.width, to.box.width) / home.box.width;
  line.style.transform = from === to && from.own ? "" : `translateX(${left}px) scaleX(${width})`;
}
