import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { poLifecycle, approvalLevels, parseWhen, vdocStage, matchSentRecords, withLastSeen, showOf } from '../../../extension/lib/lifecycle.js';
import { samePerson } from '../../../extension/lib/vdoc/service.js';
import { setVdocSettings } from '../../../extension/lib/vdoc/settings.js';
import { mockOrganization } from '../../mock-talentia/organization.mjs';
import { periodKey } from '../../../extension/lib/pace.js';
import { lifeOf, progressRank } from '../../../extension/ui/lifecycle.js';

// VDoc's stage names are the organization's (lib/vdoc/settings.js): the mock's.
before(() => setVdocSettings(mockOrganization('https://vdoc.example.test').vdoc));
after(() => setVdocSettings(null));

const order = (status, extra = {}) => ({
  number: '96001', company: '999001', status, statusLabel: { 0: 'En cours de saisie', 8: 'Workflow externe', 2: 'Validé' }[status] || 'Autre',
  amount: 21850, received: 0, createdAt: '2026-11-26 18:33:51.2', mine: true, raw: { dateValidation: status === '2' ? '2026-11-27' : '' }, ...extra,
});
const me = (name) => samePerson(name, 'John DOE');
const states = (life) => Object.fromEntries(life.steps.map((s) => [s.id, s.status]));
const levels = (life) => life.byId.approval.levels.map((l) => [l.level, l.name, l.status]);
const request = { decision: 'Demande de validation', by: 'System Administrator', at: '26/11/2026 18:34', as: 'Utilisateur' };

describe('PO lifecycle', () => {
  it('waiting for level 1, as VDoc\'s list says (PO 96001 on 2026-11-26)', () => {
    const life = poLifecycle({
      order: order('8'), vdoc: 'ok', isMe: me,
      approval: { state: 'Attente Validation Direct Report', step: '', waitingFor: ['Hélène ROE'], approvers: [] },
    });
    assert.equal(life.phase, 'approval');
    assert.equal(life.tone, 'info');
    assert.deepEqual(states(life), { created: 'done', submitted: 'done', approval: 'current', email: 'upcoming', receipt: 'upcoming' });
    assert.deepEqual(life.who, ['Hélène ROE']);
    assert.deepEqual(levels(life), [[1, '', 'current']], 'the first state is level 1');
    assert.deepEqual(life.title, { key: 'lc.phase.approval' }, 'no "of N" without the circuit');
    assert.equal(life.next, null);
  });

  it('several levels: what is approved, who it waits for now, who comes next', () => {
    const approval = { state: 'Attente Validation N2', step: 'Validation Niveau 2', waitingFor: ['Max POE'], approvers: [{ level: 1, name: 'Jane ROE' }, { level: 2, name: 'Max POE' }, { level: 3, name: 'Lou ZOE' }] };
    const history = [request, { decision: 'Valider', by: 'Jane ROE', at: '27/11/2026 09:10', as: 'Valideur Niveau 1' }];
    const life = poLifecycle({ order: order('8'), approval, history, vdoc: 'ok', isMe: me });
    assert.equal(life.phase, 'approval');
    assert.deepEqual(life.title, { key: 'lc.phase.approvalOf', params: { n: 2, of: 3 } });
    assert.deepEqual(levels(life), [[1, 'Jane ROE', 'done'], [2, 'Max POE', 'current'], [3, 'Lou ZOE', 'upcoming']]);
    const [l1, l2] = life.byId.approval.levels;
    assert.equal(l1.by, 'Jane ROE');
    assert.equal(new Date(l1.at.ts).getHours(), 9);
    assert.deepEqual(l2.who, ['Max POE']);
    assert.equal(l2.since.ts, l1.at.ts, 'waiting since the previous level decided');
    assert.equal(new Date(life.byId.submitted.at.ts).getMinutes(), 34, 'submitted when VDoc received the request');
  });

  it('without VDoc\'s step, the level is the approver VDoc waits for', () => {
    const approval = { state: 'Attente', step: '', waitingFor: ['max poe'], approvers: [{ level: 1, name: 'Jane ROE' }, { level: 2, name: 'Max POE' }] };
    assert.deepEqual(levels(poLifecycle({ order: order('8'), approval, vdoc: 'ok' })), [[1, 'Jane ROE', 'done'], [2, 'Max POE', 'current']]);
  });

  it('waiting for you: your turn, as approver or to send the PO to the supplier', () => {
    const asApprover = poLifecycle({ order: order('8'), vdoc: 'ok', isMe: me, approval: { state: 'Attente Validation Direct Report', step: 'Validation Niveau 1', waitingFor: ['John DOE'], approvers: [{ level: 1, name: 'John DOE' }] } });
    assert.deepEqual([asApprover.tone, asApprover.next, asApprover.me], ['you', 'approve', true]);
    const mail = poLifecycle({ order: order('2'), vdoc: 'ok', isMe: me, approval: { docId: '93911', state: 'Commande validée', step: 'Commande', waitingFor: ['DOE John'], approvers: [{ level: 1, name: 'Jane ROE' }] } });
    assert.equal(mail.phase, 'email');
    assert.deepEqual(states(mail), { created: 'done', submitted: 'done', approval: 'done', email: 'current', receipt: 'upcoming' });
    assert.deepEqual([mail.tone, mail.next, mail.docId], ['you', 'email', '93911']);
    assert.deepEqual(mail.title, { key: 'lc.phase.emailYou' });
    assert.deepEqual(levels(mail), [[1, 'Jane ROE', 'done']]);
    assert.equal(new Date(mail.byId.approval.at.ts).getDate(), 27, 'approved on Talentia\'s validation date');
  });

  it('VDoc ahead of Talentia: its mail step means every level approved', () => {
    // PO 96001 right after level 1 approved (observed 2026-11-27), before Talentia says "Validé".
    const approval = { docId: '93911', state: 'Commande validée', step: 'Commande', waitingFor: ['John DOE'], approvers: [{ level: 1, name: 'Hélène ROE' }] };
    const life = poLifecycle({ order: order('8'), vdoc: 'ok', isMe: me, approval, history: [request] });
    assert.deepEqual([life.phase, life.byId.approval.status, life.byId.email.status, life.next], ['email', 'done', 'current', 'email']);
    assert.deepEqual(levels(life), [[1, 'Hélène ROE', 'done']]);
    assert.deepEqual(life.title, { key: 'lc.phase.emailYou' });
    const inferred = poLifecycle({ order: order('8'), vdoc: 'ok', approval: { state: 'Attente Envoi Mail', step: 'Préparation du mail Commande', waitingFor: ['Jane ROE'], approvers: [] } });
    assert.deepEqual([inferred.phase, inferred.byId.approval.status, inferred.byId.email.status], ['email', 'done', 'current'], 'a later mail step (Inferred)');
  });

  it('sent to the supplier, then received in part, then in full', () => {
    const approval = { state: 'Mail Commande envoyé', step: '', waitingFor: [], approvers: [] };
    const history = [request, { decision: 'Envoyer le mail', by: 'John DOE', at: '30/11/2026 10:02', as: 'Utilisateur' }];
    const sent = poLifecycle({ order: order('2'), approval, history, vdoc: 'ok' });
    assert.deepEqual(states(sent), { created: 'done', submitted: 'done', approval: 'done', email: 'done', receipt: 'current' });
    assert.deepEqual([sent.phase, sent.byId.email.by, sent.note.key], ['receipt', 'John DOE', 'lc.note.awaitingReceipt']);
    const other = { decision: 'Ne pas envoyer le mail', by: 'Jane ROE', at: '01/12/2026 09:00', as: 'Utilisateur' };
    assert.equal(poLifecycle({ order: order('2'), approval, history: [...history, other], vdoc: 'ok' }).byId.email.by, 'John DOE', 'only the send itself says who sent it');
    const part = poLifecycle({ order: order('2', { received: 5000 }), approval, vdoc: 'ok' });
    assert.deepEqual([part.phase, part.note.params.received, part.note.params.amount], ['partial', 5000, 21850]);
    const full = poLifecycle({ order: order('2', { received: 21850 }), approval, vdoc: 'ok' });
    assert.deepEqual([full.phase, full.byId.receipt.status], ['done', 'done']);
    const closed = poLifecycle({ order: order('2', { received: 100, raw: { isSolde: 'true' } }), approval, vdoc: 'ok' });
    assert.deepEqual([closed.phase, closed.note.key], ['done', 'lc.note.closed']);
  });

  it('approved while VDoc says nothing: the supplier e-mail is unknown, never guessed', () => {
    const signedOut = poLifecycle({ order: order('2'), vdoc: 'signed_out' });
    assert.deepEqual([signedOut.phase, signedOut.byId.email.status, signedOut.note.key], ['approved', 'unknown', 'lc.note.emailSignedOut'], 'its approval is done: VDoc would say whether the supplier got it');
    assert.equal(poLifecycle({ order: order('2'), vdoc: 'ok' }).note.key, 'lc.note.emailUnknown');
    assert.equal(poLifecycle({ order: order('2'), vdoc: 'disabled' }).note, null, 'a colleague\'s PO: VDoc is not asked');
  });

  it('waiting for approval while VDoc cannot say who: says why', () => {
    for (const [vdoc, key] of [['signed_out', 'lc.note.vdocSignedOut'], ['loading', 'lc.note.vdocLoading'], ['error', 'lc.note.vdocError'], ['ok', 'lc.note.notInVdoc']]) {
      const life = poLifecycle({ order: order('8'), vdoc });
      assert.deepEqual([life.phase, life.who, life.note?.key], ['approval', [], key], vdoc);
    }
  });

  it('refused or canceled in VDoc (Inferred from the state\'s name)', () => {
    const life = poLifecycle({ order: order('8'), vdoc: 'ok', approval: { state: 'Commande refusée', step: 'Validation Niveau 1', waitingFor: [], approvers: [{ level: 1, name: 'Jane ROE' }] } });
    assert.deepEqual([life.phase, life.tone, life.byId.approval.status, life.note.text], ['refused', 'bad', 'attention', 'Commande refusée']);
  });

  it('being entered in Talentia; or a send PO Boost could not confirm', () => {
    const entry = poLifecycle({ order: order('0') });
    assert.deepEqual([entry.phase, entry.tone, entry.byId.submitted.status, entry.byId.approval.status], ['entry', 'warn', 'current', 'upcoming']);
    const record = { poNumber: '96001', phase: 'needs_attention', reason: 'after_header', sentAt: 1 };
    const attention = poLifecycle({ order: order('0'), sent: record });
    assert.deepEqual([attention.phase, attention.next, attention.note.key], ['attention', 'check', 'reason.after_header']);
    const fine = poLifecycle({ order: order('8'), sent: record, vdoc: 'ok' });
    assert.deepEqual([fine.phase, fine.next, fine.recordNeedsCheck], ['approval', null, true], 'Talentia is the truth; the record only needs a check');
  });

  it('a status PO Boost does not know: Talentia\'s own words, nothing guessed', () => {
    const life = poLifecycle({ order: order('5', { statusLabel: 'Soldé' }) });
    assert.deepEqual([life.phase, life.tone, life.title.params.label], ['other', 'muted', 'Soldé']);
    assert.deepEqual(states(life), { created: 'done', submitted: 'unknown', approval: 'unknown', email: 'unknown', receipt: 'unknown' });
  });

  it('send records Talentia does not show say why, as far as Talentia could be compared', () => {
    const noNumber = poLifecycle({ sent: { poNumber: null, phase: 'needs_attention', reason: 'header_unknown' } });
    assert.deepEqual([noNumber.phase, noNumber.byId.created.status], ['attention', 'attention']);
    const sent = { poNumber: '90100', phase: 'done', sentAt: Date.UTC(2026, 10, 20) };
    assert.deepEqual([poLifecycle({ sent, compared: 'none' }).phase, poLifecycle({ sent, compared: 'none' }).next], ['notCompared', null], 'Talentia cannot be asked');
    assert.deepEqual([poLifecycle({ sent, compared: 'loading' }).phase, poLifecycle({ sent, compared: 'loading' }).next], ['comparing', null]);
    assert.deepEqual([poLifecycle({ sent, compared: 'partial' }).phase, poLifecycle({ sent, compared: 'partial' }).next], ['maybeListed', 'check']);
    assert.deepEqual(poLifecycle({ sent, compared: 'full' }).note, { key: 'lc.note.unlisted' });
    assert.equal(poLifecycle({ sent, compared: 'full' }).next, 'check', 'asking Talentia is always possible');
    const seen = poLifecycle({ sent: { ...sent, lastSeen: { at: 5, status: '2', statusLabel: 'Validé', amount: 300, received: 300 } } });
    assert.deepEqual([seen.phase, seen.note.key, seen.note.params.status, seen.note.params.received], ['unlisted', 'lc.note.lastSeen', 'Validé', 300]);
    assert.deepEqual(states(seen), { created: 'done', submitted: 'done', approval: 'unknown', email: 'unknown', receipt: 'unknown' });
  });
});

describe('lifecycle helpers', () => {
  it('reads Talentia and VDoc dates, and refuses anything else', () => {
    const t1 = parseWhen('2026-11-27 17:23:00.63');
    assert.deepEqual([new Date(t1.ts).getHours(), t1.time], [17, true]);
    assert.equal(parseWhen('2026-11-27').time, false);
    assert.equal(new Date(parseWhen('26/11/2026 18:34').ts).getMonth(), 10);
    assert.equal(parseWhen('31/02/2026'), null);
    assert.equal(parseWhen(''), null);
    assert.equal(parseWhen('soon'), null);
  });

  it('knows VDoc\'s stages from its names', () => {
    assert.equal(vdocStage({ state: 'Attente Validation Direct Report' }), 'approval');
    assert.equal(vdocStage({ state: 'Commande validée', step: 'Commande' }), 'email', 'approved: the requester\'s e-mail (observed)');
    assert.equal(vdocStage({ state: 'Mail Commande envoyé', step: 'Terminé' }), 'sent');
    assert.equal(vdocStage({ state: 'Attente Envoi Mail', step: 'Préparation du mail Commande' }), 'email');
    assert.equal(vdocStage({ state: 'Annulée' }), 'refused');
    assert.equal(vdocStage(null), null);
  });

  it('lists approval levels even before the circuit is known', () => {
    assert.deepEqual(approvalLevels({ step: 'Validation Niveau 2', waitingFor: ['Max POE'], approvers: [] }).map((l) => [l.level, l.status, l.who]),
      [[1, 'done', []], [2, 'current', ['Max POE']]]);
    assert.deepEqual(approvalLevels(null), []);
  });

  it('matches send records to Talentia by PO number and company', () => {
    const orders = [{ number: '1', company: 'A' }, { number: '2', company: 'B' }];
    const history = [{ poNumber: '1', draft: { company: 'A' } }, { poNumber: '2', draft: { company: 'A' } }, { poNumber: null }, { poNumber: '1', draft: { company: 'A' }, old: true }];
    const { byOrder, unmatched } = matchSentRecords(history, orders);
    assert.deepEqual([...byOrder].map(([o, e]) => [o.number, !!e.old]), [['1', false]]);
    assert.equal(unmatched.length, 2, 'another company, no number; an older record of a matched PO is left out');
  });

  it('links a record imported from a file only to the PO it describes', () => {
    const order = { number: '7', company: 'A', supplierCode: 'SUP-TEST-1', description: 'PRJ-01001 - Data Engineer', amount: 19440 };
    const record = (patch) => ({ poNumber: '7', importedAt: 1, amount: 19440, draft: { company: 'A', supplier: { code: 'SUP-TEST-1' }, description: 'PRJ-01001 - Data  engineer' }, ...patch });
    assert.equal(matchSentRecords([record()], [order]).byOrder.size, 1, 'same supplier, description (spaces and case aside) and amount');
    for (const other of [record({ amount: 500 }), record({ draft: { company: 'A', supplier: { code: 'SUP-TEST-999' }, description: 'PRJ-01001 - Data Engineer' } }),
      record({ draft: { company: 'A', supplier: { code: 'SUP-TEST-1' }, description: 'Something else' } }), record({ draft: null })]) {
      const { byOrder, unmatched } = matchSentRecords([other], [order]);
      assert.deepEqual([byOrder.size, unmatched.length], [0, 1], JSON.stringify(other));
    }
    assert.equal(matchSentRecords([record({ importedAt: undefined, amount: 500 })], [order]).byOrder.size, 1, 'a record made here is linked by number');
  });

  it('remembers how Talentia last showed each sent PO, writing only on change', () => {
    const history = [{ poNumber: '1', draft: { company: 'A' } }, { poNumber: '9' }];
    const orders = [{ number: '1', company: 'A', status: '2', statusLabel: 'Validé', amount: 10, received: 0 }];
    const once = withLastSeen(history, orders, 1000);
    assert.deepEqual(once[0].lastSeen, { status: '2', statusLabel: 'Validé', amount: 10, received: 0, at: 1000 });
    assert.equal(once[1], history[1]);
    assert.equal(withLastSeen(once, orders, 2000), null, 'unchanged');
    assert.equal(withLastSeen(once, [{ ...orders[0], received: 10 }], 3000)[0].lastSeen.received, 10);
  });
});

describe('this month\'s receipt of an approved PO', () => {
  // Dated: a description's period is read around its PO's year, not today's.
  const approved = (extra = {}, raw = {}) => order('2', { amount: 19440, received: 0, description: 'Data Engineer', date: '2026-11-01', ...extra, raw: { dateValidation: '2026-11-02', ...raw } });
  // Mid-month: due without urgency (the last working days are tested in receipt-months.test.mjs).
  const at = (o, extra = {}) => poLifecycle({ order: o, today: '2026-11-18', ...extra });
  const month = (life) => [life.phase, life.month, life.tone, life.title.key];

  it('is due until a receipt is dated this month (yellow with 13 days left), then received (green); the hover says what it means', () => {
    assert.deepEqual(month(at(approved())), ['approved', 'due', 'caution', 'lc.month.dueSoon']);
    const lastMonth = at(approved({ received: 7200 }, { dateReception: '2026-10-30', receptionBy: 'jdoe' }));
    assert.deepEqual(month(lastMonth), ['partial', 'due', 'caution', 'lc.month.dueSoon']);
    assert.deepEqual([lastMonth.hint.key, lastMonth.hint.params.last, lastMonth.hint.params.month, lastMonth.title.params.month], ['lc.hint.due', '2026-10-30', '2026-11', '2026-11']);
    const thisMonth = at(approved({ received: 7200 }, { dateReception: '2026-11-03', receptionBy: 'jdoe' }));
    assert.deepEqual(month(thisMonth), ['partial', 'received', 'ok', 'lc.month.received']);
    assert.deepEqual([thisMonth.hint.key, thisMonth.hint.params.by, thisMonth.hint.params.received, thisMonth.hint.params.amount], ['lc.hint.received', 'jdoe', 7200, 19440]);
    assert.ok(showOf(at(approved())).has('due'));
    assert.ok(!showOf(thisMonth).has('due'));
    assert.equal(at(approved(), { today: null }).month, undefined, 'only with a day to compare');
  });

  it('says blocked (red) before anything else, complete once all is received or the PO is closed', () => {
    assert.deepEqual(month(at(approved({ received: 7200 }, { isBloque: 'true', dateReception: '2026-11-03' }))), ['partial', 'blocked', 'bad', 'lc.month.blocked']);
    const full = at(approved({ received: 19440 }, { dateReception: '2026-11-03' }));
    assert.deepEqual([full.phase, full.month, full.tone, full.title.key, full.hint.key], ['done', 'complete', 'ok', 'lc.phase.done', 'lc.hint.complete']);
    const closed = at(approved({ received: 7200 }, { isSolde: true }));
    assert.deepEqual([closed.month, closed.hint.key, closed.hint.params.left], ['complete', 'lc.hint.closed', 12240]);
  });

  it('follows the PO\'s period: not started (quiet) before it, late (red) after it, due within it; none without the pace against time', () => {
    assert.deepEqual(month(at(approved({ description: 'Run Q1 2027' }))), ['approved', 'notStarted', 'muted', 'lc.month.notStarted']);
    const late = at(approved({ description: 'Run Q3 2026', received: 1000 }));
    assert.deepEqual([late.month, late.tone, late.hint.params.end, late.hint.params.left], ['late', 'bad', '2026-09-30', 18440]);
    assert.ok(showOf(late).has('due'), 'still to receive: among the receipts due');
    assert.equal(at(approved({ description: 'Run Q4 2026' })).month, 'due');
    assert.equal(at(approved({ description: 'Run Q1 2027' }), { period: false }).month, 'due', 'no period: due');
    assert.equal(at(approved(), { period: { start: '2026-12-01', end: '2027-03-31' } }).month, 'notStarted', 'the user\'s own period first');
  });

  it('counts the period the user set on the PO where the caller passes none (1.93.1)', () => {
    const periods = { [periodKey(approved())]: { start: '2099-01-01', end: '2099-12-31', at: 1 } };
    assert.equal(lifeOf({ settings: {} }, { order: approved() }).month === 'notStarted', false);
    assert.equal(lifeOf({ settings: {}, periods }, { order: approved() }).month, 'notStarted');
    assert.ok(!lifeOf({ settings: {}, periods }, {}).month, 'no PO: nothing to look up');
  });

  it('sorts by status with a missing receipt among the most urgent, and nothing left without a rank (1.93.1)', () => {
    const ranks = ['missing', 'late', 'notRequired', 'auto', 'complete'].map((month) => progressRank({ month, phase: 'receipt' }));
    assert.deepEqual([...ranks].sort((a, b) => a - b), ranks);
    assert.equal(progressRank({ month: 'something new' }), progressRank(null));
  });

  it('leaves the PO\'s own state while it is not approved, or while sending it to the supplier comes next', () => {
    assert.equal(at(order('8')).month, null);
    const email = poLifecycle({ order: approved(), vdoc: 'ok', today: '2026-11-27', isMe: me, approval: { state: 'Commande validée', step: 'Commande', waitingFor: ['John DOE'] } });
    assert.deepEqual([email.phase, email.month, email.tone], ['email', null, 'you']);
  });
});
