import examples from "../../src/components/blast-ui/kit/catalog/BridgeLiveFrame.example.tsx";
export default { title: "Components/catalog/BridgeLiveFrame", argTypes: {"example":{"control":"select","options":["bridge-live","bridge-live-signed-out","bridge-live-phone"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_bridge_live = { name: "Wallet, Bridge, live panel: signed in, stub Privy", tags: ["blast-desktop"], globals: {}, args: {"example":"bridge-live"}, parameters: {"exampleId":"bridge-live","blastFrame":"desktop"}, render };
export const Story_bridge_live_signed_out = { name: "Wallet, Bridge, live panel: signed out", tags: ["blast-desktop"], globals: {}, args: {"example":"bridge-live-signed-out"}, parameters: {"exampleId":"bridge-live-signed-out","blastFrame":"desktop"}, render };
export const Story_bridge_live_phone = { name: "Phone wallet, Bridge, live panel: signed in, stub Privy", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"bridge-live-phone"}, parameters: {"exampleId":"bridge-live-phone","blastFrame":"phone"}, render };
