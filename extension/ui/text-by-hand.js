// PO Boost's own texts that someone changed in Talentia (1.98): what they wrote is shown, and replaced or deleted only once
// the user says so.
import { h } from './dom.js';
import { confirmDialog } from './components.js';
import { t, tn } from '../lib/i18n.js';

const SHOWN = 12;

export function handLinesNode(lines) {
  const more = lines.length - SHOWN;
  return h('span', { 'data-testid': 'by-hand-lines', style: { display: 'block', margin: '8px 0', padding: '4px 10px', borderLeft: '3px solid currentColor', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' } },
    lines.slice(0, SHOWN).join('\n') + (more > 0 ? `\n${tn('byHand.more', more)}` : ''));
}

export const askByHand = ({ po, lines, remove = false }) => confirmDialog({
  title: t('byHand.title', { po }), danger: true, confirmLabel: t(remove ? 'byHand.delete' : 'byHand.replace'),
  text: h('span', null, t('byHand.text'), handLinesNode(lines), t(remove ? 'byHand.lostDelete' : 'byHand.lost')),
});

// `run(accept)` tried, then again for each text changed by hand it meets that the user agrees to lose. Resolves to what it
// gave, or null when the user keeps the text.
export async function askingByHand(run, { po, remove = false }) {
  let accept = null;
  for (;;) {
    try {
      return await run(accept);
    } catch (err) {
      if (err?.code !== 'byHand') throw err;
      if (!(await askByHand({ po, lines: err.lines, remove }))) return null;
      accept = err.text;
    }
  }
}
