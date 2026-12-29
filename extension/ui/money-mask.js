// Amounts hidden for demos (1.45): the ghost button by the language switch blurs every amount of money PO Boost shows
// (lists, cards, dialogs, charts, messages, tooltips, the fields that take an amount), percentages, quantities, dates and
// names staying clear. Kept in this browser (localStorage), so a reload during a demo keeps them hidden; PO Boost's own demo
// keeps it in its page storage, with its data (app.js, 1.64.4). It only hides what is on screen: copies and exported files
// keep the amounts.
//
// While on, the page is watched (MutationObserver) and each amount is marked before the browser draws it: it gets a span
// of its own (only its glyphs are blurred, never the box around it), or, in an SVG text (a chart's scale), that text. A native tooltip (`title`) and a name
// said to screen readers (`aria-label`, 1.98) cannot be blurred: their amounts read ••• until hiding stops. The marks
// stay when it stops; only `html.pb-masked` blurs them (styles/app.css).
import { moneyRanges, maskMoney } from '../lib/money-mask.js';

export const MASK_KEY = 'po-boost.hideMoney';
const MARK = 'pb-money';
const SKIP = new Set(['SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'TITLE']);
// The attributes that can say an amount, and where each one's words as written are kept meanwhile.
const SAID = { title: 'data-pb-title', 'aria-label': 'data-pb-label' };
const SAID_ANYWHERE = Object.keys(SAID).map((a) => `[${a}]`).join();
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

  // A native tooltip or a name: its amounts read ••• (the text as written kept, to give back).
  function markSaid(el, attr) {
    const said = el.getAttribute(attr);
    if (said == null) return;
    const own = SAID[attr];
    if (el.hasAttribute(own) && said === maskMoney(el.getAttribute(own))) return;
    const masked = maskMoney(said);
    if (masked === said) {
      el.removeAttribute(own);
      return;
    }
    el.setAttribute(own, said);
    el.setAttribute(attr, masked);
  }
  const markAllSaid = (el) => { for (const attr of Object.keys(SAID)) markSaid(el, attr); };

  function scan(node) {
    if (!node) return;
    if (node.nodeType === 3) {
      markText(node);
      return;
    }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    if (node.nodeType === 1) {
      if (SKIP.has(node.nodeName)) return;
      markAllSaid(node);
    }
    for (const el of node.querySelectorAll?.(SAID_ANYWHERE) || []) markAllSaid(el);
    const walker = node.ownerDocument.createTreeWalker(node, 4);
    const texts = [];
    for (let t = walker.nextNode(); t; t = walker.nextNode()) texts.push(t);
    for (const t of texts) markText(t);
  }

  function onMutations(records) {
    for (const r of records) {
      if (r.type === 'childList') r.addedNodes.forEach(scan);
      else if (r.type === 'characterData') markText(r.target);
      else if (r.type === 'attributes') markSaid(r.target, r.attributeName);
    }
  }

  function start() {
    root.ownerDocument.documentElement.classList.add('pb-masked');
    scan(root);
    observer = new MutationObserver(onMutations);
    observer.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: Object.keys(SAID) });
  }

  function stop() {
    observer?.disconnect();
    observer = null;
    root.ownerDocument.documentElement.classList.remove('pb-masked');
    for (const [attr, own] of Object.entries(SAID)) {
      for (const el of root.querySelectorAll(`[${own}]`)) {
        el.setAttribute(attr, el.getAttribute(own));
        el.removeAttribute(own);
      }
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
