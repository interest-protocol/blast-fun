import type { KitExample } from "./catalog/example.ts";
import styles from "./Checkbox.example.module.css";
import { Checkbox } from "./Checkbox.tsx";
import { Glass } from "./Glass.tsx";
import { KitSheet, KitSheetHeader, KitSheetPopup } from "./KitSheet.tsx";

function FilterSheet({ on }: Readonly<{ on: boolean }>) {
  return (
    <KitSheet defaultOpen>
      <KitSheetPopup>
        <KitSheetHeader title={<span className="sc-interp">New filters</span>} />
        <div className={styles.body}>
          <Checkbox defaultChecked={on}>Known dev</Checkbox>
        </div>
      </KitSheetPopup>
    </KitSheet>
  );
}

const examples: KitExample[] = [
  {
    // The phone New lane's filter sheet: Known dev, off.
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
    // The desktop New lane's filter popover: the platform checkbox, tinted pink.
    id: "checkbox-known-desktop",
    title: "Off, desktop lane popover",
    frame: "desktop",
    height: 120,
    render: () => (
      <Glass className={styles.pop} weight="thick">
        <Checkbox look="native">Known dev</Checkbox>
      </Glass>
    ),
  },
];

export default examples;
