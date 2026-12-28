// Which popup about the configuration link is due (1.96, extension/lib/org-prompts.js): one a day at most, what stops the
// updates first, and the advice to ask for a link a month after a setup without one.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { linkPromptDue, promptNoted, promptShown, promptFree, GAP_MS, NEED_MS, NONE_MS } from '../../../extension/lib/org-prompts.js';

const NOW = Date.parse('2026-12-20T08:00:00Z');
const URL_A = 'https://settings.example.test/a.json';
const URL_B = 'https://settings.example.test/b.json';
const org = (kind, extra = {}) => ({ sources: [{ id: 'base', role: 'base', kind, ...(kind === 'link' ? { url: URL_A } : {}) }], ...extra });
const link = (url, need) => ({ source: { kind: 'link', url }, record: { need } });
const kindOf = (o) => linkPromptDue({ prompts: null, links: [], now: NOW, ...o })?.kind ?? null;

describe('the popup due about the configuration link', () => {
  it('asks for a key first, then the site, then what needs an agreement', () => {
    const o = org('link');
    const links = [link(URL_A, 'confirm'), link(URL_B, 'key')];
    assert.deepEqual(linkPromptDue({ org: o, links, prompts: null, now: NOW }), { kind: 'key', links: [links[1]], ids: [`key:${URL_B}`] });
    assert.equal(kindOf({ org: o, links: [link(URL_A, 'confirm'), link(URL_B, 'site')] }), 'site');
    assert.equal(kindOf({ org: o, links: [link(URL_A, '')] }), null);
  });

  it('advises asking for a link only for settings that came without one', () => {
    for (const kind of ['file', 'paste', 'manual']) assert.equal(kindOf({ org: org(kind) }), 'none', kind);
    for (const kind of ['link', 'build', 'demo']) assert.equal(kindOf({ org: org(kind) }), null, kind);
    assert.equal(kindOf({ org: org('file', { demo: true }) }), null);
  });

  it('proposes the link IT gave instead of that advice, after what stops the updates', () => {
    assert.deepEqual(linkPromptDue({ org: org('file'), links: [], prompts: null, given: URL_B, now: NOW }), { kind: 'given', ids: [`given:${URL_B}`], links: [], link: URL_B });
    assert.equal(kindOf({ org: org('link'), links: [link(URL_A, 'key')], given: URL_B }), 'key');
    const shown = promptShown(null, [`given:${URL_B}`], NOW);
    assert.equal(kindOf({ org: org('file'), given: URL_B, prompts: shown, now: NOW + NONE_MS - 1 }), null);
    assert.equal(kindOf({ org: org('file'), given: URL_B, prompts: shown, now: NOW + NONE_MS }), 'given');
  });

  it('shows no two popups in a day, and the same one again after a week or 30 days', () => {
    const after = promptShown(null, ['none'], NOW);
    assert.equal(promptFree(after, NOW + GAP_MS - 1), false);
    // Another need the same day waits, and shows the next one.
    const need = { org: org('file'), links: [link(URL_B, 'key')], prompts: after };
    assert.equal(kindOf({ ...need, now: NOW + GAP_MS - 1 }), null);
    assert.equal(kindOf({ ...need, now: NOW + GAP_MS }), 'key');
    assert.equal(kindOf({ org: org('file'), prompts: after, now: NOW + NONE_MS - 1 }), null);
    assert.equal(kindOf({ org: org('file'), prompts: after, now: NOW + NONE_MS }), 'none');
    const asked = promptShown(null, [`key:${URL_A}`], NOW);
    const same = { org: org('link'), links: [link(URL_A, 'key')], prompts: asked };
    assert.equal(kindOf({ ...same, now: NOW + NEED_MS - 1 }), null);
    assert.equal(kindOf({ ...same, now: NOW + NEED_MS }), 'key');
  });

  it('a setup made without a link holds back the advice, not the other popups', () => {
    const noted = promptNoted(null, ['none'], NOW);
    assert.equal(promptFree(noted, NOW), true);
    assert.equal(kindOf({ org: org('manual'), prompts: noted, now: NOW + NONE_MS - 1 }), null);
    assert.equal(kindOf({ org: org('manual'), prompts: noted, now: NOW + NONE_MS }), 'none');
  });

  it('a clock put back does not hold popups back', () => {
    assert.equal(kindOf({ org: org('file'), prompts: promptShown(null, ['none'], NOW + NONE_MS) }), 'none');
  });
});
