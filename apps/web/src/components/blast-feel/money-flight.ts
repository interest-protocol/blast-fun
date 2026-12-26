import { onMotionChange, prefersReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";

import { coin3d } from "./coin3d.ts";
import type { FeelScope } from "./feel-scope.ts";
import styles from "./money-flight.module.css";
import type { TradeEnd } from "./trade-show.ts";

/**
 * Money that flies between the balance and the coin it trades. It says nothing the trade does not: a buy's coins leave
 * at the press, turn over the coin while the trade runs and drop in only when it is confirmed, or go back. A sale's
 * come out only when it is confirmed.
 */

export type Point = Readonly<{ x: number; y: number }>;
/** Where something stands on screen now, null while nobody can see it: a hidden tab too. */
export type Place = () => Point | null;

export type MoneyFlight = Readonly<{
  side: "buy" | "sell";
  /** The picture of the money. */
  src: string;
  coins: number;
  balance: Place;
  coin: Place;
  /** The box `coin` stands in: the money of several buys waits there as one. A coin can be on the page twice, and each place shows its own. */
  box: Element;
  /** How the trade ended, and whether anybody saw the coin then: there is no late party when a tab or a coin comes back. */
  answer: Promise<Readonly<{ end: TradeEnd; seen: boolean }>>;
}>;

const OUT = "cubic-bezier(.23, 1, .32, 1)";
const ACROSS = "cubic-bezier(.45, .05, .35, 1)";
const FLY_MS = 420;
const NEXT_MS = 60;
const DROP_MS = 180;
const BACK_MS = 300;
/** Across a coin that flies, in px. */
const SIZE = 26;
/** With this many trades in sight the next ones send one piece of money each, whatever they pay. */
const MANY = 3;

const MIDDLE: Point = { x: 0, y: 0 };

const at = ({ x, y }: Point, scale = 1) => `translate(${x}px, ${y}px) perspective(20rem) scale(${scale}) rotateX(-16deg)`;

const STEPS = 16;

/** A way from one point to the other over a hill `lift` px high. */
function arc(from: Point, to: Point, lift: number, [small, big]: readonly [number, number]): Keyframe[] {
  return Array.from({ length: STEPS + 1 }, (_, step) => {
    const t = step / STEPS;
    return { transform: at({ x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t - Math.sin(t * Math.PI) * lift }, small + (big - small) * t) };
  });
}

/**
 * The coins of one trade. Every point is counted from where they are going, the traded coin or the balance, so they
 * arrive there when the page scrolls.
 */
class Flight {
  /** The money that waits in each coin's box, the latest press last. Only that one is seen, so ten buys of a coin cost the page no more than one. */
  static readonly #waiting = new Map<Element, readonly Flight[]>();
  static #begun = 0;

  readonly #layer = document.createElement("div");
  readonly #scope: FeelScope;
  readonly #release: () => void;
  readonly #order = ++Flight.#begun;
  #goal: Place;
  #left = false;
  /** The box of the coin it waits over. */
  #box: Element | null = null;
  #frameAsked = false;

  constructor(scope: FeelScope, goal: Place) {
    this.#goal = goal;
    this.#scope = scope;
    this.#layer.className = styles.layer ?? "";
    this.#layer.setAttribute("aria-hidden", "true");
    this.#layer.dataset.moneyFlight = "";
    // The page takes it along when it is left.
    this.#release = scope.own({ remove: () => this.#leave() });
    (document.querySelector("[data-blast-ui]") ?? document.body).append(this.#layer);
    this.#follow();
  }

  /** What is put away asks for no more frames and reads nothing from the page. */
  #follow(): void {
    if (this.over) return this.#leave();
    this.#stand();
    if (this.#frameAsked) return;
    this.#frameAsked = true;
    this.#scope.raf(() => {
      this.#frameAsked = false;
      if (!this.#layer.hidden) this.#follow();
    });
  }

  /** Nothing more may begin: the page is gone, or its reader asked for less motion. */
  get over(): boolean {
    return this.#left || prefersReducedMotion();
  }

  #leave(): void {
    this.#left = true;
    this.#wait(null);
    for (const coin of this.#layer.children) for (const animation of coin.getAnimations()) animation.cancel();
    this.#layer.remove();
  }

  #stand(): void {
    const now = this.#goal();
    this.#layer.style.visibility = now ? "" : "hidden";
    if (now) this.#layer.style.transform = `translate(${now.x}px, ${now.y}px)`;
  }

  /** From here on every point is counted from `goal`. */
  goTo(goal: Place): void {
    this.#goal = goal;
    this.#stand();
  }

  /** Out of sight, until it comes back on top. */
  putAway(is: boolean): void {
    if (is === this.#layer.hidden || this.#left) return;
    this.#layer.hidden = is;
    if (is) return;
    this.#layer.parentElement?.append(this.#layer);
    this.#follow();
  }

  /** Waits over a coin, under the money of any later buy there, or over none any more. */
  #wait(box: Element | null): void {
    const key = box ?? this.#box;
    if (key === null) return;
    this.#box = box;
    const others = (Flight.#waiting.get(key) ?? []).filter((each) => each !== this);
    const flights = box === null ? others : [...others, this].sort((one, other) => one.#order - other.#order);
    if (flights.length === 0) Flight.#waiting.delete(key);
    else Flight.#waiting.set(key, flights);
    for (const flight of flights) flight.putAway(flight !== flights.at(-1));
  }

  /** Waits over the coin for `answer`, and is in sight again after it. */
  async waitOver<Answer>(box: Element, answer: Promise<Answer>): Promise<Answer> {
    if (!this.over) this.#wait(box);
    try {
      return await answer;
    } finally {
      this.#wait(null);
      this.putAway(false);
    }
  }

  coins(src: string, most: number): HTMLElement[] {
    const others = document.querySelectorAll("[data-money-flight]:not([hidden])").length - 1;
    const count = others < MANY ? most : 1;
    return Array.from({ length: this.over ? 0 : count }, (_, index) => {
      const coin = coin3d(src, SIZE);
      // Side by side, never all edge-on at once.
      (coin.firstElementChild as HTMLElement).style.animationDelay = `${index * -170}ms`;
      this.#layer.append(coin);
      return coin;
    });
  }

  /** Every coin goes its own way, one after the other, until the last one is there. */
  async play(coins: readonly HTMLElement[], way: (index: number) => Keyframe[], options: KeyframeAnimationOptions, next = NEXT_MS): Promise<void> {
    if (this.over) return;
    await Promise.all(coins.map((coin, index) => coin.animate(way(index), { fill: "both", ...options, delay: index * next }).finished.catch(() => undefined)));
  }

  end(): void {
    this.#release();
  }
}

/** Beside each other over the coin, which is at `middle`. */
function slot(index: number, count: number, middle = MIDDLE): Point {
  return { x: middle.x + (index - (count - 1) / 2) * SIZE * 0.7, y: middle.y + (index % 2 ? -4 : 2) };
}

/** Where `place` is, seen from `goal`. */
function seenFrom(goal: Place, place: Place): Point | null {
  const [here, there] = [goal(), place()];
  return here && there && { x: there.x - here.x, y: there.y - here.y };
}

async function payIn(flight: Flight, { src, coins: most, balance, coin, box, answer }: MoneyFlight): Promise<void> {
  const from = seenFrom(coin, balance);
  if (!from) return;
  const coins = flight.coins(src, most);
  const count = coins.length;
  await flight.play(coins, (index) => arc(from, slot(index, count), 34 + index * 14, [0.7, 1]), { duration: FLY_MS, easing: ACROSS });
  const { end, seen } = await flight.waitOver(box, answer);
  if (!seen || !coin()) return;
  if (end === "confirmed") return flight.play(coins, (index) => [{ transform: at(slot(index, count)) }, { transform: at({ x: 0, y: -14 }, 1.12), offset: 0.45 }, { transform: at(MIDDLE, 0.12) }], { duration: DROP_MS, easing: "cubic-bezier(.4, 0, .6, 1)" }, 30);
  const back = end === "failed" ? seenFrom(balance, coin) : null;
  if (!back) return flight.play(coins, () => [{ opacity: 1 }, { opacity: 0 }], { duration: BACK_MS, easing: OUT }, 0);
  flight.goTo(balance);
  await flight.play(coins, (index) => arc(slot(index, count, back), MIDDLE, 20, [1, 0.5]), { duration: BACK_MS, easing: ACROSS }, 30);
}

async function payOut(flight: Flight, { src, coins: most, balance, coin }: MoneyFlight): Promise<void> {
  const from = seenFrom(balance, coin);
  if (!from) return;
  flight.goTo(balance);
  const coins = flight.coins(src, most);
  const count = coins.length;
  await flight.play(coins, (index) => [{ transform: at(from, 0.3), opacity: 0 }, { transform: at(slot(index, count, from)), opacity: 1 }], { duration: 180, easing: OUT }, 30);
  await flight.play(coins, (index) => arc(slot(index, count, from), MIDDLE, 34 + index * 14, [1, 0.7]), { duration: FLY_MS, easing: ACROSS });
}

/** Shows one trade's money until the trade is over. Nothing with reduced motion or when an end of the way cannot be seen. */
export async function flyMoney(scope: FeelScope, money: MoneyFlight): Promise<void> {
  if (money.side === "sell") {
    // Before the answer a sale has nothing to show. A page left or motion switched off meanwhile shows none later.
    let over = prefersReducedMotion();
    const release = scope.own({ remove: () => { over = true; } });
    const deaf = onMotionChange(() => { over ||= prefersReducedMotion(); });
    const pays = await money.answer.then(({ end, seen }) => end === "confirmed" && seen && !over).finally(() => { deaf(); release(); });
    if (!pays) return;
  }
  if (scope.stopped || prefersReducedMotion()) return;
  const flight = new Flight(scope, money.coin);
  try {
    await (money.side === "buy" ? payIn : payOut)(flight, money);
  } finally {
    flight.end();
  }
}
