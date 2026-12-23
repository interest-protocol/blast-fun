import { BRIDGE_LOGO, chainTile, coinTile } from "#web/components/blast-ui/blocks/home/bridge/bridge-brands.ts";
import type {
  BridgeCoin,
  BridgeFormStep,
  BridgePickRow,
  BridgePickStep,
  BridgeRecentRow,
  BridgeStatusStep,
} from "#web/components/blast-ui/blocks/home/bridge/BridgeView.tsx";

import { BRIDGE_CHAINS, type BridgeChain } from "../../bridge/bridge-config.ts";
import type { BridgeRow } from "../../bridge/bridge-sdk.ts";
import { CHAINS, sourceAddressKey, type SourceToken, type TransferState } from "../../bridge/bridge-model.ts";

/** Ours: a chain's token list can run to thousands; the picker draws the first 50 matches (search finds the rest). */
export const PICK_ROWS = 50;

/** The coin the panel opens on, before and after it is live: USDC, as the board draws it, else the chain's own coin. */
export function openingToken(tokens: readonly SourceToken[]): SourceToken {
  return tokens.find((token) => token.symbol === "USDC") ?? tokens[0]!;
}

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

/** Name the provider even while the route is being priced. */
export function routeName(type: string | null | undefined): string {
  if (type === "BLINK") return "Mayan · Blink";
  if (type === "FAST_MCTP") return "Mayan · Fast MCTP";
  if (type === "MCTP") return "Mayan · MCTP";
  return "Mayan";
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

/** The five most recent and any other to `keep`, newest first, whatever direction the next transfer takes. */
export function bridgeTimeline(current: readonly BridgeRow[], other: readonly BridgeRow[], local: readonly BridgeRow[], keep: (row: BridgeRow) => boolean = () => false): BridgeRow[] {
  const known = new Map<string, BridgeRow>();
  for (const row of [...current, ...other, ...local]) {
    if (!known.has(row.hash)) known.set(row.hash, row);
  }
  return [...known.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).filter((row, index) => index < 5 || keep(row));
}

/** What a bridge's row and receipt say: how it went, or that Mayan has not said (`reading`) or could not be asked (`unread`). */
export type RowState = TransferState | "reading" | "unread";

export type RecentInput = Readonly<{
  hash: string;
  chain: BridgeChain | null;
  outbound: boolean;
  sent: string;
  state: RowState;
  got: string | null;
}>;

export function routeOf(row: Pick<RecentInput, "chain" | "outbound">): Readonly<{ from: string; to: string }> {
  const other = row.chain ? CHAINS[row.chain].label : "Other chain";
  return row.outbound ? { from: "Sui", to: other } : { from: other, to: "Sui" };
}

/** `reading` is the shape of a skeleton, never words a person reads: nobody knows yet how it stands. */
const RECENT_TEXT: Readonly<Record<RowState, string>> = {
  pending: "On the way", done: "Arrived", refunded: "Refunded", failed: "Not sent", reading: "On the way", unread: "Couldn’t check",
};
const RECENT_LOOK: Readonly<Record<RowState, BridgeRecentRow["state"]>> = {
  pending: "move", done: "done", refunded: "refund", failed: "refund", reading: "unknown", unread: "unknown",
};

export function recentRow(row: RecentInput): BridgeRecentRow {
  const { from, to } = routeOf(row);
  const arrived = row.state === "done" && row.got;
  const waiting = row.state === "reading";
  let spoken = waiting ? "not checked yet" : RECENT_TEXT[row.state].toLowerCase();
  if (arrived) spoken = `arrived ${row.got}`;
  return {
    key: row.hash,
    unverifiedSymbols: !row.outbound,
    logo: row.chain ? BRIDGE_LOGO[row.chain] : null,
    route: `${from} → ${to}`,
    state: RECENT_LOOK[row.state],
    text: arrived ? `+${row.got}` : RECENT_TEXT[row.state],
    waiting,
    label: `${from} to ${to}, ${row.sent}, ${spoken}`,
  };
}

export type StatusInputs = RecentInput & Readonly<{
  wallets?: BridgeStatusStep["route"]["wallets"];
  seenOnSource: boolean;
  /** When the bridge started, ms. */
  startedAt: number;
  /** Time between Mayan's initiation and completion timestamps. */
  durationSeconds?: number;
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

function statusRoute(input: StatusInputs): Omit<BridgeStatusStep["route"], "got"> {
  const external = input.chain ? BRIDGE_LOGO[input.chain] : null;
  return {
    ...routeOf(input), sent: input.sent, wallets: input.wallets,
    fromLogo: input.outbound ? BRIDGE_LOGO.sui : external,
    toLogo: input.outbound ? external : BRIDGE_LOGO.sui,
  };
}

/** Show confirmed output only after settlement. Estimates belong to pending transfers. */
export function statusStep(input: StatusInputs): Omit<BridgeStatusStep, "announce"> {
  const route = statusRoute(input);
  const { from, to } = route;
  const shared = { step: "status", title: RECENT_TEXT[input.state], href: input.href, button: "Bridge more" } as const;
  // The fee is known from the start, so it does not land with the arrival and move the button.
  const receipt = { fee: input.fee ?? "", took: "" };
  if (input.state === "reading") return { ...shared, waiting: true, state: "move", progress: 0, sub: "Asking Mayan", route: { ...route, got: "…" }, receipt };
  if (input.state === "unread") return { ...shared, state: "unknown", progress: 0, sub: "See it on Mayan", route: { ...route, got: "—" }, receipt };
  if (input.state === "done") {
    return {
      ...shared, state: "done", button: "Done", progress: 1,
      sub: to === "Sui" ? "In your Blast wallet" : `In your ${to} wallet`,
      route: { ...route, got: input.got ?? "Amount pending" },
      receipt: { ...receipt, took: input.durationSeconds === undefined ? "" : mmss(input.durationSeconds) },
    };
  }
  if (input.state !== "pending") {
    return {
      ...shared, state: "refund", progress: 1,
      sub: input.state === "refunded" ? `Back ${input.refundedTo}` : "Nothing left your wallet",
      route: { ...route, got: "—" },
      // The fee that was estimated does not apply, but its line stays, so the button does too.
      receipt: { ...receipt, fee: receipt.fee && "—" },
    };
  }
  const { left, progress } = bridging(input);
  const stage = input.seenOnSource ? "Bridging" : `Confirming on ${from}`;
  return {
    ...shared, state: "move", progress,
    sub: left && left > 0 ? `${stage} · ~${mmss(left)} left` : stage,
    route: { ...route, got: input.estimate ? `≈ ${input.estimate}` : "Pending" },
    receipt,
  };
}

export type FormInputs = Readonly<{
  into: boolean;
  /** The other chain. */
  chain: BridgeChain;
  pay: Readonly<{ symbol: string; logo: string | null; chain: BridgeChain | "sui" }>;
  get: Readonly<{ symbol: string; logo: string | null; chain: BridgeChain | "sui" }>;
  amount: string;
  /** The trader typed an amount since the panel opened, in either direction. */
  typed: boolean;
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
  line: Readonly<{ text: string; err: boolean; href?: string }>;
  action: BridgeFormStep["action"];
  locked: boolean;
  flipOff: boolean;
  coinsLocked: boolean;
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
    coinsLocked: input.coinsLocked,
    route: input.route ? { name: routeName(input.route.type), eta: etaShort(input.route.eta) } : null,
    /*
     * Nothing typed yet. The account, the wallet and a failed read are not asked: they land while the
     * panel opens, and the button would drop as each one did (see `QuoteFacts`).
     */
    bare: !input.typed && input.amount.trim() === "" && input.route === null && input.details === null && !input.quoting,
    quoting: input.quoting,
    fees: input.fees,
    line: input.line,
    action: input.action,
    cancel: false,
    details: input.details ? { ...input.details, open: input.detailsOpen } : null,
    recent: input.recent,
  };
}
