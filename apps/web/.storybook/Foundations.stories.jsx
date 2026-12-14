import { useLayoutEffect, useRef, useState } from 'react';
import { LaneExample } from '#web/components/blast-ui/blocks/home/desktop/example-lanes.tsx';
import { RowsExample } from '#web/components/blast-ui/blocks/home/phone/example-phone-lists.tsx';
import { capturedLanes } from './home-snapshot.mjs';

const meta = { title: 'Foundations' };
export default meta;

const colors = ['bg', 'card', 'ink', 'market-detail', 'pink-text', 'up', 'down'];
const coins = capturedLanes[0][2].slice(0, 2);
const rows = coins.map(coin => ({coin, lane:'new'}));

function TypeSample({ phone }) {
  const block = useRef(null);
  const [values, setValues] = useState([]);
  useLayoutEffect(() => {
    const labels = [
      ['Lane', '.lane-h'], ['Ticker', phone ? '.lr-tk' : '.lr2-l1 > b'],
      ['Market cap', '.lr-mc'], ['24h change', '.k-delta'], ['Details', '.k-row-sub'],
    ];
    function measure() {
      const current = [];
      for (const [label, selector] of labels) {
        const element = block.current.querySelector(selector);
        if (!element) continue;
        const css = getComputedStyle(element);
        current.push([label, css.fontSize, css.lineHeight, css.fontWeight]);
      }
      setValues(current);
    }
    const observer = new ResizeObserver(measure);
    observer.observe(block.current);
    return () => observer.disconnect();
  }, [phone]);
  return <section style={{minWidth:0, display:"grid", gridRow:"span 3", gridTemplateRows:"subgrid", rowGap:8, alignItems:"start"}}>
    <h3>{phone ? 'Phone' : 'Desktop'}</h3>
    <div ref={block}>
      {phone ? <RowsExample rows={rows}/> : <LaneExample lane="new" title="New" coins={coins}/>}
    </div>
    <table style={{width:'100%', tableLayout:'fixed', textAlign:'left', fontSize:14, lineHeight:2, fontVariantNumeric:'tabular-nums'}}>
      <colgroup><col style={{width:'34%'}}/><col/><col/><col/></colgroup>
      <thead><tr>{['Role', 'Size', 'Line', 'Weight'].map(title => <th key={title}>{title}</th>)}</tr></thead>
      <tbody>{values.map(([label, size, line, weight]) => <tr key={label}>
        <td>{label}</td><td>{size}</td><td>{line}</td><td>{weight}</td>
      </tr>)}</tbody>
    </table>
  </section>;
}

export const Home = {
  name: 'Home theme and type',
  render: () => <div style={{maxWidth:920, margin:'24px auto'}}>
    <h2>Home theme and type</h2>
    <p>Switch themes in the toolbar. Sizes and weights below are measured from the rendered rows.</p>
    <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit,minmax(112px,1fr))', gap:12}}>
      {colors.map(token => <div key={token}>
        <div style={{height:52, borderRadius:8, background:'var(--' + token + ')', border:'1px solid var(--hair-2)'}}/>
        <code style={{fontSize:12}}>--{token}</code>
      </div>)}
    </div>
    <div style={{display:'grid', gap:32, gridTemplateColumns:'repeat(auto-fit,minmax(min(100%,360px),1fr))'}}>
      <TypeSample/><TypeSample phone/>
    </div>
  </div>,
};
