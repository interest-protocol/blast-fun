import { PageBack } from "#web/components/blast-ui/PageBack.tsx";

import { PageHeader } from "#web/components/blast-ui/PageHeader.tsx";

import styles from "./PostPage.module.css";

export function PostHeader() {
  return (
    <>
      <div className={styles.backbar} data-back-bar="">
        <PageBack parent={{ href: "/", label: "Home" }} />
      </div>
      <PageHeader title="Thesis" />
    </>
  );
}
