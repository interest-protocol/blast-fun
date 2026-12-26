import type { FeelScope } from "#web/components/blast-feel/feel-scope.ts";
import type { MoneyFlight, Place, Point } from "#web/components/blast-feel/money-flight.ts";
import { pressedTrades, TRADE_COIN, type OwnTrade } from "#web/components/blast-feel/trade-show.ts";
import { BUY_MODE_COIN, tradeWords } from "#web/components/blast-ui/blocks/home/desktop/buy-mode.ts";
import { PAY_COIN_ICON, type PayCoin } from "#web/components/blast-ui/coin-brand.ts";

/** Whatever draws a coin's picture: a tile, the art of a card or a post, a mark. */
const PICTURE = ".k-tile, .gc-img, .lg-img, .hp-art, [data-coin-mark]";

/** The middle of an element while it can be seen: in an open tab, on screen, and nothing but its own `box` over it. */
function middleOf(element: Element, box: Element): Point | null {
  const { left, top, width, height } = element.getBoundingClientRect();
  if (document.hidden || !width || !height) return null;
  const middle = { x: left + width / 2, y: top + height / 2 };
  const seen = document.elementFromPoint(middle.x, middle.y);
  return seen && (box.contains(seen) || seen.contains(box)) ? middle : null;
}

const boxesOf = (coin: string) => [...document.querySelectorAll(`[${TRADE_COIN}="${CSS.escape(coin)}"]`)];

/** The picture in a coin's box, or the whole box where it has none. */
function pictureIn(box: Element): Place {
  // The words over the coin bring a picture of their own, and leave with it.
  const picture = [...box.querySelectorAll(PICTURE)].find((each) => !each.closest("[data-buy-mode-face]")) ?? box;
  return () => middleOf(picture, box);
}

/** The box of a coin that shows its trades. Of two, the one under the mouse. */
function boxOf(coin: string): Element | undefined {
  const boxes = boxesOf(coin);
  return boxes.find((each) => each.matches(":hover")) ?? boxes.at(-1);
}

/** The picture in it. */
export function coinPlace(coin: string): Place | null {
  const box = boxOf(coin);
  return box ? pictureIn(box) : null;
}

/** Whether the trader can read a trade of this coin on the coin itself now, as in Blast mode: "Buying 2 SUI", "Bought 2 SUI". */
export function coinTellsTrade(coin: string): boolean {
  return boxesOf(coin).some((box) => box.hasAttribute(BUY_MODE_COIN) && pictureIn(box)() !== null);
}

/**
 * The balance of a pay coin as it is on screen now (`data-balance`), or all the money together where the coin has no
 * figure of its own. Of two, the one drawn later: the bar's or a dialog's own before the header's.
 */
export function balancePlace(coin: PayCoin): Place {
  return () => {
    for (const name of [coin, ""]) {
      for (const balance of [...document.querySelectorAll(`[data-balance="${name}"]`)].reverse()) {
        const middle = middleOf(balance, balance);
        if (middle) return middle;
      }
    }
    return null;
  };
}

type Money = Readonly<{ coin: PayCoin; pieces: number }>;

/** The money of a trade: its coin, and more pieces for more of it. Null when it is neither SUI nor USDC, or paid with something else. */
export function moneyOf({ side, amount, into, routed }: Pick<OwnTrade, "side" | "amount" | "into" | "routed">): Money | null {
  if (side === "sell") {
    // "25%"
    return into === "SUI" || into === "USDC" ? { coin: into, pieces: 1 + Math.ceil(Number.parseFloat(amount) / 25) } : null;
  }
  const { pay, figure = "" } = tradeWords({ text: amount });
  const size = Number(figure.replaceAll(",", ""));
  return pay && size > 0 && !routed ? { coin: pay, pieces: Math.min(4, Math.max(1, 2 + Math.floor(Math.log10(size)))) } : null;
}

async function fly(scope: FeelScope, trade: OwnTrade): Promise<void> {
  const [money, box] = [moneyOf(trade), boxOf(trade.coin)];
  if (!money || !box) return;
  const coin = pictureIn(box);
  const flight: MoneyFlight = { side: trade.side, src: PAY_COIN_ICON[money.coin], coins: money.pieces, balance: balancePlace(money.coin), coin, box, answer: trade.ended.then((end) => ({ end, seen: coin() !== null })) };
  let left = false;
  const arrived = scope.own({ remove: () => { left = true; } });
  try {
    const { flyMoney } = await import("#web/components/blast-feel/money-flight.ts");
    // The page can be left while the code loads.
    if (!left) await flyMoney(scope, flight);
  } finally {
    arrived();
  }
}

/** Shows the money of every trade that begins, between the balance and the coin, until the returned function is called. */
export function flyTrades(scopeNow: () => FeelScope | null): () => void {
  return pressedTrades.subscribe((trades, before) => {
    const scope = scopeNow();
    if (!scope) return;
    for (const [id, trade] of trades) {
      // Without its picture show a trade is still a trade.
      if (!before.has(id)) fly(scope, trade).catch(() => undefined);
    }
  });
}
