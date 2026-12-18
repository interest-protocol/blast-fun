import examples from "../../src/components/blast-ui/RouteFeedback.example.tsx";
export default { title: "Components/RouteFeedback", argTypes: {"example":{"control":"select","options":["opening-coin","opening-unpriced-coin","opening-symbol","opening-page"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_opening_coin = { name: "Opening a coin from Home", tags: ["blast-both"], globals: {}, args: {"example":"opening-coin"}, parameters: {"exampleId":"opening-coin","blastFrame":"both"}, render };
export const Story_opening_unpriced_coin = { name: "Opening a new coin without prices", tags: ["blast-both"], globals: {}, args: {"example":"opening-unpriced-coin"}, parameters: {"exampleId":"opening-unpriced-coin","blastFrame":"both"}, render };
export const Story_opening_symbol = { name: "Opening a coin by ticker", tags: ["blast-both"], globals: {}, args: {"example":"opening-symbol"}, parameters: {"exampleId":"opening-symbol","blastFrame":"both"}, render };
export const Story_opening_page = { name: "Opening another page", tags: ["blast-both"], globals: {}, args: {"example":"opening-page"}, parameters: {"exampleId":"opening-page","blastFrame":"both"}, render };
