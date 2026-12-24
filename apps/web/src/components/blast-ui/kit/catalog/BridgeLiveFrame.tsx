"use client";

import { lazy, Suspense, useState } from "react";

import {
  PrivySessionContext,
  PrivySourceWalletsContext,
  privySessionValue,
  type PrivyConnectedAccount,
  type PrivyRuntime,
  type PrivySession,
  type PrivySourceWallets,
} from "#web/components/auth/privy-session.ts";
import { PrivySourceWalletsStore } from "#web/components/presale/providers/privy-start.ts";
import { mayanRpc } from "#web/components/social/bridge/bridge-config.ts";

import { PhoneWalletFlowSheet } from "../../blocks/home/wallet/PhoneWalletFlowSheet.tsx";
import { WalletDialog } from "../../blocks/home/wallet/WalletDialog.tsx";

// The live panel brings Mayan's SDK and ethers, so it loads on its own chunk, as BridgePanel loads it in the app.
const BridgeLive = lazy(() => import("#web/components/social/app-home/bridge/BridgeLive.tsx"));

/** A Blast wallet address for the signed-in frame (no read goes to it: Mayan's quote never carries an address). */
const BLAST = `0x${"ab".repeat(32)}`;
/** The stub source wallet that Connect hands back in place of Privy's modal. */
const SOURCE: PrivyConnectedAccount = { address: `0x${"11".repeat(20)}`, meta: { name: "MetaMask" } };

/** Privy's session before its SDK starts: it never starts here, so nothing reaches Privy's servers. */
const session: PrivySession = privySessionValue(null, false, () => new Promise<PrivyRuntime>(() => undefined), () => () => undefined);
const noop = () => {};

/** Methods that ask the person: the stub records them and refuses, as a person pressing Reject. */
const ASKS = new Set(["eth_sendTransaction", "eth_signTransaction", "eth_signTypedData_v4", "personal_sign", "wallet_switchEthereumChain"]);
type Asked = (request: string) => void;

/**
 * An EIP-1193 provider on Base: the chain id and account from here, every ask recorded and refused (code 4001, the
 * wallet's Reject), and chain reads passed to Mayan's Base RPC, where the app's own reads go.
 */
function stubEvmWallet(asked: Asked) {
  return {
    address: SOURCE.address,
    chainId: "eip155:8453",
    walletClientType: "metamask",
    connectedAt: 1,
    meta: SOURCE.meta,
    disconnect: noop,
    switchChain: async () => undefined,
    getEthereumProvider: async () => ({
      request: async ({ method, params }: Readonly<{ method: string; params?: unknown }>) => {
        if (method === "eth_chainId") return "0x2105";
        if (method === "eth_accounts" || method === "eth_requestAccounts") return [SOURCE.address];
        if (ASKS.has(method)) {
          asked(JSON.stringify({ method, params }));
          throw Object.assign(new Error("Rejected in the catalog's stub wallet."), { code: 4001 });
        }
        const response = await fetch(mayanRpc("base"), {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: params ?? [] }),
        });
        const answer = (await response.json()) as { result?: unknown; error?: { message?: string } };
        if (answer.error) throw new Error(answer.error.message ?? `${method} failed`);
        return answer.result;
      },
    }),
  };
}

function sourceWallets(store: PrivySourceWalletsStore, asked: Asked, connected: boolean): PrivySourceWallets {
  return {
    evm: (connected ? [stubEvmWallet(asked)] : []) as unknown as PrivySourceWallets["evm"],
    solana: [],
    // Privy's picker, answered at once with the stub wallet.
    connectWallet: (_options, onConnected) => {
      store.publish(sourceWallets(store, asked, true));
      onConnected(SOURCE);
    },
    signSolanaMessage: async () => {
      throw new Error("The catalog's stub wallet signs nothing.");
    },
    signSolanaTransaction: async () => {
      throw new Error("The catalog's stub wallet signs nothing.");
    },
  };
}

/**
 * The wallet dialog's (or phone sheet's) Bridge tab with the app's live panel, `BridgeLive`: its own hooks, Mayan's
 * SDK and the quote, with a stub in place of Privy (a session that never starts, and Connect answering at once with
 * a MetaMask on Base that refuses every ask). Catalog only: Mayan's hosts are whatever the page's network gives them.
 * Sign in, when the panel asks for it, is counted on `data-sign-in`; the wallet's asks are listed on `data-asked`.
 */
export function BridgeLiveFrame({ frame, signedIn }: Readonly<{ frame: "desktop" | "phone"; signedIn: boolean }>) {
  const [asked, setAsked] = useState<readonly string[]>([]);
  const [store] = useState(() => {
    const created = new PrivySourceWalletsStore();
    created.publish(sourceWallets(created, (request) => setAsked((list) => [...list, request]), false));
    return created;
  });
  const [signIns, setSignIns] = useState(0);
  const body = (
    <div data-asked={JSON.stringify(asked)} data-sign-in={signIns}>
      <PrivySessionContext value={session}>
        <PrivySourceWalletsContext value={store}>
          <Suspense fallback={null}>
            <BridgeLive blastAddress={signedIn ? BLAST : null} onSignIn={() => setSignIns((count) => count + 1)} signedIn={signedIn} />
          </Suspense>
        </PrivySourceWalletsContext>
      </PrivySessionContext>
    </div>
  );
  return frame === "desktop"
    ? <WalletDialog onOpenChange={noop} onTab={noop} open tab="bridge">{body}</WalletDialog>
    : <PhoneWalletFlowSheet onOpenChange={noop} open tab="bridge">{body}</PhoneWalletFlowSheet>;
}
