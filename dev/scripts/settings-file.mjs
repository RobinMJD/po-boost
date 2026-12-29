// The settings file published at the users' link, from the command line (1.96): keys, encryption and signature, and the
// same check as PO Boost's own. For automated publishing; Settings > Organization > Prepare the settings file does the same
// by hand. Nothing is sent anywhere, and no key is ever printed. Usage:
//   node dev/scripts/settings-file.mjs keys  --out <folder> [--name <name>]
//   node dev/scripts/settings-file.mjs seal  --in settings.json --owner <owner key file> [--owner ...] --out <file>
//        [--next <owner key file>] [--link <new link>] [--contact <contact>] [--revision <n>]
//   node dev/scripts/settings-file.mjs clear --in settings.json --out <file> [--link ...] [--contact ...] [--revision ...]
//   node dev/scripts/settings-file.mjs check --in <file> [--key <users' key file>]
// `--contact`: an e-mail address, teams:<a person's address>, the link of a Teams chat, or an https page.
// `--next`: the key pair the users move to; the file is made for it too, and gives them its key. An owner key can also come
// from the environment, for a pipeline: --owner env:NAME.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { fileURLToPath } from 'node:url';
import { createKeys, readOwnerKey } from '../../extension/lib/org-envelope.js';
import { openToEdit, prepareSettings, checkFile } from '../../extension/lib/org-publish.js';
import { shownLink } from '../../extension/lib/org-config.js';
import { contactArg, contactDoes } from '../../extension/lib/org-contact.js';
import { syncRules, syncSectionOf } from '../../extension/lib/sync-policy.js';
import { t } from '../../extension/lib/i18n.js';

const fail = (message) => { throw new Error(message); };
const said = (problems) => problems.map((p) => t(p.key, p.params)).join('\n');

async function ownerFrom(where) {
  const text = where.startsWith('env:') ? process.env[where.slice(4)] ?? fail(`${where.slice(4)} is not set`) : await readFile(where, 'utf8');
  const { key, problem } = await readOwnerKey(text);
  return key || fail(`${where}: ${t(problem.key, problem.params)}`);
}

// Runs one command; resolves to what to say.
export async function settingsFile(argv) {
  const { values: o, positionals: [command] } = parseArgs({
    args: argv, allowPositionals: true, options: {
      in: { type: 'string' }, out: { type: 'string' }, owner: { type: 'string', multiple: true }, next: { type: 'string' }, key: { type: 'string' },
      name: { type: 'string', default: 'po-boost' }, link: { type: 'string' }, contact: { type: 'string' }, revision: { type: 'string' },
    },
  });
  const need = (name) => o[name] ?? fail(`--${name} is missing`);
  if (command === 'keys') {
    const dir = need('out');
    await mkdir(dir, { recursive: true });
    const { owner, user, id } = await createKeys();
    const files = [path.join(dir, `${o.name}-owner-key-${id}.json`), path.join(dir, `${o.name}-users-key-${id}.txt`)];
    // Never over a key already there.
    await writeFile(files[0], owner, { mode: 0o600, flag: 'wx' });
    await writeFile(files[1], `${user}\n`, { mode: 0o600, flag: 'wx' });
    return `Key pair ${id}\nKeep to yourself: ${files[0]}\nGive to the users:  ${files[1]}`;
  }
  if (command === 'seal' || command === 'clear') {
    const owners = [];
    if (command === 'seal') for (const where of need('owner')) owners.push(await ownerFrom(where));
    else if (o.owner || o.next) fail('A clear file takes no key: use seal');
    const next = o.next ? await ownerFrom(o.next) : undefined;
    if (next && !owners.some((x) => x.id === next.id)) owners.push(next);
    if (new Set(owners.map((x) => x.id)).size !== owners.length) fail('The same key was given twice');
    if (o.revision !== undefined && !/^\d{1,9}$/.test(o.revision)) fail('--revision is not a whole number');
    const opened = await openToEdit(await readFile(need('in'), 'utf8'), { keys: owners.map((x) => x.user) });
    if (opened.problems) fail(said(opened.problems));
    const contact = o.contact === undefined ? {} : contactArg(o.contact);
    if (contact.problem) fail(said([contact.problem]));
    const made = await prepareSettings(opened.raw, { contact: contact.value, link: o.link, revision: o.revision === undefined ? undefined : Number(o.revision), owners, next });
    if (made.problems) fail(said(made.problems));
    await writeFile(need('out'), made.text);
    return `${o.out}: ${described(made)}`;
  }
  if (command === 'check') {
    const keys = o.key ? [(await readFile(o.key, 'utf8')).trim()] : [];
    const got = await checkFile(await readFile(need('in'), 'utf8'), { keys });
    return got.problems ? fail(said(got.problems)) : `${o.in}: ${described(got)}`;
  }
  return fail('Say what to do: keys, seal, clear or check (see the top of dev/scripts/settings-file.mjs)');
}

const described = ({ read }) => [
  read.signed ? 'encrypted and signed' : 'clear, not signed', read.raw.name || 'no organization name', read.raw.revision != null ? `revision ${read.raw.revision}` : 'no revision',
  ...(read.raw.contact ? [] : ['no contact']),
  ...(read.updates?.link ? [`moves the users to ${shownLink(read.updates.link)}`] : []), ...(read.updates?.nextKey ? ['gives the users their next key'] : []),
  ...(read.raw.sync != null ? [syncSaid(read.raw.sync)] : []),
].join(', ') + (read.raw.contact ? `\n${contactDoes(read.raw.contact)}` : '');

const syncSaid = (value) => {
  const rules = syncRules(syncSectionOf(value).sync);
  const part = (p) => `${p.default}${p.userCanChange ? ' unless changed' : ', enforced'}`;
  return `sync ${part(rules.data)}, link and key ${rules.tenants.length ? part(rules.linkAndKey) : 'not offered'}, ${rules.accounts} accounts, ${rules.tenants.length} approved tenant(s)`;
};

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  settingsFile(process.argv.slice(2)).then((text) => console.log(text), (err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
