import type { KitExample } from "../../../kit/catalog/example.ts";
import { BoardViewExample } from "./BoardView.example.client.tsx";

const examples: KitExample[] = [
  { id: "board", title: "Board, left click buys and right click sells", frame: "desktop", height: 900, render: () => <BoardViewExample hand="mouse" /> },
  { id: "board-held", title: "Board, a trade being held for more", frame: "desktop", height: 900, render: () => <BoardViewExample hand="mouse" now={{ symbol: "SNOW", view: { side: "buy", text: "Buy 2 SUI", step: 1, steps: 4 } }} /> },
  { id: "board-phone", title: "Board, a tap buys", frame: "phone", height: 844, render: () => <BoardViewExample hand="finger" /> },
  { id: "board-phone-sell", title: "Board, a tap sells", frame: "phone", height: 844, render: () => <BoardViewExample first="sell" hand="finger" /> },
  { id: "board-phone-late", title: "Board, prices stopped and trading waits", frame: "phone", height: 844, render: () => <BoardViewExample hand="finger" warning="Reconnecting · Prices may be delayed" /> },
];

export default examples;
