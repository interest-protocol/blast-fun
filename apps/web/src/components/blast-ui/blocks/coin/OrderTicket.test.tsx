import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { renderToStaticMarkup } from "react-dom/server";

import { OrderTicket } from "./OrderTicket.tsx";

function ticket(problem: string | null): Document {
  return new JSDOM(renderToStaticMarkup(<OrderTicket id="t" amount={null} limit={null} dca={null} sentence="Enter an amount." failure={null} note="Fills on its own."
    action={{ verb: "Place limit buy", signIn: null, pending: false, signing: false, ready: false, problem, onPress: () => undefined }} />)).window.document;
}

const described = (page: Document): (string | null)[] => page.querySelector("button")!.getAttribute("aria-describedby")!.split(" ").map((id) => page.getElementById(id)!.textContent);

test("the button that cannot go names the sentence beside it, then the problem when there is one", () => {
  assert.deepEqual(described(ticket(null)), ["Enter an amount."]);
  assert.deepEqual(described(ticket("Not enough SUI.")), ["Enter an amount.", "Not enough SUI."]);
});
