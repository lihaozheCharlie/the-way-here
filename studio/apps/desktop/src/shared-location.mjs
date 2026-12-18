import path from 'node:path';

/** `requested` when it names a folder directly inside `documents`, otherwise an empty string.
 * The page may only name a folder the shared location holds, never any other path. */
export function sharedLocationDestination(requested, documents) {
  if (typeof requested !== 'string' || !requested || requested.includes('\0')) return '';
  try {
    const destination = path.resolve(requested);
    return path.dirname(destination) === path.resolve(documents) ? destination : '';
  } catch { return ''; }
}
