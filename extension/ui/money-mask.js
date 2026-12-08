// Amounts hidden for demos (1.45): the ghost button by the language switch blurs every amount of money PO Boost shows
// (lists, cards, dialogs, charts, messages, tooltips, the fields that take an amount), percentages, quantities, dates and
// names staying clear. Kept in this browser (localStorage), so a reload during a demo keeps them hidden; PO Boost's own demo
// keeps it in its page storage, with its data (app.js, 1.64.4). It only hides what is on screen: copies and exported files
// keep the amounts.
//
// While on, the page is watched (MutationObserver) and each amount is marked before the browser draws it: it gets a span
// of its own (only its glyphs are blurred, never the box around it), or, in an SVG text (a chart's scale), that text. A native tooltip (`title`) cannot be blurred: its amounts read ••• until hiding stops. The marks
// stay when it stops; only `html.pb-masked` blurs them (styles/app.css).
import { moneyRanges, maskMoney } from '../lib/money-mask.js';

export const MASK_KEY = 'po-boost.hideMoney';
const MARK = 'pb-money';
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TITLE']);
const SVG_NS = 'http://www.w3.org/2000/svg';

export function createMoneyMask({ root = globalThis.document?.body, storage = globalThis.localStorage, onChange = () => {} } = {}) {
  let on = false;
  let observer = null;

  const marked = (el) => !!el?.closest?.(`.${MARK}`);

  function markText(node) {
    const parent = node.parentNode;
    if (!parent || SKIP.has(parent.nodeName)) return;
    // A mark whose text changed: dropped once it holds no amount (a chart's scale drawn again).
    if (parent.classList?.contains(MARK)) {
      if (moneyRanges(parent.textContent).length) return;
      parent.classList.remove(MARK);
    }
    const text = node.data;
    const ranges = moneyRanges(text);
    if (!ranges.length || marked(parent)) return;
    // A chart's text (SVG): the whole of it.
    if (parent.namespaceURI === SVG_NS) {
      parent.classList.add(MARK);
      return;
    }
    const doc = node.ownerDocument;
    const parts = doc.createDocumentFragment();
    let at = 0;
    for (const [start, end] of ranges) {
      if (start > at) parts.append(doc.createTextNode(text.slice(at, start)));
      const span = doc.createElement('span');
      span.className = MARK;
      span.textContent = text.slice(start, end);
      parts.append(span);
      at = end;
    }
    if (at < text.length) parts.append(doc.createTextNode(text.slice(at)));
    parent.replaceChild(parts, node);
  }

  // A native tooltip: its amounts read ••• (the text as written kept, to give back).
  function markTitle(el) {
    const title = el.getAttribute('title');
    if (title == null) return;
    if (el.hasAttribute('data-pb-title') && title === maskMoney(el.getAttribute('data-pb-title'))) return;
    const masked = maskMoney(title);
    if (masked === title) {
      el.removeAttribute('data-pb-title');
      return;
    }
    el.setAttribute('data-pb-title', title);
    el.setAttribute('title', masked);
  }

  function scan(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      markText(node);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (SKIP.has(node.nodeName)) return;
      if (node.hasAttribute('title')) markTitle(node);
    }
    for (const el of node.querySelectorAll?.('[title]') || []) markTitle(el);
    const walker = node.ownerDocument.createTreeWalker(node, 4);
    const texts = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t);
    for (const t of texts) markText(t);
  }

  function onMutations(records) {
    for (const r of records) {
      if (r.type === 'childList') r.addedNodes.forEach(scan);
      else if (r.type === 'characterData') markText(r.target);
      else if (r.type === 'attributes') markTitle(r.target);
    }
  }

  function start() {
    root.ownerDocument.documentElement.classList.add('pb-masked');
    scan(root);
    observer = new MutationObserver(onMutations);
    observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['title'] });
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    root.ownerDocument.documentElement.classList.remove('pb-masked');
    for (const el of root.querySelectorAll('[data-pb-title]')) {
      el.setAttribute('title', el.getAttribute('data-pb-title'));
      el.removeAttribute('data-pb-title');
    }
  }

  function set(next) {
    next = !!next;
    if (next === on) return;
    on = next;
    if (on) start();
    else stop();
    try {
      if (on) storage?.setItem(MASK_KEY, '1');
      else storage?.removeItem(MASK_KEY);
    } catch { /* this page only */ }
    onChange(on);
  }

  let kept = false;
  try { kept = storage?.getItem(MASK_KEY) === '1'; } catch { /* not kept */ }
  if (kept && root) set(true);

  return {
    get on() { return on; },
    set,
    toggle: () => set(!on),
  };
}
