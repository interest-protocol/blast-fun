import examples from "../../src/components/blast-ui/blocks/coin/ChartPriceStatus.example.tsx";
export default { title: "Blocks/coin/ChartPriceStatus", argTypes: {"example":{"control":"select","options":["coin-price-refreshing","coin-price-switch","coin-price-delayed","coin-price-ready"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_price_refreshing = { name: "Opening price refresh", tags: ["blast-both"], globals: {}, args: {"example":"coin-price-refreshing"}, parameters: {"exampleId":"coin-price-refreshing","blastFrame":"both"}, render };
export const Story_coin_price_switch = { name: "Switching candle intervals", tags: ["blast-both"], globals: {}, args: {"example":"coin-price-switch"}, parameters: {"exampleId":"coin-price-switch","blastFrame":"both"}, render };
export const Story_coin_price_delayed = { name: "Delayed chart price", tags: ["blast-both"], globals: {}, args: {"example":"coin-price-delayed"}, parameters: {"exampleId":"coin-price-delayed","blastFrame":"both"}, render };
export const Story_coin_price_ready = { name: "Current chart price", tags: ["blast-both"], globals: {}, args: {"example":"coin-price-ready"}, parameters: {"exampleId":"coin-price-ready","blastFrame":"both"}, render };
