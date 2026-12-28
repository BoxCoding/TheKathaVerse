import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store, hash, jobView } from '../server/store.ts';
import { attemptDir, work } from '../server/worker.ts';
import { mediaHealth } from '../server/media.ts';

test('worker renders and verifies the actual 60-second pilot with video, audio, captions and export', { skip: process.env.KV_TEST_MEDIA !== '1', timeout: 150000 }, async () => {
  const health = await mediaHealth();
  assert.equal(health.ready, true, 'FFmpeg and FFprobe must be on PATH or configured');
  const parent = process.env.KV_MEDIA_TEST_DIR;
  if (parent) await mkdir(parent, { recursive: true });
  const dir = await mkdtemp(join(parent ?? tmpdir(), 'kathaverse-media-'));
  const store = new Store(dir);
  try {
    let pilot = store.ensurePilot();
    for (const { gate, checksum } of pilot.approvals.slice(0, 4)) pilot = store.approve(pilot.id, gate, checksum, pilot.revision);
    const job = store.enqueue(pilot.id, pilot.revision);
    assert.equal(job.state, 'queued');
    assert.equal(await work(store), true);
    const persisted = store.job(job.id);
    const output = jobView(persisted);
    if (output.state === 'failed') {
      const debug = await readFile(join(attemptDir(store, persisted), 'worker-diagnostic.txt'), 'utf8').catch(() => '');
      assert.fail(`${output.error}\n${debug}`);
    }
    assert.equal(output.state, 'succeeded');
    assert.ok(output.result);
    assert.equal(output.result.width, 1080);
    assert.equal(output.result.height, 1920);
    assert.equal(output.result.durationMs, 60000);
    assert.equal(output.result.audioCodec, 'aac');
    assert.equal(output.result.subtitleCodec, 'mov_text');
    assert.equal(output.result.isPublishable, false);
    assert.equal(output.result.costMinor, 0);
    if (parent) console.log('Pilot outputs: ' + attemptDir(store, persisted));
    for (const [name, entry] of Object.entries(output.result.items)) {
      const bytes = await readFile(join(attemptDir(store, persisted), name));
      assert.equal(hash(bytes), entry.checksum, name);
      assert.equal(bytes.byteLength, entry.bytes, name);
    }
  } finally { store.db.close(); if (!parent) await rm(dir, { recursive: true, force: true }); }
});
