"use client";

import { beforeTransaction } from "#web/components/social/transaction-delay.ts";
import { getBlastDeployment, launchpadDeployment } from "@interest-protocol/blast-sdk/deployments";
import { launchId, LaunchpadTransactions } from "@interest-protocol/blast-sdk/launchpad";
import { bcs } from "@mysten/sui/bcs";
import { Transaction, TransactionDataBuilder } from "@mysten/sui/transactions";
import { fromBase64, SUI_DECIMALS, toBase64 } from "@mysten/sui/utils";

import { minimumOut } from "@blast/core/lib/bps.ts";
import { SUI_COIN_TYPE } from "@blast/core/lib/sui/coin-types.ts";
import { exactDecimal, unitsAt } from "@blast/core/web/exact-amount.ts";
import { AI_WALLET_PREFIX } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { consumeWalletClick } from "#web/components/auth/wallet-click.ts";
import type { PrivyRuntime } from "#web/components/auth/privy-session.ts";
import { loadPrivyKey, type PrivyKey } from "#web/components/social/coins/load-privy-key.ts";
import { readSocialAccount } from "#web/components/social/social-account-client.ts";
import { telegramClient, type ReviewedAiBuy } from "./client.ts";

type SigningSession = Readonly<{
  currentRuntime(): PrivyRuntime | null;
  signal: AbortSignal;
}>;

function refuse(): never {
  throw new Error("Couldn’t verify this AI wallet purchase. Review a new quote.");
}

function atoms(text: string, decimals: number) {
  const value = exactDecimal(text);
  if (!value || !value.n || value.scale > decimals) refuse();
  return unitsAt(value, decimals, "floor");
}

// Rebuild the only allowed program from the displayed terms. The server supplies
// object versions and gas references, never the choice of calls or recipient.
async function reviewedBytes(review: ReviewedAiBuy) {
  const bytes = fromBase64(review.transactionBytes);
  if (review.network !== "sui:mainnet" || review.address === review.mainAddress ||
      TransactionDataBuilder.getDigestFromBytes(bytes) !== review.digest) refuse();
  const data = bcs.TransactionData.parse(bytes).V1;
  if (!data?.kind.ProgrammableTransaction || data.sender !== review.address || data.gasData.owner !== review.address ||
      data.gasData.budget !== review.quote.gasBudgetMist) refuse();
  const { quote, address } = review;
  const deployment = launchpadDeployment(getBlastDeployment("mainnet"));
  const shared = data.kind.ProgrammableTransaction.inputs.map((input) => input.Object?.SharedObject)
    .find((item) => item?.objectId === quote.launchId);
  if (!shared?.mutable || quote.coinType === SUI_COIN_TYPE || launchId(deployment, quote.coinType) !== quote.launchId ||
      !data.expiration.Epoch || !data.gasData.payment.length) refuse();

  const amount = atoms(quote.amount, SUI_DECIMALS);
  const minimum = atoms(quote.minimum, quote.decimals);
  if (minimum !== minimumOut(atoms(quote.output, quote.decimals), BigInt(quote.slippageBps))) refuse();
  const tx = new Transaction();
  tx.setSender(address);
  tx.setGasOwner(address);
  tx.setGasBudget(quote.gasBudgetMist);
  tx.setGasPayment(data.gasData.payment);
  tx.setGasPrice(data.gasData.price);
  tx.setExpiration({ Epoch: data.expiration.Epoch.toString() });
  const sdk = new LaunchpadTransactions(deployment);
  const [quoteCoin] = tx.splitCoins(tx.gas, [amount]);
  const bought = tx.add(sdk.call.buy({
    launch: { objectId: quote.launchId, initialSharedVersion: shared.initialSharedVersion },
    memeType: quote.coinType,
    quoteType: SUI_COIN_TYPE,
    quoteCoin,
    minMemeOut: minimum,
  }));
  tx.transferObjects([bought[0], bought[1]], address);
  if (toBase64(await tx.build()) !== review.transactionBytes) refuse();
  return bytes;
}

async function verifyOwner(review: ReviewedAiBuy, signal: AbortSignal, getAccessToken: () => Promise<string>) {
  const profile = await readSocialAccount({ getAccessToken, signal });
  if (profile.status !== "ready" || !profile.account || profile.account.account_id !== review.accountId) refuse();
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(profile.account.account_id));
  const suffix = toBase64(new Uint8Array(hash)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
  if (review.externalId !== AI_WALLET_PREFIX + suffix) refuse();
}

type WalletTarget = Pick<ReviewedAiBuy, "userId" | "mainAddress" | "address"> & { externalId?: string };

/** `key` is loaded by the caller, so the check itself waits for nothing and holds when the caller acts on it. */
export function linkedAiWallet(key: PrivyKey, user: PrivyRuntime["user"], target: WalletTarget) {
  if (!user || user.id !== target.userId || target.address === target.mainAddress ||
      !key.findEmbeddedSuiWallet(user, target.mainAddress)) refuse();
  const accounts = user.linkedAccounts.filter((item) => item.type === "wallet");
  const matches = accounts.filter((wallet) => wallet.address === target.address);
  const [wallet] = matches;
  if (matches.length !== 1 || !wallet?.id || accounts.some((other) => other !== wallet && other.id === wallet.id) ||
      wallet.chainType !== "sui" || wallet.walletClientType !== "privy" || wallet.connectorType !== "embedded" ||
      wallet.recoveryMethod !== "privy-v2" || wallet.imported !== false ||
      wallet.userCanSign !== true || !wallet.publicKey) refuse();
  if (target.externalId &&
      (("externalId" in wallet && wallet.externalId !== target.externalId) ||
       ("external_id" in wallet && wallet.external_id !== target.externalId))) refuse();
  return { address: wallet.address, id: wallet.id, publicKey: wallet.publicKey, delegated: wallet.delegated };
}

export function linkedSigner(key: PrivyKey, user: PrivyRuntime["user"], target: WalletTarget) {
  const wallet = linkedAiWallet(key, user, target);
  if (wallet.delegated !== false) refuse();
  return { address: wallet.address, id: wallet.id, publicKey: wallet.publicKey };
}

function activeWallet(key: PrivyKey, review: ReviewedAiBuy, session: SigningSession) {
  const runtime = session.currentRuntime();
  if (session.signal.aborted || !Number.isSafeInteger(review.expiresAtMs) || Date.now() >= review.expiresAtMs ||
      !runtime?.authenticated) refuse();
  const wallet = linkedSigner(key, runtime.user, review);
  if (wallet.id !== review.walletId) refuse();
  return { runtime, wallet: { address: wallet.address, publicKey: wallet.publicKey } };
}

/** Call directly from the final approval button with event.nativeEvent. Signs only, never submits. */
export async function signReviewedAiBuy(click: MouseEvent, reviewed: ReviewedAiBuy, session: SigningSession) {
  try {
    consumeWalletClick(click);
    const review = { ...reviewed, quote: { ...reviewed.quote } };
    const key = await loadPrivyKey();
    const bytes = await reviewedBytes(review);
    const active = () => activeWallet(key, review, session);
    async function getAccessToken() {
      const token = await active().runtime.getAccessToken();
      active();
      return token || refuse();
    }
    if (!await beforeTransaction("Buy", session.signal)) return refuse();
    await verifyOwner(review, session.signal, getAccessToken);

    const { wallet } = active();
    const api = telegramClient(getAccessToken, session.signal);
    const signer = key.privySuiSigner(wallet, async (input) => {
      // The final server read checks the exact prepared order, active grant,
      // and Privy ownership, including the external_id omitted by Privy React.
      const check = await api.checkOwnerBuy(review.id, review.digest, review.grantId);
      if (!check.valid || check.address !== review.address || check.walletId !== review.walletId ||
          check.expiresAtMs !== review.expiresAtMs) refuse();
      const current = active();
      if (current.wallet.publicKey !== wallet.publicKey || input.address !== review.address) refuse();
      return current.runtime.signRawHash(input);
    });
    const signed = await signer.signTransaction(bytes);
    if (signed.bytes !== toBase64(bytes) || !(await signer.getPublicKey().verifyTransaction(bytes, signed.signature))) refuse();
    if (active().wallet.publicKey !== wallet.publicKey) refuse();
    return { digest: review.digest, signature: signed.signature };
  } catch {
    // Provider errors can contain private request details.
    return refuse();
  }
}
