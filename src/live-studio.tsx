import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Asset, Defect, assetKinds as kinds, filmCandidate, projectAssets } from '../server/production.ts';
import type { paidCapabilities, paidJobs, priceJob, costSummary } from '../server/live-providers.ts';
import type { analytics, inventory, publishPlan, publishingJobs, youtubeStatus } from '../server/youtube.ts';
import type { IntelligenceKind, RecordView } from '../server/intelligence.ts';
import { isCastReference, referenceMatchesShot } from '../server/video-plan.ts';
import { api, Dialog, file, Icon, money, Notice, Panel, sec } from './ui.tsx';
import type { Job, Project } from './ui.tsx';
import { JobStatus } from './production.tsx';
import type { ProjectActions } from './production.tsx';

type MediaKind = typeof kinds.options[number];
type Production = { assets: ReturnType<typeof projectAssets>; defects: Defect[]; jobs: Job[]; sharing: boolean };
type Providers = { jobs: ReturnType<typeof paidJobs>; capabilities: ReturnType<typeof paidCapabilities>; ledger: ReturnType<typeof costSummary> };
type YouTube = ReturnType<typeof youtubeStatus>;
type PublishJob = ReturnType<typeof publishingJobs>[number];
type Candidate = Pick<ReturnType<typeof filmCandidate>, 'checksum'> & { jobId: string; approved: boolean; file: { checksum: string; bytes: number } };
const message = (error: unknown) => error instanceof Error ? error.message : 'Studio could not complete the request.';

function useData<T>(path: string, poll = 0) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState('');
  const reload = useCallback(async (cancelled: () => boolean = () => false) => {
    try {
      const value = await api<T>(path);
      if (!cancelled()) { setData(value); setError(''); }
    } catch (e) {
      if (!cancelled()) setError(message(e));
    }
  }, [path]);
  useEffect(() => {
    let alive = true;
    setData(undefined);
    void reload(() => !alive);
    const timer = poll ? setInterval(() => void reload(() => !alive), poll) : undefined;
    return () => { alive = false; clearInterval(timer); };
  }, [reload, poll]);
  return { data, error, reload };
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  async function run(fn: () => Promise<void>, success = '') {
    setBusy(true); setError(''); setNotice('');
    try { await fn(); setNotice(success); return true; }
    catch (e) { setError(message(e)); return false; }
    finally { setBusy(false); }
  }
  return { busy, notice, error, run };
}
function Signals({ error, notice }: { error?: string; notice?: string }) {
  return <>{error && <p className="error-text" role="alert">{error}</p>}{notice && <p role="status">{notice}</p>}</>;
}
const assetTitles: Record<MediaKind, string> = { take: 'Shot take', dialogue: 'Dialogue recording', reference: 'Cast reference',
  ambience: 'Ambience', foley: 'Foley', music: 'Licensed score' };
const stateName = (state: string) => state.replaceAll('_', ' ');
const mediaPath = (project: string, id: string) => `/api/projects/${project}/production/assets/${id}`;
function targetOptions(project: Project, kind: MediaKind, shotReferences = false) {
  if (kind === 'reference' && !shotReferences) {
    return project.snapshot.cast.map(({ name }, index) => ({ id: 'cast-' + index, title: name }));
  }
  if (kind === 'reference') {
    return project.timeline.map(({ id, title, index }) => ({ id, title: `Shot ${index + 1} · ${title}` }));
  }
  if (kind === 'take' || kind === 'dialogue') return project.timeline.filter((shot) => kind === 'take' || shot.line)
    .map(({ id, title }) => ({ id, title }));
  return [{ id: 'film', title: 'Full cut' }];
}
function targetName(project: Project, asset: { kind: MediaKind; target: string }) {
  return targetOptions(project, asset.kind, !isCastReference(asset.target)).find(({ id }) => id === asset.target)?.title ?? 'Previous version';
}

export function MediaLibrary({ project, allowed }: { project: Project; allowed: MediaKind[] }) {
  const resource = useData<Production>(`projects/${project.id}/production`, 6500);
  const action = useAction();
  const [kind, setKind] = useState<MediaKind>(allowed[0]);
  const [shared, setShared] = useState<{ url: string; expires: string }>();
  const shotReferences = allowed.includes('take');
  const options = targetOptions(project, kind, shotReferences);
  const titleFor = (role: MediaKind) => role === 'reference' && shotReferences ? 'Shot first frame' : assetTitles[role];
  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    const asset = form.get('media');
    if (!(asset instanceof File) || !asset.size) return;
    const ok = await action.run(async () => {
      const meta = { kind, target: form.get('target'), name: asset.name, license: form.get('license'), rightsEvidence: form.get('rights'),
        commercialPermission: form.get('permission') === 'on' };
      const binary = new TextEncoder().encode(JSON.stringify(meta));
      const response = await fetch(mediaPath(project.id, '').slice(0, -1), { method: 'POST',
        body: asset, headers: { 'Content-Type': 'application/octet-stream', 'X-KV-Intake': btoa(String.fromCharCode(...binary)) } });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error?.message ?? 'Media import failed.');
      await resource.reload();
    }, 'Media verified and added. Select it to use it in this cut.');
    if (ok) target.reset();
  }
  function select(asset: Asset) {
    void action.run(async () => {
      await api(`projects/${project.id}/production/select`, { assetId: asset.id });
      await resource.reload();
    }, 'The exact asset was selected.');
  }
  const items = resource.data?.assets.filter((asset) => allowed.includes(asset.kind) &&
    (asset.kind !== 'reference' || shotReferences !== isCastReference(asset.target)));
  return <Panel title="Authorized media">
    <form className="form-stack" onSubmit={(event) => void upload(event)}>
      <div className="field-grid"><label>Media role<select value={kind} onChange={(e) => setKind(e.target.value as MediaKind)}>
        {allowed.map((key) => <option key={key} value={key}>{titleFor(key)}</option>)}</select></label>
        <label>Applies to<select key={kind} name="target" required>{options.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label>
        <label>Source file<input type="file" name="media" required accept={kind === 'reference' ? 'image/png,image/jpeg' : kind === 'take' ? 'video/mp4,video/quicktime' : 'audio/wav,audio/mpeg'} /></label>
        <label>License or permission term<input name="license" maxLength={600} required /></label></div>
      <label>Rights evidence<textarea name="rights" maxLength={1500} required rows={2} /></label>
      <label className="inline-check"><input type="checkbox" name="permission" required /> I have permission for the intended commercial use.</label>
      <button className="button gold self-start" disabled={action.busy || !options.length}><Icon name="plus" size={16} /> Import media</button>
    </form>
    <Signals error={action.error || resource.error} notice={action.notice} />
    {shared && <label>Five-minute media link<input readOnly value={new URL(shared.url, location.origin).href} onFocus={(event) => event.currentTarget.select()} />
      <span className="small">Expires {new Date(shared.expires).toLocaleTimeString()}</span></label>}
    {items && !items.length && <p className="muted">No media has been imported in these roles.</p>}
    {items?.map((asset) => <div className="job-status" key={asset.id}>
      <div className="panel-head"><div><strong>{asset.filename}</strong><p>{titleFor(asset.kind)} · {targetName(project, asset)} · {asset.duration_ms ? sec(asset.duration_ms) : 'Still image'}</p>
        <p>Rights: {asset.provenance.license} · {asset.provenance.origin}</p></div>
        <span className={'pill ' + (asset.selected && asset.current ? 'good' : 'neutral')}>{!asset.current ? 'Previous version' : asset.selected ? 'Selected' : 'Available'}</span></div>
      <div className="button-row"><a className="button outline" href={mediaPath(project.id, asset.id)} target="_blank" rel="noreferrer">View original</a>
        <button className="button outline" disabled={action.busy || !asset.current || asset.selected} onClick={() => select(asset)}>Select asset</button>
        {resource.data?.sharing && <button className="button text" disabled={action.busy} onClick={() => void action.run(async () => {
          const link = await api<{ url: string; expires: string }>(`projects/${project.id}/production/assets/${asset.id}/share`, {});
          setShared(link);
        })}>Create expiring link</button>}</div>
    </div>)}
  </Panel>;
}

export function ProductionCut({ project }: { project: Project }) {
  const data = useData<Production>(`projects/${project.id}/production`, 1600);
  const action = useAction();
  const current = data.data?.jobs[0];
  const latest = current?.result ? current : null;
  return <Panel title="Production cut">
    <p className="muted">Select an aspect-matched take for every shot and measured audio for every spoken line. The production render uses the exact selected media.</p>
    <div className="button-row"><button className="button gold" disabled={action.busy || project.approvals.slice(0,4).some((a) => !a.approval)}
      onClick={() => void action.run(async () => { await api(`projects/${project.id}/render`, { revision: project.revision, mode: 'assembly' }); await data.reload(); }, 'Production cut queued.')}>
      <Icon name="play" size={16} /> Assemble selected media</button><a className="button outline" href="#generation">Select takes</a></div>
    <Signals error={action.error || data.error} notice={action.notice} />
    {current && <JobStatus job={current} busy={action.busy} jobAction={(job, intent) =>
      void action.run(async () => { await api(`jobs/${job.id}/${intent}`, {}); await data.reload(); })} />}
    {latest && <><div className="player"><video controls playsInline preload="metadata" aria-label="Assembled production cut" src={file(latest, 'preview.mp4')}>
      <track default kind="captions" label="English" srcLang="en" src={file(latest, 'captions.vtt')} /></video></div>
      <div className="button-row"><a className="button outline" href={file(latest, 'preview.mp4', true)}>Production MP4</a>
        <a className="button outline" href={file(latest, 'kathaverse-export.tar.gz', true)}>Production export</a>
        <a className="button outline" href="#quality">Review exact cut</a></div></>}
  </Panel>;
}

const Attestations = [
  ['originality', 'I reviewed originality, scene references and depicted identities.'], ['rights', 'I verified commercial rights, consent and source evidence.'],
  ['imageContinuity', 'I checked face, wardrobe, props, motion and continuity.'], ['performance', 'I watched acting, pronunciation and lip sync.'],
  ['timing', 'I reviewed pacing, hooks and resolution.'], ['audioCaptions', 'I reviewed the mix, caption accuracy and synchronization.'],
  ['policyReviewed', 'I verified audience and synthetic disclosure settings.'],
] as const;
export function FinalQuality({ project }: { project: Project }) {
  const service = useData<Production>(`projects/${project.id}/production`);
  const action = useAction();
  const [candidate, setCandidate] = useState<Candidate>();
  const [target, setTarget] = useState('film');
  const current = service.data?.jobs.find((job) => job.state === 'succeeded');
  async function record(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    const ok = await action.run(async () => {
      await api(`projects/${project.id}/production/defects`, { ...fields, target, assetId: fields.assetId || null });
      setCandidate(undefined); await service.reload();
    }, 'Defect recorded.');
    if (ok) form.reset();
  }
  async function approve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!candidate) return;
    const form = new FormData(event.currentTarget);
    await action.run(async () => {
      await api(`projects/${project.id}/production/approval`, { jobId: candidate.jobId, checksum: candidate.checksum, evidence: form.get('evidence'),
        ...Object.fromEntries(Attestations.map(([key]) => [key, form.get(key) === 'on'])) });
      setCandidate({ ...candidate, approved: true });
    }, 'Owner approval recorded for this exact production cut.');
  }
  return <>
    <Panel title="Defect register">
      <form className="form-stack" onSubmit={(event) => void record(event)}>
        <div className="field-grid"><label>Defect target<select value={target} onChange={(event) => setTarget(event.target.value)}><option value="film">Full cut</option>
          {project.timeline.map((shot) => <option key={shot.id} value={shot.id}>{shot.title}</option>)}</select></label>
          <label>Affected asset<select key={target} name="assetId"><option value="">Whole target</option>
            {service.data?.assets.filter((asset) => asset.target === target).map((asset) => <option key={asset.id} value={asset.id}>{asset.filename}</option>)}</select></label>
          <label>Defect category<select name="kind">{['identity','continuity','lip-sync','audio','captions','originality','rights','technical']
            .map((kind) => <option key={kind}>{kind}</option>)}</select></label>
          <label>Severity<select name="severity"><option>minor</option><option>major</option><option>blocker</option></select></label></div>
        <label>Observed issue<textarea name="evidence" required maxLength={1300} rows={2} /></label>
        <label>Targeted repair<input name="remediation" required maxLength={900} /></label>
        <button className="button outline self-start" disabled={action.busy}>Record defect</button>
      </form>
      {service.data?.defects.map((defect) => <article className="job-status" key={defect.id}>
        <div className="panel-head"><strong>{defect.kind} · {defect.severity}</strong><span className={'pill ' + (defect.closedAt ? 'good' : 'warn')}>{defect.closedAt ? 'Resolved' : 'Open'}</span></div>
        <p>{defect.evidence}</p><p>{defect.remediation}</p>
        {defect.closedAt ? <p>{defect.resolution}</p> : <form className="form-inline" onSubmit={(event) => {
          event.preventDefault(); const form = new FormData(event.currentTarget);
          void action.run(async () => { await api(`projects/${project.id}/production/defects/${defect.id}`, { resolution: form.get('resolution') }, 'PATCH');
            setCandidate(undefined); await service.reload(); }, 'Resolution recorded.');
        }}><label>Resolution evidence<input name="resolution" maxLength={900} required /></label><button className="button outline" disabled={action.busy}>Resolve</button></form>}
      </article>)}
    </Panel>
    <Panel title="Final owner review">
      <Signals error={action.error || service.error} notice={action.notice} />
      {!current ? <p className="muted">Assemble a verified production cut in the Film Editor before final review.</p> : <div className="button-row">
        <a className="button outline" href={file(current,'preview.mp4')} target="_blank" rel="noreferrer">Play final-review candidate</a>
        <button className="button outline" disabled={action.busy} onClick={() => void action.run(async () => {
          setCandidate(await api<Candidate>(`projects/${project.id}/production/candidate`, { jobId: current.id }));
        })}>Check final eligibility</button></div>}
      {candidate?.approved && <Notice>The exact current production cut is approved.</Notice>}
      {candidate && !candidate.approved && <form className="form-stack" onSubmit={(event) => void approve(event)}>
        <p className="small hash">Film SHA-256 {candidate.file.checksum}</p>
        {Attestations.map(([key, wording]) => <label key={key} className="inline-check"><input type="checkbox" name={key} required /> {wording}</label>)}
        <label>Review notes and evidence<textarea name="evidence" maxLength={2000} required rows={4} /></label>
        <button className="button gold self-start" disabled={action.busy}>Approve exact production cut</button>
      </form>}
    </Panel>
  </>;
}

type Operation = 'critic' | 'writer' | 'research' | 'reference' | 'dialogue' | 'take';
const operationTitle: Record<Operation, string> = { critic: 'Independent story critic', writer: 'Screenplay draft', research: 'Source-linked research', reference: 'Fictional cast reference', dialogue: 'Synthetic voice audition', take: 'Image-to-video shot' };
type Quote = ReturnType<typeof priceJob>;
export function ProviderWorkbench({ project, operation, ledger = false, onApplied }: { project: Project; operation?: Operation; ledger?: boolean; onApplied?: (project: Project) => void }) {
  const data = useData<Providers>(`projects/${project.id}/providers`, 4500);
  const media = useData<Production>(`projects/${project.id}/production`, 6000);
  const ui = useAction();
  const [quote, setQuote] = useState<Quote>();
  const [approval, setApproval] = useState(false);
  const [target, setTarget] = useState('');
  const options = operation === 'take' || operation === 'reference' || operation === 'dialogue' ? targetOptions(project, operation) : [];
  const activeTarget = options.find(({ id }) => id === target)?.id ?? options[0]?.id ?? '';
  const references = media.data?.assets.filter((asset) => asset.kind === 'reference' && asset.selected &&
    asset.current && referenceMatchesShot(asset, activeTarget));
  const ready = data.data?.capabilities.find(({ task }) => task === operation);
  function createQuote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void ui.run(async () => {
      setQuote(await api<Quote>(`projects/${project.id}/providers/quote`, { kind: operation,
        target: form.get('target') ?? 'film', attempt: Number(form.get('attempt') ?? 1),
        ...(form.get('question') ? { question: form.get('question'), window: form.get('window') } : {}),
        ...(form.get('reference') ? { referenceId: form.get('reference') } : {}), ...(form.get('voice') ? { voice: form.get('voice') } : {}) }));
      setApproval(false);
    });
  }
  return <Panel title={operation ? operationTitle[operation] : 'Provider costs and jobs'}>
    {data.data && ledger && <div className="metric-list"><div><span>Reserved jobs</span><strong>{money(data.data.ledger.reservedMinor)}</strong></div>
      <div><span>Invoice-settled actual costs</span><strong>{money(data.data.ledger.settledMinor)}</strong></div>
      <div><span>Project ceiling</span><strong>{money(data.data.ledger.ceilingMinor)}</strong></div></div>}
    {operation && (ready?.available ? <form className="form-stack" onSubmit={createQuote}>
      <div className="field-grid">{['take','reference','dialogue'].includes(operation) && <label>Production target<select name="target" value={activeTarget} onChange={(event) => setTarget(event.target.value)} required>
        {options.map((option) => <option key={option.id} value={option.id}>{option.title}</option>)}</select></label>}
        {operation === 'research' && <><label>Research question<input name="question" required minLength={3} maxLength={300} /></label>
        <label>Lookback window<select name="window" defaultValue="30 days">{['24 hours','7 days','30 days','90 days'].map((window) => <option key={window}>{window}</option>)}</select></label></>}
        <label>Attempt<select name="attempt"><option>1</option><option>2</option><option>3</option></select></label>
        {operation === 'take' && <label>Approved first frame<select key={activeTarget} name="reference" required><option value="">Select</option>
          {references?.map((asset) => <option key={asset.id} value={asset.id}>{asset.filename}</option>)}</select></label>}
        {operation === 'dialogue' && <label>Built-in synthetic voice<select name="voice">
          {['coral','marin','cedar','alloy','verse','nova'].map((voice) => <option key={voice}>{voice}</option>)}</select></label>}</div>
      {operation === 'take' && <p className="small">Use an approved first frame already composed for the project aspect ratio. Choose a cut that fits within eight seconds.</p>}
      <button className="button outline self-start" disabled={ui.busy}>Get explicit cost quote</button>
    </form> : <Notice>{data.data ? 'Configure the provider credentials, reviewed pricing, and paid-operation setting to request a quote.' : 'Checking provider availability…'}</Notice>)}
    <Signals error={ui.error || data.error} notice={ui.notice} />
    {quote && <Dialog title="Approve provider charge" onClose={() => setQuote(undefined)}>
      <p>{quote.rate.model} · {quote.units} × {money(quote.rate.minorPerUnit)} · Maximum reservation {money(quote.maximumMinor)}</p>
      <p className="small">Rate verified {quote.rate.verifiedAt}. Expires {new Date(quote.expires).toLocaleTimeString()}.</p>
      <details><summary>Review exact provider inputs</summary><p>{quote.payload.prompt}</p><p>{quote.rate.retention}</p><p><a href={quote.rate.terms} target="_blank" rel="noreferrer">Provider terms</a></p></details>
      <Signals error={ui.error} />
      <label className="inline-check"><input type="checkbox" checked={approval} onChange={(e) => setApproval(e.target.checked)} /> Authorize this exact request and reservation.</label>
      <button className="button gold" disabled={!approval || ui.busy} onClick={() => void ui.run(async () => {
        await api(`projects/${project.id}/providers/jobs`, { quoteId: quote.id, checksum: quote.checksum, authorizeCharge: true });
        setQuote(undefined); await data.reload();
      }, 'Provider job queued.')}>Authorize and queue</button>
    </Dialog>}
    {data.data?.jobs.filter((job) => !operation || operation === job.kind).map((job) => {
      const result = job.result as { review?: { blockers: string[]; revisions: string[]; criteria: { criterion: string; score: number; evidence: string }[] }; score?: number; assetId?: string;
        draft?: { logline: string; context: string; closingPromise: string; beats: { shotId: string; title: string; action: string; spoken: string | null; caption: string | null }[] };
        research?: { leads: { title: string; url: string; date: string | null; evidence: string; creativeOpportunity: string }[]; limitations: string; retrievedAt: string } } | null;
      return <article key={job.id} className="job-status"><div className="panel-head"><strong>{job.kind} · {job.provider} · {stateName(job.state)}</strong>
        <span className="pill neutral">{money(job.settled_minor ?? job.reserved_minor)}</span></div>
        <p className="small">Run {job.id}</p>{job.error && <p>{job.error}</p>}
        {result?.assetId && <a href={mediaPath(project.id,result.assetId)} target="_blank" rel="noreferrer">Inspect generated asset</a>}
        {result?.review && <details><summary>Independent review · {result.score} / 100</summary>
          {result.review.criteria.map((entry) => <p key={entry.criterion}>{entry.criterion} · {entry.score} · {entry.evidence}</p>)}
          {[...result.review.blockers,...result.review.revisions].map((entry,index) => <p key={index}>{entry}</p>)}</details>}
        {result?.draft && <details><summary>Proposed screenplay revision</summary>
          <p>{result.draft.logline}</p><p>{result.draft.context}</p><p>{result.draft.closingPromise}</p>
          {result.draft.beats.map((beat) => <div key={beat.shotId}><strong>{beat.title}</strong><p>{beat.action}</p>{beat.spoken && <p>{beat.spoken} · {beat.caption}</p>}</div>)}
          {onApplied && <button className="button outline" disabled={ui.busy} onClick={() => void ui.run(async () => {
            const next = await api<Project>(`projects/${project.id}/providers/apply-draft`, { id:job.id,revision:project.revision });
            onApplied(next);
          }, 'Screenplay revision saved for review.')}>Apply this draft</button>}
        </details>}
        {result?.research && <details><summary>Source-linked research · {result.research.leads.length} verified citation links</summary>
          <p>{result.research.limitations}</p>{result.research.leads.map((lead,i) => <article key={i}>
            <h3>{lead.title}</h3><p>{lead.evidence}</p><p>{lead.creativeOpportunity}</p>
            <a href={lead.url} target="_blank" rel="noreferrer">Open cited source</a>{lead.date && <span> · {lead.date}</span>}</article>)}</details>}
        {job.state === 'queued' && <button className="button outline" disabled={ui.busy} onClick={() => void ui.run(async () => {
          await api(`projects/${project.id}/providers/jobs/${job.id}/cancel`, {}); await data.reload();
        }, 'Queued provider request cancelled.')}>Cancel queued request</button>}
        {ledger && job.settled_minor === null && ['reconcile','succeeded','failed'].includes(job.state) &&
        <form className="form-inline" onSubmit={(event) => {
          event.preventDefault(); const fields = new FormData(event.currentTarget);
          void ui.run(async () => {
            await api(`projects/${project.id}/providers/jobs/${job.id}/settle`, { chargedMinor: Math.round(Number(fields.get('amount')) * 100), invoice: fields.get('invoice') });
            await data.reload();
          }, 'Invoice settled.');
        }}><label>Actual charge (INR)<input name="amount" type="number" step=".01" min={0} required /></label>
          <label>Invoice or reconciliation evidence<input name="invoice" maxLength={500} required /></label>
          <button className="button outline" disabled={ui.busy}>Settle</button></form>}
      </article>;
    })}
  </Panel>;
}

export function YouTubeConnections() {
  const status = useData<YouTube>('youtube/status');
  const ui = useAction();
  const [channels, setChannels] = useState<Partial<Record<'read'|'write', { id: string; title: string }[]>>>({});
  const result = new URLSearchParams(location.search).get('youtube');
  useEffect(() => {
    if (!result) return;
    const url = new URL(location.href);
    url.searchParams.delete('youtube');
    history.replaceState(null, '', url);
  }, [result]);
  return <Panel title="YouTube connections">
    {result === 'authorization-failed' && <Notice>Google authorization could not be completed. Start again from this workspace.</Notice>}
    <p className="small">Review <a href="https://github.com/BoxCoding/TheKathaVerse/blob/main/docs/privacy-and-terms.md" target="_blank" rel="noreferrer">Studio privacy and terms</a> before connecting an account.</p>
    {!status.data?.configured && <p className="muted">Configure the Google OAuth client and token encryption key to connect an account.</p>}
    <Signals error={ui.error || status.error} notice={ui.notice} />
    <div className="choice-grid two">{(['read','write'] as const).map((lane) => {
      const conn = status.data?.[lane];
      const available = status.data?.configured && (lane === 'read' || status.data.writesEnabled);
      return <article className="choice" key={lane}><h3>{lane === 'read' ? 'Read-only reporting' : 'Publishing authorization'}</h3>
        <p>{conn?.channelId ? 'Confirmed ' + conn.channelId : conn?.connected ? 'Connected · Channel confirmation required' : 'Disconnected'}</p>
        <div className="button-row"><button className="button outline" disabled={ui.busy || !available} onClick={() => void ui.run(async () => {
          const response = await api<{ url: string }>('youtube/connect', { lane });
          location.assign(response.url);
        })}>{conn?.connected ? 'Reconnect' : 'Connect'}</button>
          {conn?.connected && <><button className="button outline" disabled={ui.busy} onClick={() => void ui.run(async () => {
            const found = await api<{id: string; title: string}[]>(`youtube/channels?lane=${lane}`);
            setChannels((old) => ({ ...old, [lane]: found }));
          })}>Load authorized channels</button>
          <button className="button text" disabled={ui.busy} onClick={() => void ui.run(async () => {
            const outcome = await api<{ revoked: boolean }>('youtube/disconnect', { lane });
            await status.reload(); setChannels((old) => ({ ...old, [lane]: [] }));
            if (!outcome.revoked) throw new Error('Connection removed locally. Google revocation could not be confirmed.');
          }, 'Connection removed and revoked.')}>Disconnect</button></>}</div>
        {channels[lane]?.map((channel) => <button key={channel.id} className="button text" disabled={ui.busy} onClick={() => void ui.run(async () => {
          await api('youtube/channel', { lane, channelId: channel.id }); await status.reload();
        }, 'Exact channel confirmed.')}>{channel.title} · {channel.id}</button>)}</article>;
    })}</div>
  </Panel>;
}

type PublishDraft = { jobId: string; channelId: string; action: 'upload'|'release'|'thumbnail'|'captions'; visibility: 'private'|'public'|'unlisted'; thumbnail: number; schedule?: string };
export function LivePublishing({ project }: { project: Project }) {
  const status = useData<YouTube>('youtube/status', 6000);
  const production = useData<Production>(`projects/${project.id}/production`, 6000);
  const jobs = useData<PublishJob[]>(`projects/${project.id}/publishing`, 4200);
  const ui = useAction();
  const [action, setAction] = useState<PublishDraft['action']>('upload');
  const [draft, setDraft] = useState<{ input: PublishDraft; plan: ReturnType<typeof publishPlan> }>();
  const [confirmed, setConfirmed] = useState(false);
  function preview(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const channelId = status.data?.write.channelId;
    if (!channelId) return;
    const schedule = String(form.get('schedule') ?? '').trim();
    const input: PublishDraft = { jobId: String(form.get('job')), channelId, action,
      visibility: (form.get('visibility') ?? 'private') as PublishDraft['visibility'],
      thumbnail: Number(form.get('thumbnail') ?? 1), ...(schedule ? { schedule } : {}) };
    void ui.run(async () => {
      const plan = await api<ReturnType<typeof publishPlan>>(`projects/${project.id}/publishing/preview`, input);
      setConfirmed(false); setDraft({ input, plan });
    });
  }
  const choices = production.data?.jobs.filter((job) => job.state === 'succeeded') ?? [];
  return <><YouTubeConnections /><Panel title="Approve a YouTube operation">
    <Notice>The upload starts with explicit private visibility. Metadata, audience, disclosure, channel, and exact approved film are bound to each approval.</Notice>
    <Signals error={ui.error || jobs.error || production.error} notice={ui.notice} />
    <form className="form-stack" onSubmit={preview}>
      <div className="field-grid"><label>Production render<select name="job" required>
        {choices.map((job) => <option key={job.id} value={job.id}>Revision {job.revision} · {job.id.slice(0,8)}</option>)}</select></label>
        <label>Operation<select value={action} onChange={(e) => setAction(e.target.value as PublishDraft['action'])}>
          <option value="upload">Private upload</option><option value="captions">Apply English captions</option>
          <option value="thumbnail">Apply thumbnail</option><option value="release">Release or schedule</option></select></label>
        {action === 'release' && <><label>Requested visibility<select name="visibility"><option value="private">Private until scheduled</option>
          <option value="public">Public now</option><option value="unlisted">Unlisted</option></select></label>
          <label>Schedule with timezone offset<input name="schedule" placeholder="2027-01-10T18:00:00+05:30" /></label></>}
        {action === 'thumbnail' && <label>Thumbnail choice<select name="thumbnail"><option>1</option><option>2</option><option>3</option></select></label>}</div>
      <button className="button gold self-start" disabled={ui.busy || !status.data?.write.channelId || !choices.length}>Review exact operation</button>
    </form>
    {draft && <Dialog title="Confirm exact YouTube operation" onClose={() => setDraft(undefined)}>
      <p>{draft.plan.payload.snippet.title} · {draft.input.channelId} · {draft.input.action}</p>
      <p>Visibility {draft.plan.payload.status.privacyStatus}{draft.plan.payload.status.publishAt && ` · Scheduled ${draft.plan.payload.status.publishAt}`}</p>
      <p className="small hash">Artifact SHA-256 {draft.plan.payload.signedAsset.checksum}</p>
      <p>Made for kids: {draft.plan.payload.status.selfDeclaredMadeForKids ? 'Yes' : 'No'}. Synthetic disclosure: {draft.plan.payload.status.containsSyntheticMedia ? 'Yes' : 'No'}. Paid promotion: {draft.plan.payload.paidProductPlacementDetails.hasPaidProductPlacement ? 'Yes' : 'No'}.</p>
      <Signals error={ui.error} />
      <label className="inline-check"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /> I approve this exact YouTube action.</label>
      <button className="button gold" disabled={!confirmed || ui.busy} onClick={() => void ui.run(async () => {
        await api(`projects/${project.id}/publishing/jobs`, { ...draft.input, checksum: draft.plan.checksum, authorize: true });
        setDraft(undefined); await jobs.reload();
      }, 'YouTube operation queued.')}>Authorize operation</button>
    </Dialog>}
    {jobs.data?.map((job) => <article key={job.id} className="job-status">
      <div className="panel-head"><strong>{job.action} · {stateName(job.state)}</strong><span className="pill neutral">{job.channel_id}</span></div>
      {job.remote_id && <a href={`https://www.youtube.com/watch?v=${job.remote_id}`} target="_blank" rel="noreferrer">{job.remote_id}</a>}
      {job.error && <p className="error-text">{job.error}</p>}
      {job.result != null && <details><summary>Platform response</summary><pre>{JSON.stringify(job.result, null, 2)}</pre></details>}
      {job.state === 'queued' && <button className="button outline" disabled={ui.busy} onClick={() => void ui.run(async () => {
        await api(`projects/${project.id}/publishing/jobs/${job.id}/cancel`, {}); await jobs.reload();
      }, 'Queued operation cancelled.')}>Cancel queued operation</button>}
    </article>)}
  </Panel></>;
}

export function LiveAnalytics() {
  const status = useData<YouTube>('youtube/status');
  const ui = useAction();
  const [report, setReport] = useState<Awaited<ReturnType<typeof analytics>>>();
  return <Panel title="Authorized YouTube reports">
    {!status.data?.read.channelId && <p className="muted">Confirm a read-only channel in <a href="#publishing">Publishing Studio</a>.</p>}
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault(); const form = new FormData(event.currentTarget);
      setReport(undefined);
      void ui.run(async () => setReport(await api<Awaited<ReturnType<typeof analytics>>>('youtube/analytics', {
        start: form.get('start'), end: form.get('end'), retention: form.get('retention') === 'on',
        ...(form.get('video') ? { video: form.get('video') } : {}),
      })));
    }}>
      <div className="field-grid"><label>Start date<input type="date" name="start" required /></label><label>End date<input type="date" name="end" required /></label>
        <label>Exact video ID (optional)<input name="video" pattern="[-A-Za-z0-9_]{11}" maxLength={11} /></label></div>
      <label className="inline-check"><input type="checkbox" name="retention" /> Request video retention instead of overview metrics</label>
      <button className="button gold self-start" disabled={ui.busy || !status.data?.read.channelId}>Fetch official report</button>
    </form>
    <Signals error={ui.error || status.error} />
    {report && <><p className="small">{report.domain} · {new Date(report.retrievedAt).toLocaleString()} · {report.channelId}</p>
      {report.rows.length ? <div className="report-scroll"><table><thead><tr>{report.columnHeaders.map((col) => <th scope="col" key={col.name}>{col.name}</th>)}</tr></thead>
        <tbody>{report.rows.map((row,index) => <tr key={index}>{row.map((item,i) => <td key={i}>{item ?? 'Unavailable'}</td>)}</tr>)}</tbody></table></div>
        : <p className="muted">YouTube returned no rows in this reporting window.</p>}</>}
  </Panel>;
}

export function VerifiedInventory() {
  const status = useData<YouTube>('youtube/status');
  const ui = useAction();
  const [page, setPage] = useState<Awaited<ReturnType<typeof inventory>>>();
  const load = (cursor?: string) => void ui.run(async () => {
    setPage(await api<Awaited<ReturnType<typeof inventory>>>('youtube/inventory' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : '')));
  });
  return <Panel title="Verified channel inventory" action={<button className="button outline" disabled={ui.busy || !status.data?.read.channelId} onClick={() => load()}>Load owned videos</button>}>
    <Signals error={ui.error || status.error} />
    {!status.data?.read.channelId && <p className="muted">Confirm the read-only channel in <a href="#publishing">Publishing Studio</a>.</p>}
    {page && <><p className="small">{page.channel.title} · {page.channel.id} · {new Date(page.retrievedAt).toLocaleString()}</p>
      <div className="event-list">{page.items.map((video) => <article key={video.id}><strong>{video.title}</strong><p>{video.id} · {video.visibility ?? 'Visibility unavailable'} · {video.worksheetId ? 'Exact worksheet ID match' : 'Worksheet entry unlinked'}</p></article>)}</div>
      {page.nextPage && <button className="button outline" onClick={() => load(page.nextPage!)} disabled={ui.busy}>Next page</button>}</>}
  </Panel>;
}

export function PlanningRecords({ project, kinds, title }: { project: Project; kinds: IntelligenceKind[]; title: string }) {
  const data = useData<RecordView[]>(`projects/${project.id}/intelligence`);
  const ui = useAction();
  const [kind, setKind] = useState(kinds[0]);
  const shown = data.data?.filter((entry) => kinds.includes(entry.kind));
  return <Panel title={title}>
    <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      const target = event.currentTarget;
      const form = new FormData(target);
      void ui.run(async () => {
        await api(`projects/${project.id}/intelligence`, { kind, title: form.get('title'), evidence: form.get('evidence'),
          state: form.get('state'), date: form.get('date'), relatedId: form.get('related') || null, sourceUrl: form.get('source') || null });
        target.reset(); await data.reload();
      }, 'Versioned planning record saved.');
    }}>
      <div className="field-grid"><label>Record type<select value={kind} onChange={(event) => setKind(event.target.value as IntelligenceKind)}>
        {kinds.map((key) => <option key={key}>{key}</option>)}</select></label>
        <label>Record title<input name="title" maxLength={125} required /></label>
        <label>Review date<input type="date" name="date" required defaultValue={new Date().toISOString().slice(0,10)} /></label>
        <label>Owner status<select name="state"><option>draft</option><option>approved</option><option>observed</option><option>archived</option></select></label>
        {kind === 'research' && <label>Permitted source URL<input name="source" type="url" required /></label>}
        {kind === 'benchmark' ? <label>Completed provider run ID<input name="related" required /></label> :
          <label>Previous version<select name="related" key={kind}><option value="">New record</option>
            {shown?.filter((record) => record.kind === kind).map((record) => <option key={record.id} value={record.id}>{record.title} · v{record.version}</option>)}</select></label>}</div>
      <label>Evidence and next action<textarea name="evidence" maxLength={2400} required rows={4}
        placeholder={kind === 'experiment' ? 'Hypothesis, one change, evaluation window and limitations' :
          kind === 'benchmark' ? 'Compare identity, motion, latency, artifacts, measured cost and evidence' : undefined} /></label>
      <button className="button outline self-start" disabled={ui.busy}>Save record</button>
    </form>
    <Signals error={ui.error || data.error} notice={ui.notice} />
    {shown?.map((record) => <article className="saved-note" key={record.id}>
      <strong>{record.title}</strong><p className="small">{record.kind} · v{record.version} · {record.state} · {record.date}</p><p>{record.evidence}</p>
      {record.sourceUrl && <a href={record.sourceUrl} target="_blank" rel="noreferrer">Open source</a>}
    </article>)}
  </Panel>;
}

export function TimelineVersions({ project, accept }: { project: Project; accept: (project: Project) => void }) {
  const revisions = useData<{ revision: number; recordedAt: string }[]>(`projects/${project.id}/history?current=${project.revision}`);
  const action = useAction();
  return <Panel title="Timeline revisions">
    <Signals error={action.error || revisions.error} notice={action.notice} />
    <div className="choice-grid two">
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void action.run(async () => accept(await api<Project>(`projects/${project.id}/split`, { revision:project.revision,
          shotId:form.get('shot'),offsetMs:Math.round(Number(form.get('offset'))*1000) })), 'Split added as a new revision.');
      }}>
        <label>Clip to split<select name="shot" required>{project.timeline.filter((shot) => shot.durationMs >= 2000)
          .map((shot) => <option key={shot.id} value={shot.id}>{shot.title} · {sec(shot.durationMs)}</option>)}</select></label>
        <label>Split position within clip (seconds)<input name="offset" type="number" min="1" max="119" step=".1" required /></label>
        <button className="button outline self-start" disabled={action.busy}>Split clip</button>
      </form>
      <form className="form-stack" onSubmit={(event) => {
        event.preventDefault(); const form = new FormData(event.currentTarget);
        void action.run(async () => accept(await api<Project>(`projects/${project.id}/history/restore`, { revision:project.revision,
          target:Number(form.get('target')) })), 'Earlier snapshot saved as a new revision.');
      }}>
        <label>Restore prior snapshot<select name="target" required>{revisions.data?.filter((row) => row.revision !== project.revision)
          .map((row) => <option key={row.revision} value={row.revision}>Revision {row.revision} · {new Date(row.recordedAt).toLocaleString()}</option>)}</select></label>
        <button className="button outline self-start" disabled={action.busy || !revisions.data?.some((row) => row.revision !== project.revision)}>Restore as new revision</button>
      </form>
    </div>
  </Panel>;
}
