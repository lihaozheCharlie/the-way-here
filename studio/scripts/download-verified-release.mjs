import { spawn } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdir, open, stat, rename } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

function headerArgs(headers = {}) {
  const args = [];
  for (const [key, value] of Object.entries(headers)) {
    if (/[\r\n:]/.test(key) || /[\r\n]/.test(String(value))) throw new Error(`Invalid HTTP header: ${key}`);
    args.push('--header', `${key}: ${value}`);
  }
  return args;
}

// Versioned release URLs are immutable; a resumed download is still accepted
// only after checking the full file's expected size and cryptographic digest.
export async function downloadVerifiedRelease({ url, destination, size, algorithm, digest, headers = {} }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Expected public HTTPS release URL');
  if (!Number.isSafeInteger(size) || size <= 0 || !['sha256','sha512'].includes(algorithm)) throw new Error('Invalid artifact metadata');
  await mkdir(path.dirname(destination), { recursive:true });
  const partial = destination + '.part';
  async function matches(file) {
    const info = await stat(file).catch(error => { if (error.code === 'ENOENT') return null; throw error; });
    if (!info) return false;
    if (info.size > size) throw new Error('Downloaded artifact exceeds expected size');
    if (info.size !== size) return false;
    const hash = createHash(algorithm);
    for await (const chunk of createReadStream(file)) hash.update(chunk);
    if (hash.digest(algorithm === 'sha512' ? 'base64' : 'hex') !== digest) throw new Error('Downloaded artifact checksum mismatch');
    return true;
  }
  if (await matches(destination)) return destination;
  const extraHeaders = headerArgs(headers);
  for (let attempt=1; attempt<=5; attempt++) {
    if (await matches(partial)) { await rename(partial,destination); return destination; }
    console.log(`Downloading ${path.basename(destination)} (attempt ${attempt}, resumes partial bytes).`);
    const code = await new Promise((resolve,reject) => {
      const child=spawn('curl',['--silent','--show-error','--fail','--proto','=https','--proto-redir','=https','--location','--connect-timeout','30','--max-time','1800','--continue-at','-',...extraHeaders,'--output',partial,url],{stdio:'inherit'});
      child.on('error',reject); child.on('close',resolve);
    });
    if (await matches(partial)) { await rename(partial,destination); return destination; }
    if (code === 0) throw new Error('Downloaded artifact size mismatch');
  }
  throw new Error('Public release download failed after five attempts; partial bytes preserved');
}

// Confirm an already digest-verified hosted asset is anonymously downloadable and
// serves the exact head and tail bytes (including DMG UDIF trailer) without re-downloading
// hundreds of megabytes over throttled links.
export async function verifyPublicRangeProbe({ url, artifact, size, headers = {}, probeBytes = 65536, fetchImpl = fetch }) {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) throw new Error('Expected public HTTPS release URL');
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('Invalid artifact metadata');
  const local = await stat(artifact);
  if (local.size !== size) throw new Error('Local artifact size differs from release metadata');
  const span = Math.min(probeBytes, size);
  const ranges = [[0, span - 1]];
  if (size > span) ranges.push([size - span, size - 1]);
  const handle = await open(artifact, 'r');
  try {
    for (const [start, end] of ranges) {
      const expectedLength = end - start + 1;
      const expected = Buffer.alloc(expectedLength);
      const { bytesRead } = await handle.read(expected, 0, expectedLength, start);
      if (bytesRead !== expectedLength) throw new Error('Failed to read local artifact probe slice');
      let verified = false;
      let lastError;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try {
          const response = await fetchImpl(parsed.href, {
            headers: { ...headers, range: `bytes=${start}-${end}` },
            signal: AbortSignal.timeout(30_000),
          });
          if (response.status !== 206) throw new Error(`Expected HTTP 206 for public range probe, got ${response.status}`);
          const contentRange = response.headers.get('content-range');
          const expectedRange = `bytes ${start}-${end}/${size}`;
          if (contentRange !== expectedRange) throw new Error(`Unexpected Content-Range: ${contentRange} (expected ${expectedRange})`);
          const actual = Buffer.from(await response.arrayBuffer());
          if (!actual.equals(expected)) throw new Error(`Public range probe bytes ${start}-${end} differ from verified artifact`);
          verified = true;
          break;
        } catch (error) {
          lastError = error;
        }
      }
      if (!verified) throw lastError;
    }
  } finally {
    await handle.close();
  }
}
