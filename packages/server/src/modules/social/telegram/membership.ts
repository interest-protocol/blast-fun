import { primaryPool } from "@blast/core/modules/database/pool.ts";
import { autocommitRead } from "@blast/core/modules/database/transaction.ts";

/** Only SQL placeholders and the link alias are accepted here. Request values stay bound parameters. */
export function telegramWalletMemberSql(account: "$1" | "l.account_id", address: "$2" | "l.address", privyDid?: "$3"): string {
  return `EXISTS (
    SELECT 1
    FROM social_wallet_owners owner
    JOIN social_accounts account ON account.account_id = owner.account_id AND account.deleted_at IS NULL
    JOIN presale_embedded_wallets wallet ON wallet.address = owner.address
    LEFT JOIN mission_control_account_identities identity
      ON identity.provider = 'privy' AND identity.provider_subject = wallet.privy_did
    WHERE owner.account_id = ${account} AND owner.address = ${address}
      AND CASE WHEN identity.profile_id IS NULL THEN account.privy_did = wallet.privy_did
               ELSE account.profile_id = identity.profile_id END
      ${privyDid ? `AND wallet.privy_did = ${privyDid}` : ""}
  )`;
}

export async function telegramWalletMember(accountId: string, address: string, privyDid?: string): Promise<boolean> {
  const match = telegramWalletMemberSql("$1", "$2", privyDid === undefined ? undefined : "$3");
  const result = await autocommitRead<{ member: boolean }>(
    primaryPool(), "social", `SELECT ${match} AS member`,
    privyDid === undefined ? [accountId, address] : [accountId, address, privyDid],
    { label: "social.telegram_member", prepare: true },
  );
  return result.rows[0]?.member === true;
}
