// Charts for the Finance pages: columns stacked by part month by month (SVG), horizontal bars and a ring of parts.
// SVG is built through DOM calls, never markup; colours come from a class per part (lib/insights.js PARTS, "Charts" in
// styles/app.css), sizes from attributes or the CSSOM. The pointer resting on a column, bar or ring part shows its
// figures (`data-tip`, ui/tooltip.js); screen readers get each chart's label and its figures as a table.
import { h, saidWith } from './dom.js';

const SVG = 'http://www.w3.org/2000/svg';

function s(tag, attrs = {}, ...children) {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null && v !== false) el.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null) el.append(typeof c === 'string' ? document.createTextNode(c) : c);
  return el;
}

// A round top for an axis holding `n`: 1, 2, 2.5 or 5 times a power of ten.
function niceMax(n) {
  if (!(n > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => n <= v + 1e-9);
}

// The figures as a table, for screen readers only.
function srTable(caption, head, rows) {
  return h('table', { class: 'sr-only' }, h('caption', null, caption),
    h('thead', null, h('tr', null, ...head.map((x) => (x ? h('th', { scope: 'col' }, x) : h('td'))))),
    h('tbody', null, ...rows.map((r) => h('tr', null, ...r.map((x, i) => (i === 0 ? h('th', { scope: 'row' }, x) : h('td', null, x)))))));
}

// The parts a chart shows, each with its colour: a legend.
export function legend(parts) {
  return h('ul', { class: 'ch-legend' }, ...parts.map((p) => h('li', { class: `part-${p.id}` }, h('span', { class: 'sw', 'aria-hidden': 'true' }), p.label)));
}

// Columns stacked by part, drawn at the width they have (again when it changes), so that text keeps its size.
// `buckets`: [{ key, label (under the column), title (in full), values: { part: amount }, total, tip }]; `parts`:
// [{ id, label }] from the bottom up; `short(n)`: an amount on the axis; `full(n)`: in the table. `previous` (1.66, the
// overview compared with last year): a quieter series, { label, values: [an amount per bucket] }, outlined beside each
// column and a column of the table. `onOpen(bucket)` (1.66, the drill-down): a column is a button (click, Enter or Space;
// `bucket.openLabel` its name), the chart a group of them.
export function columnChart({ buckets, parts, short, full, label, totalLabel, testId = 'chart-col', height = 240, previous = null, onOpen = null }) {
  const table = srTable(label, ['', ...parts.map((p) => p.label), totalLabel, ...(previous ? [previous.label] : [])],
    buckets.map((b, i) => [b.title, ...parts.map((p) => full(b.values[p.id] || 0)), full(b.total), ...(previous ? [full(previous.values[i] || 0)] : [])]));
  const fig = h('figure', { class: 'chart-fig' }, table);
  let drawn = 0;
  const observer = new ResizeObserver((entries) => {
    const width = Math.floor(entries[0]?.contentRect.width || 0);
    if (width < 120 || width === drawn) return;
    drawn = width;
    fig.replaceChildren(columns({ buckets, parts, short, full, label, testId, W: width, H: height, previous, onOpen }), table);
  });
  observer.observe(fig);
  return fig;
}

function columns({ buckets, parts, short, full, label, testId, W, H, previous, onOpen }) {
  const [left, right, top, bottom] = [62, 8, 12, 28];
  const plotW = W - left - right;
  const plotH = H - top - bottom;
  const max = niceMax(Math.max(0, ...buckets.map((b) => b.total), ...(previous?.values || [])));
  const step = plotW / Math.max(1, buckets.length);
  // With a previous series: two narrower bars, the previous one first.
  const bar = previous ? Math.max(3, Math.min(28, step * 0.34)) : Math.max(4, Math.min(56, step * 0.6));
  const y = (v) => top + plotH - (v / max) * plotH;
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: 'chart columns', role: onOpen ? 'group' : 'img', 'aria-label': label, focusable: 'false' });
  for (let i = 0; i <= 4; i += 1) {
    const v = (max / 4) * i;
    svg.append(s('line', { x1: left, x2: W - right, y1: y(v), y2: y(v), class: i === 0 ? 'ch-axis' : 'ch-grid' }),
      s('text', { x: left - 8, y: y(v) + 4, class: 'ch-tick', 'text-anchor': 'end' }, short(v)));
  }
  // Every month named while there is room (about 44 pixels each); else one in two, three…
  const every = Math.max(1, Math.ceil(buckets.length / Math.max(1, Math.floor(plotW / 44))));
  buckets.forEach((b, i) => {
    const mid = left + i * step + step / 2;
    const x = previous ? mid + 1 : mid - bar / 2;
    const col = s('g', {
      class: `ch-col${onOpen ? ' open' : ''}`, 'data-tip': b.tip, 'data-testid': testId, 'data-key': b.key,
      ...(onOpen ? { role: 'button', tabindex: 0, 'aria-label': saidWith(full(b.total), b.openLabel || b.title) } : {}),
    });
    if (onOpen) {
      col.addEventListener('click', () => onOpen(b));
      col.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        e.preventDefault();
        onOpen(b);
      });
    }
    col.append(s('rect', { x: left + i * step, y: top, width: step, height: plotH, class: 'ch-hit' }));
    const was = previous?.values[i] || 0;
    if (was > 0) {
      col.append(s('rect', { x: mid - 1 - bar + 0.5, y: y(was) + 0.5, width: Math.max(1, bar - 1), height: Math.max(0.75, y(0) - y(was) - 0.5), class: 'ch-prev', 'data-testid': 'chart-prev' }));
    }
    let base = 0;
    for (const p of parts) {
      const v = b.values[p.id] || 0;
      if (v <= 0) continue;
      col.append(s('rect', { x, y: y(base + v), width: bar, height: Math.max(0.75, y(base) - y(base + v)), class: `ch-part part-${p.id}` }));
      base += v;
    }
    if (i % every === 0) col.append(s('text', { x: previous ? mid : x + bar / 2, y: H - 9, class: 'ch-label', 'text-anchor': 'middle' }, b.label));
    svg.append(col);
  });
  return svg;
}

// One bar per row, made of its parts; the largest row fills the width. `rows`: [{ key, label, values, total, value (the
// figure shown), tip, href (where its name leads, if anywhere), onOpen (1.66: the figure a button opening its POs, named
// `openLabel`) }].
export function barList({ rows, parts, label, testId }) {
  const max = Math.max(0, ...rows.map((r) => r.total));
  return h('ul', { class: 'hbars', 'aria-label': label },
    ...rows.map((r) => {
      const track = h('span', { class: 'hb-track', 'aria-hidden': 'true' });
      for (const p of parts) {
        const v = r.values[p.id] || 0;
        if (v <= 0 || !(max > 0)) continue;
        const seg = h('span', { class: `hb-seg part-${p.id}` });
        seg.style.width = `${(v / max) * 100}%`;
        track.append(seg);
      }
      return h('li', { class: `hb-row${r.others ? ' others' : ''}`, 'data-tip': r.tip, 'data-testid': testId, 'data-key': r.key },
        r.href ? h('a', { class: 'hb-label', href: r.href }, r.label) : h('span', { class: 'hb-label' }, r.label),
        r.onOpen ? h('button', { type: 'button', class: 'hb-value hb-open', 'aria-label': r.openLabel ? saidWith(r.value, r.openLabel) : null, 'data-testid': `${testId}-open`, onclick: () => r.onOpen(r) }, r.value)
          : h('span', { class: 'hb-value' }, r.value), track);
    }));
}

// A ring of parts around a figure. `parts`: [{ id, label, value, tip, onOpen (1.66: a click opens its POs; the keyboard
// reaches them through the list beside it) }] (those at zero are left out).
export function ring({ parts, center, sub, label, valueLabel, full }) {
  const R = 54;
  const C = 2 * Math.PI * R;
  const shown = parts.filter((p) => p.value > 0);
  const sum = shown.reduce((a, p) => a + p.value, 0);
  const gap = shown.length > 1 ? 2 : 0;
  const svg = s('svg', { viewBox: '0 0 140 140', class: 'chart ring', role: 'img', 'aria-label': label, focusable: 'false' },
    s('circle', { cx: 70, cy: 70, r: R, class: 'ring-track' }));
  let at = 0;
  for (const p of shown) {
    const len = (p.value / sum) * C;
    const part = s('circle', {
      cx: 70, cy: 70, r: R, class: `ring-part part-${p.id}${p.onOpen ? ' open' : ''}`, transform: 'rotate(-90 70 70)', 'data-tip': p.tip, 'data-testid': 'ring-part', 'data-part': p.id,
      'stroke-dasharray': `${Math.max(0.5, len - gap)} ${C - Math.max(0.5, len - gap)}`, 'stroke-dashoffset': String(-at),
    });
    if (p.onOpen) part.addEventListener('click', () => p.onOpen(p));
    svg.append(part);
    at += len;
  }
  // A long line under the figure takes two: on one, it would run over the ring.
  const cut = String(sub).length > 12 ? String(sub).lastIndexOf(' ') : -1;
  const subs = cut > 0 ? [String(sub).slice(0, cut + 1), String(sub).slice(cut + 1)] : [sub];
  svg.append(s('text', { x: 70, y: subs.length > 1 ? 66 : 70, class: 'ring-center', 'text-anchor': 'middle' }, center),
    s('text', { x: 70, y: subs.length > 1 ? 82 : 88, class: 'ring-sub', 'text-anchor': 'middle' }, ...subs.map((x, i) => s('tspan', { x: 70, dy: i ? 13 : 0 }, x))));
  return h('figure', { class: 'ring-fig' }, svg, srTable(label, ['', valueLabel], shown.map((p) => [p.label, full(p.value)])));
}
