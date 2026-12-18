import examples from "../../src/components/blast-ui/blocks/coin/TradeUnavailableNotice.example.tsx";
export default { title: "Blocks/coin/TradeUnavailableNotice", argTypes: {"example":{"control":"select","options":["coin-trade-unavailable","coin-trade-diagnostic"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_trade_unavailable = { name: "Trading unavailable", tags: ["blast-both"], globals: {}, args: {"example":"coin-trade-unavailable"}, parameters: {"exampleId":"coin-trade-unavailable","blastFrame":"both"}, render };
export const Story_coin_trade_diagnostic = { name: "Trading unavailable with an error code", tags: ["blast-both"], globals: {}, args: {"example":"coin-trade-diagnostic"}, parameters: {"exampleId":"coin-trade-diagnostic","blastFrame":"both"}, render };
