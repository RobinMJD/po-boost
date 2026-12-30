// How a PO Boost tab saves the draft it edits (1.98). Several tabs may show the same draft: a tab writes only what was
// changed in it, and never over a draft that another tab changed, sent or deleted since this tab last read or wrote it.
// What the user typed here is then kept as a draft of its own.
import { KEYS } from './store.js';
import { isEmptyDraft, newDraft } from './model.js';

// A draft's version: when it was last changed (null: not stored).
const version = (d) => (d ? Number(d.updatedAt) || 0 : null);
const KEPT = [KEYS.drafts, KEYS.activeDraft];

// What becomes of `draft` as changed in a tab: `seen`, the version that tab last read or wrote (`blank`: an empty draft);
// `typed`: by the user, not filled in by PO Boost; `spare`: the id it takes if it has to go on as another draft.
function outcome(stored, { draft, seen, blank, typed, spare }) {
  const now = version(stored);
  // An empty draft deleted elsewhere (another one was started there) is simply stored again.
  if (now === seen || now === version(draft) || (!stored && blank)) return { as: 'saved', draft };
  if (!typed) return { as: 'theirs', draft: stored };
  return { as: 'moved', draft: { ...draft, id: spare }, gone: !stored };
}
const changes = (now, out) => (out.as === 'theirs' ? {}
  : { [KEYS.drafts]: { ...now[KEYS.drafts], [out.draft.id]: out.draft }, [KEYS.activeDraft]: out.draft.id });

// Saves what a tab being closed had left to save (its unsaved()), by PO Boost's worker (background.js): a page's own
// writes do not outlive it. `generation`: the data it read (lib/store.js); deleted since, its draft goes with it.
export async function saveLeft(store, left, generation) {
  if (typeof left?.draft?.id !== 'string' || typeof left.spare !== 'string') return;
  // Compared as the draft is written, not before: this may have waited behind another tab's write.
  await store.updateMany([...KEPT, store.GENERATION], (now) => (generation !== undefined && (now[store.GENERATION] ?? null) !== generation ? {}
    : changes(now, outcome(now[KEYS.drafts]?.[left.draft.id], left))));
}

// `current()` / `replace(draft)`: the draft being edited in this tab. `onMoved(from, draft, { gone })`: what was typed here
// goes on as another draft (`gone`: the one it was is no longer stored). `onTheirs(draft)`: another tab's version taken in
// place of this one, only while `canShow()` (no dialog open on this one).
export function createDraftKeeper({ store, current, replace, onMoved = () => {}, onTheirs = () => {}, canShow = () => true }) {
  let seen = null;
  let blank = true;
  let unsaved = false;
  let typed = false;
  let spare = newDraft().id;
  let edits = 0;
  let last = Promise.resolve();

  function settled(draft) {
    seen = version(draft);
    blank = isEmptyDraft(draft);
    unsaved = false;
    typed = false;
  }

  async function writeNow() {
    if (!unsaved) return null;
    const at = edits;
    let out = null;
    let mine;
    await store.updateMany(KEPT, (now) => {
      mine = current();
      if (!unsaved || !mine) return {};
      out = outcome(now[KEYS.drafts]?.[mine.id], { draft: mine, seen, blank, typed, spare });
      return changes(now, out);
    });
    if (!out || current()?.id !== mine.id) return out;
    const more = edits !== at;
    if (out.as === 'theirs') {
      if (more && typed) return out;
      unsaved = false;
      if (out.draft && canShow()) {
        settled(out.draft);
        replace(out.draft);
        onTheirs(out.draft);
      }
      return out;
    }
    if (more) {
      seen = version(out.draft);
      blank = isEmptyDraft(out.draft);
    } else settled(out.draft);
    if (out.as === 'moved') {
      spare = newDraft().id;
      replace({ ...current(), id: out.draft.id });
      onMoved(mine.id, current(), { gone: out.gone });
    }
    return out;
  }

  return {
    // `draft` as stored is now the one edited in this tab.
    opened: settled,
    // The draft edited here changed. `auto`: filled in by PO Boost, not typed: dropped if another tab has a newer version.
    changed({ auto = false } = {}) {
      unsaved = true;
      if (!auto) typed = true;
      edits += 1;
    },
    // Saves what changed here, one write at a time.
    write() {
      last = last.catch(() => {}).then(writeNow);
      return last;
    },
    // What is left to save, for saveLeft(); null: nothing.
    unsaved: () => (unsaved && current() ? { draft: current(), seen, blank, typed, spare } : null),
    // Another tab's newer version of the draft edited here, to show instead; null when there is none, or when something
    // changed here is not saved yet.
    newer(drafts) {
      const stored = current() && drafts?.[current().id];
      return !unsaved && stored && canShow() && version(stored) > (seen ?? 0) ? stored : null;
    },
  };
}
