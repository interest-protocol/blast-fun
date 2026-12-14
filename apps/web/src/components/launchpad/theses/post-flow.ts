import { diagnosticMessage, publicErrorMessage } from "#web/lib/errors.ts";
import { isWalletRejection } from "#web/lib/sui-signing.ts";
import type { SignerKind } from "../transaction/action-machine.ts";
import type { LaunchpadSigner } from "../transaction/signer.ts";
import type { SignerSource } from "../transaction/controller.ts";
import { publishThesis, type PostCredential } from "./theses-client.ts";
import { draftInput, publishedNote, type ComposerDraft, type ComposerResult } from "./theses-model.ts";

export type PostAttempt = Readonly<{ problems: string[]; published: boolean; result: ComposerResult | null }>;

type ActiveAuthor = Readonly<{ address: string; current(): boolean }>;

function currentSigner(signer: LaunchpadSigner, kind: SignerKind, active?: ActiveAuthor) {
  return signer.kind === kind && signer.isConnectedAccount?.() !== false &&
    (!active || (active.address === signer.address && active.current()));
}

const NOTHING = "Nothing was posted.";

function problem(message: string, code?: string, tone: "problem" | "cancelled" = "problem"): PostAttempt {
  return { problems: [], published: false, result: { tone, message: code ? diagnosticMessage(message, { code }) : message } };
}

/**
 * One post from the composer: the draft is checked first, so a draft with
 * problems asks nothing of any signer. Then the chosen signer connects
 * (Privy signs in, a wallet connects) and the post goes out under that
 * identity: a Privy session's token, or a Wallet Proof the wallet signs. A
 * disclosed wallet is always the one that posts.
 */
export async function postThesis({
  draft,
  launchId,
  signer: kind,
  active,
  signers,
  idempotencyKey,
  publish = publishThesis,
}: Readonly<{
  draft: ComposerDraft;
  launchId: string;
  signer: SignerKind;
  active?: ActiveAuthor;
  signers: SignerSource;
  /** Kept for one draft, so Retry cannot post it twice. */
  idempotencyKey?: string;
  publish?: typeof publishThesis;
}>): Promise<PostAttempt> {
  const checked = draftInput(draft, launchId, null);
  if (checked.problems) return { problems: checked.problems, published: false, result: null };

  let credential: PostCredential;
  let address: string;
  try {
    const signer = await signers.connect(kind);
    address = signer.address;
    const matches = () => currentSigner(signer, kind, active);
    const changed = "Your active wallet changed. Nothing was posted.";
    if (!matches()) return problem(changed);
    if (kind === "privy") {
      const accessToken = (await signer.accessToken?.()) ?? null;
      if (!matches()) return problem(changed);
      if (!accessToken) return problem(`Privy returned no session for this sign-in. Sign in again. ${NOTHING}`, "unauthorized");
      credential = { kind: "privy", accessToken };
    } else {
      if (!signer.signPersonalMessage) return problem(`This wallet cannot sign a message, so it cannot prove itself to Blast. ${NOTHING}`, "signer-unavailable");
      credential = { kind: "wallet", address, signPersonalMessage: checkedSign(signer.signPersonalMessage, matches, changed) };
    }
  } catch (error) {
    return signInFailure(error);
  }

  const { input } = draftInput(draft, launchId, address);
  if (!input) return problem(`The post could not be prepared. ${NOTHING}`, "invalid_request");
  const outcome = await publish({ input, credential, idempotencyKey });
  if (outcome.status !== "published") return problem(outcome.message, undefined, outcome.status === "cancelled" ? "cancelled" : "problem");
  return { problems: [], published: true, result: { tone: "ok", message: publishedNote(draft.kind, outcome.post) } };
}


function checkedSign(sign: (message: Uint8Array) => Promise<string>, matches: () => boolean, changed: string) {
  return async (message: Uint8Array) => {
    if (!matches()) throw new Error(changed);
    const signature = await sign(message);
    if (!matches()) throw new Error(changed);
    return signature;
  };
}

function signInFailure(error: unknown) {
  if (isWalletRejection(error)) return problem(`Signing in was cancelled. ${NOTHING}`, undefined, "cancelled");
  const reason = publicErrorMessage(error, "The sign-in could not start. Try again.", "authentication_unavailable");
  return problem(`${reason} ${NOTHING}`);
}
