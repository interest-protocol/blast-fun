import examples from "../../src/components/blast-ui/blocks/profile/AssetResults.example.tsx";
export default { title: "Blocks/profile/AssetResults", argTypes: {"example":{"control":"select","options":["asset-results-owner","asset-results-public","asset-results-no-price"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_asset_results_owner = { name: "PnL by coin: owner, with coin cards", tags: ["blast-both"], globals: {}, args: {"example":"asset-results-owner"}, parameters: {"exampleId":"asset-results-owner","blastFrame":"both"}, render };
export const Story_asset_results_public = { name: "PnL by coin: a visitor", tags: ["blast-both"], globals: {}, args: {"example":"asset-results-public"}, parameters: {"exampleId":"asset-results-public","blastFrame":"both"}, render };
export const Story_asset_results_no_price = { name: "PnL by coin: unpriced position", tags: ["blast-both"], globals: {}, args: {"example":"asset-results-no-price"}, parameters: {"exampleId":"asset-results-no-price","blastFrame":"both"}, render };
