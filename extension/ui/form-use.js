// Whether something is being typed or filled in on this page (1.95, on its own since 1.96): a popup then waits, and the page
// does not start again by itself.
const TYPING_MS = 3000;
const FIELDS = 'textarea, [contenteditable="true"], input:not([type=search], [type=checkbox], [type=radio], [type=range], [type=file])';
let lastTyped = 0;
let watching = false;
const edited = new Set();

export function watchForms() {
  if (watching) return;
  watching = true;
  document.addEventListener('input', (e) => {
    lastTyped = Date.now();
    if (e.target.matches?.(FIELDS)) edited.add(e.target);
  }, true);
}

export const formInUse = (ctx) => ctx.route === 'new'
  || (Date.now() - lastTyped < TYPING_MS && !!document.activeElement?.matches?.('input, textarea, [contenteditable="true"]'))
  || [...edited].some((el) => {
    if (!el.isConnected) return !edited.delete(el);
    return !!String(el.isContentEditable ? el.textContent : el.value).trim();
  });
