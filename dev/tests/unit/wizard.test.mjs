// extension/lib/wizard.js: the guided creation's steps, where a draft opens, the start screen's search.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createModeOf, STEPS, isStep, stepOfField, stepCounts, landingStep, nextStep, previousStep, matchesQuery,
} from '../../../extension/lib/wizard.js';
import { newDraft, validateDraft, blockingIssues } from '../../../extension/lib/model.js';

const blockingOf = (d) => blockingIssues(validateDraft(d));

describe('wizard', () => {
  it('is guided unless the user chose one page', () => {
    assert.equal(createModeOf({}), 'guided');
    assert.equal(createModeOf({ createMode: 'page' }), 'page');
    assert.equal(createModeOf({ createMode: 'nonsense' }), 'guided');
  });

  it('puts each field on its step, and goes from the start to the review', () => {
    assert.deepEqual(['supplier', 'description', 'company', 'realizationDate', 'linesSplit', 'lines.2.unitPrice'].map(stepOfField),
      ['supplier', 'order', 'order', 'order', 'lines', 'lines']);
    assert.deepEqual([nextStep('start'), nextStep('supplier'), nextStep('order'), nextStep('lines')], ['supplier', 'order', 'lines', null]);
    assert.deepEqual([previousStep('start'), previousStep('supplier'), previousStep('lines')], [null, 'start', 'order']);
    assert.deepEqual([isStep('start'), isStep('lines'), isStep('send'), isStep('')], [true, true, false, false]);
    assert.deepEqual(STEPS, ['supplier', 'order', 'lines']);
  });

  it('opens an empty draft on the start, another on its first step left to do, a complete one on its lines, a copy on its order', () => {
    const empty = newDraft({ company: '100001' });
    assert.equal(landingStep(empty, blockingOf(empty)), 'start');
    const started = { ...empty, supplier: { code: 'F1', label: 'North' } };
    assert.equal(landingStep(started, blockingOf(started)), 'order');
    assert.deepEqual(Object.keys(stepCounts(blockingOf(started))), STEPS);
    assert.equal(stepCounts(blockingOf(started)).supplier, 0);
    assert.ok(stepCounts(blockingOf(started)).lines > 0);
    const lines = { ...started, description: 'Data', lines: [{ description: 'x' }] };
    assert.equal(landingStep(lines, [{ field: 'lines.0.quantity' }]), 'lines');
    assert.equal(landingStep(lines, []), 'lines', 'complete: ready to review');
    assert.equal(landingStep({ ...lines, copiedFrom: { kind: 'template', label: 'T' } }, []), 'order', 'a copy: its description and date first');
  });

  it('finds every word of a search, accents and case ignored', () => {
    assert.equal(matchesQuery('PO 95962 · Prestations Société Générale', 'societe 9596'), true);
    assert.equal(matchesQuery('PO 95962', 'north'), false);
    assert.equal(matchesQuery('anything', '   '), true);
  });
});
