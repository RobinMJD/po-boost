// The owner's contact (1.96, lib/org-contact.js): what a Teams chat link is, what its button says and opens, and the text
// ready to send. Made-up people and chats.
import { describe, it, before, after, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { readContact, contactLabel, contactShown, contactDoes, contactText, contactLink, contactFrom, contactArg, typedContact, CONTACT_NEEDS } from '../../../extension/lib/org-contact.js';
import { parseOrgSettings } from '../../../extension/lib/org-config.js';
import { setLanguage } from '../../../extension/lib/i18n.js';

const ONE = 'https://teams.microsoft.com/l/chat/0/0?users=settings%40example.com';
const AT = '@'; // a chat's id is not an e-mail address: written so that hygiene.test.mjs tells them apart
const GROUP = `https://teams.microsoft.com/l/chat/19:0123456789abcdef${AT}thread.v2/conversations?context=%7B%22contextType%22%3A%22chat%22%7D`;
const kinds = (values) => values.map((v) => readContact(v)?.kind);

before(() => { globalThis.document = { documentElement: {} }; });
after(() => { delete globalThis.document; });
afterEach(() => setLanguage('en'));

describe('what a contact is', () => {
  it('a Teams chat: only on Teams\' own sites, compared whole, and only its chat pages', () => {
    assert.deepEqual(kinds([ONE, GROUP, 'https://TEAMS.cloud.microsoft/l/chat/0/0?users=settings@example.com']), ['teams', 'teams', 'teams']);
    const others = [
      'https://teams.microsoft.com.example.test/l/chat/0/0?users=settings@example.com', 'https://xteams.microsoft.com/l/chat/0/0?users=a@example.com',
      'https://example.test/teams.microsoft.com/l/chat/0/0', 'https://example.test/l/chat/0/0?u=teams.microsoft.com', 'https://teams.microsoft.com:8443/l/chat/0/0?users=a@example.com',
      'https://teams.microsoft.com/l/channel/19%3Aabc%40thread.tacv2/General', 'https://teams.microsoft.com/l/chat/', 'https://help.example.test/form',
    ];
    assert.deepEqual([...new Set(kinds(others))], ['page']);
    assert.deepEqual(kinds(['http://teams.microsoft.com/l/chat/0/0?users=a@example.com', `https://teams.microsoft.com${AT}example.test/l/chat/0/0`, 'msteams:/l/chat/0/0', '', null]), Array(5).fill(undefined));
    assert.deepEqual(kinds(['settings@example.com']), ['mail']);
  });

  it('is shown by the person\'s address when there is one, never by the Teams link', () => {
    assert.deepEqual([ONE, GROUP, 'https://teams.microsoft.com/l/chat/0/0?users=a@example.com,b@example.com', 'https://teams.microsoft.com/l/chat/0/0?Users=settings@example.com', 'settings@example.com', 'https://help.example.test/form?token=made-up'].map(contactShown),
      ['Teams chat with settings@example.com', 'Teams chat', 'Teams chat', 'Teams chat with settings@example.com', 'settings@example.com', 'https://help.example.test/form?…']);
    assert.deepEqual([ONE, 'settings@example.com', 'https://help.example.test/form'].map(contactLabel), ['Contact on Teams', 'Send an e-mail', 'Contact']);
    setLanguage('fr');
    assert.deepEqual([ONE, 'settings@example.com', 'https://help.example.test/form'].map(contactLabel), ['Contacter sur Teams', 'Envoyer un e-mail', 'Contacter']);
  });

  it('a long chat link is kept whole in the settings', () => {
    const contact = `${ONE}&message=${'x'.repeat(1500)}`;
    const read = (value) => parseOrgSettings({ format: 'po-boost-organization', version: 2, name: 'ACME', talentia: { url: 'https://acme.example.test', signInName: 'acme' }, contact: value });
    assert.equal(read(contact).settings.contact, contact);
    assert.equal(read(`${contact}${'x'.repeat(600)}`).problems[0].key, 'org.err.contact');
  });
});

describe('the text ready to send', () => {
  const text = (more) => contactText({ need: 'link', version: '1.96.0', revision: 7, ...more });

  it('says what is needed, the version and the revision, in both languages', () => {
    for (const lang of ['en', 'fr']) {
      setLanguage(lang);
      const all = CONTACT_NEEDS.map((need) => text({ need, missing: ['Budgets', 'VDoc'] }));
      assert.equal(new Set(all.map((x) => x.subject)).size, CONTACT_NEEDS.length);
      for (const x of all) {
        for (const said of [x.body, x.line]) assert.match(said, /PO Boost 1\.96\.0.*\b7\b/);
        assert.doesNotMatch(x.line, /[\r\n{}]/);
        assert.doesNotMatch(x.body + x.subject, /[{}]|undefined|null/);
      }
      assert.match(all[CONTACT_NEEDS.indexOf('missing')].body, /Budgets, VDoc/);
    }
    setLanguage('en');
    assert.match(text({ need: 'missing', missing: ['Budgets'], link: true }).body, /I also need the configuration link/);
    assert.match(text({ revision: null }).line, /settings without a revision number/);
  });

  it('is encoded for an e-mail and for Teams: accents, spaces and signs come back as written', () => {
    setLanguage('fr');
    const x = text({ need: 'missing', missing: ['Achats & réception + 100 % #1'] });
    const mail = contactLink('settings@example.com', x);
    assert.match(mail, /^mailto:settings@example\.com\?subject=[^\s&#+]+&body=[^\s&#+]+$/);
    assert.deepEqual(mail.split('?')[1].split('&').map((p) => decodeURIComponent(p.slice(p.indexOf('=') + 1))), [x.subject, x.body]);
    const chat = contactLink(ONE, x);
    assert.ok(chat.startsWith(`${ONE}&message=`));
    assert.doesNotMatch(chat, /[\s+#]/);
    assert.equal(new URL(chat).searchParams.get('message'), x.line);
  });

  it('leaves as given a message of the owner\'s, a group chat and a page', () => {
    for (const link of [`${ONE}&message=Hello%20there`, `${ONE}&Message=`, GROUP, 'https://help.example.test/form?id=1']) assert.equal(contactLink(link, text()), link);
    // The link's own anchor stays after the text.
    assert.match(contactLink(`${ONE}#x`, text()), /&message=[^#]+#x$/);
  });
});

describe('the contact typed by the owner', () => {
  it('a person\'s address makes the chat link, and is shown again as typed', () => {
    const made = contactFrom('teams', ' first.last+po@example.com ').value;
    assert.equal(made, 'https://teams.microsoft.com/l/chat/0/0?users=first.last%2Bpo%40example.com');
    assert.deepEqual(typedContact(made), { kind: 'teams', text: 'first.last+po@example.com' });
    assert.equal(contactShown(made), 'Teams chat with first.last+po@example.com');
    assert.deepEqual(typedContact(`${ONE}&topicName=PO`), { kind: 'teams', text: `${ONE}&topicName=PO` });
    assert.deepEqual([typedContact(undefined), typedContact('nobody')], [{ kind: 'mail', text: '' }, { kind: 'mail', text: 'nobody' }]);
  });

  it('a chat link stays as pasted; the link of one of its messages gives the chat', () => {
    assert.equal(contactFrom('teams', GROUP).value, GROUP);
    assert.equal(contactFrom('teams', `https://teams.microsoft.com/l/message/19:0123abcd${AT}thread.v2/1700000000000?context=%7B%7D`).value, `https://teams.microsoft.com/l/chat/19:0123abcd${AT}thread.v2/conversations`);
    assert.equal(contactFrom('teams', `https://teams.microsoft.com/l/message/19:0123abcd${AT}thread.tacv2/1700000000000`).problem.key, 'org.err.contact.teams', 'a channel is not a chat');
  });

  it('refuses what is not of the kind chosen; nothing typed is no contact', () => {
    assert.deepEqual([contactFrom('mail', ONE), contactFrom('mail', 'nobody'), contactFrom('teams', 'https://teams.microsoft.com.example.test/l/chat/0/0?users=a@example.com'), contactFrom('page', 'settings@example.com'), contactFrom('page', 'http://help.example.test')].map((x) => x.problem?.key),
      ['org.err.contact.mail', 'org.err.contact.mail', 'org.err.contact.teams', 'org.err.contact.page', 'org.err.contact.page']);
    assert.deepEqual(['mail', 'teams', 'page'].map((k) => contactFrom(k, '  ').value), ['', '', '']);
  });

  it('the command line takes the same values', () => {
    assert.deepEqual(['teams:settings@example.com', 'settings@example.com', GROUP, 'https://help.example.test/form', ''].map((x) => contactArg(x).value), [ONE, 'settings@example.com', GROUP, 'https://help.example.test/form', '']);
    assert.deepEqual(['teams:', 'teams:nobody'].map((x) => contactArg(x).problem.key), Array(2).fill('org.err.contact.teams'));
  });

  it('the owner is told what the button will do', () => {
    assert.match(contactDoes(ONE), /“Contact on Teams” button opens a Teams chat with settings@example\.com, with a short text/);
    assert.match(contactDoes(`${ONE}&message=Hi`), /with the message of your link/);
    assert.match(contactDoes(GROUP), /without a text/);
    assert.match(contactDoes('settings@example.com'), /starts an e-mail to settings@example\.com/);
    assert.match(contactDoes('https://help.example.test/form?token=made-up'), /opens https:\/\/help\.example\.test\/form\?…\./);
  });
});
