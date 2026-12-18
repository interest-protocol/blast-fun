import examples from "../../src/components/blast-ui/kit/AvatarBall.example.tsx";
export default { title: "Components/AvatarBall", argTypes: {"example":{"control":"select","options":["avatar-ticker-phone","avatar-ticker-desktop","avatar-sizes"]}} };
const render = ({ example }) => examples.find(x => x.id === example).render();
export const Story_avatar_ticker_phone = { name: "Phone ticker buyer (xs)", tags: ["blast-phone"], globals: {"viewport":{"value":"blastPhone","isRotated":false}}, args: {"example":"avatar-ticker-phone"}, parameters: {"exampleId":"avatar-ticker-phone","blastFrame":"phone"}, render };
export const Story_avatar_ticker_desktop = { name: "Desktop ticker buyer (buyer tint)", tags: ["blast-desktop"], globals: {}, args: {"example":"avatar-ticker-desktop"}, parameters: {"exampleId":"avatar-ticker-desktop","blastFrame":"desktop"}, render };
export const Story_avatar_sizes = { name: "Sizes, tints, picture, empty, a picture that fails", tags: ["blast-both"], globals: {}, args: {"example":"avatar-sizes"}, parameters: {"exampleId":"avatar-sizes","blastFrame":"both"}, render };
