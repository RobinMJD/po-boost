// Data hygiene: nothing captured in production may come back into the project (docs, fixtures, tests, mock, scripts,
// extension). Every person, supplier, order, amount and reference in them is synthetic (README, "Test data"). Reports name
// the file, line and rule, never the value. With PO_BOOST_REDACTIONS (the redaction map, kept outside the project), the
// real values it lists are looked for too.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The repository (po-boost/): what it holds, nothing outside it. docs/ only when there is one.
const PROJECT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const SCANNED = ['README.md', 'extension', 'dev/fixtures', 'dev/tests', 'dev/mock-talentia', 'dev/scripts', 'dev/package.json',
  ...(existsSync(path.join(PROJECT, 'docs')) ? ['docs'] : [])];
const BINARY = /\.(png|jpe?g|gif|webp|ico|zip|crx|pem)$/i;
const CAPTURE = /\.(har|saz|pcapng?|qlog)$/i;
// Reserved example domains (RFC 2606) only.
const EXAMPLE_MAIL = /@(?:[a-z0-9-]+\.)*(?:example|example\.(?:com|org|net))$/i;
// Made-up ids (the sample's and tests' tenants): one digit repeated, as 11111111-1111-4111-8111-111111111111.
const MADE_UP_ID = /\b([1-9a-f])\1{7}-\1{4}-4\1{3}-8\1{3}-\1{12}$/i;
const RULES = {
  'e-mail outside example.com': /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g,
  'JWT-like token': /eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\./g,
  'session cookie or credential': /(JSESSIONID|__DASHBOARDSESSION|pac4jCsrfToken|x-ms-RefreshTokenCredential)\s*[=:]\s*"?[A-Za-z0-9]/gi,
  'SSO parameter': /\b(jwtoken|parm|SAMLRequest|SAMLResponse|RelayState)=(?!REDACTED)[A-Za-z0-9%+/_-]{12,}/g,
  // Real tokens are random letters and digits; placeholders (AAAA-BBBB-…, XXXX-…) have no digit.
  'CSRF token': /\b(?=[0-9A-Z-]*\d)[0-9A-Z]{4}(?:-[0-9A-Z]{4}){7}\b/g,
  // A GUID naming an identity (a tenant, a user, an app, an account). Talentia's random ids of a lookup or a grid row
  // ("consultationId", "gridId", row uids) are not identities.
  'identity GUID': /(?:tenant|tid|oid|user|login|microsoftonline|client_?id|app_?id|subscription|account|directory)[^\n]{0,40}?\b(?!00000000-0000-0000-0000-000000000000\b)[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\b/gi,
  'phone number': /(?<![\w.])(?:\+33\s?|0)[1-9](?:[ .-]?\d{2}){4}(?![\w.])/g,
  IBAN: /\b[A-Z]{2}\d{2}(?: ?[0-9A-Z]{4}){4,7}(?: ?[0-9A-Z]{1,3})?\b/g,
  // Keys and tokens of other services (the release refuses them too, dev/scripts/package.mjs): tests build theirs in pieces.
  'private key': /-----BEGIN [A-Z0-9 ]*PRIVATE KEY( BLOCK)?-----/g,
  'service token': /\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}\b|xox[abprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35})/g,
};

function* walk(rel) {
  const abs = path.join(PROJECT, rel);
  if (statSync(abs).isFile()) {
    yield rel;
    return;
  }
  for (const entry of readdirSync(abs, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.DS_Store') continue;
    yield* walk(path.join(rel, entry.name));
  }
}

const lineOf = (text, at) => text.slice(0, at).split('\n').length;

describe('data hygiene', () => {
  it('keeps no raw browser or network capture in the project', () => {
    const captures = [...walk('.')].filter((f) => CAPTURE.test(f));
    assert.deepEqual(captures, [], 'captures hold session cookies and personal data: delete them once used');
  });

  it('holds no e-mail, token, session cookie, SSO parameter, identity GUID, phone number, IBAN or key from production', () => {
    const found = [];
    for (const rel of SCANNED.flatMap((r) => [...walk(r)])) {
      if (BINARY.test(rel) || rel.endsWith('hygiene.test.mjs')) continue;
      const text = readFileSync(path.join(PROJECT, rel), 'utf8');
      for (const [rule, rx] of Object.entries(RULES)) {
        for (const m of text.matchAll(rx)) {
          if (rule.startsWith('e-mail') && EXAMPLE_MAIL.test(m[0])) continue;
          if (rule === 'identity GUID' && MADE_UP_ID.test(m[0])) continue;
          found.push(`${rel}:${lineOf(text, m.index)}: ${rule}`);
        }
      }
    }
    assert.deepEqual(found, []);
  });

  it('holds none of the real values of the redaction map, when one is given', { skip: !process.env.PO_BOOST_REDACTIONS }, () => {
    const map = JSON.parse(readFileSync(process.env.PO_BOOST_REDACTIONS, 'utf8'));
    const real = [...(map.replace || []), ...(map.template || [])].map(([value]) => String(value).toLowerCase()).filter((v) => v.length >= 4);
    const found = [];
    for (const rel of SCANNED.flatMap((r) => [...walk(r)])) {
      if (BINARY.test(rel)) continue;
      const text = readFileSync(path.join(PROJECT, rel), 'utf8').toLowerCase();
      real.forEach((value, i) => {
        const at = text.indexOf(value);
        if (at >= 0) found.push(`${rel}:${lineOf(text, at)}: redaction map entry #${i + 1}`);
      });
    }
    assert.deepEqual(found, []);
  });
});

describe('US English', () => {
  // The spellings that had crept in; French text, code identifiers and stored values are not English text.
  const UK = /\b(cancell(?:ed|ing)|centres?|organis(?:e|es|ed|ing|ations?|ers?)|colou?r(?<=our)(?:s|ed|ful)?|licences?|favourites?|behaviour|honour(?:s|ed)?|neighbour\w*|synchronis\w*|recognis(?:e|es|ed|ing)|initialis(?:e|es|ed|ing)|analys(?:ed|ing)|analyse|grey(?:s|ed)?|dialogues?|catalogues?|programmes?|labell(?:ed|ing)|travell(?:ed|ing|er)|minimis\w*|maximis\w*|optimis\w*|normalis\w*|summaris\w*|authoris\w*|customis\w*|prioritis\w*|learnt|whilst|amongst|towards|acknowledgement|artefact|judgement)\b/gi;
  // Kept on purpose: stored or exchanged values, names in code, both spellings accepted from a file or a search, French.
  const ALLOWED = [
    /['"`]cancelled['"`]/g, // the saved and exchanged outcome
    /['"`]cancelling['"`]/g, // a receipt row's state
    /["'`]Licences["'`]|\[purchase-type, list\] : Licences/g, // a saved attribute value, shown as "Licenses"
    /"licence"/g, // a word an attribute value is matched by
    /licence or license/g, // the guide's example of a pattern matching both
    /aria-labelledby|x-cost-centre|setup-recognised|bb-link-centres/g,
    /\b(?:recognised|analyse|realisation|cancelled|centres?|licences?|colour)\b(?=['"]?:)|\.\s?(?:cancelled|analyse|centres)\b/g, // keys
    /Centre de co[uû]ts?|de l[’']organisation/g, // French
    /"Cost centre"/g, // the heading of templates filled before 1.99.0, still read
  ];
  const clean = (line) => ALLOWED.reduce((s, rx) => s.replace(rx, ''), line);

  it('stays in the English text, comments and test descriptions', async () => {
    const found = [];
    const check = (where, line) => {
      for (const m of clean(line).matchAll(UK)) found.push(`${where}: ${m[0]}`);
    };
    const { _dictionaries } = await import('../../../extension/lib/i18n.js');
    for (const [key, value] of Object.entries(_dictionaries.en)) check(key, String(value));
    const files = ['CHANGELOG.md', 'SECURITY.md', 'store', ...SCANNED].filter((r) => existsSync(path.join(PROJECT, r))).flatMap((r) => [...walk(r)]);
    for (const rel of new Set(files)) {
      if (BINARY.test(rel) || /hygiene\.test\.mjs$|guide-fr\.js$|fr-FR\.md$/.test(rel)) continue;
      const code = /\.(m?js|css|html)$/.test(rel) && !rel.endsWith('guide-en.js');
      let french = false;
      readFileSync(path.join(PROJECT, rel), 'utf8').split('\n').forEach((line, i) => {
        if (rel.endsWith('.md') && line.startsWith('## ')) french = /^## (En français|Français)/.test(line);
        if (french) return;
        // Code: its comments and test descriptions (the rest holds names and French dictionaries).
        const text = code ? (/(?:^\s*(?:\/\/|\/\*|\*)|\s\/\/ )(.*)|^\s*(?:describe|it|test)\((['"`].*?['"`]),/.exec(line)?.slice(1).find(Boolean) ?? '') : line;
        if (text) check(`${rel}:${i + 1}`, text);
      });
    }
    assert.deepEqual(found, []);
  });
});

describe('styles', () => {
  // The rule names them (never `*`, which slows every change of a page: 1.98): one added must be named too.
  it('stops every endless animation of the page behind a dialog', () => {
    const css = ['app.css', 'budgets.css'].map((f) => readFileSync(path.join(PROJECT, 'extension/styles', f), 'utf8')).join('\n').replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, selector, body]) => ({ selector: selector.trim(), body }));
    // "a, b" apart, but not the commas in brackets; ":is(x, y)::after" said in full.
    const parts = (selector) => selector.split(/,(?![^(]*\))/).map((x) => x.trim());
    const PAGE = 'body:has(> .modal-backdrop) .app ';
    const stopped = rules.filter((r) => /animation-play-state:\s*paused/.test(r.body) && r.selector.startsWith(PAGE)).flatMap((r) => parts(r.selector)).flatMap((x) => {
      const [, list, after] = /^:is\((.*)\)(.*)$/.exec(x.slice(PAGE.length)) || [];
      return list ? list.split(',').map((y) => y.trim() + after) : [x.slice(PAGE.length)];
    });
    const endless = rules.filter((r) => /animation[^;]*\binfinite\b/.test(r.body)).flatMap((r) => parts(r.selector));
    assert.ok(endless.length >= 9);
    assert.deepEqual(endless.filter((x) => !stopped.some((y) => x === y || x.endsWith(` ${y}`))), []);
    assert.equal(stopped.some((x) => x.includes('*')), false);
  });
});
