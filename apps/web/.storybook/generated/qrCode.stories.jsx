import examples from "../../src/components/blast-ui/QrCode.example.tsx";
export default { title: "Components/QrCode", argTypes: {"example":{"control":"select","options":["qr-public-url"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_qr_public_url = { name: "Public URL", tags: ["blast-both"], globals: {}, args: {"example":"qr-public-url"}, parameters: {"exampleId":"qr-public-url","blastFrame":"both"}, render };
