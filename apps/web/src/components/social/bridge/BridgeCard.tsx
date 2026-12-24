"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from "react";

import { startPrivy, usePrivySession, usePrivySourceWallets, type PrivySourceWallets } from "#web/components/auth/privy-session.ts";
import { usePreparePrivyWalletPicker } from "#web/components/auth/privy-wallet-picker.ts";
import { useToast } from "#web/components/blast-ui/Toasts.tsx";
import { useSheetOpen } from "#web/components/blast-ui/Sheet.tsx";

import { useBalancesContext } from "../coins/balances.tsx";


import { CHAINS, displayAmount } from "./bridge-model.ts";
import { BRIDGE_CHAINS, type BridgeChain } from "./bridge-config.ts";
import { useBridgeReverse } from "./bridge-context.tsx";
import { alignEvmChain, evmChainId, explorerLink, readEvmChain, wrongEvmChain, type BridgeRow, type Eip1193, type EvmWallet, type SolanaWallet } from "./bridge-sdk.ts";
import { BridgeForm, type BridgeWallets } from "./BridgeForm.tsx";
import { BridgeOutForm } from "./BridgeOutForm.tsx";
import { BridgeLoading } from "./BridgeLoading.tsx";
import { mayanSdk } from "./mayan-sdk.ts";
import { accountKey, chooseSource, pickWallet, readWalletChoice, removeWallet, saveWalletChoice, subscribeWalletChoice, type SourceAccount, type SourceKind } from "./source-wallets.ts";
import type { WalletOption } from "./SourceWalletMenu.tsx";

export type BridgeCardProps = Readonly<{
  blastAddress: string | null;
  signedIn: boolean;
  onSignIn: () => void;
  reverseEnabled?: boolean;
}>;

/** Privy's chain can lag the connector. Observe the provider that will actually sign. `sourceId`: the wallet app and its address. */
function useEvmNetwork(wallet: EvmWallet | null, sourceId: string | null, connectorChain: string | undefined) {
  const [observed, setObserved] = useState<Readonly<{ sourceId: string | null; id: number | null }> | null>(null);
  /** Counts reads and reported changes: only the newest is believed. */
  const revision = useRef(0);
  const binding = useRef<Readonly<{ provider: Eip1193; unsubscribe: () => void }> | null>(null);
  const observe = useCallback((id: number | null) => {
    revision.current += 1;
    setObserved({ sourceId, id });
  }, [sourceId]);
  const listen = useCallback((provider: Eip1193) => {
    if (binding.current?.provider === provider) return;
    binding.current?.unsubscribe();
    const changed = (id: unknown) => observe(evmChainId(id));
    binding.current = { provider, unsubscribe: () => provider.removeListener?.("chainChanged", changed) };
    if (provider.removeListener) provider.on?.("chainChanged", changed);
  }, [observe]);

  /** Asks the provider being listened to, or `other` while there is none. */
  const read = useCallback(async (other: Eip1193) => {
    revision.current += 1;
    const asked = revision.current;
    const id = await readEvmChain(binding.current?.provider ?? other);
    if (revision.current === asked) observe(id);
  }, [observe]);

  useEffect(() => {
    if (!wallet) return;
    let cancelled = false;
    void wallet.provider().then((provider) => {
      // A switch that ended meanwhile already listens to the provider it confirmed.
      if (cancelled || binding.current) return;
      listen(provider);
      return read(provider);
    }).catch(() => undefined); // What was known stays: a send asks the wallet again.
    return () => {
      cancelled = true;
      revision.current += 1;
      binding.current?.unsubscribe();
      binding.current = null;
    };
  }, [connectorChain, listen, read, wallet]);

  return { chainId: observed?.sourceId === sourceId ? observed.id : null, listen, observe, read };
}

type NetworkSwitch = Readonly<{ sourceId: string | null; chain: BridgeChain; signal: AbortSignal }>;

function useBridgeNetwork(wallet: EvmWallet | null, sourceId: string | null, connectorChain: string | undefined, chain: BridgeChain) {
  const { chainId, listen, observe, read } = useEvmNetwork(wallet, sourceId, connectorChain);
  const latest = useRef(wallet);
  useLayoutEffect(() => { latest.current = wallet; }, [wallet]);
  const sheetOpen = useSheetOpen();
  const [switching, setSwitching] = useState<NetworkSwitch | null>(null);
  const [failed, setFailed] = useState<NetworkSwitch | null>(null);
  const attempt = useRef<NetworkSwitch | null>(null);
  const life = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (!sheetOpen) return;
    const controller = new AbortController();
    life.current = controller;
    return () => {
      controller.abort();
      attempt.current = null;
    };
  // Privy can announce the same wallet again as a new object: that keeps the press.
  }, [sheetOpen, sourceId]);

  async function switchNetwork(next: BridgeChain) {
    const target = CHAINS[next].chainId;
    const signal = life.current?.signal;
    if (target === null || !wallet || !signal || signal.aborted || attempt.current) return;
    const change = { sourceId, chain: next, signal };
    const current = () => !signal.aborted && attempt.current === change;
    attempt.current = change;
    setSwitching(change);
    setFailed(null);
    try {
      const provider = await alignEvmChain(wallet, next, current);
      if (provider && current()) {
        // A wallet announced again meanwhile is listened to on its own provider.
        if (latest.current === wallet) listen(provider);
        observe(target);
        // The wallet may have moved on while it confirmed. Nothing waits for this answer.
        void read(provider).catch(() => undefined);
      }
    } catch {
      if (current()) setFailed(change);
    }
    // The catch takes every failure, so this runs after both paths (React Compiler cannot lower `finally`).
    if (current()) {
      attempt.current = null;
      setSwitching(null);
    }
  }

  return {
    chainId,
    switchNetwork,
    switching: sheetOpen && switching !== null && !switching.signal.aborted && switching.sourceId === sourceId && switching.chain === chain,
    error: failed !== null && !failed.signal.aborted && failed.sourceId === sourceId && failed.chain === chain && chainId !== CHAINS[chain].chainId
      ? wrongEvmChain(chain).message
      : null,
  };
}

/** A connected wallet as Privy reports it, with what Bridge shows of it. */
type ConnectedSource<W> = SourceAccount & Readonly<{ icon: string | null; wallet: W }>;

function walletOption(source: ConnectedSource<unknown>): WalletOption {
  return { id: accountKey(source), address: source.address, name: source.app, icon: source.icon };
}

/** The wallet of one kind that pays, the others that could, and how the person changes it. */
function useSourceChoice<W extends Readonly<{ disconnect(): void | Promise<void> }>>(kind: SourceKind, connected: readonly ConnectedSource<W>[]) {
  const [choice, setChoice] = useState(() => readWalletChoice(kind));
  const latest = useRef(choice);
  const applyChoice = useCallback((next: typeof choice) => {
    latest.current = next;
    setChoice(next);
  }, []);
  const saveChoice = (next: typeof choice) => {
    saveWalletChoice(kind, next);
    applyChoice(next);
  };
  // A wallet picked or disconnected in another tab holds here too.
  useEffect(() => subscribeWalletChoice(kind, applyChoice), [kind, applyChoice]);
  const { options, current } = chooseSource(connected, choice);
  return {
    wallet: current?.wallet ?? null,
    shown: { current: current && walletOption(current), options: options.map(walletOption) },
    pick: (account: SourceAccount) => saveChoice(pickWallet(latest.current, account)),
    choose: (id: string) => {
      const next = options.find((source) => accountKey(source) === id);
      if (next) saveChoice(pickWallet(latest.current, next));
    },
    disconnect: () => {
      if (!current) return;
      saveChoice(removeWallet(latest.current, current.app));
      // Privy ends the session where the wallet allows it. Bridge has already stopped using it.
      Promise.resolve()
        .then(() => current.wallet.disconnect())
        .catch((error: unknown) => console.error("Wallet disconnect failed", error));
    },
  };
}

/**
 * The lazy chunk behind the Bridge to Sui screen: Privy's connected EVM and
 * Solana wallets, the Mayan SDK, and what happens when a bridge arrives.
 * Connecting a source wallet never links it to the Blast account.
 *
 * Privy's provider is never above the page (`PrivySessionProvider`), so the
 * card never calls Privy's hooks: it starts the SDK and reads the wallets the
 * runtime publishes, showing the skeleton until they arrive.
 */
export default function BridgeCard(props: BridgeCardProps) {
  const { source, failed } = useBridgeStartup();
  const reverse = useBridgeReverse(props.reverseEnabled);
  // `BridgeScreen`'s boundary says the card could not load and offers a retry, which starts Privy again.
  if (!source) return failed ? <BridgeStartupFailure /> : <BridgeLoading reverse={reverse} />;
  return <BridgeReady {...props} source={source} />;
}

/** Starts Privy for Bridge and reads the source wallets it publishes; `source` is null until they arrive. */
export function useBridgeStartup(): Readonly<{ source: PrivySourceWallets | null; failed: boolean }> {
  // WalletConnect QR and Coinbase only list once the picker is prepared; this also starts Privy.
  usePreparePrivyWalletPicker(true);
  const { load } = usePrivySession();
  const source = usePrivySourceWallets();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    startPrivy(load).catch(() => setFailed(true));
  }, [load]);
  return { source: source ?? null, failed };
}

function BridgeStartupFailure(): never {
  throw new Error("Privy did not start for Bridge to Sui.");
}

function BridgeReady(props: BridgeCardProps & Readonly<{ source: PrivySourceWallets }>) {
  const { form, outgoing, reverse, onFlip } = useBridgeCard(props);
  return outgoing && reverse
    ? <BridgeOutForm {...form} chainChoice={form.chainChoice} onFlip={onFlip} />
    : <BridgeForm {...form} onFlip={reverse ? onFlip : undefined} />;
}

/**
 * The card's wiring once Privy is up: the Mayan SDK, the source wallets of each
 * kind, the EVM network, the direction and what an arrival does. `BridgeReady`
 * draws it; the V2 Home wallet draws the same props with the board's markup.
 */
export function useBridgeCard({ blastAddress, signedIn, onSignIn, reverseEnabled, source }: BridgeCardProps & Readonly<{ source: PrivySourceWallets }>) {
  const { evm: evmWallets, solana: solanaWallets, connectWallet, signSolanaMessage: signMessage, signSolanaTransaction: signTransaction } = source;
  const toast = useToast();
  const balances = useBalancesContext();
  const sdk = useMemo(() => mayanSdk(), []);
  const [outgoing, setOutgoing] = useState(false);
  const [chain, chooseChain] = useState<BridgeChain>(BRIDGE_CHAINS[0]);
  const reverse = useBridgeReverse(reverseEnabled);
  const restoreFlipFocus = useRef(false);
  const flipRef = useCallback((button: HTMLButtonElement | null) => {
    if (!button || !restoreFlipFocus.current) return;
    restoreFlipFocus.current = false;
    button.focus({ preventScroll: true });
  }, []);
  const onFlip = useCallback((event: MouseEvent<HTMLButtonElement>) => {
    restoreFlipFocus.current = event.currentTarget === document.activeElement;
    setOutgoing((value) => !value);
  }, []);

  // The person's own wallets, never a Privy embedded one: that is not where their coins are. The newest EVM one leads until another is picked.
  const evmChoice = useSourceChoice("evm", evmWallets
    .filter((wallet) => wallet.walletClientType !== "privy")
    .sort((a, b) => b.connectedAt - a.connectedAt)
    .map((wallet) => ({ app: wallet.meta.name, address: wallet.address, icon: typeof wallet.meta.icon === "string" ? wallet.meta.icon : null, wallet })));
  const solanaChoice = useSourceChoice("solana", solanaWallets
    .filter(({ standardWallet }) => standardWallet.name !== "Privy" && !("isPrivyWallet" in standardWallet && standardWallet.isPrivyWallet))
    .map((wallet) => ({ app: wallet.standardWallet.name, address: wallet.address, icon: wallet.standardWallet.icon, wallet })));
  const evmSource = evmChoice.wallet;
  const solanaSource = solanaChoice.wallet;

  const evmConnector = useMemo<EvmWallet | null>(() => evmSource && {
    kind: "evm",
    address: evmSource.address,
    chainId: null,
    switchChain: (chainId) => evmSource.switchChain(chainId),
    provider: () => evmSource.getEthereumProvider(),
  }, [evmSource]);
  const network = useBridgeNetwork(evmConnector, evmChoice.shown.current?.id ?? null, evmSource?.chainId, chain);
  const evm = evmConnector && { ...evmConnector, chainId: network.chainId };

  const solana = useMemo<SolanaWallet | null>(() => solanaSource && {
    kind: "solana",
    address: solanaSource.address,
    signMessage: "solana:signMessage" in solanaSource.standardWallet.features &&
      solanaSource.standardWallet.accounts.some((account) =>
        account.address === solanaSource.address && account.features.includes("solana:signMessage"))
      ? async (message) => (await signMessage({ message, wallet: solanaSource })).signature
      : undefined,
    signTransaction: async (transaction) => (await signTransaction({ transaction, wallet: solanaSource, chain: "solana:mainnet" })).signedTransaction,
  }, [signMessage, signTransaction, solanaSource]);

  const choices = { evm: evmChoice, solana: solanaChoice };
  const wallets: BridgeWallets = {
    evm,
    solana,
    sources: { evm: evmChoice.shown, solana: solanaChoice.shown },
    // The wallet picked in Privy's picker is the one that pays, even when it was already connected.
    connect: (kind) => connectWallet(
      {
        description: outgoing
          ? `Choose a wallet to receive on ${CHAINS[chain].label}.`
          : `Choose a wallet to send from ${CHAINS[chain].label}.`,
        ...(kind === "evm" ? {
          walletChainType: "ethereum-only",
          walletList: ["detected_ethereum_wallets", "metamask", "coinbase_wallet", "rainbow", "wallet_connect_qr"],
        } : {
          walletChainType: "solana-only",
          walletList: ["detected_solana_wallets", "phantom", "solflare", "backpack", "jupiter", "wallet_connect_qr_solana"],
        }),
      },
      (wallet) => choices[kind].pick({ app: wallet.meta.name, address: wallet.address }),
    ),
    choose: (kind, id) => choices[kind].choose(id),
    disconnect: (kind) => choices[kind].disconnect(),
  };

  const onArrived = useCallback((row: BridgeRow, toAmount: string | null) => {
    if (!row.outbound) balances.changed();
    toast(`Arrived · ${toAmount ? displayAmount(toAmount, row.toSymbol) : row.toSymbol}`, {
      sub: row.outbound && row.chain ? `In your ${CHAINS[row.chain].label} wallet` : "In your Blast wallet",
      id: `bridge:${row.hash}`,
      transaction: { digest: row.hash, status: "confirmed" },
      href: explorerLink(row.hash),
    });
  }, [balances, toast]);

  const chainChoice = {
    chain,
    choose: (next: BridgeChain) => {
      chooseChain(next);
      void network.switchNetwork(next);
    },
    switchNetwork: () => { void network.switchNetwork(chain); },
    switching: network.switching,
    networkError: network.error,
  };
  const form = { blastAddress, chainChoice, flipRef, onArrived, onSignIn, sdk, signedIn, wallets };
  return { form, outgoing, reverse, onFlip };
}

export type BridgeCardView = ReturnType<typeof useBridgeCard>;
