import type { KitExample } from "./kit/catalog/example.ts";
import { PageTabs } from "./PageTabs.tsx";

const names = { backed: "Backed", created: "Created", record: "Record", saved: "Following" } as const;

const examples: KitExample[] = [
  { id: "page-tabs", title: "A page's sections, one open", frame: "both", height: 200, render: () => <PageTabs group="example" label="Your presales" names={names} tab="created"
    tabs={["backed", "created", "record", "saved"]}><p>The open tab's list</p></PageTabs> },
];

export default examples;
