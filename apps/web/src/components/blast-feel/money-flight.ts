import { prefersReducedMotion } from "#web/components/ui-libraries/browser-prefs.ts";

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
/** Where something stands on screen now, null while nobody can see it. */
export type Place = () => Point | null;

export type MoneyFlight = Readonly<{
  side: "buy" | "sell";
  /** The picture of the money. */
  src: string;
  coins: number;
  balance: Place;
  coin: Place;
  ended: Promise<TradeEnd>;
}>;

const OUT = "cubic-bezier(.23, 1, .32, 1)";
const ACROSS = "cubic-bezier(.45, .05, .35, 1)";
const FLY_MS = 420;
const NEXT_MS = 60;
const DROP_MS = 180;
const BACK_MS = 300;
const FALL_MS = 640;
/** Across a coin that flies, and one that falls out, in px. */
const SIZE = 26;
const SMALL = 15;
/** Where the small ones fall to, in px sideways. */
const FALLS = [-38, -20, 4, 24, 42] as const;
/** With more trades than this at once the next ones have only their words. */
const MOST = 3;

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

/** Somebody can see it: the tab is open, and it is on screen. */
const inSight = (place: Place) => !document.hidden && place() !== null;

/**
 * The coins of one trade. Every point is counted from where they are going, the traded coin or the balance, so they
 * arrive there when the page scrolls.
 */
class Flight {
  readonly #layer = document.createElement("div");
  readonly #release: () => void;
  #goal: Place;
  #left = false;

  constructor(scope: FeelScope, goal: Place) {
    this.#goal = goal;
    this.#layer.className = styles.layer ?? "";
    this.#layer.setAttribute("aria-hidden", "true");
    this.#layer.dataset.moneyFlight = "";
    // The page takes it along when it is left.
    this.#release = scope.own({ remove: () => this.#leave() });
    (document.querySelector("[data-blast-ui]") ?? document.body).append(this.#layer);
    const follow = () => {
      if (this.over) return this.#leave();
      this.#stand();
      scope.raf(follow);
    };
    follow();
  }

  /** Nothing more may begin: the page is gone, or its reader asked for less motion. */
  get over(): boolean {
    return this.#left || prefersReducedMotion();
  }

  #leave(): void {
    this.#left = true;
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

  coins(src: string, count: number, size: number): HTMLElement[] {
    return Array.from({ length: count }, (_, index) => {
      const coin = coin3d(src, size);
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

/** How the trade ended, and whether anybody saw the coin then: there is no late party when a tab or a coin comes back. */
async function answerOf({ ended, coin }: MoneyFlight): Promise<Readonly<{ end: TradeEnd; seen: boolean }>> {
  const end = await ended;
  return { end, seen: inSight(coin) };
}

async function payIn(flight: Flight, money: MoneyFlight): Promise<void> {
  const { src, coins: count, balance, coin } = money;
  const from = seenFrom(coin, balance);
  if (!from) return;
  const answer = answerOf(money);
  const coins = flight.coins(src, count, SIZE);
  await flight.play(coins, (index) => arc(from, slot(index, count), 34 + index * 14, [0.7, 1]), { duration: FLY_MS, easing: ACROSS });
  const { end, seen } = await answer;
  if (!seen || !inSight(coin)) return;
  if (end === "confirmed") {
    await flight.play(coins, (index) => [{ transform: at(slot(index, count)) }, { transform: at({ x: 0, y: -14 }, 1.12), offset: 0.45 }, { transform: at(MIDDLE, 0.12) }], { duration: DROP_MS, easing: "cubic-bezier(.4, 0, .6, 1)" }, 30);
    for (const each of coins) each.remove();
    return spill(flight, src);
  }
  const back = end === "failed" ? seenFrom(balance, coin) : null;
  if (!back) return flight.play(coins, () => [{ opacity: 1 }, { opacity: 0 }], { duration: BACK_MS, easing: OUT }, 0);
  flight.goTo(balance);
  await flight.play(coins, (index) => arc(slot(index, count, back), MIDDLE, 20, [1, 0.5]), { duration: BACK_MS, easing: ACROSS }, 30);
}

/** The money bursts out where it went in. */
async function spill(flight: Flight, src: string): Promise<void> {
  await flight.play(flight.coins(src, FALLS.length, SMALL), (index) => Array.from({ length: STEPS + 1 }, (_, step) => {
    const t = step / STEPS;
    const up = 40 + ((index * 37) % 23);
    return { transform: at({ x: FALLS[index]! * t * 1.3, y: 44 * t * t - up * 4 * t * (1 - t) }), opacity: t < 0.7 ? 1 : (1 - t) / 0.3 };
  }), { duration: FALL_MS }, 24);
}

async function payOut(flight: Flight, money: MoneyFlight): Promise<void> {
  const { src, coins: count, balance, coin } = money;
  const { end, seen } = await answerOf(money);
  if (end !== "confirmed" || !seen || flight.over) return;
  const from = seenFrom(balance, coin);
  if (!from) return;
  flight.goTo(balance);
  const coins = flight.coins(src, count, SIZE);
  await flight.play(coins, (index) => [{ transform: at(from, 0.3), opacity: 0 }, { transform: at(slot(index, count, from)), opacity: 1 }], { duration: 180, easing: OUT }, 30);
  await flight.play(coins, (index) => arc(slot(index, count, from), MIDDLE, 34 + index * 14, [1, 0.7]), { duration: FLY_MS, easing: ACROSS });
}

/** Shows one trade's money until the trade is over. Nothing with reduced motion, in a hidden tab or when an end of the way cannot be seen. */
export async function flyMoney(scope: FeelScope, money: MoneyFlight): Promise<void> {
  const flying = document.querySelectorAll("[data-money-flight]").length;
  if (flying >= MOST || scope.stopped || prefersReducedMotion() || document.hidden) return;
  const flight = new Flight(scope, money.coin);
  try {
    await (money.side === "buy" ? payIn : payOut)(flight, money);
  } finally {
    flight.end();
  }
}
