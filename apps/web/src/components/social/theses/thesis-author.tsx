import { personName, shortAddress } from "@blast/core/lib/format.ts";
import type { CoinThesis } from "@blast/core/web/contracts/coin-theses.ts";
import { IntentLink as Link } from "#web/components/blast-ui/NavigationLink.tsx";
import { AvatarBall } from "#web/components/blast-ui/kit/AvatarBall.tsx";
import { CopyName } from "#web/components/blast-ui/kit/CopyName.tsx";
import styles from "./theses.module.css";

/** Who wrote a thesis: the picture and the name both open the profile. `callsign`: by the name every tab of a coin's table has. */
export function thesisAuthor(author: Pick<CoinThesis["author"], "callsign" | "display_name" | "avatar_url" | "verified" | "path">, callsign = false) {
  return {
    avatar: <Link aria-hidden="true" className={styles.avatar} href={author.path} tabIndex={-1}><AvatarBall decorative name={personName(author)} src={author.avatar_url} toneKey={author.callsign} /></Link>,
    author: <Link href={author.path} title={`@${author.callsign}`}>{callsign ? author.callsign : personName(author, "@")}</Link>,
    verified: author.verified,
  };
}

/** A writer known only by their wallet: one tap copies it. */
export function walletAuthor(address: string) {
  const name = shortAddress(address);
  return { avatar: <AvatarBall decorative name={name} toneKey={address} />, author: <CopyName name={name} value={address} /> };
}
