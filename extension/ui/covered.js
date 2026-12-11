// "+ Covered" on the Finance pages (1.67): while the user covers for colleagues (lib/cover.js), their POs can count with
// the user's own in "Mine" (Overview, Spend analysis, Reports and their exports), without changing any PO's owner. One
// choice for all those pages, on by default, remembered (lib/prefs-memory.js); shown only while covering someone.
import { h, icon } from './dom.js';
import { t } from '../lib/i18n.js';
import { coveringOf, coveredEntry } from '../lib/cover.js';
import { ownersOf } from '../lib/owner.js';
import { recall, remember } from '../lib/prefs-memory.js';
import { nameOfLogin } from './people.js';

const KEY = 'finance.covered';

export const coveringNow = (ctx) => coveringOf(ctx.settings);
// Whether the covered colleagues' POs count now: someone covered for, and the choice on.
export const coveredOn = (ctx) => coveringNow(ctx).length > 0 && recall(KEY, true) !== false;

// insights()'s `also` for `scope` (lib/insights.js), or null: not 'mine', or not counted.
export function financeAlso(ctx, scope) {
  if (scope !== 'mine' || !coveredOn(ctx)) return null;
  const covering = coveringNow(ctx);
  const owners = ownersOf(ctx);
  return (entry) => coveredEntry(entry, covering, owners);
}

// The colleagues covered for, by name.
export const coveredNames = (ctx) => coveringNow(ctx).map((c) => nameOfLogin(c)).join(', ');

// "Mine" as the pages and exports say it: "Mine + covered (Anna SMITH)" while they count.
export function scopeLabel(ctx, scope, mine) {
  return scope === 'mine' && coveredOn(ctx) ? t('cvf.mineWith', { mine, names: coveredNames(ctx) }) : mine;
}

// The chip beside "Mine / Everyone's": null while nobody is covered for; with "Everyone's", shown but not pressable (they
// are counted anyway). `onChange()` once switched.
export function coveredChip(ctx, { scope, onChange, testId }) {
  if (!coveringNow(ctx).length) return null;
  const on = coveredOn(ctx);
  const all = scope !== 'mine';
  return h('button', {
    type: 'button', class: `mk-filter cvf-chip${on && !all ? ' on' : ''}`, 'aria-pressed': String(on && !all), disabled: all, 'data-testid': testId,
    title: all ? t('cvf.allTip') : t(on ? 'cvf.onTip' : 'cvf.offTip', { names: coveredNames(ctx) }),
    onclick: () => {
      remember(KEY, !on);
      onChange();
    },
  }, icon('users', { size: 14 }), t('cvf.chip', { names: coveredNames(ctx) }));
}
