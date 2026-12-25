import type { KitExample } from "./catalog/example.ts";
import { KitButton } from "./KitButton.tsx";
import { SteadyForm } from "./SteadyForm.tsx";

const examples: KitExample[] = [
  { id: "steady-form", title: "A window's form, live and on its way out", frame: "both", render: () => (<>
    <SteadyForm active><KitButton>Buy 2 SUI</KitButton></SteadyForm>
    <SteadyForm active={false}><KitButton>Buy 2 SUI</KitButton></SteadyForm>
  </>) },
];

export default examples;
