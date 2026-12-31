import { bcs } from "@mysten/sui/bcs";
import { toBase64 } from "@mysten/sui/utils";

import type { TransactionSigner } from "#web/components/social/sponsored-transaction.ts";

// Whole words only, so "cancellation" or "rejecting" in a transport error is not a no. "Closed" counts only for a
// popup, window, modal, dialog or user: a closed connection or socket is a failure.
const REJECTION_WORDS = /\b(?:reject(?:s|ed|ion)?|denied|declined|cancell?ed|dismissed)\b|\buser\s+(?:has\s+)?(?:reject|cancel|declin|dismiss)\w*|\b(?:popup|window|modal|dialog|user)\b[^.]{0,20}\bclosed\b|\bclosed\b[^.]{0,20}\b(?:popup|window|modal|dialog|user)\b/i;

// An error's name alone is evidence only when it names the user's no or a closed popup (`UserRejectedRequestError`,
// `PopupClosedError`), never a request a provider cancelled itself (`RequestCancelledError` on a timeout).
const REFUSAL_NAME = /\buser\b[^.]{0,20}\b(?:reject(?:s|ed|ion)?|denied|declined|cancell?ed|dismissed|closed)\b|\b(?:reject(?:s|ed|ion)?|denied|declined|cancell?ed|dismissed|closed)\b[^.]{0,20}\bby user\b|\b(?:popup|window|modal|dialog)\b[^.]{0,20}\bclosed\b/i;

// A timeout is never the trader's no ("signing window closed" on a timeout): a timeout code or name always wins, and
// a timeout in the message wins unless the message also says the user refused ("User denied … Request timeout is 60s").
const TIMEOUT = /\btime(?:d)?\s?out\b|\bETIMEDOUT\b/i;
const USER_REFUSAL = /\buser\b[^.]{0,20}\b(?:reject(?:s|ed|ion)?|denied|declined|cancell?ed|dismissed)\b|\b(?:rejected|denied|declined|cancell?ed|dismissed)\b[^.]{0,20}\bby (?:the )?user\b/i;

/** Who pays a built transaction's gas, and the most it can cost them, in MIST. */
export function gasOf(bytes: Uint8Array): Readonly<{ owner: string; budget: bigint }> {
  const { owner, budget } = bcs.TransactionData.parse(bytes).V1!.gasData;
  return { owner, budget: BigInt(budget) };
}

/** Whether a transaction could not be built because the wallet's SUI does not pay its gas. */
export function isGasBalanceError(error: unknown): boolean {
  return error instanceof Error && (
    error.message.startsWith("Unable to perform gas selection due to insufficient SUI balance") ||
    error.message === "No valid gas coins found for the transaction."
  );
}

/** Splits camel and snake case (`UserRejectedRequestError`, `popup_closed`) into words for the matcher. */
function words(text: string): string {
  return text.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ");
}

/** A provider's error read without throwing: a getter that throws or a null-prototype object reads as nothing. */
function readText(read: () => unknown): string {
  try {
    const value = read();
    return typeof value === "string" ? value : "";
  } catch {
    return "";
  }
}

/** One field of a provider's error as text (a numeric code included), read without throwing. */
function field(value: unknown, key: string): string {
  if (typeof value !== "object" || value === null) return "";
  return readText(() => {
    const read = (value as Record<string, unknown>)[key];
    return typeof read === "number" ? String(read) : read;
  });
}

function rejectionCode(value: unknown): boolean {
  try {
    return typeof value === "object" && value !== null && (value as { code?: unknown }).code === 4001;
  } catch {
    return false;
  }
}

function readCause(error: object): unknown {
  try {
    return (error as { cause?: unknown }).cause;
  } catch {
    return undefined;
  }
}

/**
 * Whether the trader said no in their wallet (code 4001, or a rejected,
 * denied, declined, cancelled or dismissed request, or a closed popup), as opposed to a
 * failure. Wallets word refusals differently and some name them in camel or
 * snake case (`UserRejectedRequestError`, `popup_closed`), so names are split
 * into words and whole words are matched; a name counts only when it names the
 * user's no or a closed popup. An unreadable error is a failure, never a throw.
 *
 * Scope: call it only on an error thrown by the wallet's own sign or connect
 * call. Sui and network errors carry the same words ("rejected as invalid by
 * validators", "Access denied", "connection closed"), so any wider error would
 * read a real failure as a cancel. "Closed" counts only beside a popup,
 * window, modal, dialog or user, so a dropped connection in the embedded
 * signer's own network call stays a failure.
 */
export function isWalletRejection(error: unknown): boolean {
  if (rejectionCode(error)) return true;
  const object = typeof error === "object" && error !== null;
  const cause = object ? readCause(error) : undefined;
  if (rejectionCode(cause)) return true;
  const message = object ? readText(() => (error as { message?: unknown }).message) : readText(() => String(error));
  const name = object ? readText(() => (error as { name?: unknown }).name) : "";
  // A timeout in any field a provider uses for it (its code, Privy's code, the name, or the same on its cause) wins.
  const fields = [field(error, "code"), field(error, "privyErrorCode"), name, field(cause, "code"), field(cause, "privyErrorCode"), field(cause, "name"), field(cause, "message")];
  if (TIMEOUT.test(words(fields.join(" ")))) return false;
  if (TIMEOUT.test(words(message)) && !USER_REFUSAL.test(words(message))) return false;
  return REJECTION_WORDS.test(words(message)) || REFUSAL_NAME.test(words(name));
}

/** A wallet answered other bytes than the ones it was asked to sign: nothing it signed may go out. */
export class WalletChangedBytes extends Error {
  constructor() {
    super("The wallet signed a different transaction from the one Blast built.");
    this.name = "WalletChangedBytes";
  }
}

/**
 * A wallet session's signer on Blast's gas (owner ruling 2026-11-20): the
 * wallet signs exactly the sponsor's bytes. A wallet answers the bytes it
 * signed; when they differ (it rebuilt them, or put in its own gas) this
 * throws `WalletChangedBytes`, which `signExactly` reads as a mismatch, so
 * nothing is sent.
 */
export function sponsoredWalletSigner(
  wallet: Extract<TransactionSigner, { fee: "wallet" }>,
): Extract<TransactionSigner, { fee: "sponsored" }> {
  return {
    fee: "sponsored",
    address: wallet.address,
    async signTransaction(bytes, press) {
      const signed = await wallet.signTransaction(bytes, press);
      if (signed.bytes !== toBase64(bytes)) throw new WalletChangedBytes();
      return signed.signature;
    },
  };
}
