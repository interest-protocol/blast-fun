import examples from "../../src/components/blast-ui/blocks/coin/SignalGlyph.example.tsx";
export default { title: "Blocks/coin/SignalGlyph", argTypes: {"example":{"control":"select","options":["coin-signals-dev","coin-signals-smart","coin-signals-top","coin-signals-large"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_coin_signals_dev = { name: "Creator buy and sell", tags: ["blast-both"], globals: {}, args: {"example":"coin-signals-dev"}, parameters: {"exampleId":"coin-signals-dev","blastFrame":"both"}, render };
export const Story_coin_signals_smart = { name: "Smart Money buy and sell", tags: ["blast-both"], globals: {}, args: {"example":"coin-signals-smart"}, parameters: {"exampleId":"coin-signals-smart","blastFrame":"both"}, render };
export const Story_coin_signals_top = { name: "Top trader buy and sell", tags: ["blast-both"], globals: {}, args: {"example":"coin-signals-top"}, parameters: {"exampleId":"coin-signals-top","blastFrame":"both"}, render };
export const Story_coin_signals_large = { name: "Large buy and sell", tags: ["blast-both"], globals: {}, args: {"example":"coin-signals-large"}, parameters: {"exampleId":"coin-signals-large","blastFrame":"both"}, render };
