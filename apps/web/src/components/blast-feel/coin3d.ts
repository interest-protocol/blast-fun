import styles from "./money-flight.module.css";

type Rgb = readonly [number, number, number];
/** How a picture sits on a solid coin. `ink` draws a one-colour logo in white. */
type Look = Readonly<{ ground: string; rim: string; size: number; ink: boolean }>;

const css = (colour: Rgb) => `#${colour.map((part) => Math.round(Math.min(255, Math.max(0, part))).toString(16).padStart(2, "0")).join("")}`;
const lightness = ([r, g, b]: Rgb) => 0.3 * r + 0.59 * g + 0.11 * b;

function mean(colours: readonly Rgb[]): Rgb {
  const sum = [0, 0, 0] as [number, number, number];
  for (const colour of colours) colour.forEach((part, index) => { sum[index]! += part; });
  return sum.map((part) => part / (colours.length || 1)) as unknown as Rgb;
}

/** The coin's colour, darker, but never so dark that its edge reads as a hole. */
function rimOf(colour: Rgb): Rgb {
  const dark = colour.map((part) => part * 0.55) as unknown as Rgb;
  const lift = Math.max(0, 38 - lightness(dark));
  return dark.map((part) => part + lift) as unknown as Rgb;
}

const DARK: Rgb = [38, 38, 46];
/** A picture that may not be read, such as one on another site: it covers a dark coin. */
const UNREAD: Look = { ground: css(DARK), rim: css(rimOf(DARK)), size: 1, ink: false };

/** The ground under a logo that leaves some of the coin open: its own colour, or a dark one where that would hide it. */
function groundOf(colour: Rgb, oneColour: boolean): Rgb {
  if (!oneColour) return colour.map((part) => part * 0.34 + 14) as unknown as Rgb;
  if (lightness(colour) > 200) return [44, 44, 54];
  return lightness(colour) < 30 ? [30, 30, 38] : colour;
}

/**
 * Decides from a picture's own pixels, so a new coin needs nothing made for it:
 * - it fills the coin (USDC, most meme coins): as it is, with an edge in the colour of its rim;
 * - a logo on nothing in one colour (SUI): white on a coin of that colour;
 * - a cut-out in many colours: on a dark coin of its own colour.
 */
export function lookOf(pixels: Uint8ClampedArray, side: number): Look {
  const colourAt = (index: number): Rgb => [pixels[index]!, pixels[index + 1]!, pixels[index + 2]!];
  const middle = (side - 1) / 2;
  const rim: Rgb[] = [];
  const STEPS = 40;
  for (let step = 0; step < STEPS; step += 1) {
    const turn = (step / STEPS) * 2 * Math.PI;
    const index = (Math.round(middle + Math.sin(turn) * side * 0.44) * side + Math.round(middle + Math.cos(turn) * side * 0.44)) * 4;
    if (pixels[index + 3]! > 200) rim.push(colourAt(index));
  }
  if (rim.length >= STEPS * 0.9) return { ground: css(mean(rim)), rim: css(rimOf(mean(rim))), size: 1, ink: false };
  const drawn: Rgb[] = [];
  for (let index = 0; index < pixels.length; index += 4) if (pixels[index + 3]! > 200) drawn.push(colourAt(index));
  const colour = mean(drawn);
  const spread = Math.sqrt(drawn.reduce((sum, each) => sum + each.reduce((far, part, index) => far + (part - colour[index]!) ** 2, 0), 0) / (drawn.length || 1));
  const oneColour = spread < 40;
  const ground = groundOf(colour, oneColour);
  return { ground: css(ground), rim: css(rimOf(ground)), size: oneColour ? 0.58 : 0.76, ink: oneColour };
}

const SAMPLE = 48;

async function readLook(src: string): Promise<Look> {
  const image = new Image();
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  image.src = src;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SAMPLE;
  const paper = canvas.getContext("2d", { willReadFrequently: true })!;
  const [width, height] = [image.naturalWidth || 1, image.naturalHeight || 1];
  const scale = SAMPLE / Math.min(width, height);
  paper.drawImage(image, (SAMPLE - width * scale) / 2, (SAMPLE - height * scale) / 2, width * scale, height * scale);
  return lookOf(paper.getImageData(0, 0, SAMPLE, SAMPLE).data, SAMPLE);
}

const looks = new Map<string, Promise<Look>>();
/** Coins traded in one visit. An older one is read again. */
const LOOKS_KEPT = 50;

function lookFor(src: string): Promise<Look> {
  const known = looks.get(src);
  if (known) return known;
  if (looks.size >= LOOKS_KEPT) looks.delete(looks.keys().next().value!);
  const look = readLook(src).catch(() => UNREAD);
  looks.set(src, look);
  return look;
}

/** Half a coin's thickness as a share of its width. */
const DEPTH = 0.096;
/** Between two rims, in px of a coin drawn at double size: closer costs layers, wider shows steps. */
const RIM_STEP_PX = 2;

function part(className: string | undefined, transform: string): HTMLElement {
  const element = document.createElement("i");
  element.className = className ?? "";
  element.style.transform = transform;
  return element;
}

function drawFace(element: HTMLElement, src: string): HTMLImageElement {
  const image = document.createElement("img");
  image.alt = "";
  image.referrerPolicy = "no-referrer";
  image.src = src;
  element.append(image);
  return image;
}

/**
 * A solid 3D coin with the picture on both sides, `size` px wide and centred on its own corner, so one transform
 * places and sizes it. Its body is drawn at double size and stays sharp when it comes closer.
 */
export function coin3d(src: string, size: number): HTMLElement {
  const coin = document.createElement("span");
  coin.className = styles.coin ?? "";
  Object.assign(coin.style, { width: `${size}px`, height: `${size}px`, margin: `${-size / 2}px` });
  const body = document.createElement("i");
  body.className = styles.body ?? "";
  const deep = size * 2 * DEPTH;
  const core = part(styles.core, "rotateY(90deg)");
  core.style.width = `${deep * 2}px`;
  const count = Math.ceil((deep * 2) / RIM_STEP_PX);
  const rims = [core, ...Array.from({ length: count + 1 }, (_, index) => part(undefined, `translateZ(${(index / count) * 2 * deep - deep}px)`))];
  const faces = [part(styles.face, `translateZ(${deep + 0.4}px)`), part(styles.face, `translateZ(${-deep - 0.4}px) rotateY(180deg)`)];
  const images = faces.map((element) => drawFace(element, src));
  body.append(...rims, ...faces);
  coin.append(body);
  const paint = ({ ground, rim, size: share, ink }: Look) => {
    for (const each of rims) each.style.background = rim;
    for (const element of faces) element.style.background = ground;
    for (const image of images) {
      image.style.transform = `scale(${share})`;
      image.toggleAttribute("data-ink", ink);
      image.toggleAttribute("data-open", share < 1);
    }
  };
  paint(UNREAD);
  void lookFor(src).then(paint);
  return coin;
}
