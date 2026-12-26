// Zod exports its messages in 40 languages on the object every schema is built from, so the bundler keeps them all:
// about 370 KB in the first script of every page. The site speaks English, which Zod loads by itself.
module.exports = () => "export { default as en } from \"./en.js\";\n";
