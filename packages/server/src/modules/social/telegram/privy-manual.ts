import type { Signer } from "@mysten/sui/cryptography";
import { z } from "zod";

import { PrivyAdapterError } from "@blast/core/lib/privy-adapter/errors.ts";
import { isAiWalletId } from "@blast/core/lib/privy-adapter/wallet-role.ts";
import { linkedWallet, publicKey, registeredWallet } from "./wallet/identity.ts";
import type { BotWallet } from "./manual-store.ts";
import { authorizationKey, createPrivyTransport } from "./privy-sui.ts";

const API = "https://api.privy.io/v1";
const id = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
const address = z.string().regex(/^0x[a-f0-9]{64}$/);
const walletResponse = z.object({
  id, address, chain_type: z.literal("sui"), owner_id: id,
  external_id: z.string().nullish(),
  imported_at: z.null(), archived_at: z.null().optional(), public_key: z.string().max(68),
  additional_signers: z.array(z.object({ signer_id: id, override_policy_ids: z.array(id).optional() })),
});
function invalid(): never {
  throw new PrivyAdapterError("PROVIDER_RESPONSE_INVALID");
}

export function createManualPrivy(
  env: Readonly<Record<string, string | undefined>>, transport = fetch,
) {
  const client = createPrivyTransport(env, transport);
  if (!client) return null;
  const { request, transactionSigner, signApproved } = client;
  const signerId = id.safeParse(env.BLAST_TELEGRAM_SIGNER_ID).data ?? null;
  const policyId = id.safeParse(env.BLAST_TELEGRAM_POLICY_ID).data ?? null;
  async function inspect({ walletId, address: expected }: BotWallet) {
    if (!id.safeParse(walletId).success || !address.safeParse(expected).success) invalid();
    const url = API + "/wallets/" + walletId;
    const wallet = walletResponse.safeParse(await request(url)).data;
    if (!wallet || wallet.id !== walletId || wallet.address !== expected || wallet.owner_id === signerId) invalid();
    const key = publicKey(wallet.public_key);
    if (key.toSuiAddress() !== expected) invalid();
    const grants = wallet.additional_signers;
    const policies = grants[0]?.override_policy_ids;
    const aiWallet = isAiWalletId(wallet.external_id);
    const delegated = !aiWallet && signerId !== null && policyId !== null && grants.length === 1 &&
      grants[0].signer_id === signerId && policies?.length === 1 && policies[0] === policyId;
    return { key, url, aiWallet, delegated, otherSigners: grants.length > 0 && !delegated };
  }

  /** The person's wallets. The one at `registered`, an address we saved as theirs, may lack Privy's ownership flags. */
  async function wallets(did: string, registered?: string) {
    if (!/^did:privy:[a-zA-Z0-9_-]{1,128}$/.test(did)) invalid();
    // owner_id is a Privy quorum ID. The authenticated user's linked accounts establish ownership.
    const user = z.object({ id: z.literal(did), linked_accounts: z.array(z.unknown()) })
      .safeParse(await request(API + "/users/" + encodeURIComponent(did))).data;
    if (!user) invalid();
    const entries = user.linked_accounts.flatMap((entry) => {
      const known = registeredWallet.safeParse(entry).data;
      const linked = known?.address === registered ? known : linkedWallet.safeParse(entry).data;
      return linked && !isAiWalletId(linked.external_id) ? [{ walletId: linked.id, address: linked.address }] : [];
    });
    if (entries.length > 16 || new Set(entries.map((w) => w.walletId)).size !== entries.length) invalid();
    const checked = await Promise.all(entries.map(async (wallet) => {
      const { delegated, otherSigners, aiWallet } = await inspect(wallet);
      return aiWallet ? null : { ...wallet, delegated, otherSigners };
    }));
    return checked.filter((entry) => entry !== null);
  }

  async function signer({ walletId, address }: BotWallet): Promise<Signer> {
    const signingKey = authorizationKey(env.BLAST_TELEGRAM_SIGNER_KEY);
    const wallet = { walletId, address };
    const { key, delegated } = await inspect(wallet);
    if (!delegated) throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED");
    return transactionSigner(walletId, key, signingKey,
      async () => (await inspect(wallet)).delegated);
  }

  /** One transaction, on the wallet owner's own proof instead of the bot's delegated key. */
  async function approve(wallet: BotWallet, bytes: Uint8Array, proof: Readonly<{ expiresAtMs: number; signature: string }>) {
    const { key, aiWallet } = await inspect(wallet);
    if (aiWallet) throw new PrivyAdapterError("WALLET_RESOLUTION_FAILED");
    return signApproved(wallet.walletId, key, bytes, proof);
  }

  return { signerId, policyId, wallets, signer, approve };
}
