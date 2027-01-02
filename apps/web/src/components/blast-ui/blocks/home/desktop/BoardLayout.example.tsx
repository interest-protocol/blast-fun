import type { KitExample } from "../../../kit/catalog/example.ts";
import { BoardLayoutExample } from "./BoardLayout.example.client.tsx";

const examples: KitExample[] = [
  { id: "board-layout", title: "Layout: Blast's three columns", frame: "desktop", height: 480, render: () => <BoardLayoutExample /> },
  { id: "board-layout-full", title: "Layout: six columns, and how they stand", frame: "desktop", height: 600, render: () => <BoardLayoutExample initialColumns={["new", "graduating", "graduated", "positions", "live", "movers"]} /> },
];

export default examples;
