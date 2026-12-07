import type { SignerSource } from "../transaction/controller";
import type { LaunchpadSigner } from "../transaction/signer";

/** Controllers keep this source while the shared account signs in, changes, or signs out. */
export function createSessionSignerSource() {
  let signer: LaunchpadSigner | null = null;
  let recover: (() => Promise<LaunchpadSigner>) | undefined;
  let identity: string | undefined;
  let generation = 0;
  let pending: Promise<LaunchpadSigner> | undefined;
  const source: SignerSource = {
    kinds: ["privy", "wallet"],
    current: () => signer,
    async connect(kind) {
      if (!signer && kind === "privy" && recover) {
        const started = generation;
        pending ??= recover().then((created) => {
          if (started !== generation) throw new Error("Your active wallet changed. Try again.");
          return created;
        }).finally(() => { if (started === generation) pending = undefined; });
        return pending;
      }
      if (!signer)
        throw new Error(
          "Your Blast wallet is unavailable. Sign in and try again.",
        );
      if (signer.kind !== kind) throw new Error("Your active wallet changed. Try again.");
      return signer;
    },
  };
  return {
    source,
    update(next: LaunchpadSigner | null, create?: () => Promise<LaunchpadSigner>, owner?: string) {
      if (identity !== owner) {
        generation++;
        pending = undefined;
      }
      identity = owner;
      recover = create;
      signer = next;
    },
  };
}
