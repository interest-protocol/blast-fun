import examples from "../../src/components/blast-ui/header-extras.example.tsx";
export default { title: "Components/header-extras", argTypes: {"example":{"control":"select","options":["header-extras-coin","header-extras-home"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_header_extras_coin = { name: "Coin back link in the header", tags: ["blast-desktop"], globals: {}, args: {"example":"header-extras-coin"}, parameters: {"exampleId":"header-extras-coin","blastFrame":"desktop"}, render };
export const Story_header_extras_home = { name: "Home keyboard shortcuts in the rail", tags: ["blast-desktop"], globals: {}, args: {"example":"header-extras-home"}, parameters: {"exampleId":"header-extras-home","blastFrame":"desktop"}, render };
