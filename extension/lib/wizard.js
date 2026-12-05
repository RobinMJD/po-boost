// The guided way to create a purchase order (views/new-po.js): a start (from scratch, a draft, a template or a PO
// already bought), then one step per part of the form, then the review. Which step each field is on, and where a draft
// opens. Settings' createMode: 'guided' (the default) or 'page' (the whole form on one page).

import { isEmptyDraft } from './model.js';

export const CREATE_MODES = Object.freeze(['guided', 'page']);
export const DEFAULT_CREATE_MODE = 'guided';
export const createModeOf = (settings) => (CREATE_MODES.includes(settings?.createMode) ? settings.createMode : DEFAULT_CREATE_MODE);

// The steps after the start, in order; the review (and sending) comes after the last one.
export const STEPS = Object.freeze(['supplier', 'order', 'lines']);
export const isStep = (step) => step === 'start' || STEPS.includes(step);

// The step a field of the form (lib/model.js validateDraft's `field`) is on.
export function stepOfField(field) {
  const f = String(field || '');
  if (f === 'supplier') return 'supplier';
  if (f === 'linesSplit' || f === 'lines' || f.startsWith('lines.')) return 'lines';
  return 'order';
}

// What blocks sending, step by step: { supplier, order, lines } counts of `blocking` issues.
export function stepCounts(blocking) {
  const out = Object.fromEntries(STEPS.map((s) => [s, 0]));
  for (const issue of blocking || []) out[stepOfField(issue.field)] += 1;
  return out;
}

// Where a draft opens: the start for an empty one; else its first step with something left to do; else, all done,
// the order for a copy (its description and date usually change) or the lines (ready to review).
export function landingStep(draft, blocking) {
  if (isEmptyDraft(draft)) return 'start';
  const counts = stepCounts(blocking);
  return STEPS.find((s) => counts[s]) || (draft?.copiedFrom ? 'order' : STEPS.at(-1));
}

// The step after `step` (null after the last: the review), and the one before (null before the start).
export const nextStep = (step) => (step === 'start' ? STEPS[0] : STEPS[STEPS.indexOf(step) + 1] ?? null);
export const previousStep = (step) => (step === STEPS[0] ? 'start' : STEPS.includes(step) ? STEPS[STEPS.indexOf(step) - 1] : null);

// What a search on the start screen keeps: every word of `query` somewhere in `text` (accents and case ignored).
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export function matchesQuery(text, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = fold(text);
  return words.every((w) => hay.includes(w));
}
