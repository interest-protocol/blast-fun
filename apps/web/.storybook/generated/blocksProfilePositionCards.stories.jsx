import examples from "../../src/components/blast-ui/blocks/profile/PositionCards.example.tsx";
export default { title: "Blocks/profile/PositionCards", argTypes: {"example":{"control":"select","options":["position-cards-closed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_position_cards_closed = { name: "A closed trade's card, inside its position", tags: ["blast-both"], globals: {}, args: {"example":"position-cards-closed"}, parameters: {"exampleId":"position-cards-closed","blastFrame":"both"}, render };
