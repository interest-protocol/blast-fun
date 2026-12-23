import {
  fetchQuote,
  getAssociatedTokenAddress,
  getEvmSwapApproveTxs,
  getSwapFromEvmTxPayload,
  getTransactionFirstSignature,
  isEvmSwapAllowanceEnough,
  swapFromSolana,
  type Quote,
  type QuoteOptions,
} from "@mayanfinance/swap-sdk";
import { Connection, PublicKey, Transaction, VersionedTransaction } from "@solana/web3.js";
import { BrowserProvider, Contract, JsonRpcProvider, type TransactionRequest } from "ethers";

import { fetchSourceTokens } from "./bridge-catalog.ts";
import { mayanRpc, type BridgeChain } from "./bridge-config.ts";
import { assertSendTarget, checkQuote, guardQuote, MAX_SLIPPAGE_BPS, pickRoute, type BridgeRequest } from "./bridge-guard.ts";
import { CHAINS, transferState, type SourceToken } from "./bridge-model.ts";
import type { PressSignal } from "../sponsored-transaction.ts";
import { abortableProvider, alignEvmChain, explorerDuration, explorerRows, MAYAN_EXPLORER, readEvmChain, wrongEvmChain, type BridgeSdk, type Eip1193, type EvmWallet, type SolanaWallet, type WalletStep } from "./bridge-sdk.ts";
import { readEvmSubmission, recordingProvider } from "./evm-submission.ts";
import { verifySolanaExpiry, type SolanaExpiry } from "./solana-expiry.ts";
import { readSolanaSubmission, rememberSolanaSubmission, settleSolanaSubmission, withSolanaSubmissionLock } from "./solana-submission.ts";

/**
 * Our limit, not Mayan's: the routes whose quote fields `bridge-guard.ts`
 * checks. Mayan's SDK asks every route unless told not to.
 */
const ROUTES: QuoteOptions = { fastMctp: true, mctp: true, blink: true, swift: false, wormhole: false, shuttle: false, monoChain: false, gasless: false, fullList: true };
const ERC20 = ["function balanceOf(address) view returns (uint256)"];
const performWalletStep: WalletStep = (work) => work();
const HISTORY_MS = 10_000;
const TOKEN_2022_PROGRAM = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");

/** The Mayan SDK, ethers and web3.js behind the card's `BridgeSdk`, on Mayan's RPCs. */
export function mayanSdk(): BridgeSdk {
  const evmProviders = new Map<BridgeChain, JsonRpcProvider>();
  const evm = (chain: BridgeChain): JsonRpcProvider => {
    let provider = evmProviders.get(chain);
    if (!provider) {
      provider = new JsonRpcProvider(mayanRpc(chain), CHAINS[chain].chainId ?? undefined, { staticNetwork: true });
      evmProviders.set(chain, provider);
    }
    return provider;
  };
  let solana: Connection | null = null;
  const solanaConnection = () => (solana ??= new Connection(mayanRpc("solana"), "confirmed"));

  const evmPayload = (quote: Quote, { chain, blastAddress }: BridgeRequest, wallet: EvmWallet) =>
    getSwapFromEvmTxPayload(quote, wallet.address, blastAddress, null, wallet.address, CHAINS[chain].chainId!, null, null, { evmProvider: evm(chain) });

  // Returns the hash once the wallet sends. `sendTransaction` would then poll the
  // wallet's own RPC with no time limit, which never ends for some smart-contract wallets.
  const sendEvm = async (wallet: EvmWallet, chain: BridgeChain, transaction: TransactionRequest, signal: PressSignal, walletStep: WalletStep, record = (provider: Eip1193) => provider): Promise<string> => {
    signal.throwIfAborted();
    const chainId = CHAINS[chain].chainId!;
    const provider = await alignEvmChain(
      { ...wallet, switchChain: (next) => walletStep(() => wallet.switchChain(next)) },
      chain,
      () => !signal.aborted,
    );
    signal.throwIfAborted();
    if (!provider) throw wrongEvmChain(chain);
    const withPrompt: Eip1193 = {
      request: (args) => args.method === "eth_requestAccounts" || args.method === "eth_sendTransaction"
        ? walletStep(() => provider.request(args))
        : provider.request(args),
    };
    // Verify before any prompt, including an unlock or an approval. Do this before
    // the send record, so a wrong network never leaves an uncertain submission.
    const recording = record(withPrompt);
    const guarded: Eip1193 = {
      async request(args) {
        if (args.method === "eth_requestAccounts" || args.method === "eth_sendTransaction") {
          if (await readEvmChain(provider) !== chainId) throw wrongEvmChain(chain);
          signal.throwIfAborted();
        }
        return recording.request(args);
      },
    };
    const signer = await new BrowserProvider(abortableProvider(guarded, signal), chainId, { staticNetwork: true }).getSigner(wallet.address);
    return signer.sendUncheckedTransaction({ ...transaction, chainId });
  };

  const solanaBalance = async (token: SourceToken, owner: string): Promise<bigint> => {
    const connection = solanaConnection();
    const key = new PublicKey(owner);
    if (token.native) return BigInt(await connection.getBalance(key));
    const program = token.standard === "spl2022" ? TOKEN_2022_PROGRAM : undefined;
    const account = getAssociatedTokenAddress(new PublicKey(token.mayan), key, true, program);
    const { value } = await connection.getParsedAccountInfo(account);
    return BigInt(value && "parsed" in value.data ? value.data.parsed.info.tokenAmount.amount : "0");
  };

  return {
    tokens: fetchSourceTokens,
    async quote(input) {
      const { chain, token, to, amountIn64, swapper, destination } = input;
      const request = { amountIn64, fromToken: token.mayan, fromChain: chain, toToken: to.coinType, toChain: "sui", swapperAddress: swapper, destinationAddress: destination } as const;
      const quotes = await fetchQuote({ ...request, slippageBps: "auto" }, ROUTES);
      const now = Date.now();
      const quote = pickRoute(quotes, input, now);
      if (quote) return quote;

      // Auto can exceed our ceiling. Ask Mayan to price a new order once, keeping the original amount and wallets.
      const overLimit = quotes.some((candidate) => {
        if (candidate.type !== "BLINK" || !Number.isInteger(candidate.slippageBps) || candidate.slippageBps <= MAX_SLIPPAGE_BPS) return false;
        const checked = checkQuote(candidate, input, now);
        return !checked.ok && checked.reason === "wrong slippage";
      });
      if (overLimit) {
        const capped = await fetchQuote({ ...request, slippageBps: MAX_SLIPPAGE_BPS }, ROUTES);
        const replacement = pickRoute(capped, input, Date.now());
        if (replacement) return replacement;
        throw Object.assign(new Error("No usable quote within the slippage limit"), { code: "BRIDGE_SLIPPAGE_LIMIT" });
      }
      if (quotes.length) throw new Error("Mayan sent no usable route");
      throw Object.assign(new Error("No supported bridge route"), { code: "ROUTE_NOT_FOUND" });
    },
    async balance(chain, token, owner) {
      if (chain === "solana") return solanaBalance(token, owner);
      const provider = evm(chain);
      if (token.native) return provider.getBalance(owner);
      return BigInt(await new Contract(token.mayan, ERC20, provider).getFunction("balanceOf")(owner));
    },
    allowanceEnough: (quote, wallet, chain) => isEvmSwapAllowanceEnough(quote, wallet.address, evm(chain)),
    async approve(quote, request, wallet, signal, walletStep = performWalletStep) {
      const { chain } = request;
      signal.throwIfAborted();
      const provider = evm(chain);
      const transactions = await getEvmSwapApproveTxs(quote, wallet.address, provider);
      for (const transaction of transactions) {
        // react-doctor-disable-next-line react-doctor/async-await-in-loop -- Approvals are ordered (a reset to zero comes before the new allowance); each must be mined before the next is signed.
        const hash = await sendEvm(wallet, chain, transaction, signal, walletStep);
        // react-doctor-disable-next-line react-doctor/async-await-in-loop -- The next approval depends on this receipt.
        const receipt = await provider.waitForTransaction(hash, 1, 120_000);
        if (receipt?.status !== 1) throw new Error("The token approval did not confirm.");
      }
    },
    async send(quote, request, wallet, onSigned, signal, walletStep = performWalletStep) {
      signal.throwIfAborted();
      const checkQuote = () => {
        const result = guardQuote(quote, request, Date.now());
        if (!result.ok) throw new Error(`Bridge quote refused before signing: ${result.reason}`);
      };
      if (wallet.kind === "evm") {
        if (readEvmSubmission(wallet.address)) throw new Error("An earlier transfer from this wallet has no clear answer");
        const payload = await evmPayload(quote, request, wallet);
        assertSendTarget(quote, payload.to);
        const hash = await sendEvm(wallet, request.chain, { to: payload.to, data: payload.data, value: payload.value }, signal, walletStep,
          (provider) => recordingProvider(provider, wallet.address, request.chain, checkQuote));
        onSigned(hash);
        return hash;
      }
      if (readSolanaSubmission(wallet.address)) throw new Error("Another Solana transfer is awaiting confirmation");
      const connection = new BridgeSolanaConnection(mayanRpc("solana"), "confirmed");
      const sign = solanaSigner(wallet, signal, (transaction) => {
        const expiry = connection.expiry;
        const blockhash = transaction instanceof VersionedTransaction ? transaction.message.recentBlockhash : transaction.recentBlockhash;
        if (!expiry || expiry.blockhash !== blockhash) throw new Error("Unknown Solana transaction blockhash");
        const signature = getTransactionFirstSignature(transaction);
        // Mayan can broadcast as soon as its signer resolves. Record the exact signed transaction first.
        rememberSolanaSubmission(wallet.address, signature, expiry);
        onSigned(signature);
      }, checkQuote, walletStep);
      const { signature } = await swapFromSolana(quote, wallet.address, request.blastAddress, null, sign, connection, []);
      return signature;
    },
    checkSolanaSubmission: (address, signal) => withSolanaSubmissionLock(address, async () => {
      signal.throwIfAborted();
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener("abort", abort, { once: true });
      // Our limit for a read-only check. A stalled RPC leaves the send recorded for the next check.
      const timer = setTimeout(abort, 60_000);
      try {
        const connection = new Connection(mayanRpc("solana"), {
          commitment: "confirmed",
          disableRetryOnRateLimit: true,
          fetch: (input, init) => fetch(input, { ...init, signal: controller.signal }),
        });
        return await settleSolanaSubmission(connection, address, (expiry, signature) => verifySolanaExpiry(expiry, signature, controller.signal));
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
      }
    }),
    async history(blastAddress) {
      // Our limit: Bridge shows both directions' histories together, so a stuck explorer must not hold back our own.
      const response = await fetch(`${MAYAN_EXPLORER}/v3/swaps?trader=${encodeURIComponent(blastAddress)}&limit=20`, { signal: AbortSignal.timeout(HISTORY_MS) });
      if (!response.ok) throw new Error(`Mayan explorer ${response.status}`);
      return explorerRows(await response.json(), blastAddress);
    },
    async status(hash) {
      const response = await fetch(`${MAYAN_EXPLORER}/v3/swap/trx/${encodeURIComponent(hash)}`);
      // The explorer may not know a transaction for a few seconds after it is sent.
      if (response.status === 404) return { state: "pending", toAmount: null };
      if (!response.ok) throw new Error(`Mayan explorer ${response.status}`);
      const swap = (await response.json()) as { clientStatus?: string; toAmount?: string; sourceTxHash?: string | null; initiatedAt?: string; completedAt?: string };
      const seenOnSource = hash.startsWith("0x")
        ? swap.sourceTxHash?.toLowerCase() === hash.toLowerCase()
        : swap.sourceTxHash === hash;
      return {
        state: transferState(swap.clientStatus),
        toAmount: swap.toAmount ?? null,
        seenOnSource,
        durationSeconds: seenOnSource ? explorerDuration(swap) : undefined,
      };
    },
  };
}

/** Anchor Mayan's own blockhash to the finalized chain before the wallet signs. */
class BridgeSolanaConnection extends Connection {
  expiry?: SolanaExpiry;

  override async getLatestBlockhash() {
    const { context, value } = await this.getLatestBlockhashAndContext("finalized");
    this.expiry = { slot: context.slot, ...value };
    return value;
  }
}

/** Privy signs bytes; the SDK hands over web3.js transactions. */
export function solanaSigner(wallet: SolanaWallet, signal: PressSignal, onSigned: (transaction: Transaction | VersionedTransaction) => void, checkQuote: () => void, walletStep: WalletStep) {
  async function sign(transaction: Transaction): Promise<Transaction>;
  async function sign(transaction: VersionedTransaction): Promise<VersionedTransaction>;
  async function sign(transaction: Transaction | VersionedTransaction): Promise<Transaction | VersionedTransaction> {
    signal.throwIfAborted();
    checkQuote();
    const versioned = transaction instanceof VersionedTransaction;
    const bytes = versioned ? transaction.serialize() : transaction.serialize({ requireAllSignatures: false, verifySignatures: false });
    const reply = await walletStep(() => wallet.signTransaction(bytes));
    const signed = versioned ? VersionedTransaction.deserialize(reply) : Transaction.from(reply);
    onSigned(signed);
    return signed;
  }
  return sign;
}
