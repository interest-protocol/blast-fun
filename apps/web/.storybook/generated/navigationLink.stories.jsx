import examples from "../../src/components/blast-ui/NavigationLink.example.tsx";
export default { title: "Components/NavigationLink", argTypes: {"example":{"control":"select","options":["navigation-primary","navigation-route","navigation-intent"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_navigation_primary = { name: "Primary navigation", tags: ["blast-both"], globals: {}, args: {"example":"navigation-primary"}, parameters: {"exampleId":"navigation-primary","blastFrame":"both"}, render };
export const Story_navigation_route = { name: "Route with pending label", tags: ["blast-both"], globals: {}, args: {"example":"navigation-route"}, parameters: {"exampleId":"navigation-route","blastFrame":"both"}, render };
export const Story_navigation_intent = { name: "Prefetch on intent", tags: ["blast-both"], globals: {}, args: {"example":"navigation-intent"}, parameters: {"exampleId":"navigation-intent","blastFrame":"both"}, render };
