// The Guide's diagrams (1.78, views/guide.js): small inline SVG drawings built here from shared shapes (boxes, arrows,
// bars, a timeline), themed by the page's colours (styles/app.css .gd-*: light and dark), never a remote or inline
// style. Each has a title and a description read by screen readers, and a text version (its steps, in order).
import { fill } from '../lib/guide.js';

const NS = 'http://www.w3.org/2000/svg';
let seq = 0;

function el(tag, attrs = {}, ...children) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs || {})) if (v != null && v !== false) node.setAttribute(k, String(v));
  for (const c of children.flat()) if (c != null) node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return node;
}

// Words cut in lines of about `max` characters.
export function wrap(text, max = 18) {
  const lines = [];
  for (const word of String(text).split(/\s+/)) {
    const last = lines.at(-1);
    if (last && (last + ' ' + word).length <= max) lines[lines.length - 1] = `${last} ${word}`;
    else lines.push(word);
  }
  return lines;
}
// A text, centred on (x, y) by default, its lines one under the other.
function text(x, y, lines, { cls = '', anchor = 'middle', size = 13, gap = 1.25 } = {}) {
  const list = Array.isArray(lines) ? lines : [lines];
  const first = y - ((list.length - 1) * size * gap) / 2;
  return el('text', { x, y: first, class: `gd-t ${cls}`.trim(), 'text-anchor': anchor, 'dominant-baseline': 'middle', 'font-size': size },
    ...list.map((line, i) => el('tspan', { x, dy: i ? size * gap : 0 }, line)));
}
// A box with a title (and a smaller line under it).
function box(x, y, w, h, { title, sub = null, cls = '', max = 18 } = {}) {
  const lines = wrap(title, max);
  const subLines = sub ? wrap(sub, max + 4) : [];
  const total = lines.length * 16 + subLines.length * 14;
  const top = y + h / 2 - total / 2;
  return el('g', { class: `gd-node ${cls}`.trim() },
    el('rect', { x, y, width: w, height: h, rx: 10, class: 'gd-box' }),
    text(x + w / 2, top + (lines.length * 16) / 2, lines, { cls: 'gd-strong', size: 13, gap: 16 / 13 }),
    subLines.length ? text(x + w / 2, top + lines.length * 16 + (subLines.length * 14) / 2, subLines, { cls: 'gd-sub', size: 11, gap: 14 / 11 }) : null);
}
const arrow = (id, x1, y1, x2, y2, cls = '') => el('line', { x1, y1, x2, y2, class: `gd-line ${cls}`.trim(), 'marker-end': `url(#${id})` });
const path = (id, d, cls = '') => el('path', { d, class: `gd-line ${cls}`.trim(), fill: 'none', 'marker-end': `url(#${id})` });

// The drawing: its title and description first (read by screen readers), an arrow head of its own.
function frame(w, h, words, facts, draw) {
  const n = ++seq;
  const ids = { title: `gd-title-${n}`, desc: `gd-desc-${n}`, arrow: `gd-arrow-${n}` };
  const svg = el('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-labelledby': `${ids.title} ${ids.desc}`, class: 'gd-svg', preserveAspectRatio: 'xMidYMid meet' },
    el('title', { id: ids.title }, fill(words.title, facts)),
    el('desc', { id: ids.desc }, fill(words.desc, facts)),
    el('defs', null, el('marker', { id: ids.arrow, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 7, markerHeight: 7, orient: 'auto-start-reverse' },
      el('path', { d: 'M0,0 L10,5 L0,10 z', class: 'gd-head' }))));
  draw(svg, ids.arrow);
  return svg;
}

const DRAW = {
  lifecycle(w, f) {
    const steps = w.steps;
    const alt = steps.map((s, i) => `${s} (${w.where[i]})`).concat(w.ends);
    return {
      alt,
      svg: frame(960, 256, w, f, (svg, a) => {
        const bw = 140;
        const bh = 66;
        const row = (i) => (i < 6 ? 0 : 1);
        const pos = (i) => (i < 6 ? [10 + i * 160, 20] : [10 + (i - 6) * 160, 170]);
        steps.forEach((s, i) => {
          const [x, y] = pos(i);
          const cls = i === 3 || i === 7 ? 'accent' : i === 10 ? 'ok' : '';
          svg.append(box(x, y, bw, bh, { title: s, sub: i === 10 ? w.ends : w.where[i], cls }));
          if (i < steps.length - 1 && row(i) === row(i + 1)) svg.append(arrow(a, x + bw + 2, y + bh / 2, x + 158, y + bh / 2));
        });
        svg.append(path(a, `M ${10 + 5 * 160 + bw / 2} ${20 + bh + 2} C ${10 + 5 * 160 + bw / 2} 150, ${10 + bw / 2} 120, ${10 + bw / 2} 168`));
      }),
    };
  },
  buying(w, f) {
    return {
      alt: [w.question, ...w.kinds.map((k, i) => `${k}: ${w.lines[i]}`)],
      svg: frame(960, 250, w, f, (svg, a) => {
        svg.append(box(360, 10, 240, 50, { title: w.question, cls: 'accent', max: 30 }));
        w.kinds.forEach((k, i) => {
          const x = 20 + i * 235;
          svg.append(path(a, `M 480 62 C 480 100, ${x + 105} 90, ${x + 105} 128`));
          svg.append(box(x, 130, 210, 100, { title: k, sub: w.lines[i], max: 22 }));
        });
      }),
    };
  },
  receiptMode(w, f) {
    return {
      alt: [w.question, `${w.yes}: ${w.manual.join(' ')}`, `${w.no}: ${w.auto.join(' ')}`],
      svg: frame(960, 230, w, f, (svg, a) => {
        svg.append(box(340, 10, 280, 54, { title: w.question, cls: 'accent', max: 34 }));
        svg.append(path(a, 'M 400 66 C 400 110, 230 100, 230 138'));
        svg.append(path(a, 'M 560 66 C 560 110, 730 100, 730 138'));
        svg.append(text(290, 100, w.yes, { cls: 'gd-strong' }), text(670, 100, w.no, { cls: 'gd-strong' }));
        svg.append(box(100, 140, 260, 72, { title: w.manual[0], sub: w.manual[1], max: 30 }));
        svg.append(box(600, 140, 260, 72, { title: w.auto[0], sub: w.auto[1], cls: 'ok', max: 30 }));
      }),
    };
  },
  statuses(w, f) {
    const s = w.states;
    return {
      alt: [...s.slice(0, 5).map((x, i) => (i < 4 ? `${x} →` : x)), `→ ${s.slice(5).join(' / ')}`, `${s[2]} → ${w.off}`],
      svg: frame(960, 280, w, f, (svg, a) => {
        const bw = 130;
        s.slice(0, 5).forEach((x, i) => {
          const px = 10 + i * 150;
          svg.append(box(px, 80, bw, 56, { title: x, cls: i === 0 ? 'muted' : i === 4 ? 'accent' : '' }));
          if (i < 4) svg.append(arrow(a, px + bw + 2, 108, px + 148, 108));
        });
        s.slice(5).forEach((x, i) => {
          const py = 10 + i * 90;
          svg.append(box(800, py, 150, 56, { title: x, cls: i === 0 ? 'ok' : i === 1 ? 'warn' : 'muted' }));
          svg.append(path(a, `M ${10 + 4 * 150 + bw + 2} 108 C 770 108, 770 ${py + 28}, 798 ${py + 28}`));
        });
        svg.append(box(310, 200, 130, 56, { title: w.off, cls: 'bad' }));
        svg.append(arrow(a, 375, 138, 375, 198, 'bad'));
      }),
    };
  },
  approval(w, f) {
    const s = w.steps;
    return {
      alt: [...s, `→ ${w.refused}`],
      svg: frame(960, 220, w, f, (svg, a) => {
        const bw = 140;
        s.forEach((x, i) => {
          const px = 10 + i * 160;
          svg.append(box(px, 30, bw, 56, { title: x, cls: i === 4 ? 'ok' : i === 5 ? 'accent' : '' }));
          if (i < s.length - 1) svg.append(arrow(a, px + bw + 2, 58, px + 158, 58));
        });
        svg.append(box(250, 140, 140, 50, { title: w.refused, cls: 'bad' }));
        svg.append(path(a, 'M 240 88 C 240 120, 300 110, 310 138', 'bad'));
        svg.append(path(a, 'M 400 88 C 400 120, 340 110, 330 138', 'bad'));
      }),
    };
  },
  receiptChain(w, f) {
    return {
      alt: w.steps,
      svg: frame(960, 110, w, f, (svg, a) => {
        w.steps.forEach((x, i) => {
          const px = 10 + i * 240;
          svg.append(box(px, 20, 200, 64, { title: x, cls: i === 0 ? 'accent' : i === 3 ? 'ok' : '', max: 24 }));
          if (i < w.steps.length - 1) svg.append(arrow(a, px + 202, 52, px + 238, 52));
        });
      }),
    };
  },
  month(w, f) {
    const when = w.when.map((x) => fill(x, f));
    return {
      alt: w.steps.map((s, i) => `${s}: ${when[i]}`),
      svg: frame(960, 200, w, f, (svg) => {
        svg.append(el('line', { x1: 30, y1: 100, x2: 930, y2: 100, class: 'gd-axis' }));
        svg.append(el('rect', { x: 30, y: 92, width: 690, height: 16, rx: 8, class: 'gd-band' }));
        const xs = [140, 400, 690, 850];
        w.steps.forEach((s, i) => {
          svg.append(el('circle', { cx: xs[i], cy: 100, r: 9, class: `gd-dot ${i === 2 ? 'warn' : i === 3 ? 'accent' : ''}`.trim() }));
          svg.append(text(xs[i], 46, wrap(s, 22), { cls: 'gd-strong' }));
          svg.append(text(xs[i], 140, wrap(when[i], 24), { cls: 'gd-sub', size: 12 }));
        });
      }),
    };
  },
  lock(w, f) {
    return {
      alt: [`${w.before}: ${w.received} · ${w.left}`, `${w.after}: ${w.received} + ${w.now} · ${w.released}`],
      svg: frame(960, 230, w, f, (svg) => {
        const bar = (y, parts) => {
          let x = 200;
          for (const [width, cls, label] of parts) {
            svg.append(el('rect', { x, y, width, height: 44, class: `gd-seg ${cls}` }));
            svg.append(text(x + width / 2, y + 22, label, { cls: `gd-seg-t ${cls}`, size: 12 }));
            x += width;
          }
        };
        svg.append(text(180, 52, w.before, { cls: 'gd-strong', anchor: 'end' }));
        bar(30, [[400, 'ok', w.received], [330, 'muted', w.left]]);
        svg.append(text(180, 152, w.after, { cls: 'gd-strong', anchor: 'end' }));
        bar(130, [[400, 'ok', w.received], [140, 'accent', w.now], [190, 'warn', w.released]]);
      }),
    };
  },
  amounts(w, f) {
    return {
      alt: [`${w.ordered} = ${w.received} + ${w.left}`, `${w.received} = ${w.invoiced} + ${w.notInvoiced}`],
      svg: frame(960, 200, w, f, (svg) => {
        const row = (y, label, parts) => {
          svg.append(text(180, y + 20, label, { cls: 'gd-strong', anchor: 'end' }));
          let x = 200;
          for (const [width, cls, t] of parts) {
            svg.append(el('rect', { x, y, width, height: 40, class: `gd-seg ${cls}` }));
            if (t) svg.append(text(x + width / 2, y + 20, t, { cls: `gd-seg-t ${cls}`, size: 12 }));
            x += width;
          }
        };
        row(20, w.ordered, [[730, 'muted', '']]);
        row(80, w.received, [[510, 'ok', w.received], [220, 'muted', w.left]]);
        row(140, w.invoiced, [[380, 'accent', w.invoiced], [130, 'warn', w.notInvoiced]]);
      }),
    };
  },
  endings(w, f) {
    return {
      alt: w.ends.map((e, i) => `${e}: ${w.notes[i]}`),
      svg: frame(960, 170, w, f, (svg) => {
        w.ends.forEach((e, i) => {
          svg.append(box(20 + i * 315, 20, 290, 130, { title: e, sub: w.notes[i], cls: ['ok', 'warn', 'muted'][i], max: 30 }));
        });
      }),
    };
  },
  year(w, f) {
    const lang = f.lang === 'fr' ? 'fr-FR' : 'en-GB';
    const start = Number(f.fyStartMonth) || 1;
    const months = Array.from({ length: 12 }, (_, i) => ((start - 1 + i) % 12) + 1);
    const name = (m) => new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, m - 1, 1)));
    return {
      alt: [months.map(name).join(' · '), w.monthly, w.yearEnd, fill(w.due, f)],
      svg: frame(960, 220, w, f, (svg) => {
        months.forEach((m, i) => {
          const x = 20 + i * 76;
          const cls = i >= 10 ? 'warn' : '';
          svg.append(el('g', { class: `gd-node ${cls}`.trim() }, el('rect', { x, y: 60, width: 70, height: 50, rx: 8, class: 'gd-box' }), text(x + 35, 85, name(m), { cls: 'gd-strong' })));
          svg.append(el('circle', { cx: x + 62, cy: 120, r: 5, class: 'gd-dot accent' }));
        });
        svg.append(text(20, 30, w.monthly, { cls: 'gd-sub', anchor: 'start', size: 12 }));
        svg.append(el('line', { x1: 780, y1: 150, x2: 930, y2: 150, class: 'gd-line warn' }));
        svg.append(text(855, 170, wrap(w.yearEnd, 26), { cls: 'gd-sub', size: 12 }));
        svg.append(text(892, 36, wrap(fill(w.due, f), 18), { cls: 'gd-strong warn', size: 12 }));
      }),
    };
  },
  services(w, f) {
    return {
      alt: [`${w.service} → ${w.poBoost}: ${w.days}`, `${w.poBoost} → ${w.talentia}: ${w.receipts}`, `${w.poBoost} → ${w.service}: ${w.results}`, `${w.talentia} → ${w.service}: ${w.snapshot}`],
      svg: frame(960, 230, w, f, (svg, a) => {
        svg.append(box(20, 70, 200, 70, { title: w.service, cls: 'accent' }));
        svg.append(box(380, 70, 200, 70, { title: w.poBoost }));
        svg.append(box(740, 70, 200, 70, { title: w.talentia, cls: 'ok' }));
        svg.append(arrow(a, 222, 90, 378, 90), text(300, 72, w.days, { cls: 'gd-sub', size: 12 }));
        svg.append(arrow(a, 378, 122, 222, 122), text(300, 142, w.results, { cls: 'gd-sub', size: 12 }));
        svg.append(arrow(a, 582, 105, 738, 105), text(660, 88, w.receipts, { cls: 'gd-sub', size: 12 }));
        svg.append(path(a, 'M 840 142 C 840 210, 120 210, 120 142'), text(480, 200, w.snapshot, { cls: 'gd-sub', size: 12 }));
      }),
    };
  },
};
export const DIAGRAM_IDS = Object.freeze(Object.keys(DRAW));

// Diagram `id` with its words (`words`: the language's DIAGRAMS[id]) and the organization's facts: { svg, alt } or null.
export function diagram(id, words, facts) {
  return DRAW[id] && words ? DRAW[id](words, facts) : null;
}
