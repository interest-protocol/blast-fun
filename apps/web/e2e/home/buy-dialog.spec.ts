/**
 * The desktop coin buy dialog is the Swap dialog opened with the coin on the get side (`openBuy(swap, coin)`).
 * The frozen board draws no control that opens it (its row data has `openSwap(row)`, no template uses it),
 * so these cases wait for a screen to wire a trigger, and for the stub's trade routes.
 */
import { test } from "node:test";

const WAITING = "waits for a screen trigger calling openBuy and for the stub's trade routes";
test("desktop: the trigger opens Buy <coin> with the live price and change", { todo: WAITING });
test("desktop: the price ticks with the coin's live frames", { todo: WAITING });
test("desktop: an amount gives the get line", { todo: WAITING });
test("desktop: Buy counts three seconds with Undo, signs, then shows Bought and closes", { todo: WAITING });
