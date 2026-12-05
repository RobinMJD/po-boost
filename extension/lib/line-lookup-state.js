// Whether live line lists exist for the nature selected in the form. Lookups are asynchronous and the user can
// change nature (or company: reset) meanwhile: only the answer to the latest request may change the state.
export function createLineLookupState(load, onChange = () => {}) {
  const s = { status: 'idle', nature: null, promise: null };
  let generation = 0;

  function ensure(nature) {
    if (s.nature === nature && s.status === 'ready') return Promise.resolve(true);
    if (s.nature === nature && s.status === 'unavailable') return Promise.resolve(false);
    if (s.promise && s.nature === nature) return s.promise;
    const gen = ++generation;
    s.nature = nature;
    s.status = 'loading';
    onChange();
    const promise = Promise.resolve().then(() => load(nature)).then((res) => {
      if (gen !== generation) return false;
      s.status = res?.session ? 'ready' : 'unavailable';
      return !!res?.session;
    }).catch(() => {
      if (gen === generation) s.status = 'error';
      return false;
    }).finally(() => {
      if (s.promise === promise) s.promise = null;
      onChange();
    });
    s.promise = promise;
    return promise;
  }

  return {
    get status() { return s.status; },
    get nature() { return s.nature; },
    ensure,
    reset() {
      generation++;
      Object.assign(s, { status: 'idle', nature: null, promise: null });
    },
  };
}
