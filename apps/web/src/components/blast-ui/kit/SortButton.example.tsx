import type { KitExample } from "./catalog/example.ts";
import { SortButton } from "./SortButton.tsx";

const noop = () => undefined;

const examples: KitExample[] = [
  // The desktop Trending table's header: the sorting column with its arrow, then one at rest.
  {
    id: "sort-button",
    title: "Table header, sorted and at rest",
    frame: "desktop",
    height: 60,
    render: () => (
      <div className="tr-hd" role="row">
        <span aria-sort="descending" className="tr-h" role="columnheader"><SortButton label="Volume" onSort={noop} sort="desc" /></span>
        <span aria-sort="none" className="tr-h" role="columnheader"><SortButton label="Market cap" onSort={noop} sort={null} /></span>
      </div>
    ),
  },
];

export default examples;
