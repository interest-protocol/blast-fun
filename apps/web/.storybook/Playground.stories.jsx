import { SaveExample, AmountExample } from './ControlExamples.jsx';
import { ProgressBar } from '../src/components/blast-ui/ProgressBar.tsx';
import { Ticker } from '../src/components/blast-ui/Ticker.tsx';
import { AmountFit } from '../src/components/blast-ui/AmountFit.tsx';
import { KitButton } from '../src/components/blast-ui/kit/KitButton.tsx';
import { FieldInput } from '../src/components/blast-ui/kit/Field.tsx';
import { RowsExample } from '../src/components/blast-ui/blocks/home/desktop/example-lanes.tsx';
import { NEW_LANE } from '../src/components/blast-ui/blocks/home/desktop/example-coins.ts';

const meta = { title: 'Playground/Controls' };
const options = (...values) => ({ control: 'select', options: values });
export const CoinRow = {
  args: { ticker: 'PICO', cap: '$6.7K', change: 9.6, age: '9m', verified: true, busy: false },
  render: ({ticker, cap, change, age, verified, busy}) => {
    const coin = { ...NEW_LANE[1], symbol: ticker, marketCap: cap, age, verified,
      change: { dir: change > 0 ? 'up' : change < 0 ? 'down' : 'flat', text: (change > 0 ? '+' : '') + change + '%' } };
    return <RowsExample key={String(busy)} coins={[coin]} lane="new" busy={busy ? coin.key : undefined} />;
  },
};
export const Button = {
  args: { label: 'Launch', variant: 'primary', size: 'md', status: 'idle', disabled: false, block: false, danger: false },
  argTypes: {
    variant: options('default', 'primary', 'line', 'text'),
    size: options('xs', 'sm', 'md', 'lg', 'xl'),
    status: options('idle', 'busy', 'done'),
  },
  render: ({label,...props}) => <KitButton {...props}>{label}</KitButton>,
};
export const Field = {
  args: { label: 'Search', placeholder: 'Find a coin', size: 'md', disabled: false, initial: '', invalid: false },
  argTypes: { size: options('sm', 'md', 'lg') },
  render: ({label, initial, invalid,...props}) => <FieldInput {...props} key={initial} aria-label={label} aria-invalid={invalid} defaultValue={initial} />,
};

export const Bonding = {
  args: { label: 'Bonding', pct: 75 },
  argTypes: { pct: { control: { type: 'range', min: 0, max: 100, step: 1 } } },
  render: props => <ProgressBar {...props} />,
};
export const SymbolLabel = {
  args: { symbol: 'BLAST', bare: false },
  render: props => <Ticker {...props} />,
};
export const Amount = {
  args: { value: '12,345.6789 SUI' },
  render: ({value}) => <AmountFit value={value}>{value}</AmountFit>,
};

export default meta;

export const Save = { render: () => <SaveExample /> };
export const SuiAmount = {
  args: { initial: '', max: 10 },
  argTypes: { max: { control: { type: 'number', min: 1 } } },
  render: props => <AmountExample key={props.initial} {...props} />,
};
