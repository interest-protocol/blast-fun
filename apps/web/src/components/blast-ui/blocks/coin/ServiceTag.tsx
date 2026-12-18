import { Tag } from "../../kit/Tag.tsx";
import { serviceSaid, serviceTagWord, type HolderService } from "./service-wallets.ts";
import styles from "./ServiceTag.module.css";

/**
 * The holder rows' service-wallet pill. A holder blast-infra lists as a service, tagged in its row:
 * the kind's word ("Router", "Blast"), or the service's name for a generic one ("Burn address"). A
 * long name is cut with an ellipsis; the full name stays on hover and for screen readers. Every
 * holder list that can show a service uses this.
 */
export function ServiceTag({ service }: Readonly<{ service: HolderService | null | undefined }>) {
  if (!service) return null;
  return <Tag title={service.name}><span aria-hidden="true" className={styles.word}>{serviceTagWord(service)}</span><span className="vh">{serviceSaid(service)}</span></Tag>;
}
