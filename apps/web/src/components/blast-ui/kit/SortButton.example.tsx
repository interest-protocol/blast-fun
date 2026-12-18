import type { KitExample } from "./catalog/example.ts";
import { SortButtonExample } from "./SortButton.example.client.tsx";

const examples: KitExample[] = [
  // The desktop Trending table's header: the sorting column with its arrow, then one at rest.
  {
    id: "sort-button",
    title: "Table header, sorted and at rest",
    frame: "desktop",
    height: 60,
    render: () => (
      <div className="tr-hd" role="row">
        <span aria-sort="descending" className="tr-h" role="columnheader"><SortButtonExample label="Volume" sort="desc" /></span>
        <span aria-sort="none" className="tr-h" role="columnheader"><SortButtonExample label="Market cap" sort={null} /></span>
      </div>
    ),
  },
];

export default examples;
