"use client";

import { FilterMenu } from "./FilterMenu.tsx";
import { PriceUpdate } from "./LiveFigureCue.example.client.tsx";

export function SheetStack() {
  return (
    <>
      <PriceUpdate />
      <FilterMenu active={false} label="Filter activity">
        <FilterMenu active={false} label="Filter by price">
          <PriceUpdate />
        </FilterMenu>
      </FilterMenu>
    </>
  );
}
