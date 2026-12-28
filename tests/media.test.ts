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

test('production cut uses licensed takes and measured voice, blocks defects, and binds final approval', { skip: process.env.KV_TEST_MEDIA !== '1', timeout: 180000 }, async () => {
  const { execFile } = await import('node:child_process');
  const { promisify } = await import('node:util');
  const { Readable } = await import('node:stream');
  const { mediaTool } = await import('../server/media.ts');
  const { addDefect, closeDefect, importAsset, chooseAsset, buildAssembly, filmCandidate, approveFilm, approvedFilm, assetContext } = await import('../server/production.ts');
  const dir = await mkdtemp(join(tmpdir(), 'kathaverse-assembly-'));
  const store = new Store(dir);
  try {
    const ff = (args: string[]) => promisify(execFile)(mediaTool('ffmpeg'), ['-v','error','-nostdin','-y', ...args], { timeout: 45000 });
    await ff(['-f','lavfi','-i','color=c=darkgreen:s=270x480:r=30','-t','8.2','-c:v','libx264','-pix_fmt','yuv420p','-threads','1',join(dir,'fixture.mp4')]);
    await ff(['-f','lavfi','-i','sine=frequency=150:sample_rate=48000','-t','0.9','-c:a','pcm_s16le',join(dir,'fixture.wav')]);
    await ff(['-f','lavfi','-i','color=c=red:s=270x480','-frames:v','1','-update','1','-threads','1',join(dir,'fixture.png')]);
    await ff(['-i',join(dir,'fixture.mp4'),'-c','copy','-metadata','comment=Distinct provider mock fixture',join(dir,'vertex.mp4')]);
    const [take, voice, reference, providerVideo] = await Promise.all(['fixture.mp4','fixture.wav','fixture.png','vertex.mp4'].map((name) => readFile(join(dir,name))));
    let project = store.ensurePilot();
    project = store.patch(project.id, { revision: project.revision, metadata: { ...project.snapshot.metadata, synthetic: true, madeForKids: false, paidPromotion: false } });
    const add = async (kind: 'take' | 'dialogue' | 'reference', target: string, bytes: Buffer) => {
      const asset = await importAsset(store, project.id, { kind, target, name: 'Original test fixture', license: 'Integration test fixture', rightsEvidence: 'Created procedurally in test', commercialPermission: true },
        Readable.from([bytes]), { origin: 'owner-upload' });
      return chooseAsset(store, project.id, asset.id);
    };
    assert.throws(() => buildAssembly(store, project.id, project.snapshot), { code: 'ASSEMBLY_MEDIA' });
    await assert.rejects(() => add('take', project.snapshot.shots[0].id, Buffer.from('invalid')), { code: 'ASSET_FORMAT' });
    let firstAsset = '';
    for (const shot of project.snapshot.shots) {
      const imported = await add('take', shot.id, take);
      if (!firstAsset) firstAsset = imported.id;
      if (shot.line) await add('dialogue', shot.id, voice);
    }
    await add('reference', 'cast-0', reference);
    await add('reference', 'cast-1', reference);
    const [opening, nextShot] = project.snapshot.shots;
    const firstFrame = await add('reference', opening.id, reference);
    assert.notEqual(assetContext({ ...project.snapshot, shots: [{ ...opening, camera: 'Changed angle' }, ...project.snapshot.shots.slice(1)] },
      'reference', opening.id), firstFrame.dependency_hash);
    for (const { gate, checksum } of project.approvals.slice(0,4)) project = store.approve(project.id, gate, checksum, project.revision);
    const provider = await import('../server/live-providers.ts');
    const revised = store.patch(project.id,{revision:project.revision,brief:{...project.snapshot.brief,budgetMinor:1000}});
    project = store.approve(revised.id,'board',revised.approvals.find((item) => item.gate==='board')!.checksum,revised.revision);
    const still = store.db.prepare("SELECT asset_id FROM production_selections WHERE project_id=? AND kind='reference' AND target='cast-0'").get(project.id);
    const vertexPath = 'projects/fixture-project/locations/us-central1/publishers/google/models/veo-3.1-generate-001';
    let submitted = 0;
    const mockVertex = { enabled:true,vertexProject:'fixture-project',vertexRegion:'us-central1',adc:async ()=>'fixture ADC',
      policy:provider.policySchema.parse({ dayCapMinor:1000,monthCapMinor:1000,providerCapsMinor:{openai:1000,vertex:1000},routes:[{
        kind:'take',model:'veo-3.1-generate-001',minorPerUnit:10,verifiedAt:new Date().toISOString().slice(0,10),
        rateSource:'https://cloud.google.com/vertex-ai/generative-ai/pricing',pricedUnit:'Fixture generated second',fxRecord:'Test only.',
        terms:'https://cloud.google.com/terms/service-terms',commercialClearance:true,retention:'Fixture requests only.',region:'us-central1' }] }),
      fetch:async (...[url,init]:Parameters<typeof fetch>) => {
        const input = JSON.parse(String(init?.body));
        if (String(url).endsWith(':predictLongRunning')) {
          submitted++;
          assert.equal(input.parameters.aspectRatio,'9:16');
          assert.equal(input.parameters.durationSeconds,4);
          assert.equal(input.parameters.generateAudio,false);
          assert.equal(input.instances[0].image.mimeType,'image/png');
          return Response.json({name:vertexPath+'/operations/fixture-op'});
        }
        assert.equal(String(url).endsWith(':fetchPredictOperation'),true);
        assert.equal(input.operationName,vertexPath+'/operations/fixture-op');
        return Response.json({done:true,response:{videos:[{bytesBase64Encoded:providerVideo.toString('base64')}]}});
      } };
    const request = provider.quoteRequest.parse({kind:'take',target:opening.id,referenceId:firstFrame.id});
    assert.throws(() => provider.priceJob(store,project.id,{ ...request,target:nextShot.id },mockVertex), { code: 'VIDEO_REFERENCE' });
    assert.equal(provider.priceJob(store,project.id,{ ...request,referenceId:String(still?.asset_id) },mockVertex).units,4);
    const quote = provider.priceJob(store,project.id,request,mockVertex);
    const generated = provider.queuePaid(store,project.id,{quoteId:quote.id,checksum:quote.checksum,authorizeCharge:true},mockVertex);
    assert.equal(await provider.workPaid(store,mockVertex),true);
    assert.equal(provider.paidJobs(store,project.id)[0].state,'polling');
    store.db.prepare('UPDATE provider_jobs SET next_check=0 WHERE id=?').run(generated.id);
    assert.equal(await provider.workPaid(store,mockVertex),true);
    assert.equal(provider.paidJobs(store,project.id)[0].state,'succeeded');
    assert.equal(submitted,1);
    const job = store.enqueue(project.id, project.revision, (snapshot) => buildAssembly(store, project.id, snapshot));
    assert.equal(await work(store), true);
    const persisted = store.job(job.id);
    const output = jobView(persisted);
    if (persisted.state !== 'succeeded') assert.fail(await readFile(join(attemptDir(store, persisted), 'worker-diagnostic.txt'), 'utf8').catch(() => persisted.error ?? ''));
    assert.equal(output.result?.mode, 'assembly');
    assert.equal(output.result?.durationMs, 60000);
    assert.ok(Math.abs((output.result?.items['dialogue-cues.wav'].bytes ?? 0) - 5_760_000) < 1024);
    const captions = await readFile(join(attemptDir(store,persisted), 'captions.srt'), 'utf8');
    assert.match(captions, /00:00:03,300 --> 00:00:04,200/);
    const defect = addDefect(store, project.id, { assetId: firstAsset, target: project.snapshot.shots[0].id, severity: 'major',
      kind: 'identity', evidence: 'Fixture owner review checkpoint.', remediation: 'Reinspect identity against original reference.' });
    assert.throws(() => filmCandidate(store, project.id, job.id), { code: 'QUALITY_BLOCKED' });
    closeDefect(store, project.id, defect.id, 'The fixture identity evidence was inspected.');
    const candidate = filmCandidate(store, project.id, job.id);
    assert.throws(() => approvedFilm(store, project.id, job.id), { code: 'FINAL_REVIEW_REQUIRED' });
    approveFilm(store, project.id, { jobId: job.id, checksum: candidate.checksum, originality: true, rights: true, performance: true,
      imageContinuity: true, timing: true, audioCaptions: true, policyReviewed: true, evidence: 'This is simulated owner approval for synthetic integration fixtures only.' });
    assert.equal(approvedFilm(store, project.id, job.id).checksum, candidate.checksum);

    // The YouTube transport is a deterministic mock. All bytes are local test fixtures.
    const yt = await import('../server/youtube.ts');
    const login = hash('fixture owner session');
    store.db.prepare('INSERT INTO sessions VALUES (?,?)').run(login, Date.now() + 600_000);
    const channel = 'UC' + 'c'.repeat(22);
    const videoId = 'abcdef12345';
    const receipt = (value: unknown, status = 200, headers: Record<string,string> = {}) =>
      new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
    let sent = 0;
    let uploads = 0;
    let chunks = 0;
    let releases = 0;
    let videoVisibility = 'private';
    const runtime = { clientId: 'fixture Google client', clientSecret: 'fixture Google secret', origin: 'http://127.0.0.1:4173',
      key: Buffer.alloc(32, 3), writes: true, fetch: async (...[url, init]: Parameters<typeof fetch>) => {
        const endpoint = new URL(String(url));
        if (endpoint.pathname === '/token') return receipt({ access_token: 'fixture', refresh_token: 'fixture', expires_in: 3600, scope: yt.googleScopes.write.join(' ') });
        if (endpoint.pathname === '/youtube/v3/channels') return receipt({ items: [{ id: channel, snippet: { title: 'Fixture' },contentDetails: {relatedPlaylists: {uploads: 'fixture'}} }] });
        if (endpoint.pathname === '/upload/youtube/v3/videos' && init?.method === 'POST') {
          uploads++;
          const authorized = JSON.parse(String(init.body));
          assert.equal(authorized.status.privacyStatus, 'private');
          assert.equal(authorized.status.containsSyntheticMedia, true);
          assert.equal(authorized.paidProductPlacementDetails.hasPaidProductPlacement, false);
          return receipt({}, 200, { Location: 'https://www.googleapis.com/upload/youtube/v3/videos?upload_id=test-session' });
        }
        if (endpoint.pathname === '/upload/youtube/v3/videos' && init?.method === 'PUT') {
          const range = new Headers(init.headers).get('Content-Range')!;
          const existing = sent ? { Range: `bytes=0-${sent-1}` } : {};
          if (range.startsWith('bytes */')) return new Response(null, { status: 308, headers: existing as Record<string,string> });
          assert.match(range, new RegExp('^bytes ' + sent + '-'));
          const body = init.body as Uint8Array;
          chunks++;
          if (chunks === 1) {
            sent += Math.floor(body.length / 2);
            return new Response(null, { status: 308, headers: { Range: `bytes=0-${sent-1}` } });
          }
          sent += body.length;
          return receipt({ id: videoId, status: { privacyStatus: 'private', containsSyntheticMedia: true } },201);
        }
        if (endpoint.pathname === '/youtube/v3/videos' && init?.method === 'PUT') {
          releases++;
          const update = JSON.parse(String(init.body));
          assert.equal(update.id,videoId);
          videoVisibility = update.status.privacyStatus;
          return receipt({ id: videoId, status: update.status });
        }
        if (endpoint.pathname === '/youtube/v3/videos') return receipt({ items: [{ id: videoId, snippet: { channelId: channel,title: 'Fixture' }, status: { privacyStatus: videoVisibility, uploadStatus: 'processed' } }] });
        throw new Error('Unexpected YouTube request');
      } };
    const conn = yt.startConnection(store,'write',login,runtime);
    await yt.finishConnection(store,new URL(conn.url).searchParams.get('state')!,conn.browser,'fixture',runtime);
    await yt.confirmChannel(store,'write',channel,runtime);
    const input = yt.publishInput.parse({ jobId: job.id, channelId: channel, action: 'upload' });
    assert.throws(() => yt.publishPlan(store,project.id,{ ...input,visibility:'public' },runtime),{ code:'PRIVATE_UPLOAD_REQUIRED' });
    const prepared = yt.publishPlan(store,project.id,input,runtime);
    assert.throws(() => yt.queuePublishing(store,project.id,{ ...input,checksum:'0'.repeat(64),authorize:true },runtime),{ code:'PUBLISHING_CHECKSUM' });
    const queued = yt.queuePublishing(store,project.id,{ ...input,checksum:prepared.checksum,authorize:true },runtime);
    assert.equal(yt.queuePublishing(store,project.id,{ ...input,checksum:prepared.checksum,authorize:true },runtime).id,queued.id);
    assert.equal(await yt.workPublishing(store,runtime),true);
    assert.equal(await yt.workPublishing(store,runtime),true);
    assert.equal(await yt.workPublishing(store,runtime),true);
    assert.equal(uploads,1);
    assert.equal(chunks,2);
    assert.equal(sent,output.result!.items['preview.mp4'].bytes);
    assert.equal(yt.publishingJobs(store,project.id)[0].state,'succeeded');
    assert.equal(releases,0);
    const release = { ...input,action:'release' as const,visibility:'unlisted' as const };
    const releasePlan = yt.publishPlan(store,project.id,release,runtime);
    yt.queuePublishing(store,project.id,{ ...release,checksum:releasePlan.checksum,authorize: true },runtime);
    assert.equal(await yt.workPublishing(store,runtime),true);
    assert.equal(releases,1);
    assert.equal(yt.publishingJobs(store,project.id)[0].state,'succeeded');


    const cut = project.snapshot.shots.map((shot, index) => index === 0 ? { ...shot, action: 'A changed opening frame.' } : shot);
    const edited = store.patch(project.id, { revision: project.revision, shots: cut });
    assert.throws(() => buildAssembly(store, project.id, edited.snapshot), { code: 'ASSEMBLY_MEDIA' });
    assert.equal(store.db.prepare('SELECT count(*) count FROM production_selections WHERE project_id=? AND kind=\'take\'').get(project.id)?.count, 10);
    assert.throws(() => approvedFilm(store, project.id, job.id), { code: 'APPROVAL_REQUIRED' });
  } finally { store.db.close(); await rm(dir, { recursive: true, force: true }); }
});
