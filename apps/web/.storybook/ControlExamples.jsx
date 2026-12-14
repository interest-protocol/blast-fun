import React, { useEffect, useRef, useState, useId } from 'react';
import { KitButton } from '#web/components/blast-ui/kit/KitButton.tsx';
import { FieldBox, FieldBoxInput } from '#web/components/blast-ui/kit/Field.tsx';
import { AMOUNT_REFUSALS, parseTradeAmount } from '#web/components/launchpad/trade/amount.ts';
import './control-examples.css';

export function SaveExample() {
  const [status, setStatus] = useState('idle');
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const save = () => {
    if (status !== 'idle') return;
    setStatus('busy');
    timer.current = setTimeout(() => {
      setStatus('done');
      timer.current = setTimeout(() => setStatus('idle'), 1400);
    }, 850);
  };
  return (
    <KitButton variant="primary" className="save-example" status={status} onClick={save}>
      <span aria-live="polite">{ { idle: 'Save', busy: 'Saving…', done: 'Saved' }[status] }</span>
    </KitButton>
  );
}

function amountError(value, max) {
  if (!value) return '';
  const input = parseTradeAmount(value, 9);
  if (!input.ok) return AMOUNT_REFUSALS[input.reason];
  const limit = parseTradeAmount(String(max), 9);
  if (!limit.ok || input.atomic > limit.atomic) return 'Enter ' + max + ' SUI or less.';
  return '';
}

export function AmountExample({ max = 10, initial = '' }) {
  const [value, setValue] = useState(initial);
  const id = useId();
  const error = amountError(value, max);
  return (
    <div className="amount-example">
      <div className="amount-heading">
        <label htmlFor={id}>Amount</label>
        <span id={id+'-max'}>Max {max} SUI</span>
      </div>
      <FieldBox num element="div" className="amount-control">
        <FieldBoxInput id={id} aria-label="Amount in SUI" placeholder="0.00" inputMode="decimal"
          aria-invalid={Boolean(error)} aria-describedby={id + (error ? '-error' : '-max')}
          value={value} onChange={event => setValue(event.target.value)} />
        <span>SUI</span>
      </FieldBox>
      <div role="status" id={id+'-error'}>{error}</div>
    </div>
  );
}
