import type { KitExample } from "./catalog/example.ts";
import { FieldGroup, TextArea, TextField, FileField, SelectField, RadioField } from "./FormFields.tsx";

const examples: KitExample[] = [
  { id: "fields-text", title: "Search", frame: "both", render: () => (<TextField type="search" aria-label="Find a coin" placeholder="Find a coin" />) },
  { id: "fields-amount", title: "Amount", frame: "both", render: () => (<FieldGroup size="lg" variant="amount"><TextField inputMode="decimal" aria-label="Amount" defaultValue="2" /> SUI</FieldGroup>) },
  { id: "fields-display", title: "Display value", frame: "both", render: () => (<FieldGroup variant="amount"><TextField variant="display" aria-label="Coin name" defaultValue="x69army" /></FieldGroup>) },
  { id: "fields-disabled", title: "Disabled", frame: "both", render: () => (<TextField aria-label="Ticker" defaultValue="JOEY" disabled />) },
  { id: "fields-invalid", title: "Invalid", frame: "both", render: () => (<TextField aria-label="Ticker" aria-invalid="true" defaultValue="@@" />) },
  { id: "fields-textarea", title: "Description", frame: "both", render: () => (<TextArea aria-label="Description" placeholder="Description" />) },
  { id: "fields-inline", title: "Price currency", frame: "both", render: () => <SelectField variant="inline" size="sm" aria-label="Price currency"><option>USD</option><option>SUI</option></SelectField> },
  { id: "fields-toolbar", title: "Chart currency", frame: "both", render: () => <SelectField variant="toolbar" aria-label="Price currency"><option>USD</option><option>SUI</option></SelectField> },
  { id: "fields-well", title: "Chart interval", frame: "both", render: () => <SelectField variant="field" aria-label="Interval"><option>15m</option><option>1h</option></SelectField> },
  { id: "fields-select", title: "Currency", frame: "both", render: () => (<SelectField aria-label="Currency"><option>SUI</option><option>USDC</option></SelectField>) },
  { id: "fields-file", title: "Upload", frame: "both", render: () => (<FileField aria-label="Logo" disabled />) },
  { id: "fields-radio", title: "Select one", frame: "both", render: () => (<fieldset><legend>Unit</legend><label><RadioField defaultChecked name="unit" />Price</label><label><RadioField name="unit" />Market cap</label></fieldset>) },
];

export default examples;
