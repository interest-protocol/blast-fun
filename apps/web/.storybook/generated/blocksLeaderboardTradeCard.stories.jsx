import examples from "../../src/components/blast-ui/blocks/leaderboard/TradeCard.example.tsx";
export default { title: "Blocks/leaderboard/TradeCard", argTypes: {"example":{"control":"select","options":["leaderboard-card-owner","leaderboard-card-sale","leaderboard-card-loss"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_leaderboard_card_owner = { name: "Share my trade", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-card-owner"}, parameters: {"exampleId":"leaderboard-card-owner","blastFrame":"both"}, render };
export const Story_leaderboard_card_sale = { name: "Winning trade", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-card-sale"}, parameters: {"exampleId":"leaderboard-card-sale","blastFrame":"both"}, render };
export const Story_leaderboard_card_loss = { name: "Losing trade", tags: ["blast-both"], globals: {}, args: {"example":"leaderboard-card-loss"}, parameters: {"exampleId":"leaderboard-card-loss","blastFrame":"both"}, render };
