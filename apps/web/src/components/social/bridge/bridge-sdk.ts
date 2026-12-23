import type { Quote } from "@mayanfinance/swap-sdk";

import { MAYAN_BRIDGE_NETWORK_IDS, MAYAN_BRIDGE_NETWORKS } from "@blast/core/modules/social/contracts/mayan-bridge-chains.ts";

import { PublicError } from "#web/lib/errors.ts";

import type { PressSignal } from "../sponsored-transaction.ts";
import type { BridgeChain } from "./bridge-config.ts";
import type { BridgeRequest } from "./bridge-guard.ts";
import { CHAINS, transferState, type DestinationToken, type SourceToken, type TransferState } from "./bridge-model.ts";
import type { SolanaSubmissionState } from "./solana-expiry.ts";

/** An EIP-1193 provider, as Privy's `getEthereumProvider()` returns it. */
type ChainListener = (chainId: unknown) => void;

export type Eip1193 = Readonly<{
  request(args: { method: string; params?: unknown[] | object }): Promise<unknown>;
  on?(event: "chainChanged", listener: ChainListener): unknown;
  removeListener?(event: "chainChanged", listener: ChainListener): unknown;
}>;

export function evmChainId(value: unknown): number | null {
  if (typeof value !== "string" || !/^0x[0-9a-f]+$/i.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function readEvmChain(provider: Eip1193): Promise<number | null> {
  return evmChainId(await provider.request({ method: "eth_chainId" }));
}

export function wrongEvmChain(chain: BridgeChain): PublicError {
  return new PublicError(`Switch your wallet to ${CHAINS[chain].label}, then try Bridge again.`, { code: "bridge_wallet_wrong_chain" });
}

/** Read the selected connector, then confirm its actual network after any switch. */
export async function alignEvmChain(
  wallet: EvmWallet, chain: BridgeChain, current: () => boolean, onSwitch?: () => void,
): Promise<Eip1193 | null> {
  const expected = CHAINS[chain].chainId;
  if (expected === null || !current()) return null;
  let provider = await wallet.provider();
  if (!current()) return null;
  const active = await readEvmChain(provider);
  if (!current()) return null;
  if (active !== expected) {
    onSwitch?.();
    await wallet.switchChain(expected).catch(() => { throw wrongEvmChain(chain); });
    if (!current()) return null;
    provider = await wallet.provider();
    if (!current()) return null;
    if (await readEvmChain(provider) !== expected) throw wrongEvmChain(chain);
  }
  return current() ? provider : null;
}

/**
 * The wallet's provider, refusing every new request once `signal` aborts:
 * `eth_requestAccounts` (a locked wallet) prompts as well as `eth_sendTransaction`.
 * A request already sent runs on, so a submitted transaction still returns its hash.
 */
export function abortableProvider(provider: Eip1193, signal: PressSignal): Eip1193 {
  return {
    request: (args) => {
      signal.throwIfAborted();
      return provider.request(args);
    },
  };
}

/** The signal of one press: `gone` is asked at every check, and `onEnded` hears when a check stops the press. */
export function pressSignal(gone: () => boolean, onEnded: () => void = () => undefined): PressSignal {
  return {
    get aborted() { return gone(); },
    throwIfAborted() {
      if (!gone()) return;
      onEnded();
      throw new DOMException("The press ended before its wallet was asked", "AbortError");
    },
  };
}

/** Wrap only a provider request that can open a wallet prompt. */
export type WalletStep = <Result>(work: () => Promise<Result>) => Promise<Result>;

export type EvmWallet = Readonly<{
  kind: "evm";
  address: string;
  chainId: number | null;
  switchChain(chainId: number): Promise<void>;
  provider(): Promise<Eip1193>;
}>;

export type SolanaWallet = Readonly<{
  kind: "solana";
  address: string;
  /** Signs the recipient verification message for an outgoing bridge. */
  signMessage?(message: Uint8Array): Promise<Uint8Array>;
  /** Signs a serialized transaction and returns it signed; never sends it. */
  signTransaction(transaction: Uint8Array): Promise<Uint8Array>;
}>;

export type SourceWallet = EvmWallet | SolanaWallet;

export type QuoteInput = Readonly<{
  chain: BridgeChain;
  token: SourceToken;
  to: DestinationToken;
  amountIn64: string;
  /** Both set for a wallet-bound quote, both absent for a preview. */
  swapper?: string;
  destination?: string;
}>;

/** One bridge into the Blast address, from Mayan's explorer or just signed here. */
export type BridgeRow = Readonly<{
  hash: string;
  chain: BridgeChain | null;
  fromAmount: string;
  fromSymbol: string;
  toAmount: string | null;
  toSymbol: string;
  state: TransferState;
  /** MCTP and Fast MCTP pay any refund to the Blast wallet on Sui. */
  refundOnSui?: boolean;
  outbound?: boolean;
  durationSeconds?: number;
  /** ISO time the bridge started. */
  at: string;
}>;

/**
 * Where a refunded bridge's money went. Mayan's docs: an MCTP or Fast MCTP refund pays USDC to the
 * recipient, not the coin sent; a Blink order refunds the sent coin to the sending wallet.
 */
export function refundPlace(row: Pick<BridgeRow, "chain" | "outbound" | "refundOnSui">): string {
  const chain = row.chain ? CHAINS[row.chain].label : "another chain";
  // Outbound bridges are Fast MCTP only (the bridge-out quote contract), never Blink.
  if (row.outbound) return `as USDC on ${chain}`;
  return row.refundOnSui ? "as USDC to Blast" : "to your wallet";
}

/**
 * Everything the card asks of Mayan, the source chain RPCs and the wallets.
 * `mayan-sdk.ts` implements it with the Mayan SDK; tests pass a fake.
 */
export type BridgeSdk = Readonly<{
  tokens(chain: BridgeChain): Promise<readonly SourceToken[]>;
  quote(input: QuoteInput): Promise<Quote>;
  balance(chain: BridgeChain, token: SourceToken, owner: string): Promise<bigint>;
  /** EVM tokens only: whether the router may spend the quote's amount already. */
  allowanceEnough(quote: Quote, wallet: EvmWallet, chain: BridgeChain): Promise<boolean>;
  /** `signal` aborts before any wallet request that has not started yet. */
  approve(quote: Quote, request: BridgeRequest, wallet: EvmWallet, signal: PressSignal, walletStep?: WalletStep): Promise<void>;
  /**
   * Signs and sends the guarded quote; resolves with the source transaction hash.
   * `onSigned` gets the hash as soon as it exists (Solana: once signed, before sending).
   * `signal` aborts before the wallet is asked, if it has not been asked yet.
   */
  send(quote: Quote, request: BridgeRequest, wallet: SourceWallet, onSigned: (hash: string) => void, signal: PressSignal, walletStep?: WalletStep): Promise<string>;
  checkSolanaSubmission(address: string, signal: AbortSignal): Promise<Readonly<{ signature: string; state: SolanaSubmissionState }> | null>;
  history(blastAddress: string): Promise<BridgeRow[]>;
  /** Mayan's state for a source transaction, and what arrived once it has. */
  status(hash: string): Promise<TransferStatus>;
}>;

export type TransferStatus = Readonly<{ state: TransferState; toAmount: string | null; seenOnSource?: boolean; durationSeconds?: number }>;

export const MAYAN_EXPLORER = "https://explorer-api.mayan.finance";

/** Mayan's explorer names chains by Wormhole id. */
const WORMHOLE_CHAINS = new Map(MAYAN_BRIDGE_NETWORK_IDS.map((chain) => [String(MAYAN_BRIDGE_NETWORKS[chain].wormhole), chain]));
const SUI_WORMHOLE_ID = "21";
/** The explorer's names for MCTP and Fast MCTP, with or without a swap. */
const MCTP_SERVICE = /^MCTP_(FAST_)?(BRIDGE|SWAP)$/;

type ExplorerSwap = Readonly<{
  service?: unknown;
  sourceTxHash?: unknown;
  sourceChain?: unknown;
  destChain?: unknown;
  destAddress?: unknown;
  fromAmount?: unknown;
  fromTokenSymbol?: unknown;
  toAmount?: unknown;
  toTokenSymbol?: unknown;
  clientStatus?: unknown;
  initiatedAt?: unknown;
  completedAt?: unknown;
}>;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);

function explorerTime(value: unknown): number {
  if (typeof value !== "string") return NaN;
  const time = Date.parse(value);
  // Mayan returns UTC in ISO format. Date.parse alone also accepts partial dates and normalizes overflows.
  return Number.isFinite(time) && new Date(time).toISOString() === value.replace(/(T\d{2}:\d{2}:\d{2})Z$/, "$1.000Z") ? time : NaN;
}

/** Use both explorer timestamps. A browser can first observe completion hours after settlement. */
export function explorerDuration(swap: ExplorerSwap): number | undefined {
  if (swap.clientStatus !== "COMPLETED") return;
  const start = explorerTime(swap.initiatedAt);
  const end = explorerTime(swap.completedAt);
  if (end > start) return (end - start) / 1000;
}

/**
 * The explorer's `trader` filter includes the recipient of an inbound swap.
 * Keep the rows that paid the Blast address on Sui, newest first.
 */
export function explorerRows(json: unknown, blastAddress: string, limit = 5): BridgeRow[] {
  const data = (json as { data?: unknown } | null)?.data;
  // A reply with no list says nothing about past bridges, so it must not read as "none".
  if (!Array.isArray(data)) throw new Error("Unreadable Mayan explorer reply");
  const rows: BridgeRow[] = [];
  for (const swap of data as ExplorerSwap[]) {
    const hash = text(swap.sourceTxHash);
    const at = text(swap.initiatedAt);
    if (!hash || !at || String(swap.destChain) !== SUI_WORMHOLE_ID || text(swap.destAddress)?.toLowerCase() !== blastAddress.toLowerCase()) continue;
    rows.push({
      hash,
      chain: WORMHOLE_CHAINS.get(String(swap.sourceChain)) ?? null,
      fromAmount: text(swap.fromAmount) ?? "",
      fromSymbol: text(swap.fromTokenSymbol) ?? "",
      toAmount: text(swap.toAmount),
      toSymbol: text(swap.toTokenSymbol) ?? "",
      state: transferState(text(swap.clientStatus)),
      durationSeconds: explorerDuration(swap),
      ...(MCTP_SERVICE.test(String(swap.service)) ? { refundOnSui: true } : {}),
      at,
    });
  }
  return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}

/** A just-signed bridge stays first until the explorer lists it, then the explorer's row wins. */
export function mergeRows(sent: readonly BridgeRow[], listed: readonly BridgeRow[], limit = 5): BridgeRow[] {
  const known = new Set(listed.map((row) => row.hash));
  return [...sent.filter((row) => !known.has(row.hash)), ...listed].slice(0, limit);
}

/** How long a pending bridge's status is followed. */
export const STATUS_GIVE_UP_MS = 30 * 60_000;

/** Sent within the time its status is followed, and not known to have ended. */
export function onItsWay(row: BridgeRow, now: number): boolean {
  return row.state === "pending" && now - Date.parse(row.at) < STATUS_GIVE_UP_MS;
}

export function explorerLink(hash: string): string {
  return `https://explorer.mayan.finance/tx/${encodeURIComponent(hash)}`;
}
