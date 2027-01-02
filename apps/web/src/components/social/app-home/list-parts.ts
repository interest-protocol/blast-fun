import type { ColumnPartsProps } from "#web/components/blast-ui/blocks/home/desktop/ColumnParts.tsx";
import { hasParts, type RowList } from "#web/components/blast-ui/blocks/home/launch-columns.ts";

import type { HomeController } from "./use-home-controller";

/** What a list's rows show and how the reader changes it. `lists`: the ones "Use for all" reaches, on a phone or a computer. */
export function partsOf({ leftOut, hideParts }: Pick<HomeController, "leftOut" | "hideParts">, list: RowList, lists: readonly RowList[], phone = false): Omit<ColumnPartsProps, "column"> {
  const hidden = leftOut(list, phone);
  const differs = lists.some((other) => hasParts(other) && leftOut(other, phone).join() !== hidden.join());
  return { hidden, onHidden: (parts) => hideParts([list], parts, phone), onAll: differs ? () => hideParts(lists, hidden, phone) : undefined };
}
