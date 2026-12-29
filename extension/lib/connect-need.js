// What a page needs before it can show what Talentia lists (1.98), from the session's status and whether a sign-in is
// under way: { state, button }. Pure.
//   state   'ok' | 'connecting' | 'unreachable' (Talentia isn't answering) | 'no-access' | 'signed-out'
//   button  'signin' | 'retry' | null
export function connectNeed(status, signingIn = false) {
  if (status === 'connected') return { state: 'ok', button: null };
  if (status === 'connecting') return { state: 'connecting', button: null };
  if (status === 'error') return { state: 'unreachable', button: 'retry' };
  if (status === 'no_access') return { state: 'no-access', button: 'retry' };
  return { state: 'signed-out', button: signingIn ? null : 'signin' };
}
