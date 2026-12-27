import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { sharedLocationDestination } from './shared-location.mjs';

const run = promisify(execFile);

/** The page named a folder other than one directly inside the shared location. */
export class NotInSharedLocationError extends Error {}

/** What iCloud has uploaded from the shared location folder `directory`. Only a folder directly inside
 * `documents` is read, never a path the page names elsewhere. The native helper answers with one JSON
 * line; the walk is bounded so a folder that keeps growing cannot keep the main process waiting. */
export async function icloudSyncStatus(binary, documents, directory) {
  const folder = sharedLocationDestination(directory, documents);
  if (!folder) throw new NotInSharedLocationError('not in the shared location');
  const { stdout } = await run(binary, [folder], { timeout: 30_000, maxBuffer: 1 << 20 });
  let status;
  try { status = JSON.parse(stdout); } catch { status = undefined; }
  if (!status || !Number.isInteger(status.total) || !Number.isInteger(status.uploaded)) throw new Error('iCloud 同步状态无法读取');
  return status;
}
