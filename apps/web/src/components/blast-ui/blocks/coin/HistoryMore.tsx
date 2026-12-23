import toolbar from "#web/components/blast-ui/kit/Toolbar.module.css";
import { useLayoutEffect, useRef, useState } from "react";
import { KitButton } from "../../kit/KitButton.tsx";
import styles from "./bonding-coin.module.css";

/** Page through already-loaded rows too. A short last response can leave several screens to read. */
export function HistoryMore({ load, loading, label, retry, disabled }: Readonly<{
  load?: () => void; loading?: boolean; label: string; retry?: string; disabled?: boolean;
}>) {
  const footer = useRef<HTMLDivElement>(null);
  const [canScroll, setCanScroll] = useState(false);
  useLayoutEffect(() => {
    const node = footer.current;
    const panel = node?.closest<HTMLElement>("[data-activity-panel]");
    if (!node || !panel || load || loading) return;
    const check = () => setCanScroll(panel.scrollHeight - panel.clientHeight - panel.scrollTop > 1);
    check();
    const observer = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(check);
    observer?.observe(panel);
    if (node.previousElementSibling) observer?.observe(node.previousElementSibling);
    panel.addEventListener("scroll", check);
    return () => {
      observer?.disconnect();
      panel.removeEventListener("scroll", check);
    };
  }, [load, loading]);
  function advance() {
    const panel = footer.current?.closest<HTMLElement>("[data-activity-panel]");
    if (panel && !retry) panel.scrollBy({ top: Math.max(1, panel.clientHeight - 128), behavior: "instant" });
    load?.();
  }
  return <div ref={footer} className={styles.historyEnd}>
    {(canScroll || load || loading) && <KitButton className={toolbar.action} size="md" onClick={advance} disabled={disabled}
      loading={!!loading} loadingLabel={label}>{retry ?? "Show more"}</KitButton>}
  </div>;
}
