import { formatQuoteAmount } from "@blast/core/modules/mission-control/card-renderer/presale-receipt.ts";

/**
 * The deposit receipt as one self-contained SVG. A wallet shows it in an
 * `<img>`, where scripts never run and a page's CSP can block styles, so the
 * clock uses SVG's own animation. Without animation, the picture still shows
 * the time left when it was drawn and the fixed time below it.
 */

export type ReceiptPicture =
  | Readonly<{ state: "waiting"; principalMist: bigint; opensAtMs: number; secondsLeft: number; waitSeconds: number }>
  /** The countdown ran out, but the chain has not started the epoch or posted its rates. */
  | Readonly<{ state: "opening"; principalMist: bigint }>
  | Readonly<{ state: "ready"; principalMist: bigint }>;

const PINK = "#ff4c98";
const INK = "#0d1019";
const FONT = "Inter,Helvetica,Arial,sans-serif";
const SUI_DECIMALS = 9;

/** The blastSUI mark, as stored in the coin's on-chain icon. */
const DROP =
  "M648 417C674 449 690 490 690 534C690 579 674 621 647 654L645 656L644 653C644 650 643 647 643 644C629 586 586 536 515 495C467 468 440 435 432 398C428 374 431 350 438 329C445 308 455 291 463 280L491 247C495 241 505 241 509 247L648 417Z" +
  "M692 383L507 156C503 152 497 152 493 156L308 383L307 384C273 426 253 480 253 538C253 674 363 785 500 785C637 785 747 674 747 538C747 480 727 426 693 384Z" +
  "M352 416L369 396L369 399C370 402 370 405 371 408C381 465 420 511 484 548C539 579 572 616 581 656C585 672 586 689 584 703L584 704L583 704C558 717 530 724 500 724C395 724 310 639 310 534C310 489 326 448 352 416Z";

const RING_RADIUS = 142;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const DIGIT_SIZE = 104;
const DIGIT_STEP = 120;
const DIGIT_BASELINE = 446;
const MAX_CLOCK_SECONDS = 100 * 3_600 - 1;

/** Each digit of HH:MM:SS: where it sits, how long it holds one value, and how many values it has. */
const DIGITS = [
  { x: 87, holds: 36_000, values: 10 },
  { x: 149, holds: 3_600, values: 10 },
  { x: 269, holds: 600, values: 6 },
  { x: 331, holds: 60, values: 10 },
  { x: 451, holds: 10, values: 6 },
  { x: 513, holds: 1, values: 10 },
] as const;

export function receiptSvg(picture: ReceiptPicture): string {
  const amount = `${formatQuoteAmount(picture.principalMist.toString(), SUI_DECIMALS)} SUI`;
  if (picture.state === "waiting" && picture.secondsLeft > 0) {
    const opens = `${opensAt(picture.opensAtMs)} UTC`;
    return document(
      `${amount}. Claim from about ${opens}.`,
      ring(picture.secondsLeft, picture.waitSeconds) + clock(picture.secondsLeft) + line(514, opens) + line(568, amount),
    );
  }

  const headline = picture.state === "ready" ? "Ready to claim" : "Opening soon";
  return document(`${amount}. ${headline}.`, ring(0, 1) + title(headline) + line(540, amount));
}

function document(label: string, body: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 600" width="600" height="600" role="img" font-family="${FONT}" font-weight="700" text-anchor="middle" fill="#fff">` +
    `<title>blastSUI deposit: ${label}</title><rect width="600" height="600" fill="${INK}"/>${body}</svg>`
  );
}

/** The mark inside a ring that closes as the wait ends. */
function ring(secondsLeft: number, waitSeconds: number): string {
  const open = round(RING_LENGTH * Math.min(1, secondsLeft / waitSeconds));
  const closing = secondsLeft > 0 ? `<animate attributeName="stroke-dashoffset" from="${open}" to="0" dur="${secondsLeft}s" fill="freeze"/>` : "";
  return (
    `<g transform="translate(300 184)"><circle r="${RING_RADIUS}" fill="none" stroke="${PINK}" stroke-opacity=".18" stroke-width="12"/>` +
    `<circle r="${RING_RADIUS}" fill="none" stroke="${PINK}" stroke-width="12" transform="rotate(-90)" stroke-dasharray="${round(RING_LENGTH)}" stroke-dashoffset="${open}">${closing}</circle>` +
    `<g transform="translate(-116 -116) scale(.232)"><circle cx="500" cy="500" r="500" fill="${PINK}"/><path fill="${INK}" fill-rule="evenodd" d="${DROP}"/></g></g>`
  );
}

/** HH:MM:SS counting down on its own, then "Opening soon" until a fresh picture says the epoch started. */
function clock(secondsLeft: number): string {
  const seconds = Math.min(secondsLeft, MAX_CLOCK_SECONDS);
  const top = DIGIT_BASELINE - 88;
  const colons = [209, 391].map((x) => `<text x="${x}" y="${DIGIT_BASELINE - 8}" fill="${PINK}">:</text>`).join("");
  return (
    `<clipPath id="w"><rect y="${top}" width="600" height="100"/></clipPath>` +
    `<g font-size="${DIGIT_SIZE}" clip-path="url(#w)">${DIGITS.map((digit) => reel(digit, seconds)).join("")}${colons}` +
    `<set attributeName="opacity" to="0" begin="${secondsLeft}s" fill="freeze"/></g>` +
    `<g opacity="0">${title("Opening soon")}<set attributeName="opacity" to="1" begin="${secondsLeft}s" fill="freeze"/></g>`
  );
}

/** One digit: its values stacked from highest to 0, moved up a step each time it changes. */
function reel({ x, holds, values }: (typeof DIGITS)[number], seconds: number): string {
  const period = holds * values;
  const elapsed = period - 1 - (seconds % period);
  const steps = Array.from({ length: values }, (_, index) => `0 ${-index * DIGIT_STEP}`);
  const digits = steps
    .map((_, index) => `<text x="${x}" y="${DIGIT_BASELINE + index * DIGIT_STEP}">${values - 1 - index}</text>`)
    .join("");
  // A hair past the whole second, so a digit never sits on the edge between two values.
  return (
    `<g transform="translate(${steps[Math.floor(elapsed / holds)]})">${digits}` +
    `<animateTransform attributeName="transform" type="translate" calcMode="discrete" values="${steps.join(";")}" dur="${period}s" begin="-${elapsed}.01s" repeatCount="indefinite"/></g>`
  );
}

function title(text: string): string {
  return `<text x="300" y="${DIGIT_BASELINE - 6}" font-size="76">${text}</text>`;
}

function line(y: number, text: string): string {
  // Long amounts are squeezed to the picture's width instead of running off it.
  const fit = text.length > 24 ? ' textLength="560" lengthAdjust="spacingAndGlyphs"' : "";
  return `<text x="300" y="${y}" font-size="42"${fit}>${text}</text>`;
}

function opensAt(ms: number): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "UTC" }).format(ms);
}

function round(value: number): number {
  return Math.round(value * 10) / 10;
}
