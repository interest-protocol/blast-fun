import examples from "../../src/components/blast-ui/blocks/launch/CreatorStepCard.example.tsx";
export default { title: "Blocks/launch/CreatorStepCard", argTypes: {"example":{"control":"select","options":["creator-step-live","creator-step-upcoming","creator-step-funded","creator-step-closed"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_creator_step_live = { name: "Raising: share to fill it", tags: ["blast-both"], globals: {}, args: {"example":"creator-step-live"}, parameters: {"exampleId":"creator-step-live","blastFrame":"both"}, render };
export const Story_creator_step_upcoming = { name: "Before it opens", tags: ["blast-both"], globals: {}, args: {"example":"creator-step-upcoming"}, parameters: {"exampleId":"creator-step-upcoming","blastFrame":"both"}, render };
export const Story_creator_step_funded = { name: "Funded: the keeper launches", tags: ["blast-both"], globals: {}, args: {"example":"creator-step-funded"}, parameters: {"exampleId":"creator-step-funded","blastFrame":"both"}, render };
export const Story_creator_step_closed = { name: "Closed: settling", tags: ["blast-both"], globals: {}, args: {"example":"creator-step-closed"}, parameters: {"exampleId":"creator-step-closed","blastFrame":"both"}, render };
