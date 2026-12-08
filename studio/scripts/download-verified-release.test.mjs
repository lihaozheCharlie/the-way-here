import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { verifyPublicRangeProbe } from './download-verified-release.mjs';

test('verifyPublicRangeProbe checks head and tail byte slices and total Content-Range', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'twh-range-probe-'));
  try {
    const artifact = path.join(dir, 'sample.dmg');
    const content = Buffer.alloc(1024);
    for (let i = 0; i < content.length; i++) content[i] = (i * 31) & 0xff;
    await writeFile(artifact, content);
    const seen = [];
    const mockFetch = async (_url, options) => {
      seen.push(options.headers.range);
      const match = options.headers.range.match(/^bytes=(\d+)-(\d+)$/);
      const start = Number(match[1]), end = Number(match[2]);
      return new Response(content.subarray(start, end + 1), {
        status: 206,
        headers: { 'content-range': `bytes ${start}-${end}/${content.length}` },
      });
    };
    await verifyPublicRangeProbe({ url: 'https://api.github.com/repos/example/repo/releases/assets/1', artifact, size: content.length, probeBytes: 128, fetchImpl: mockFetch });
    assert.deepEqual(seen, ['bytes=0-127', 'bytes=896-1023']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('verifyPublicRangeProbe rejects mismatched bytes, wrong total size and unsafe URLs', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'twh-range-probe-bad-'));
  try {
    const artifact = path.join(dir, 'sample.dmg');
    const content = Buffer.from('0123456789abcdef'.repeat(32));
    await writeFile(artifact, content);
    await assert.rejects(
      verifyPublicRangeProbe({ url: 'http://insecure.example/a', artifact, size: content.length, probeBytes: 64 }),
      /HTTPS/,
    );
    await assert.rejects(
      verifyPublicRangeProbe({
        url: 'https://api.github.com/repos/example/repo/releases/assets/1',
        artifact,
        size: content.length,
        probeBytes: 64,
        fetchImpl: async () => new Response(Buffer.alloc(64, 0), { status: 206, headers: { 'content-range': `bytes 0-63/${content.length}` } }),
      }),
      /differ/,
    );
    await assert.rejects(
      verifyPublicRangeProbe({
        url: 'https://api.github.com/repos/example/repo/releases/assets/1',
        artifact,
        size: content.length,
        probeBytes: 64,
        fetchImpl: async () => new Response(content.subarray(0, 64), { status: 206, headers: { 'content-range': `bytes 0-63/${content.length + 1}` } }),
      }),
      /Content-Range/,
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
