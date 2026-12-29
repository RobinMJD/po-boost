// Connected services (1.74, lib/services.js): Settings & help → Services, each service the organization's settings name
// with each of its values and where it comes from (PO Boost's own default, or the organization's settings); and their rows
// in the settings' review, with what new settings would change in them (the sensitive changes in red). From 1.75, each
// one's connection (ui/service-actions.js serviceConnection): allowed on its site or not, signed in there, its options.
import { guideLink } from './guide-link.js';
import { h, icon } from './dom.js';
import { t, tn, getLanguage } from '../lib/i18n.js';
import { servicesOf, serviceValues, serviceName, serviceHost, serviceUsable, unusableWhy, serviceChanges, allows, SERVICE_FEATURES } from '../lib/services.js';
import { sourcesOfSection } from '../lib/org-merge.js';
import { shownLink } from '../lib/org-config.js';

// Where a source of the settings comes from, as people read it (1.74): the file a.json, the link https://…, pasted, typed in.
export function sourceLabel(src) {
  const kind = src?.kind === 'url' ? 'link' : src?.kind;
  return { file: t('org.from.file', { name: src?.label }), link: t('org.from.url', { url: shownLink(src?.url) }), manual: t('org.from.manual'), demo: t('org.demo'), build: t('org.from.build'), paste: t('org.from.paste'), service: t('org.from.service', { name: src?.label }) }[kind] || '';
}
// A source that could not be read again: a sentence of its own, so its first word takes a capital ("The link…", 1.98).
export function sourceFailed(src) {
  const text = t('org.updateFailed', { source: sourceLabel(src) });
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
}
// The source a service's values came from (the file or link of the settings that set it), or ''.
const serviceSource = (org, sv) => sourcesOfSection(org, sv.files ? 'companion' : `services.${sv.id}`).map(sourceLabel).join(', ');

const sourceText = (source, org, sv) => {
  if (source === 'builtin') return t('svc.src.builtin');
  const base = org?.revision != null ? t(source === 'companion' ? 'svc.src.companionRev' : 'svc.src.orgRev', { rev: org.revision }) : t(source === 'companion' ? 'svc.src.companion' : 'svc.src.org');
  const from = sv ? serviceSource(org, sv) : '';
  return from ? `${base} · ${from}` : base;
};

// A scope as people read it (1.74, docs/organization-settings.md): no company listed is all of the user's; no supplier
// listed shares nothing. Each count's codes on hover.
export const scopeCompaniesText = (scope) => (scope.companies.length ? tn('org.scopeCompanies', scope.companies.length) : t('org.scope.allCompanies'));
export const scopeSuppliersText = (scope) => (scope.suppliers.length ? tn('org.scopeSuppliers', scope.suppliers.length) : t('org.scope.noSupplier'));
export function scopeView(scope, { testId = null } = {}) {
  const part = (text, codes, kind) => h('span', { class: `svc-scope-${kind}`, title: codes.length ? codes.join(', ') : null, 'data-testid': testId ? `${testId}-${kind}` : null }, text);
  return h('span', { class: 'svc-scope', 'data-testid': testId },
    part(scopeCompaniesText(scope), scope.companies, 'companies'), ' · ', part(scopeSuppliersText(scope), scope.suppliers, 'suppliers'));
}

function valueText(row) {
  if (row.field.startsWith('features.')) return t(row.value === 'allow' ? 'svc.allow' : 'svc.deny');
  if (row.field === 'scope') return scopeView(row.value);
  if (row.field === 'auth' && row.value === 'session') return t('svc.session');
  return row.value == null || row.value === '' ? '—' : String(row.value);
}

// What a service can do now: its tab from the next version; files only (a 1.69 companion); or why it cannot be used.
export function serviceStatus(service) {
  if (service.files) return { key: 'svc.status.files', tone: 'info' };
  if (!serviceUsable(service)) return { key: unusableWhy(service), tone: 'bad' };
  return { key: 'svc.status.live', tone: 'info' };
}

// Settings & help → Services.
// `connection(ctx, service)` (1.75): its connection's box, for those that work through their site.
export function servicesCard(ctx, { connection = null } = {}) {
  const org = ctx.config?.org || null;
  const lang = getLanguage();
  const list = servicesOf(org);
  const card = h('div', { class: 'card', 'data-testid': 'services-card' }, h('h3', null, icon('globe'), t('svc.title'), ' ', guideLink('organization')), h('p', null, t('svc.text')));
  if (!list.length) {
    card.append(h('p', { class: 'muted', 'data-testid': 'services-none' }, t('svc.none')));
    return card;
  }
  for (const s of list) {
    const status = serviceStatus(s);
    const rows = serviceValues(s).flatMap((row) => [
      h('div', { class: 'k sub' }, t(`svc.f.${row.field}`)),
      h('div', { class: 'v sub', 'data-testid': `svc-${s.id}-${row.field}`, 'data-source': row.source },
        h('span', { class: row.field.startsWith('features.') && row.value === 'allow' ? 'ok-text' : '' }, valueText(row)), ' ',
        h('span', { class: `chip svc-src ${row.source}`, 'data-testid': 'svc-source' }, sourceText(row.source, org, s))),
    ]);
    card.append(h('section', { class: 'svc', 'data-testid': 'service', 'data-id': s.id },
      h('div', { class: 'svc-head' }, h('b', { 'data-testid': 'svc-name' }, serviceName(s, lang)), h('span', { class: 'muted' }, ` · ${serviceHost(s)}`)),
      h('div', { class: `svc-status ${status.tone}-text`, 'data-testid': 'svc-status' }, icon(status.tone === 'bad' ? 'alert' : 'info', { size: 14 }), h('span', null, t(status.key))),
      connection && serviceUsable(s) ? connection(ctx, s) : null,
      h('div', { class: 'kv' }, ...rows)));
  }
  return card;
}

// The services of settings `s`, as rows of a .kv grid (the settings' review, Settings & help → Organization): each one's name
// and address, what it may do, its scope; with `before` (the settings in use), what would change, the sensitive changes
// (address, manifest, channel, sign-in, scope, a feature turned on) in red.
export function serviceRows(s, { ids, before = null } = {}) {
  const lang = getLanguage();
  const list = servicesOf(s);
  const changes = before ? serviceChanges(before, s) : [];
  if (!list.length && !changes.length) return [];
  const rows = [];
  const changeOf = (id) => changes.find((c) => c.id === id) || null;
  for (const sv of list) {
    const c = changeOf(sv.id);
    const allowed = SERVICE_FEATURES.filter((f) => allows(sv, f)).map((f) => t(`svc.f.features.${f}`));
    rows.push(
      h('div', { class: 'k' }, t('svc.k'), c ? [' ', h('span', { class: `org-changed${c.sensitive ? ' sensitive' : ''}`, 'data-testid': `${ids}changed` }, t(c.kind === 'added' ? 'svc.added' : 'org.changed'))] : null),
      h('div', { class: `v${c ? ' changed' : ''}`, 'data-testid': `${ids}service-${sv.id}`, 'data-changed': c ? 'true' : null },
        h('div', null, h('b', null, serviceName(sv, lang)), ` · ${serviceHost(sv)}`),
        h('div', { class: 'muted' }, allowed.length ? t('svc.allows', { list: allowed.join(', ') }) : t('svc.allowsNone')),
        sv.auth === 'session' ? h('div', { class: 'muted', 'data-testid': `${ids}service-session` }, t('svc.session')) : null,
        h('div', { class: 'muted' }, scopeView(sv.scope, { testId: `${ids}service-scope` })),
        (s.sources?.length || 0) > 1 && serviceSource(s, sv)
          ? h('div', { class: 'muted org-from', 'data-testid': 'org-from', 'data-section': `services.${sv.id}` }, t('org.fromSource', { source: serviceSource(s, sv) })) : null,
        sv.files ? null : !serviceUsable(sv) ? h('div', { class: 'bad-text' }, t(unusableWhy(sv))) : null,
        c?.replaces ? h('div', { class: 'muted', 'data-testid': `${ids}service-replaces` }, t('svc.replaces', { name: c.replacesName?.[getLanguage()] || c.replacesName?.en || c.replaces })) : null,
        c?.kind === 'changed' && c.changes.length ? changeList(c) : null,
        c?.kind === 'added' ? h('div', { class: 'svc-change sensitive bad-text', 'data-testid': `${ids}service-added` }, icon('alert', { size: 12 }), t('svc.willWork', { name: serviceName(sv, lang), host: serviceHost(sv) })) : null));
  }
  for (const c of changes.filter((x) => x.kind === 'removed')) {
    rows.push(h('div', { class: 'k' }, t('svc.k'), ' ', h('span', { class: 'org-changed', 'data-testid': `${ids}changed` }, t('svc.removed'))),
      h('div', { class: 'v changed', 'data-testid': `${ids}service-${c.id}`, 'data-changed': 'true' }, h('s', null, c.name?.[lang] || c.id), ' ', h('span', { class: 'muted' }, t('svc.removedText'))));
  }
  return rows;
}

function changeList(c) {
  const show = (field, v) => {
    if (v == null) return '—';
    if (field.startsWith('features.')) return t(v === 'allow' ? 'svc.allow' : 'svc.deny');
    if (field === 'name') return v[getLanguage()] || v.en;
    if (field === 'scope.companies' && Array.isArray(v) && !v.length) return t('org.scope.allCompanies');
    if (field === 'scope.suppliers' && Array.isArray(v) && !v.length) return t('org.scope.noSupplier');
    if (field === 'auth' && v === 'session') return t('svc.session');
    if (Array.isArray(v)) return v.length ? v.join(', ') : '—';
    return String(v);
  };
  return h('ul', { class: 'svc-changes', 'data-testid': 'svc-changes' }, ...c.changes.map((x) => h('li', {
    class: x.sensitive ? 'sensitive bad-text' : '', 'data-testid': 'svc-change', 'data-field': x.field, 'data-sensitive': String(x.sensitive),
  }, x.sensitive ? icon('alert', { size: 12 }) : null, h('b', null, t(`svc.f.${x.field}`)), ': ', show(x.field, x.before), ' → ', show(x.field, x.after),
  x.sensitive ? h('span', { class: 'sr-only' }, ` (${t('svc.sensitive')})`) : null)));
}
