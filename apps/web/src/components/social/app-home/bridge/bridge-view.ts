import { BRIDGE_LOGO, chainTile, coinTile, walletTile } from "#web/components/blast-ui/blocks/home/bridge/bridge-brands.ts";
import type {
  BridgeCoin,
  BridgeFormStep,
  BridgePickRow,
  BridgePickStep,
  BridgeRecentRow,
  BridgeStatusStep,
  BridgeWalletsStep,
} from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";
import { splitDiagnostic } from "#web/lib/errors.ts";

import { BRIDGE_CHAINS, type BridgeChain } from "../../bridge/bridge-config.ts";
import { CHAINS, sourceAddressKey, type TransferState } from "../../bridge/bridge-model.ts";

/** Ours: a chain's token list can run to thousands; the picker draws the first 50 matches (search finds the rest). */
export const PICK_ROWS = 50;

/** A coin as the board draws it: logo or letter tile, with its chain's badge. */
export function bridgeCoin(symbol: string, logo: string | null, chain: BridgeChain | "sui"): BridgeCoin {
  return { symbol, chain: chainName(chain), img: logo, tile: coinTile(symbol), chainLogo: BRIDGE_LOGO[chain] };
}

export function chainName(chain: BridgeChain | "sui"): string {
  return chain === "sui" ? "Sui" : CHAINS[chain].label;
}

/** "0x71C7…976F": six leading characters, four trailing, as the board shortens a wallet. */
export function shortWallet(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

export function walletLine(wallet: Readonly<{ name: string; address: string }> | null): string {
  return wallet ? `${wallet.name} · ${shortWallet(wallet.address)}` : "";
}

/** A V1 message without its "Code: …" suffix: the panel shows one plain line. */
export function plainLine(text: string): string {
  return splitDiagnostic(text).text.trim();
}

/** "2:05". */
export function mmss(seconds: number): string {
  const whole = Math.max(0, Math.round(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Mayan's arrival time as the route row shows it: "~35s" or "~2m". */
export function etaShort(seconds: number | null | undefined): string {
  if (typeof seconds !== "number" || !Number.isFinite(seconds)) return "";
  return seconds < 60 ? `~${Math.max(1, Math.round(seconds))}s` : `~${Math.round(seconds / 60)}m`;
}

/** Mayan's route kinds as one word: the auction and Blink routes are the fast ones. */
export function routeName(type: string | null | undefined): string {
  return type === "MCTP" || type === "WH" ? "Standard" : "Fast";
}

/** The bridge lists every external chain with its own brand mark. */
export function chainTiles(current: BridgeChain): BridgePickStep["chains"] {
  return {
    options: BRIDGE_CHAINS.map((key) => ({ key, name: CHAINS[key].label, logo: CHAINS[key].logo, tile: chainTile(key), on: key === current })),
  };
}

export type PickToken = Readonly<{ key: string; symbol: string; name?: string; logo: string | null; address?: string; native?: boolean }>;

/** The same match the V1 token picker uses: ticker, name, or a pasted contract address. */
export function matchTokens(tokens: readonly PickToken[], query: string, chain: BridgeChain): PickToken[] {
  const term = query.trim();
  if (!term) return [...tokens];
  const folded = term.toLowerCase();
  const address = sourceAddressKey(chain, term);
  return tokens.filter((token) => token.symbol.toLowerCase().includes(folded)
    || Boolean(token.name?.toLowerCase().includes(folded))
    || Boolean(!token.native && token.address && sourceAddressKey(chain, token.address).includes(address)));
}

export type PickInputs = Readonly<{
  title: string;
  chain: BridgeChain | "sui";
  /** Chain tiles and search: the other chain's side only. */
  chains: boolean;
  query: string;
  tokens: readonly PickToken[];
  current: string;
  /** The balance shown on the current coin's row ("450 USDC"). */
  held: string;
  /** What the other rows' coins hold, by key, where it is already read. */
  holds?: Readonly<Record<string, string>>;
}>;

export function pickStep({ title, chain, chains, query, tokens, current, held, holds }: PickInputs): Omit<BridgePickStep, "announce"> {
  const name = chainName(chain);
  const other = chain === "sui" ? null : chain;
  const matches = other ? matchTokens(tokens, query, other) : [...tokens];
  const rows: BridgePickRow[] = matches.slice(0, PICK_ROWS).map((token) => {
    const on = token.key === current;
    // `holds` is the other rows' reading. The coin you are on shows its own balance or stays blank
    // until that read lands, so the row never names a figure the send does not check.
    const amount = on ? held : (holds?.[token.key] ?? "");
    return {
      key: token.key,
      coin: bridgeCoin(token.symbol, token.logo, chain),
      name: token.name ?? token.symbol,
      usd: "",
      amount,
      label: `${token.symbol} on ${name}${amount ? `, ${amount} held` : ""}`,
      current: on,
    };
  });
  return {
    step: "pick",
    title,
    chains: other && chains ? chainTiles(other) : null,
    search: other ? { query, placeholder: `Search coin on ${name}` } : null,
    listLabel: `Coins on ${name}`,
    rows,
    none: rows.length ? null : `No coin matches on ${name}. Try the ticker.`,
  };
}

export type WalletChoice = Readonly<{ id: string; name: string; address: string; current: boolean }>;

/** The source wallets: the ones already connected, then Privy's picker for any other. */
export const OTHER_WALLET = "other";

export function walletsStep(chain: BridgeChain, into: boolean, options: readonly WalletChoice[], connecting: boolean): Omit<BridgeWalletsStep, "announce"> {
  const name = CHAINS[chain].label;
  return {
    step: "wallets",
    title: `Connect ${name} wallet`,
    rows: [
      ...options.map((option) => ({ key: option.id, name: option.name, tile: walletTile(option.name), sub: option.current ? "Using" : shortWallet(option.address), busy: false })),
      { key: OTHER_WALLET, name: options.length ? "Other wallet" : "Wallets", tile: walletTile("W"), sub: connecting ? "Opening" : "", busy: connecting },
    ],
    note: into ? "This wallet sends. Coins land in your Blast wallet." : `This wallet receives on ${name}.`,
  };
}

export type RecentInput = Readonly<{
  hash: string;
  chain: BridgeChain | null;
  outbound: boolean;
  sent: string;
  state: TransferState;
  got: string | null;
}>;

export function routeOf(row: Pick<RecentInput, "chain" | "outbound">): Readonly<{ from: string; to: string }> {
  const other = row.chain ? CHAINS[row.chain].label : "Other chain";
  return row.outbound ? { from: "Sui", to: other } : { from: other, to: "Sui" };
}

const RECENT_TEXT: Readonly<Record<TransferState, string>> = { pending: "On the way", done: "Arrived", refunded: "Refunded", failed: "Not sent" };

export function recentRow(row: RecentInput): BridgeRecentRow {
  const { from, to } = routeOf(row);
  const state = row.state === "done" ? "done" : row.state === "pending" ? "move" : "refund";
  const text = row.state === "done" && row.got ? `+${row.got}` : RECENT_TEXT[row.state];
  return {
    key: row.hash,
    tile: chainTile(row.chain ?? "sui"),
    route: `${from} → ${to}`,
    state,
    text,
    label: `${from} to ${to}, ${row.sent}, ${row.state === "done" && row.got ? `arrived ${row.got}` : RECENT_TEXT[row.state].toLowerCase()}`,
  };
}

export type StatusInputs = RecentInput & Readonly<{
  seenOnSource: boolean;
  /** When the bridge started, ms. */
  startedAt: number;
  /** When it arrived, ms; null while on the way. */
  arrivedAt: number | null;
  etaSeconds: number | null;
  /** The quote's fee line, when this tab sent it. */
  fee: string | null;
  /** What the quote said would arrive, while Mayan has no amount yet. */
  estimate: string | null;
  href: string;
  now: number;
  /** Where a refund lands ("as USDC to Blast", `refundPlace`). */
  refundedTo: string;
}>;

function bridging(input: StatusInputs): Readonly<{ left: number | null; progress: number }> {
  const elapsed = Math.max(0, (input.now - input.startedAt) / 1000);
  if (input.etaSeconds === null || input.etaSeconds <= 0) return { left: null, progress: input.seenOnSource ? 0.5 : 0.2 };
  return { left: Math.max(0, input.etaSeconds - elapsed), progress: Math.min(0.95, Math.max(0.06, elapsed / input.etaSeconds)) };
}

function doneStatus(input: StatusInputs, from: string, to: string, got: string | null): Omit<BridgeStatusStep, "announce"> {
  const took = input.arrivedAt === null ? "" : mmss((input.arrivedAt - input.startedAt) / 1000);
  return {
    step: "status", state: "done", title: "Arrived",
    sub: `${got ? `+${got} in` : "In"} your ${to === "Sui" ? "Blast wallet" : `${to} wallet`}`,
    progress: 1,
    steps: [
      { key: "sent", label: `Sent on ${from}`, value: input.sent, state: "done" },
      { key: "bridging", label: "Bridging", value: "", state: "done" },
      { key: "arrived", label: `Arrived on ${to}`, value: got ? `+${got}` : "", state: "done" },
    ],
    href: input.href,
    receipt: { sent: `${input.sent} on ${from}`, got: got ? `${got} on ${to}` : "Amount pending", fee: input.fee ?? "", took },
    button: "Done",
  };
}

function stoppedStatus(input: StatusInputs, from: string): Omit<BridgeStatusStep, "announce"> {
  const refunded = input.state === "refunded";
  return {
    step: "status", state: "refund", title: RECENT_TEXT[input.state],
    sub: refunded ? `Back ${input.refundedTo}` : "Nothing left your wallet",
    progress: 1,
    steps: [
      { key: "sent", label: `Sent on ${from}`, value: input.sent, state: refunded ? "done" : "off" },
      { key: "bridging", label: "Bridging", value: "", state: "off" },
      { key: "arrived", label: RECENT_TEXT[input.state], value: "", state: "done" },
    ],
    href: input.href,
    receipt: null,
    button: "Bridge more",
  };
}

function movingStatus(input: StatusInputs, from: string, to: string, got: string | null): Omit<BridgeStatusStep, "announce"> {
  const { left, progress } = bridging(input);
  const leftText = left === null ? "" : mmss(left);
  const parts = [got ? `≈ ${got}` : "", leftText ? `${leftText} left` : ""].filter(Boolean);
  return {
    step: "status", state: "move", title: "On the way",
    sub: parts.length ? parts.join(" · ") : `To ${to}`,
    progress,
    steps: [
      { key: "sent", label: `Sent on ${from}`, value: input.sent, state: input.seenOnSource ? "done" : "now" },
      { key: "bridging", label: "Bridging", value: leftText, state: input.seenOnSource ? "now" : "next" },
      { key: "arrived", label: `Arrived on ${to}`, value: "", state: "next" },
    ],
    href: input.href,
    receipt: null,
    button: "Bridge more",
  };
}

/** One bridge as the board's status card: on the way with its three steps, arrived with a receipt, or refunded. */
export function statusStep(input: StatusInputs): Omit<BridgeStatusStep, "announce"> {
  const { from, to } = routeOf(input);
  if (input.state === "done") return doneStatus(input, from, to, input.got);
  if (input.state !== "pending") return stoppedStatus(input, from);
  return movingStatus(input, from, to, input.got ?? input.estimate);
}

export type FormInputs = Readonly<{
  into: boolean;
  /** The other chain. */
  chain: BridgeChain;
  pay: Readonly<{ symbol: string; logo: string | null; chain: BridgeChain | "sui" }>;
  get: Readonly<{ symbol: string; logo: string | null; chain: BridgeChain | "sui" }>;
  amount: string;
  /** "450" in the pay coin, or null with no balance read. */
  balance: string | null;
  max: boolean;
  invalid: boolean;
  payUsd: number | null;
  /** The quoted amount, or null with no quote. */
  out: string | null;
  outUsd: number | null;
  quoting: boolean;
  wallet: Readonly<{ name: string; address: string }> | null;
  /** The Blast wallet's address, beside its name; null until it is read. */
  blast?: string | null;
  route: Readonly<{ type: string | null; eta: number | null }> | null;
  line: Readonly<{ text: string; err: boolean }>;
  action: Readonly<{ label: string; off: boolean; busy: boolean }>;
  locked: boolean;
  flipOff: boolean;
  details: Readonly<{ rate: string; minimum: string; /** True where a redemption fee can still move the figure, so it is not a floor. */ mayChange: boolean; fee: string; slippage: string; refund: string | null }> | null;
  detailsOpen: boolean;
  /** Whether this direction states a fee of its own (inbound does; outbound folds it into the minimum). */
  fees: boolean;
  recent: readonly BridgeRecentRow[];
}>;

const usdText = (value: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);

/** The From and To form the board draws, from the V1 card's own state. USD shows only where Mayan's quote states it. */
export function formStep(input: FormInputs): Omit<BridgeFormStep, "announce"> {
  const pay = bridgeCoin(input.pay.symbol, input.pay.logo, input.pay.chain);
  const get = bridgeCoin(input.get.symbol, input.get.logo, input.get.chain);
  const other = CHAINS[input.chain].label;
  const line = walletLine(input.wallet);
  const blast = input.blast ? walletLine({ name: "Blast wallet", address: input.blast }) : "Blast wallet";
  // The addresses travel beside their lines, so each line copies the exact wallet it names.
  const blastAt = input.blast ?? null;
  const lineAt = input.wallet?.address ?? null;
  return {
    step: "form",
    pay: {
      coin: pay,
      label: `${input.into ? "From" : "Send"} ${pay.symbol} on ${pay.chain}. Change`,
      balance: input.balance ?? "",
      max: input.max,
      amount: input.amount,
      invalid: input.invalid,
      usd: input.payUsd === null ? "" : `≈ ${usdText(input.payUsd)}`,
      wallet: input.into ? line : blast,
      walletAddress: input.into ? lineAt : blastAt,
      locked: input.locked,
    },
    get: {
      coin: get,
      label: `Get ${get.symbol} on ${get.chain}. Change`,
      amount: input.quoting ? "…" : input.out ?? "0",
      zero: input.out === null,
      usd: input.outUsd === null ? "" : `≈ ${usdText(input.outUsd)}`,
      wallet: input.into ? blast : line,
      walletAddress: input.into ? blastAt : lineAt,
    },
    flip: { label: input.into ? `Switch to Sui to ${other}` : `Switch to ${other} to Sui`, off: input.flipOff },
    route: input.route ? { name: routeName(input.route.type), eta: etaShort(input.route.eta) } : null,
    /*
     * No wallet and an empty form: nothing is in the places held for a route and a rate, and the only
     * thing that can fill them is the trader's own first keystroke, which fills both at once. With a
     * wallet the places are held through every state, so flipping direction still moves nothing (see
     * `QuoteFacts`). The one move left: a returning trader whose outside wallet is remembered sees
     * the button drop once as the live panel replaces the loading one, before anything is pressable.
     */
    bare: input.wallet === null && input.amount.trim() === "" && input.route === null && input.details === null && !input.quoting && input.line.text === "",
    quoting: input.quoting,
    fees: input.fees,
    line: input.line,
    action: input.action,
    cancel: false,
    details: input.details ? { ...input.details, open: input.detailsOpen } : null,
    recent: input.recent,
  };
}
