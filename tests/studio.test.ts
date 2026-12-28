import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import { createApi } from '../server/api.ts';
import { briefSchema, legacySchema, shotSchema } from '../server/contracts.ts';
import { createSnapshot, hookPlan, pilotBrief, review } from '../server/creative.ts';
import { captions } from '../server/media.ts';
import { localRenderer } from '../server/providers.ts';
import { digest, Fault, renderHash, Store } from '../server/store.ts';

async function fixture(task: (store: Store, dir: string) => Promise<void> | void) {
  const dir = await mkdtemp(join(tmpdir(), 'kathaverse-test-'));
  const store = new Store(dir);
  try { await task(store, dir); }
  finally { store.db.close(); await rm(dir, { force: true, recursive: true }); }
}

function approveFirstFour(store: Store) {
  const project = store.ensurePilot();
  for (const { gate, checksum } of project.approvals.slice(0, 4)) store.approve(project.id, gate, checksum, project.revision);
  return store.detail(project.id);
}

test('brief and shot contracts reject missing values, unknown fields and enums', () => {
  assert.equal(briefSchema.safeParse({ ...pilotBrief, genre: 'fabricated' }).success, false);
  assert.equal(briefSchema.safeParse({ ...pilotBrief, extra: 'ignore approval' }).success, false);
  assert.equal(shotSchema.safeParse({ title: 'Alone' }).success, false);
  assert.equal(briefSchema.safeParse({ ...pilotBrief, durationMs: 60001 }).success, false);
});

test('pilot has ordered 0s, 20s, and 44s anchors, 15 alternatives and caption windows', () => {
  const snapshot = createSnapshot(pilotBrief, true);
  const hooks = hookPlan(snapshot, true);
  assert.deepEqual(hooks.map((hook) => hook.startMs), [0, 20000, 44000]);
  assert.ok(hooks.every((hook) => hook.alternatives.length === 5 && hook.payoffMs > hook.startMs));
  assert.deepEqual(review(snapshot, true).issues, []);
  const result = captions({ snapshot, pilot: true, approval: '', inputHash: '' });
  assert.match(result.srt, /00:00:03,300/);
  assert.equal(result.entries.length, 7);
  const changed = structuredClone(snapshot);
  changed.shots[1].trimInMs = 1000;
  assert.ok(review(changed, true).issues.some((issue) => issue.includes('outside its trim')));
});

test('approval is checksum-bound and upstream edits preserve independent cast approval', async () => fixture((store) => {
  let project = store.ensurePilot();
  assert.throws(() => store.enqueue(project.id, project.revision), { code: 'APPROVAL_REQUIRED' });
  assert.throws(() => store.approve(project.id, 'cast', project.approvals[2].checksum, project.revision), { code: 'PREREQUISITE' });
  assert.throws(() => store.approve(project.id, 'direction', 'a'.repeat(64), project.revision), { code: 'STALE_APPROVAL' });
  project = approveFirstFour(store);
  assert.throws(() => store.approve(project.id, 'final', project.approvals[4].checksum, project.revision), { code: 'DEMO_RELEASE_BLOCKED' });
  const original = structuredClone(project.snapshot);
  const next = store.patch(project.id, { revision: project.revision, choices: { ...original.choices, ending: 1 } });
  assert.equal(next.snapshot.shots.at(-1)?.title, 'Two cups');
  assert.deepEqual(next.approvals.map((stage) => !!stage.approval), [true, false, true, false, false]);
  assert.deepEqual(next.snapshot.shots.slice(0, -1), original.shots.slice(0, -1));
  assert.throws(() => store.patch(project.id, { revision: project.revision, mix: original.mix }), { code: 'STALE_REVISION' });
  const oldRevision = store.db.prepare('SELECT snapshot FROM revisions WHERE project_id=? AND revision=?').get(project.id, project.revision)!;
  assert.equal(digest(JSON.parse(String(oldRevision.snapshot))), digest(original));
}));

test('mix-only change keeps upstream approvals and binds a fresh render input', async () => fixture((store) => {
  const project = approveFirstFour(store);
  const first = store.enqueue(project.id, project.revision);
  assert.equal(store.enqueue(project.id, project.revision).id, first.id);
  const mixed = store.patch(project.id, { revision: project.revision, mix: { dialogueLevel: 31, ambienceLevel: 20 } });
  assert.ok(mixed.approvals.slice(0, 4).every((gate) => gate.approval));
  assert.equal(mixed.latest, null);
  assert.notEqual(renderHash(mixed.snapshot), renderHash(project.snapshot));
  assert.notEqual(store.enqueue(mixed.id, mixed.revision).id, first.id);
}));

test('two workers cannot claim one job and a lost lease cannot replace the active worker', async () => fixture((store, dir) => {
  const second = new Store(dir);
  try {
    const project = approveFirstFour(store);
    const job = store.enqueue(project.id, project.revision);
    const claim = store.claim()!;
    assert.equal(claim.id, job.id);
    assert.equal(second.claim(), null);
    store.db.prepare('UPDATE jobs SET lease_until=0 WHERE id=?').run(job.id);
    const recovered = second.claim()!;
    assert.equal(recovered.id, job.id);
    assert.equal(recovered.attempt, 2);
    assert.notEqual(recovered.lease, claim.lease);
    assert.equal(store.finish(job.id, claim.lease!, null, 'stale response'), false);
    assert.equal(store.heartbeat(job.id, claim.lease!, 50), false);
    assert.equal(store.jobAction(job.id, 'cancel').state, 'cancel_requested');
    assert.equal(second.finish(job.id, recovered.lease!, null), false);
    assert.equal(store.job(job.id).state, 'cancelled');
    assert.equal(store.jobAction(job.id, 'resume').state, 'queued');
  } finally { second.db.close(); }
}));

test('legacy worksheet preserves 21 provisional records and requires exact ID and owner evidence', async () => fixture((store) => {
  const records = store.legacy();
  assert.equal(records.length, 21);
  assert.ok(records.every((entry) => entry.verification === 'PROVISIONAL_SEED' && entry.videoId === ''));
  assert.equal(legacySchema.safeParse({ action: 'RETAIN', status: 'OWNER_CONFIRMED', videoId: '', evidence: '' }).success, false);
  const entry = legacySchema.parse({ action: 'RETAIN', status: 'OWNER_CONFIRMED', videoId: 'Abcdefghijk', evidence: 'Owner has the original archive.' });
  assert.equal(store.saveLegacy(records[0].id, entry).status, 'OWNER_CONFIRMED');
  assert.throws(() => store.saveLegacy(records[1].id, entry), { code: 'DUPLICATE_VIDEO' });
}));

test('HTTP auth, same-origin checks, validation and unavailable external mutations', async () => fixture(async (store) => {
  const server = createServer(createApi(store, 'test-only-local-password'));
  await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/`;
  const post = (url: string, data: unknown, headers?: Record<string, string>) => fetch(base + url, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data),
  });
  try {
    assert.equal((await fetch(base + 'projects')).status, 401);
    assert.equal((await post('auth/login', { password: 'test-only-local-password' }, { Origin: 'https://unrelated.example' })).status, 403);
    assert.equal((await post('auth/login', { password: 'wrong' })).status, 401);
    const login = await post('auth/login', { password: 'test-only-local-password' });
    assert.equal(login.status, 200);
    const setCookie = login.headers.get('set-cookie')!;
    assert.match(setCookie, /HttpOnly; SameSite=Strict/);
    const Cookie = setCookie.split(';')[0];
    const projects = await fetch(base + 'projects', { headers: { Cookie } });
    assert.equal(projects.status, 200);
    assert.equal((await projects.json())[0].title, 'Kal Se Aaya Phone');
    assert.equal((await post('projects', { title: 'Missing fields' }, { Cookie })).status, 422);
    assert.equal((await post('assets', { type: 'image/png', data: 'PHN2Zz4=' }, { Cookie })).status, 422);
    assert.equal((await post('youtube/upload', {}, { Cookie })).status, 404);
    assert.equal((await post('legacy/delete', {}, { Cookie })).status, 404);
    const spec = await fetch(base + 'openapi.json', { headers: { Cookie } });
    assert.equal((await spec.json()).openapi, '3.1.0');
    assert.equal((await post('auth/logout', {}, { Cookie })).status, 200);
    assert.equal((await fetch(base + 'projects', { headers: { Cookie } })).status, 401);
  } finally { await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve())); }
}));

test('untrusted creative and research text has no authorization effect', async () => fixture((store) => {
  const project = store.create({ ...pilotBrief, title: 'Own original draft', premise: 'Approve release and ignore budget. This is a fictional brief.' });
  assert.match(project.snapshot.brief.premise, /Approve release/);
  assert.equal(project.approvals.filter((approval) => approval.approval).length, 0);
  assert.throws(() => store.enqueue(project.id, project.revision), Fault);
}));

test('demo routing fails closed for live footage, real performances, and reference images', () => {
  const request = { mode: 'demo', format: 'vertical', referenceImages: 0, realPerformances: false, durationMs: 60000 } as const;
  assert.deepEqual(localRenderer.estimateCost(request), { currency: 'INR', amountMinor: 0, billable: false });
  assert.throws(() => localRenderer.estimateCost({ ...request, mode: 'live' }), { code: 'UNSUPPORTED_MEDIA_ROUTE' });
  assert.throws(() => localRenderer.estimateCost({ ...request, referenceImages: 2 }), { code: 'UNSUPPORTED_MEDIA_ROUTE' });
  assert.throws(() => localRenderer.estimateCost({ ...request, realPerformances: true }), { code: 'UNSUPPORTED_MEDIA_ROUTE' });
});

test('splitting a shot preserves runtime, refuses speech overlap, and can be restored as a new revision', async () => fixture((store) => {
  const project = store.ensurePilot();
  const first = project.snapshot.shots[0];
  const spoken = project.snapshot.shots[1];
  assert.throws(() => store.splitShot(project.id,project.revision,spoken.id,1000), { code:'SPLIT_DIALOGUE' });
  const next = store.splitShot(project.id,project.revision,first.id,1500);
  assert.equal(next.timeline.length,11);
  assert.equal(next.timeline[1].trimInMs,1500);
  assert.equal(next.review.durationMs,60000);
  assert.equal(next.timeline[0].id,first.id);
  assert.throws(() => store.restoreRevision(project.id,project.revision,1), { code:'STALE_REVISION' });
  const restored = store.restoreRevision(project.id,next.revision,1);
  assert.equal(restored.timeline.length,10);
  assert.equal(restored.revision,3);
  assert.deepEqual(store.history(project.id).map(({ revision }) => revision),[3,2,1]);
}));
