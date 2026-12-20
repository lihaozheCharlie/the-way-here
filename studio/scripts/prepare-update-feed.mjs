import { readFile, writeFile } from 'node:fs/promises';
import { isReleaseAssetURL, validateUpdateFeed } from '../apps/desktop/src/updates.mjs';

// The copy of the native manifest published on the official site. It describes the same ZIP as
// the release copy, but as a bare file name plus the GitHub API address of the asset: the updater
// only accepts entries that end in .zip, and clients reach the API without going through github.com.
export function siteUpdateManifest(native, release, installerAssetUrl) {
  const file = native?.files?.length === 1 ? native.files[0] : undefined;
  const official = `https://github.com/lihaozheCharlie/the-way-here/releases/download/mac-v${release.version}/${release.installer?.filename}`;
  if (!isReleaseAssetURL(installerAssetUrl) || native?.version !== release.version || native?.path !== release.installer?.filename || native?.sha512 !== release.installer?.sha512 || file?.url !== official || file.sha512 !== release.installer.sha512 || file.size !== release.installer.size) throw new Error('Native update manifest does not describe the verified ZIP');
  return { ...native, assetApiUrl:installerAssetUrl, files:[{ ...file, url:release.installer.filename }] };
}
export async function writeUpdateFeed(release, output, notes = {}) {
  if (release.ready !== true) throw new Error('Release has not passed notarization');
  const expected = `The-Way-Here-${release.version}-${release.arch}.dmg`;
  if (release.filename !== expected) throw new Error('Unexpected release filename');
  const feed = {
    schemaVersion:1,
    version:release.version,
    notes,
    downloads:{ [release.arch]:{
      url:`https://github.com/lihaozheCharlie/the-way-here/releases/download/mac-v${release.version}/${release.filename}`,
      size:release.size, sha256:release.sha256, minimumSystemVersion:release.minimumSystemVersion,
      ...(release.installer ? { installer:release.installer } : {}),
    } },
  };
  if (!validateUpdateFeed(feed, release.arch)) throw new Error('Unsupported release architecture');
  await writeFile(output, JSON.stringify(feed, null, 2) + '\n');
  return feed;
}
export async function readReleaseNotes(env = process.env) {
  const notes = {};
  for (const [locale, key] of [['zh','TWH_RELEASE_NOTES_ZH'], ['en','TWH_RELEASE_NOTES_EN']]) {
    if (env[key]) notes[locale] = (await readFile(env[key], 'utf8')).trim();
  }
  return notes;
}
