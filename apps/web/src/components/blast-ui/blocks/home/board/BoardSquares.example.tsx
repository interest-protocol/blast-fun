import type { KitExample } from "../../../kit/catalog/example.ts";
import { BoardSquaresExample } from "./BoardSquares.example.client.tsx";

const examples: KitExample[] = [
  { id: "board-squares", title: "Board, every coin by its worth", frame: "both", height: 700, render: () => <BoardSquaresExample /> },
  { id: "board-squares-mine", title: "Board, your positions by what you hold", frame: "both", height: 700, render: () => <BoardSquaresExample filter="mine" /> },
  { id: "board-squares-loading", title: "Board, coins loading", frame: "both", height: 700, render: () => <BoardSquaresExample coins="loading" /> },
  { id: "board-squares-empty", title: "Board, no coins", frame: "both", height: 700, render: () => <BoardSquaresExample coins="none" /> },
];

export default examples;
