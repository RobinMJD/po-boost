// The organization's article guide (1.88, extension/lib/article-guide.js): which budget heading each Talentia article is for,
// found for a company and by its words.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { articleGuideFor, articleGuideForAny, guideEntry, guideGroups, guideLabels, matchesQuery } from '../../../extension/lib/article-guide.js';

const guide = {
  title: 'Budget categories', source: 'Controlling', companies: ['999001'],
  articles: [
    { article: 'TEST-B', category: 'TEST-CAT-10', heading: '10.1 Telecoms', description: 'Mobile lines.' },
    { article: 'TEST-ARTICLE', category: 'TEST-CAT-01', heading: '2.1 Fees, IT', description: 'Développement logiciel.' },
    { article: 'TEST-A', category: '', heading: '2.1 Fees, IT', description: '' },
  ],
};
const org = { articleGuide: guide, lineLists: [{ field: 'item', items: [{ code: 'TEST-A', label: 'Alpha services' }] }, { field: 'unit', items: [{ code: 'TEST-B', label: 'Days' }] }] };

describe('article guide', () => {
  it('is for the companies it names, all when it names none', () => {
    assert.equal(articleGuideFor(org, '999001'), guide);
    assert.equal(articleGuideFor(org, ' 999001 '), guide);
    assert.equal(articleGuideFor(org, '999002'), null);
    assert.equal(articleGuideFor(org, ''), null);
    assert.equal(articleGuideFor({ articleGuide: { ...guide, companies: [] } }, '999002')?.title, 'Budget categories');
    assert.equal(articleGuideFor({}, '999001'), null);
    assert.equal(articleGuideForAny(org, ['999002', '999001']), guide);
    assert.equal(articleGuideForAny(org, ['999002']), null);
  });
  it('finds an article by its code, case and spaces aside', () => {
    assert.equal(guideEntry(guide, ' test-article ').category, 'TEST-CAT-01');
    assert.equal(guideEntry(guide, 'NOPE'), null);
  });
  it('matches every word, accents and case aside', () => {
    assert.ok(matchesQuery('Développement logiciel', 'developpement LOG'));
    assert.ok(!matchesQuery('Développement logiciel', 'developpement hardware'));
    assert.ok(matchesQuery('anything', '  '));
  });
  it('groups the rows by heading in number order, rows by code, searched by code, label, heading, category or description', () => {
    const labels = guideLabels(org);
    assert.deepEqual([...labels], [['TEST-A', 'Alpha services']], 'items only');
    const all = guideGroups(guide, '', labels);
    assert.deepEqual(all.map((x) => [x.heading, x.rows.map((r) => r.article)]), [['2.1 Fees, IT', ['TEST-A', 'TEST-ARTICLE']], ['10.1 Telecoms', ['TEST-B']]]);
    assert.equal(all[0].rows[0].label, 'Alpha services');
    const codes = (q) => guideGroups(guide, q, labels).flatMap((x) => x.rows.map((r) => r.article));
    assert.deepEqual(codes('telecoms'), ['TEST-B']);
    assert.deepEqual(codes('test-cat-01'), ['TEST-ARTICLE']);
    assert.deepEqual(codes('logiciel'), ['TEST-ARTICLE']);
    assert.deepEqual(codes('alpha'), ['TEST-A']);
    assert.deepEqual(codes('nothing here'), []);
  });
});
