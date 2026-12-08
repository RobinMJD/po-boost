import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { reviewRequester } from '../../../extension/views/review.js';

describe('review: the requester it showed (1.64.4)', () => {
  const serviceAs = (state) => ({ state: { status: 'connected', ...state } });

  it('a sign-in as someone else while the review is open is a change; the same account again is not', () => {
    const service = serviceAs({ requester: 'jdoe', requesterLabel: 'Jane Doe' });
    const seen = reviewRequester(service);
    assert.deepEqual(seen.shown, { requester: 'jdoe', label: 'Jane Doe' });
    service.state = { ...service.state, status: 'expired' };
    assert.equal(seen.changed(), false, 'signed out: nothing to compare yet');
    service.state = { ...service.state, status: 'connected', requester: 'JDOE ' };
    assert.equal(seen.changed(), false, 'signed in again as the same account: the acknowledgements stay');
    service.state = { ...service.state, status: 'connecting', requester: 'asmith', requesterLabel: 'Alex Smith' };
    assert.equal(seen.changed(), false, 'not connected yet');
    service.state = { ...service.state, status: 'connected' };
    assert.equal(seen.changed(), true);
    assert.deepEqual(seen.take(), { before: { requester: 'jdoe', label: 'Jane Doe' }, now: { requester: 'asmith', label: 'Alex Smith' } });
    assert.equal(seen.shown.requester, 'asmith', 'what the review shows, and the send carries, from now on');
    assert.equal(seen.changed(), false);
  });

  it('a review opened before any sign-in takes the first requester known; Talentia giving none is no change', () => {
    const service = serviceAs({ status: 'signed_out' });
    const seen = reviewRequester(service);
    service.state = { status: 'connected', requester: '' };
    assert.equal(seen.changed(), false);
    service.state = { status: 'connected', requester: 'jdoe', requesterLabel: 'Jane Doe' };
    assert.equal(seen.changed(), true);
    assert.equal(seen.take().before.requester, '', 'none was shown before');
  });
});
