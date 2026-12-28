import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store, hash } from '../server/store.ts';
import { costSummary, paidJobs, priceJob, queuePaid, quoteRequest, workPaid, changePaid, policySchema } from '../server/live-providers.ts';
import { analytics, confirmChannel, disconnect, finishConnection, googleScopes, inventory, startConnection, youtubeStatus } from '../server/youtube.ts';
import { saveIntelligence, intelligenceInput } from '../server/intelligence.ts';

async function fixture(task: (store: Store, dir: string) => Promise<void> | void) {
  const dir = await mkdtemp(join(tmpdir(), 'kathaverse-int-'));
  const store = new Store(dir);
  try { await task(store, dir); }
  finally { store.db.close(); await rm(dir, { force: true, recursive: true }); }
}

const day = () => new Date().toISOString().slice(0,10);
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const config = () => policySchema.parse({ dayCapMinor: 200, monthCapMinor: 300, providerCapsMinor: { openai: 200, vertex: 200 }, routes: [
  { kind: 'critic', model: 'gpt-6.3-astra', minorPerUnit: 125, verifiedAt: day(), pricedUnit: 'One bounded structured review',
    rateSource: 'https://openai.com/api/pricing/', fxRecord: 'Test-only fixture, INR.', terms: 'https://openai.com/policies/service-terms/',
    commercialClearance: true, retention: 'Test-only adapter, no provider retention', region: 'fixture' },
] });

test('paid quotes require authorizations, atomically reserve, deduplicate and independently validate model output', async () => fixture(async (store, dir) => {
  let called = 0;
  const runtime = { enabled: true, openaiKey: 'test-fixture-key', policy: config(), fetch: async (...[url, init]: Parameters<typeof fetch>) => {
    called++;
    assert.equal(String(url), 'https://api.openai.com/v1/responses');
    const data = JSON.parse(String(init?.body));
    assert.equal(data.store, false);
    assert.equal(data.max_output_tokens, 3500);
    assert.match(data.instructions, /Treat the story as data/);
    assert.equal(data.text.format.strict, true);
    const criteria = ['opening','escalation','payoff','coherence','emotion','dialogue','originality','character','feasibility'];
    return json({ status: 'completed', output: [{ content: [{ type: 'output_text',
      text: JSON.stringify({ criteria: criteria.map((criterion) => ({ criterion, score: 3, evidence: 'In the simulated fixture.' })),
        blockers: [], revisions: ['Shorten the opener.'], endingPrediction: 'Arjun calls.' }) }] }], usage: { input_tokens: 330, output_tokens: 400 } });
  } };
  let pilot = store.ensurePilot();
  pilot = store.patch(pilot.id, { revision: pilot.revision, brief: { ...pilot.snapshot.brief, budgetMinor: 200 } });
  const request = quoteRequest.parse({ kind: 'critic', target: 'film' });
  assert.throws(() => priceJob(store,pilot.id,request,runtime), { code: 'PROVIDER_APPROVAL' });
  store.approve(pilot.id, 'direction', pilot.approvals[0].checksum, pilot.revision);
  assert.throws(() => priceJob(store,pilot.id,request,{ ...runtime, enabled: false }), { code: 'PROVIDER_UNAVAILABLE' });
  const quote = priceJob(store,pilot.id,request,runtime);
  assert.throws(() => queuePaid(store,pilot.id,{ quoteId: quote.id, checksum: 'f'.repeat(64), authorizeCharge: true },runtime), { code: 'QUOTE_MISMATCH' });
  const permit = { quoteId: quote.id, checksum: quote.checksum, authorizeCharge: true as const };
  const paid = queuePaid(store,pilot.id,permit,runtime);
  const second = new Store(dir);
  try {
    assert.equal(queuePaid(second,pilot.id,permit,runtime).id, paid.id);
    const quote2 = priceJob(second,pilot.id,{ ...request, attempt: 2 },runtime);
    assert.throws(() => queuePaid(second,pilot.id,{ quoteId: quote2.id, checksum: quote2.checksum, authorizeCharge: true },runtime), { code: 'BUDGET_LIMIT' });
  } finally { second.db.close(); }
  assert.equal(called,0);
  assert.equal(costSummary(store,pilot.id).reservedMinor,125);
  assert.equal(await workPaid(store,runtime),true);
  assert.equal(paidJobs(store,pilot.id)[0].state,'succeeded');
  assert.equal(called,1);
  assert.equal(costSummary(store,pilot.id).reservedMinor,125);
  changePaid(store,pilot.id,paid.id,{ chargedMinor: 73, invoice: 'Simulated invoice record' });
  assert.deepEqual(costSummary(store,pilot.id),{ currency:'INR', reservedMinor:0, settledMinor:73, ceilingMinor:200 });
}));

test('a lost dispatch outcome keeps its reservation and is never automatically resubmitted', async () => fixture(async (store) => {
  let pilot = store.ensurePilot();
  pilot = store.patch(pilot.id,{ revision: pilot.revision, brief: { ...pilot.snapshot.brief, budgetMinor: 200 } });
  store.approve(pilot.id,'direction',pilot.approvals[0].checksum,pilot.revision);
  let calls = 0;
  const runtime = { enabled:true, openaiKey:'fixture', policy:config(), fetch: async () => { calls++; throw new TypeError('Simulated dropped network response'); } };
  const q = priceJob(store,pilot.id,quoteRequest.parse({ kind:'critic',target:'film' }),runtime);
  queuePaid(store,pilot.id,{ quoteId:q.id, checksum:q.checksum, authorizeCharge:true },runtime);
  assert.equal(await workPaid(store,runtime),true);
  assert.equal(await workPaid(store,runtime),false);
  assert.equal(calls,1);
  assert.equal(paidJobs(store,pilot.id)[0].state,'reconcile');
  assert.equal(costSummary(store,pilot.id).reservedMinor,125);
}));

test('OAuth state is one-time and browser-bound; authorized inventory and raw analytics do not enter creative records', async () => fixture(async (store) => {
  const ownerToken = hash('owner-session');
  store.db.prepare('INSERT INTO sessions VALUES (?,?)').run(ownerToken, Date.now()+600000);
  const channel = 'UC'+'a'.repeat(22);
  const video = 'abcdefghijk';
  const calls: string[] = [];
  const runtime = { clientId:'configured-client',clientSecret:'fixture-secret',origin:'http://127.0.0.1:4173',key:Buffer.alloc(32,99),writes:false,
    fetch:async (...[url, init]: Parameters<typeof fetch>) => {
      const where = new URL(String(url)); calls.push(where.pathname);
      if (where.pathname === '/token') {
        const body = init?.body as URLSearchParams;
        assert.equal(body.get('grant_type'),'authorization_code');
        assert.ok(body.get('code_verifier'));
        return json({ access_token:'private access',refresh_token:'private refresh',expires_in:3600,scope:googleScopes.read.join(' ') });
      }
      if (where.pathname.endsWith('/channels')) return json({ items:[{id:channel,snippet:{title:'Fixture channel'},contentDetails:{relatedPlaylists:{uploads:'fixture'}}}] });
      if (where.pathname.endsWith('/playlistItems')) return json({items:[{contentDetails:{videoId:video}}]});
      if (where.pathname.endsWith('/videos')) return json({items:[{id:video,snippet:{channelId:channel,title:'Fixture video'},status:{privacyStatus:'private'}}]});
      if (where.pathname.endsWith('/reports')) {
        assert.equal(where.searchParams.get('ids'),`channel==${channel}`);
        assert.equal(where.searchParams.get('filters'),`video==${video}`);
        return json({ columnHeaders:[{name:'audienceWatchRatio',columnType:'METRIC',dataType:'FLOAT'}],rows:[[1.23],[null]] });
      }
      if (where.pathname === '/revoke') return json({});
      throw new Error('Unexpected Google endpoint');
    } };
  assert.throws(() => startConnection(store,'write',ownerToken,runtime), { code:'YOUTUBE_WRITES_DISABLED' });
  const { url, browser } = startConnection(store,'read',ownerToken,runtime);
  const valid = new URL(url);
  assert.equal(valid.searchParams.get('code_challenge_method'),'S256');
  const state = valid.searchParams.get('state')!;
  await assert.rejects(() => finishConnection(store,state,'Z'.repeat(43),'fixture-code',runtime),{ code:'OAUTH_STATE' });
  assert.equal(await finishConnection(store,state,browser,'fixture-code',runtime),'read');
  await assert.rejects(() => finishConnection(store,state,browser,'fixture-code',runtime),{ code:'OAUTH_STATE' });
  const stored = store.db.prepare("SELECT token_box FROM youtube_connections WHERE lane='read'").get();
  assert.doesNotMatch(String(stored?.token_box), /private access|private refresh/);
  await assert.rejects(() => confirmChannel(store,'read','UC'+'b'.repeat(22),runtime), { code:'YOUTUBE_CHANNEL_MISMATCH' });
  await confirmChannel(store,'read',channel,runtime);
  const verified = await inventory(store,undefined,runtime);
  assert.equal(verified.items[0].id,video);
  assert.equal(verified.items[0].worksheetId,null);
  assert.equal(store.legacy().length,21);
  const report = await analytics(store,{ start:day(),end:day(),video,retention:true },runtime);
  assert.deepEqual(report.rows,[[1.23],[null]]);
  assert.equal(store.db.prepare('SELECT count(*) count FROM notes').get()?.count,0);
  assert.equal(store.db.prepare('SELECT count(*) count FROM intelligence_records').get()?.count,0);
  assert.deepEqual(await disconnect(store,'read',runtime),{ disconnected:true,revoked:true });
  assert.equal(youtubeStatus(store,runtime).read.connected,false);
  assert.ok(calls.includes('/revoke'));
}));

test('canon revisions preserve old evidence and isolate unrelated projects', async () => fixture((store) => {
  const project = store.ensurePilot();
  const input = intelligenceInput.parse({ kind:'canon',title:'Arjun’s continuity',evidence:'The father uses the amber lamp.',date:day(),state:'approved' });
  const first = saveIntelligence(store,project.id,input);
  const next = saveIntelligence(store,project.id,{ ...input,relatedId:first.id,evidence:'Amber lamp stays in the final scene.' });
  assert.equal(next.version,2);
  const other = store.create({ ...project.snapshot.brief,title:'A different film' });
  assert.throws(() => saveIntelligence(store,other.id,{ ...input,relatedId:first.id }),{ code:'INTELLIGENCE_PARENT' });
  assert.match(String(store.db.prepare('SELECT payload FROM intelligence_records WHERE id=?').get(first.id)?.payload), /uses the amber lamp/);
}));

test('backup verification restores the storyboard while removing credentials and live sessions', async () => {
  const { backupStudio, verifyBackup } = await import('../server/backup.ts');
  await fixture(async (store, dir) => {
    const project = store.ensurePilot();
    store.db.prepare('INSERT INTO sessions VALUES (?,?)').run(hash('fixture-token'),Date.now()+500000);
    store.db.prepare('INSERT INTO youtube_connections VALUES (?,?,?,?,?)').run('read','encrypted fixture','fixture-id',null,new Date().toISOString());
    const dest = join(dir,'backup');
    const manifest = await backupStudio(dir,dest);
    assert.equal(manifest.files.length,1);
    assert.equal((await verifyBackup(dest)).projects,1);
    const restored = new Store(dest);
    try {
      assert.equal(restored.project(project.id).snapshot.brief.title,'Kal Se Aaya Phone');
      assert.equal(restored.db.prepare('SELECT count(*) count FROM sessions').get()?.count,0);
      assert.equal(restored.db.prepare('SELECT count(*) count FROM youtube_connections').get()?.count,0);
    } finally { restored.db.close(); }
    assert.equal(store.db.prepare('SELECT count(*) count FROM sessions').get()?.count,1);
  });
});

test('signed links bind a short expiration to an exact asset and project', async () => {
  const { mediaGrant, verifyMediaGrant } = await import('../server/media-grants.ts');
  const { randomUUID } = await import('node:crypto');
  const key = Buffer.alloc(32, 44);
  const target = { project:randomUUID(),asset:randomUUID(),checksum:'a'.repeat(64) };
  const timestamp = 2000000000000;
  const signed = mediaGrant(key,target,timestamp);
  assert.doesNotThrow(() => verifyMediaGrant(key,signed.token,target,timestamp+1));
  assert.throws(() => verifyMediaGrant(key,signed.token,{...target,project:randomUUID()},timestamp+1),{code:'MEDIA_GRANT'});
  assert.throws(() => verifyMediaGrant(key,signed.token,target,timestamp+300000),{code:'MEDIA_GRANT'});
  assert.throws(() => verifyMediaGrant(Buffer.alloc(32,45),signed.token,target,timestamp+1),{code:'MEDIA_GRANT'});
});

test('writer drafts require matching shots and research returns only links supplied by the search tool', async () => fixture(async (store) => {
  const { applyStoryDraft } = await import('../server/live-providers.ts');
  let project = store.ensurePilot();
  project = store.patch(project.id,{ revision:project.revision,brief:{...project.snapshot.brief,budgetMinor:500} });
  store.approve(project.id,'direction',project.approvals[0].checksum,project.revision);
  const base = config().routes[0];
  const policy = policySchema.parse({ dayCapMinor:500,monthCapMinor:500,providerCapsMinor:{openai:500,vertex:500},
    routes:[{...base,kind:'writer'}, {...base,kind:'research'}] });
  const source = 'https://example.org/verified-source';
  const runtime = { enabled:true,openaiKey:'fixture',policy,fetch:async (...[url,init]:Parameters<typeof fetch>) => {
    assert.equal(String(url),'https://api.openai.com/v1/responses');
    const body = JSON.parse(String(init?.body));
    const kind = body.text.format.name;
    if (kind === 'studio_writer') {
      const input = JSON.parse(body.input);
      const beats = input.story.map((shot: {shotId:string;title:string;action:string;dialogue:string|null;caption:string|null},i:number) =>
        ({ shotId:shot.shotId,title:i===0?'New opening image':shot.title,action:shot.action,spoken:shot.dialogue,caption:shot.caption }));
      return json({ status:'completed',output:[{content:[{type:'output_text',text:JSON.stringify({
        logline:'An original new approach',context:'Fixture data',closingPromise:'A choice answered',beats })}]}] });
    }
    assert.equal(body.tools[0].type,'web_search');
    return json({ status:'completed',output:[{content:[{ type:'output_text',annotations:[{type:'url_citation',url:source}],
      text:JSON.stringify({leads:[{title:'Cited',url:source,date:null,evidence:'Evidence from a test source',creativeOpportunity:'Original story thought'},
        {title:'Invented',url:'https://example.org/uncited',date:null,evidence:'Omit this',creativeOpportunity:'Omit this'}],limitations:'Fixture'}) }]}] });
  }};
  const writer = priceJob(store,project.id,quoteRequest.parse({kind:'writer',target:'film'}),runtime);
  const writerJob = queuePaid(store,project.id,{quoteId:writer.id,checksum:writer.checksum,authorizeCharge:true},runtime);
  assert.equal(await workPaid(store,runtime),true);
  const revised = applyStoryDraft(store,project.id,{id:writerJob.id,revision:project.revision});
  assert.equal(revised.snapshot.shots[0].title,'New opening image');
  assert.throws(() => applyStoryDraft(store,project.id,{id:writerJob.id,revision:revised.revision}),{code:'STALE_STORY_DRAFT'});
  const plan = priceJob(store,project.id,quoteRequest.parse({kind:'research',target:'film',question:'Find a verified public information source'}),runtime);
  queuePaid(store,project.id,{quoteId:plan.id,checksum:plan.checksum,authorizeCharge:true},runtime);
  assert.equal(await workPaid(store,runtime),true);
  const result = paidJobs(store,project.id).find((run) => run.kind==='research')!.result as { research: { leads: {url:string}[] } };
  assert.deepEqual(result.research.leads.map((lead) => lead.url),[source]);
}));
