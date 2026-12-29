// The settings kept up to date from their links, as the user sees it (1.96): "Refresh now", the key asked for when it
// changed, the links in Settings → Organization, the popups about them (shown by ui/org-notice.js), and open pages that
// follow settings read in the background. ui/org-links.js holds what the setup needs too.
import { h, icon } from './dom.js';
import { openModal, busyClick, toast } from './components.js';
import { t, getLanguage } from '../lib/i18n.js';
import { INSECURE } from '../org.js';
import { ORG_KEY, storedOrgSettings, shownLink, sameFile } from '../lib/org-config.js';
import { contactLabel } from '../lib/org-contact.js';
import { readUserKey } from '../lib/org-envelope.js';
import { linksOf, LINKS_KEY } from '../lib/org-refresh.js';
import { withoutLink, promptShown, PROMPTS_KEY } from '../lib/org-prompts.js';
import { composeOrg, sameSettings, parseOrgAddition, readableSources } from '../lib/org-merge.js';
import { allows, serviceName } from '../lib/services.js';
import { connectedServices } from '../lib/service-state.js';
import { viaTab } from '../lib/service-client.js';
import { sourceLabel, sourceFailed } from './services.js';
import {
  orgRefresh, startLinkState, linkState, onLinkState, linksWithState, askSites, linkUrls, letGoUnused, contactButton, problemText, problemKept, accessLost, stampOf,
  savedHere, notSavedHere, isSavedHere, sayAfterReload, takeSaid, givenLink,
} from './org-links.js';
import { formInUse, watchForms } from './form-use.js';
import { pageInUse } from './update-prompt.js';
import { openSetup } from '../views/setup.js';

const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };

// Settings a service gave (1.75) read again through its own signed-in tab, never anonymously: { layers, failures }. One that
// fails keeps its last settings.
export async function readServiceLayers(org, layers) {
  const failures = [];
  const next = [];
  for (const layer of layers) {
    if (layer.source.kind !== 'service' || !layer.source.url) { next.push(layer); continue; }
    const sv = connectedServices(org).find((x) => x.id === layer.source.service);
    let read;
    if (sv && !allows(sv, 'settingsRefresh')) read = { problems: [{ key: 'org.refreshOff' }] };
    else {
      const answer = sv ? await viaTab(sv, { method: 'GET', path: layer.source.url, max: 512 * 1024 }) : { problem: { key: 'svc.err.noTab' } };
      read = answer.problem ? { problems: [{ key: answer.problem.key, params: { service: sv ? serviceName(sv, getLanguage()) : layer.source.label, status: answer.status ?? '' } }] } : parseOrgAddition(answer.text || '');
    }
    if (read.problems) {
      failures.push({ source: layer.source, problems: read.problems });
      next.push(layer);
    } else next.push({ source: { ...layer.source, at: new Date().toISOString() }, raw: read.raw });
  }
  return { layers: next, failures };
}

const failuresOf = (reads) => reads.filter((r) => r.record.problem).map((r) => ({ source: r.source, problems: [r.record.problem] }));

// "Refresh now" (Settings & help → Organization, the popups): every link read again. What changes neither the sites used nor
// what they get is put in use at once; the rest is shown first. Call it in the click's own task: the browser asks for the
// links' sites as the click allows. `review`: called before another dialog opens. `key`: { url, text }, one just typed in.
// `moves`: the new links on other sites shown to the user, who agrees to them with this click (1.98).
// Resolves to the record of that key's link while it still needs one.
export async function reviewUpdates(org, { review = () => {}, key = null, moves = [] } = {}) {
  await askSites([...linkUrls(org), ...moves]);
  savedHere();
  const done = await orgRefresh().run({ force: true, key, moves }).catch(() => ({ failed: true }));
  if (!done.applied) notSavedHere();
  if (done.failed) return void toast(t('org.err.save'), 'bad', 9000);
  const again = () => { sayAfterReload('cfg.said.updated'); location.reload(); };
  const reads = done.reads || [];
  let failures = failuresOf(reads);
  const refused = key && reads.find((r) => r.source.url === key.url && r.record.need === 'key');
  if (refused) return refused.record;
  // Settings to accept: other sites, an older revision, or what a service's page gives.
  const waits = reads.some((r) => r.record.need === 'confirm' || r.record.problem?.key === 'org.err.older');
  if (waits || org.sources?.some((s) => s.kind === 'service' && s.url)) {
    const seen = await orgRefresh().preview({ read: waits, moves });
    if (!seen.none) {
      const given = await readServiceLayers(seen.org, seen.layers);
      const made = composeOrg(given.layers, { insecure: INSECURE });
      failures = [...(waits ? failuresOf(seen.reads) : failures), ...given.failures, ...(made.problems ? [{ source: seen.layers[0].source, problems: made.problems }] : [])];
      if (made.settings && !sameSettings(made.settings, seen.org)) {
        review();
        openSetup({
          current: seen.org, candidate: made.settings, candidateLayers: given.layers, candidateRecords: seen.records, failures,
          onKept: () => { if (done.applied) again(); },
        });
        return undefined;
      }
    }
  }
  if (done.applied) return void again();
  const locked = reads.find((r) => r.record.need === 'key');
  if (locked) {
    review();
    openKeyDialog(org, locked);
    return undefined;
  }
  const moving = reads.filter((r) => r.record.problem?.key === 'org.err.newSite');
  if (moving.length) {
    review();
    openLinkPrompt(org, { kind: 'site', links: moving });
    return undefined;
  }
  const said = failures.map((f) => `${sourceFailed(f.source)} ${f.problems.map(problemText).join(' ')}`);
  const ask = failures.some((f) => f.problems.some(accessLost)) ? contactButton(org, { need: 'link' }) : null;
  toast([failures.length < Math.max(1, reads.length) ? t('org.upToDate') : null, ...said].filter(Boolean).join(' '), said.length ? 'bad' : 'info', said.length ? 9000 : 5000,
    ask ? { action: { label: contactLabel(org.contact), testId: 'org-toast-contact', run: () => ask.click() } } : {});
  return undefined;
}

// Who to ask: the owner's own contact when the settings give one, else said in words.
const askText = (org) => (org?.contact ? t('cfg.ask.contact', { button: contactLabel(org.contact) }) : t('cfg.ask'));

const askLink = (org) => (org?.contact ? t('cfg.none.askContact', { button: contactLabel(org.contact) }) : t('cfg.none.ask'));
const movesOf = (links) => links.map((l) => l.record?.move).filter(Boolean);
const keyNeed = (record) => (record.keys.length ? 'key' : 'keyFirst');

// The settings at a link need another key than the one kept (or a first one, encrypted since): why, what happens without
// it, and the field.
export function openKeyDialog(org, { source, record }) {
  const hadKey = record.keys.length > 0;
  const problem = h('div', { class: 'banner bad', role: 'alert', hidden: true, 'data-testid': 'org-key-problem' });
  const input = h('textarea', {
    class: 'input setup-key-input', id: 'org-key-input', rows: 3, spellcheck: 'false', autocomplete: 'off', autocapitalize: 'off', 'data-testid': 'org-key-input', 'aria-describedby': 'org-key-help',
    onkeydown: (e) => { if (e.key === 'Enter') { e.preventDefault(); save.click(); } },
  });
  const say = (p) => {
    problem.replaceChildren(icon('alert'), h('span', { class: 'grow' }, problemText(p)));
    problem.hidden = false;
    input.focus();
  };
  const save = h('button', {
    type: 'button', class: 'btn primary', 'data-testid': 'org-key-save',
    onclick: busyClick(async () => {
      const typed = await readUserKey(input.value);
      if (typed.problem) return say(typed.problem);
      const refused = await reviewUpdates(org, { review: () => m.close(), key: { url: source.url, text: typed.key.text } });
      if (refused) return say(refused.problem);
      return m.close();
    }),
  }, icon('check', { size: 16 }), t('cfg.newKey.save'));
  const m = openModal({
    title: t(hadKey ? 'cfg.newKey.title' : 'cfg.newKey.titleFirst'), size: 'md', testId: 'org-key',
    content: h('div', { class: 'org-ask' },
      h('p', { class: 'upd-text' }, t(hadKey ? 'cfg.newKey.why' : 'cfg.newKey.whyFirst', { host: hostOf(source.url) })),
      h('div', { class: 'banner warn' }, icon('info'), h('span', { class: 'grow', 'data-testid': 'org-key-impact' }, t('cfg.newKey.impact'))),
      h('div', { class: 'field' }, h('label', { for: 'org-key-input' }, t('cfg.key.label')), input, h('div', { class: 'help', id: 'org-key-help' }, `${t('cfg.key.help')} ${askText(org)}`)),
      problem,
      h('p', { class: 'wl-foot' }, icon('lock', { size: 14 }), h('span', null, t('cfg.key.kept')))),
    footer: [h('button', { type: 'button', class: 'btn', 'data-testid': 'org-key-later', onclick: () => m.close() }, t('cfg.later')), contactButton(org, { need: keyNeed(record) }), save].filter(Boolean),
  });
  input.focus();
  // Asked for by the user or not, it is not asked again by a popup right after.
  const area = globalThis.chrome.storage.local;
  area.get(PROMPTS_KEY).then((v) => area.set({ [PROMPTS_KEY]: promptShown(v?.[PROMPTS_KEY], [`key:${source.url}`]) })).catch(() => {});
  return m;
}

// The base settings came without a link, and a link adds to them: only a part updates by itself.
const partlyLinked = (org) => withoutLink(org) && linksWithState(org).length > 0;
const partlyText = (org) => t('cfg.partly.note', { from: sourceLabel(org.sources?.[0] || org.source) });

// The popup due about the links (lib/org-prompts.js linkPromptDue).
export function openLinkPrompt(org, { kind, links, link = '' }) {
  if (kind === 'key') return openKeyDialog(org, links[0]);
  if (kind === 'given') return openGiven(org, link);
  const hosts = [...new Set(links.map((l) => hostOf(l.record.move || l.source.url)))].join(', ');
  const moving = links.some((l) => l.record.move);
  const partly = kind === 'none' && partlyLinked(org);
  const text = { none: partly ? partlyText(org) : t('cfg.none.text'), site: t(moving ? 'cfg.site.textMove' : 'cfg.site.text', { hosts }), confirm: t(links.every((l) => l.record.problem?.key === 'org.err.sameRevision') ? 'org.err.sameRevision' : 'cfg.confirm.text') }[kind];
  const act = kind === 'none'
    ? h('button', { type: 'button', class: `btn${org.contact ? '' : ' primary'}`, 'data-testid': 'org-prompt-add', onclick: () => { m.close(); openSetup({ current: org }); } }, icon('link', { size: 16 }), t('cfg.none.add'))
    : h('button', { type: 'button', class: 'btn primary', 'data-testid': `org-prompt-${kind}-go`, onclick: busyClick(async () => { await reviewUpdates(org, { review: () => m.close(), moves: movesOf(links) }); m.close(); }) },
      icon(kind === 'site' ? 'check' : 'eye', { size: 16 }), t(`cfg.${kind}.go`));
  const m = openModal({
    title: t(partly ? 'cfg.partly.title' : `cfg.${kind}.title`), testId: `org-prompt-${kind}`,
    content: h('div', { class: 'org-ask' }, h('p', { class: 'upd-text' }, text), h('p', { class: 'upd-text' }, kind === 'none' ? askLink(org) : t(`cfg.${kind}.impact`))),
    footer: [
      h('button', { type: 'button', class: 'btn', 'data-testid': 'org-prompt-later', onclick: () => m.close() }, t('cfg.later')),
      kind === 'none' ? act : null, kind === 'none' ? contactButton(org, { cls: 'btn primary', need: 'first' }) : null, kind === 'none' ? null : act,
    ].filter(Boolean),
  });
  return m;
}

// The link IT gave (lib/org-policy.js): read as the click allows, its settings then reviewed.
const useGiven = (org, link) => openSetup({ current: org, link });
function openGiven(org, link) {
  const m = openModal({
    title: t('cfg.given.title'), testId: 'org-prompt-given',
    content: h('div', { class: 'org-ask' }, h('p', { class: 'upd-text' }, t('cfg.given.text', { host: hostOf(link) })), h('p', { class: 'upd-text' }, t('cfg.given.impact'))),
    footer: [
      h('button', { type: 'button', class: 'btn', 'data-testid': 'org-prompt-later', onclick: () => m.close() }, t('cfg.later')),
      h('button', { type: 'button', class: 'btn primary', 'data-testid': 'org-prompt-given-go', onclick: () => { m.close(); useGiven(org, link); } }, icon('check', { size: 16 }), t('cfg.given.go')),
    ],
  });
  return m;
}

// ---------------------------------------------------------------- Settings → Organization

const refreshButton = (org) => h('button', {
  type: 'button', class: 'btn primary', 'data-testid': 'org-check-updates', onclick: busyClick(() => reviewUpdates(org)),
}, icon('refresh', { size: 16 }), t('org.checkUpdates'));

// The links: when each was last loaded and checked, what went wrong and what to do; without one, whom to ask for it.
// `stops` (1.98): given what ends its following, for the page to call as it closes.
export function linksBlock(org, { stops = null } = {}) {
  const el = h('div', { class: 'org-links', 'data-testid': 'org-links' });
  const fact = (id, k, v) => h('div', null, h('dt', null, k), h('dd', { 'data-testid': `org-link-${id}` }, v));
  const draw = () => {
    const list = linksWithState(org);
    const next = stampOf(linkState().nextAt);
    const partly = partlyLinked(org);
    // Beside "Refresh now", unless a problem or the note below has it.
    const locked = list.find(({ record }) => record?.need === 'key');
    const beside = list.some(({ record }) => !record?.need && accessLost(record?.problem)) ? null
      : contactButton(org, { testId: 'org-links-contact', need: locked ? keyNeed(locked.record) : 'other' });
    el.replaceChildren(...list.map(({ source, record }) => {
      const need = record?.need || '';
      // Not the same link with another access: both would read the same.
      const moving = record?.move && !sameFile(record.move, source.url) ? shownLink(record.move) : '';
      const act = need === 'key' ? h('button', { type: 'button', class: 'btn sm', 'data-testid': 'org-link-key', onclick: () => openKeyDialog(org, { source, record }) }, icon('lock', { size: 14 }), t('cfg.enterKey'))
        : need ? h('button', { type: 'button', class: 'btn sm', 'data-testid': `org-link-${need}`, onclick: busyClick(() => reviewUpdates(org, { moves: movesOf([{ record }]) })) }, t(`cfg.${need}.go`)) : null;
      return h('div', { class: 'org-link', 'data-testid': 'org-link', 'data-need': need },
        h('div', { class: 'org-link-head' }, icon('link', { size: 16 }), h('span', { class: 'org-link-url', 'data-testid': 'org-link-url' }, shownLink(source.url)),
          record && (record.loadedAt || record.signed) ? h('span', { class: `chip${record.signed ? ' ok' : ''}`, 'data-testid': 'org-link-protected' }, icon(record.signed ? 'lock' : 'eye', { size: 12 }), t(record.signed ? 'cfg.sealed' : 'cfg.clear')) : null),
        h('dl', { class: 'org-link-facts' },
          fact('loaded', t('cfg.loadedAt'), stampOf(record?.loadedAt || source.at) || t('cfg.never')),
          fact('checked', t('cfg.checkedAt'), stampOf(record?.checkedAt) || t('cfg.never')),
          next && record ? fact('next', t('cfg.nextAt'), next) : null),
        record?.problem ? h('div', { class: `banner ${need === 'confirm' ? 'info' : 'warn'}`, 'data-testid': 'org-link-problem' }, icon(need === 'confirm' ? 'info' : 'alert'),
          h('span', { class: 'grow' }, need === 'key' && record.keys.length ? t('cfg.newKey.short') : problemKept(record.problem), moving ? ` ${t('cfg.moving', { url: moving })}` : ''), act || (accessLost(record.problem) ? contactButton(org, { testId: 'org-link-contact', cls: 'btn sm', need: 'link' }) : null)) : null);
    }), ...(list.length ? [h('p', { class: 'help', 'data-testid': 'org-links-note' }, t(partly ? 'cfg.auto.part' : 'cfg.auto'))] : []),
    // A service's page is read again too, only when asked.
    ...(readableSources(org).length ? [h('div', { class: 'bk-actions' }, refreshButton(org), beside)] : []),
    ...(givenLink(org) ? [h('div', { class: 'banner info', 'data-testid': 'org-given' }, icon('info'),
      h('span', { class: 'grow' }, h('b', null, t('cfg.given.title')), ' ', t('cfg.given.text', { host: hostOf(givenLink(org)) })),
      h('button', { type: 'button', class: 'btn sm', 'data-testid': 'org-given-go', onclick: () => useGiven(org, givenLink(org)) }, t('cfg.given.go')))]
      : withoutLink(org) ? [h('div', { class: 'banner info', 'data-testid': 'org-no-link', 'data-partly': String(partly) }, icon('info'), h('span', { class: 'grow' }, ...(partly ? [h('b', null, t('cfg.partly.title')), ' ', partlyText(org)]
        : [h('b', null, t('cfg.none.title')), ' ', t('cfg.none.note')]), ' ', askLink(org)), contactButton(org, { cls: 'btn sm', need: 'first' }))] : []));
  };
  draw();
  let shown = false;
  const stop = onLinkState(() => {
    shown ||= el.isConnected;
    if (shown && !el.isConnected) return void stop();
    draw();
  });
  stops?.push(stop);
  return el;
}

// ---------------------------------------------------------------- open pages

const HIDDEN_MS = 5 * 60e3;

// Settings the background put in use (or another tab): this page keeps working with those it started with, and starts again
// when asked, or by itself once hidden for a while with nothing under way in it.
export function followSettings(ctx) {
  const area = globalThis.chrome?.storage?.local;
  const org = ctx.config.org;
  if (!area || !org) return;
  watchForms();
  const said = takeSaid();
  if (said) toast(t(said), 'ok', 5000);
  startLinkState().then(tidyLinks).catch(() => {});
  let waiting = false;
  let hiddenAt = document.visibilityState === 'hidden' ? Date.now() : 0;
  const say = () => toast(t('cfg.said.new'), 'info', 60e3, { action: { label: t('cfg.said.reload'), testId: 'org-reload', run: () => location.reload() } });
  globalThis.chrome.storage.onChanged.addListener((changes, where) => {
    if (where !== 'local' || !changes[ORG_KEY]?.newValue || isSavedHere()) return;
    const now = storedOrgSettings(changes[ORG_KEY].newValue, { insecure: INSECURE });
    const was = waiting;
    waiting = !!now && !sameSettings(now, org);
    if (waiting && !was && document.visibilityState === 'visible') say();
  });
  document.addEventListener('visibilitychange', () => {
    hiddenAt = document.visibilityState === 'hidden' ? Date.now() : 0;
    if (waiting && !hiddenAt) say();
  });
  setInterval(async () => {
    if (!waiting || !hiddenAt || Date.now() - hiddenAt < HIDDEN_MS || formInUse(ctx) || await pageInUse()) return;
    if (hiddenAt) location.reload();
  }, 30e3);
}

// A link moved to another site in the background: the former site is let go here (the service worker only checks access).
async function tidyLinks() {
  if (!linkState().left) return;
  await letGoUnused();
  await orgRefresh().inTurn(async () => {
    const area = globalThis.chrome.storage.local;
    const { [LINKS_KEY]: kept } = await area.get(LINKS_KEY);
    if (kept) await area.set({ [LINKS_KEY]: { ...linksOf(kept), left: false } });
  });
}
