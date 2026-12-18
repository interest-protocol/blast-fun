import examples from "../../src/components/blast-ui/blocks/profile/TradeResults.example.tsx";
export default { title: "Blocks/profile/TradeResults", argTypes: {"example":{"control":"select","options":["profile-trade-results","profile-trade-quiet"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_profile_trade_results = { name: "Public results and sale", tags: ["blast-both"], globals: {}, args: {"example":"profile-trade-results"}, parameters: {"exampleId":"profile-trade-results","blastFrame":"both"}, render };
export const Story_profile_trade_quiet = { name: "Sale without a chart and owner coin results", tags: ["blast-both"], globals: {}, args: {"example":"profile-trade-quiet"}, parameters: {"exampleId":"profile-trade-quiet","blastFrame":"both"}, render };
