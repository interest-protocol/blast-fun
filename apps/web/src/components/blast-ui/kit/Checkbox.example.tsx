import type { KitExample } from "./catalog/example.ts";
import styles from "./Checkbox.example.module.css";
import { Checkbox } from "./Checkbox.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./KitSheet.tsx";

function FilterSheet({ on }: Readonly<{ on: boolean }>) {
  return (
    <KitSheet defaultOpen>
      <KitSheetPopup>
        <KitSheetHeader title="New filters" />
        <div className={styles.body}>
          <Checkbox defaultChecked={on}>Known dev</Checkbox>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}

const examples: KitExample[] = [
  {
    id: "checkbox-known-phone",
    title: "Off, phone filter sheet",
    frame: "phone",
    height: 844,
    render: () => <FilterSheet on={false} />,
  },
  {
    id: "checkbox-known-phone-on",
    title: "On, phone filter sheet",
    frame: "phone",
    height: 844,
    render: () => <FilterSheet on />,
  },
  {
    id: "checkbox-disabled",
    title: "Off and can't change",
    frame: "both",
    height: 80,
    render: () => <Checkbox disabled>Known dev</Checkbox>,
  },
];

export default examples;
