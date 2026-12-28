import { useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import type { Store } from '../server/store.ts';
import { generatedSeconds } from '../server/video-plan.ts';
import { JobStatus } from './production.tsx';
import type { ProjectActions } from './production.tsx';
import { api, file, Icon, money, Notice, ordinal, PageHeading, Panel, sec, writeJson } from './ui.tsx';

type LegacyRow = ReturnType<Store['legacy']>[number];
type Brand = ReturnType<Store['brand']>;
type Source = { id: string; title: string; url: string; evidence: string; observedAt: string };
type Note = { id: string; text: string; createdAt: string };
type Log = ReturnType<Store['events']>[number];

function useResource<T>(endpoint: string) {
  const [value, set] = useState<T>();
  const [error, fail] = useState('');
  useEffect(() => {
    let active = true;
    set(undefined);
    fail('');
    void api<T>(endpoint).then((result) => { if (active) set(result); }).catch((e: Error) => { if (active) fail(e.message); });
    return () => { active = false; };
  }, [endpoint]);
  return { value, set, error, fail };
}
const message = (error: unknown) => error instanceof Error ? error.message : 'Studio could not complete the action.';

export function Trends() {
  const sources = useResource<Source[]>('research');
  const [saving, setSaving] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    setSaving(true);
    sources.fail('');
    try {
      const entry = await api<Source>('research', Object.fromEntries(form));
      sources.set([entry, ...(sources.value ?? [])]); target.reset();
    } catch (error) { sources.fail(message(error)); } finally { setSaving(false); }
  }
  return <>
    <PageHeading title="Trend Radar" detail="Owner-supplied research records" />
    <Notice>Live trend feeds are unavailable. The <a href="#writers">original concept library</a> is available for evergreen development.</Notice>
    <Panel title="Add a research source"><form className="form-stack" onSubmit={(event) => void save(event)}>
      <div className="field-grid"><label>Source title<input name="title" required maxLength={140} /></label><label>Observed date<input name="observedAt" type="date" required /></label></div>
      <label>Source URL<input name="url" required type="url" /></label><label>Evidence and permitted-use notes<textarea name="evidence" required rows={4} maxLength={1200} /></label>
      <button className="button gold self-start" disabled={saving || !sources.value}><Icon name="plus" size={17} /> Save source</button>
    </form>{sources.error && <p role="alert" className="error-text">{sources.error}</p>}</Panel>
    <Panel title="Source register">{!sources.value ? <p className="muted">Loading research…</p> : sources.value.length ?
      <div className="choice-grid">{sources.value.map((source) => <article className="choice" key={source.id}>
        <span className="sub-label">Observed {source.observedAt}</span><h3>{source.title}</h3><p>{source.evidence}</p>
        <a className="button text" href={source.url} target="_blank" rel="noreferrer"><Icon name="link" size={16} /> Open source</a>
      </article>)}</div> : <p className="muted">No research sources saved.</p>}</Panel>
  </>;
}

export function Universe({ project }: ProjectActions) {
  return <>
    <PageHeading title="Cinematic Universe" detail="Continuity references for the active film" />
    <Panel title="Project canon" action={<button className="button outline" onClick={() => writeJson({ cast: project.snapshot.cast, locations: [...new Set(project.timeline.map((shot) => shot.location))],
      questions: project.hooks.map(({ question, payoff }) => ({ question, payoff })) }, 'project-canon.json')}>Export canon notes</button>}>
      <div className="choice-grid two">{project.snapshot.cast.map((actor, index) => <article className="choice" key={index}><h3>{actor.name}</h3><p>{actor.identity}</p><p>{actor.wardrobe}</p></article>)}</div>
      <ul className="check-list">{[...new Set(project.timeline.map((shot) => shot.location))].map((location) => <li key={location}>{location}</li>)}</ul>
    </Panel>
    <Panel title="Curiosity ledger"><ul className="check-list">{project.hooks.map((hook) => <li key={hook.number}>{hook.question} <span className="muted">→ {hook.payoff}</span></li>)}</ul></Panel>
    <Notice>Record approved series decisions and episode continuity in the versioned notes below.</Notice>
  </>;
}

export function Generation(actions: ProjectActions) {
  const { project } = actions;
  const planned = project.timeline.map((shot) => ({ shot, seconds: generatedSeconds(shot) }));
  const generated = planned.reduce((total, item) => total + (item.seconds ?? 0), 0);
  const tooLong = planned.filter(({ seconds }) => seconds === undefined).length;
  return <>
    <PageHeading title="Video Generation" detail="Local preview jobs and shot specifications">
      <a href="#editor" className="button gold"><Icon name="play" size={16} /> Open film editor</a>
    </PageHeading>
    <Notice>Import authorized takes or request a quote for a reference-driven live generation. Storyboard preview jobs remain labeled as demo media.</Notice>
    <Panel title="Preview jobs">{project.jobs.length ? project.jobs.map((job) => <JobStatus key={job.id} job={job} busy={actions.busy} jobAction={actions.jobAction} />)
      : <p className="muted">No preview render jobs yet.</p>}</Panel>
    <Panel title="Shot specifications">
      <p className="muted">{planned.length} shots · {sec(project.review.durationMs)} final runtime · {generated}s of planned generation at one take per eligible shot.</p>
      {tooLong > 0 && <p className="muted">Split {tooLong === 1 ? 'one shot' : `${tooLong} shots`} to fit the eight-second route.</p>}
      <div className="shot-list">{planned.map(({ shot, seconds }) => <article className="shot-row" key={shot.id}>
      <span className="shot-chip" style={{ backgroundColor: shot.color }}>{ordinal(shot.index + 1)}</span><div><strong>{shot.title}</strong><p>{shot.action}</p><p>{shot.camera} · {shot.lighting}</p></div>
      <span className="pill neutral">{sec(shot.durationMs)} cut · {seconds ? `${seconds}s take` : 'split needed'}</span>
    </article>)}</div></Panel>
  </>;
}

export function Publishing({ project, update, busy }: ProjectActions) {
  const { metadata } = project.snapshot;
  const rendered = project.latest?.state === 'succeeded' ? project.latest : null;
  const bool = (entry: FormDataEntryValue | null) => entry === 'yes' ? true : entry === 'no' ? false : null;
  return <>
    <PageHeading title="Publishing Studio" detail="Metadata, disclosure, and manual handoff" />
    <Notice>Save metadata and disclosure decisions before rendering and reviewing the exact production cut. YouTube operations require a confirmed connection and a separate approval.</Notice>
    <Panel title="Publishing draft" action={<span className="pill neutral">Visibility · Private</span>}>
      <form key={project.revision} className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        void update({ metadata: { title: String(data.get('title')), description: String(data.get('description')),
          synthetic: bool(data.get('synthetic')), madeForKids: bool(data.get('kids')), paidPromotion: bool(data.get('paid')) } });
      }}>
        <label>Video title<input name="title" required maxLength={100} defaultValue={metadata.title} /></label>
        <label>Description<textarea name="description" required maxLength={4000} rows={5} defaultValue={metadata.description} /></label>
        <div className="field-grid">{([{ key: 'synthetic', label: 'Realistic synthetic material', value: metadata.synthetic },
          { key: 'kids', label: 'Made for kids', value: metadata.madeForKids },
          { key: 'paid', label: 'Contains paid promotion', value: metadata.paidPromotion ?? null }]).map(({ key, label, value }) =>
          <label key={key}>{label}<select name={key} defaultValue={value === null ? '' : value ? 'yes' : 'no'}>
            <option value="">Needs creator review</option><option value="yes">Yes</option><option value="no">No</option>
          </select></label>)}</div>
        <div className="button-row"><button className="button gold" disabled={busy}>Save metadata</button>
          <button type="button" className="button outline" onClick={() => writeJson({ ...metadata, visibility: 'private', publishable: false,
            checksum: rendered?.result?.items['preview.mp4']?.checksum ?? null }, 'publishing-draft.json')}>Export metadata</button></div>
      </form>
      {rendered && <p className="small hash">Preview SHA-256 {rendered.result!.items['preview.mp4'].checksum}</p>}
    </Panel>
    <Panel title="Thumbnail previews">{rendered ? <div className="choice-grid">{[1, 2, 3].map((index) => <article className="choice" key={index}>
      <img className="thumbnail" src={file(rendered, `thumbnail-${index}.jpg`)} alt={`Demo storyboard thumbnail ${index}`} />
      <a className="button text" href={file(rendered, `thumbnail-${index}.jpg`, true)}><Icon name="download" size={16} /> Download option {index}</a>
    </article>)}</div> : <p className="muted">Render the storyboard to see thumbnail options.</p>}</Panel>
    <Panel title="Manual Studio checklist"><ul className="check-list">
      <li>Verify the exact channel in YouTube Studio.</li><li>Review the approved film and copyright or consent evidence.</li>
      <li>Review audience, visibility, and synthetic-media disclosure before uploading privately.</li>
      <li>Check processing, captions, and final visibility in Studio before release.</li>
    </ul></Panel>
  </>;
}

export function Analytics() {
  const notes = useResource<Note[]>('notes');
  const [saving, setSaving] = useState(false);
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const data = new FormData(target);
    setSaving(true);
    notes.fail('');
    try {
      const note = await api<Note>('notes', { text: data.get('text') });
      notes.set([note, ...(notes.value ?? [])]); target.reset();
    } catch (error) { notes.fail(message(error)); } finally { setSaving(false); }
  }
  return <>
    <PageHeading title="Analytics Center" detail="Channel reports and creator observations" />
    <Panel title="Creator observations">
      <form className="form-stack" onSubmit={(event) => void save(event)}><label>Original production note<textarea name="text" rows={4} required maxLength={2500} /></label>
        <button className="button gold self-start" disabled={saving || !notes.value}>Save observation</button></form>
      {notes.error && <p role="alert" className="error-text">{notes.error}</p>}
      {notes.value?.map((note) => <article className="saved-note" key={note.id}><small>{new Date(note.createdAt).toLocaleString()}</small><p>{note.text}</p></article>)}
    </Panel>
  </>;
}

export function Agents({ project }: ProjectActions) {
  const logs = useResource<Log[]>(`projects/${project.id}/events?revision=${project.revision}&attempt=${project.latest?.attempt ?? 0}&state=${project.latest?.state ?? 'none'}`);
  return <>
    <PageHeading title="Agent Control Room" detail="Durable workflow checkpoints and recorded activity" />
    <Panel title="Current workflow"><div className="agent-graph" aria-label="Production stages">
      {['Direction', 'Story & hooks', 'Cast', 'Storyboard', 'Render', 'Export'].map((stage, index) =>
        <div key={stage}><span className={(index < 4 ? !!project.approvals[index].approval : project.latest?.state === 'succeeded') ? 'agent-step active' : 'agent-step'}>{stage}</span>
          {index < 5 && <Icon name="right" size={17} />}</div>)}</div></Panel>
    <Panel title="Activity">{logs.error && <p role="alert" className="error-text">{logs.error}</p>}
      {!logs.value ? <p className="muted">Loading activity…</p> : <div className="event-list">{[...logs.value].reverse().map((event) => <article key={event.id}>
        <div><strong>{event.kind}</strong><span>{new Date(event.at).toLocaleString()}</span></div><p>{event.detail}</p>
      </article>)}</div>}</Panel>
  </>;
}

export function Finance({ project, busy, update }: ProjectActions) {
  return <>
    <PageHeading title="Financial Control" detail="Project budget and recorded local job costs" />
    <Panel title="Project spending ceiling"><p className="muted">Current approved planning ceiling {money(project.snapshot.brief.budgetMinor)}. Charges and reservations appear in the provider ledger.</p><form key={project.revision} className="form-inline" onSubmit={(event) => {
      event.preventDefault();
      const data = new FormData(event.currentTarget);
      void update({ brief: { ...project.snapshot.brief, budgetMinor: Math.round(Number(data.get('ceiling')) * 100) } });
    }}><label>Project ceiling (INR)<input name="ceiling" type="number" min={0} max={1000000} step=".01" required
      defaultValue={project.snapshot.brief.budgetMinor / 100} /></label><button className="button gold" disabled={busy}>Save ceiling</button></form></Panel>
    <Notice>Price and reserve a provider job before dispatch. Enter invoice evidence before settling its actual cost.</Notice>
  </>;
}

export function Settings({ health }: ProjectActions) {
  const brand = useResource<Brand>('brand');
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState('');
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!brand.value) return;
    setSaving(true); brand.fail(''); setStatus('');
    const form = new FormData(event.currentTarget);
    try {
      const read = async (field: 'logo' | 'banner') => {
        const image = form.get(field);
        if (!(image instanceof File) || !image.size) return brand.value![field];
        if (image.size > 2000000) throw new Error('Choose an image under 2 MB.');
        const bytes = new Uint8Array(await image.arrayBuffer());
        let binary = '';
        for (let index = 0; index < bytes.length; index += 16384) binary += String.fromCharCode(...bytes.subarray(index, index + 16384));
        return (await api<{ id: string }>('assets', { type: image.type, data: btoa(binary) })).id;
      };
      const [logo, banner] = await Promise.all([read('logo'), read('banner')]);
      const next = await api<Brand>('brand', { name: form.get('name'), handle: form.get('handle'), description: form.get('description'), logo, banner }, 'PATCH');
      brand.set(next); setStatus('Brand profile saved.');
    } catch (error) { brand.fail(message(error)); } finally { setSaving(false); }
  }
  return <>
    <PageHeading title="Settings & Brand Kit" detail="Brand assets, model capabilities, and local tools" />
    <Panel title="Brand profile" action={<span className="pill neutral">Handle unverified</span>}>
      {brand.value ? <form className="form-stack" onSubmit={(event) => void save(event)}>
        <div className="field-grid"><label>Display name<input name="name" required maxLength={100} defaultValue={brand.value.name} /></label>
          <label>Proposed handle<input name="handle" required pattern="@[-A-Za-z0-9_.]{3,30}" defaultValue={brand.value.handle} /></label></div>
        <label>Channel description<textarea name="description" required maxLength={5000} rows={6} defaultValue={brand.value.description} /></label>
        <div className="brand-images">
          <div><div className="avatar-preview">{brand.value.logo && <img src={`/api/assets/${brand.value.logo}`} alt="Circular logo preview" />}</div>
            <label>Import logo<input type="file" name="logo" accept="image/jpeg,image/png" /></label></div>
          <div><div className="banner-preview">{brand.value.banner && <img src={`/api/assets/${brand.value.banner}`} alt="Channel banner preview" />}
            <span className="safe-area">Center crop guide</span></div><label>Import banner<input type="file" name="banner" accept="image/jpeg,image/png" /></label></div>
        </div><button className="button gold self-start" disabled={saving}>Save brand kit</button>
      </form> : <p className="muted">Loading brand profile…</p>}
      {brand.error && <p role="alert" className="error-text">{brand.error}</p>}
      {status && <p role="status" className="success-text">{status}</p>}
    </Panel>
    <Panel title="Provider capabilities"><div className="metric-list">
      <div><span>FFmpeg local rendering</span><strong>{health?.media.ffmpeg ?? 'Unavailable'}</strong></div>
      <div><span>FFprobe verification</span><strong>{health?.media.ffprobe ?? 'Unavailable'}</strong></div>
      <div><span>Live creative, image, video, voice, and lip sync</span><strong>Review available routes and their current rate in the relevant studio module</strong></div>
      <div><span>YouTube OAuth</span><strong><a href="#publishing">Manage connections</a></strong></div>
    </div></Panel>
  </>;
}

const legacyActions: [LegacyRow['action'], string][] = [['UNKNOWN', 'Unknown'], ['RIGHTS_REVIEW', 'Rights review'],
  ['PRIVATE', 'Private candidate'], ['UNLISTED', 'Unlisted candidate'], ['RETAIN', 'Retain candidate'], ['DELETE_CANDIDATE', 'Delete candidate']];
const legacyStatuses: [LegacyRow['status'], string][] = [['REVIEW_REQUIRED', 'Review required'], ['OWNER_CONFIRMED', 'Owner confirmed'],
  ['MANUAL_ACTION_COMPLETE', 'Manual action complete']];

export function Revival() {
  const rows = useResource<LegacyRow[]>('legacy');
  const [filter, setFilter] = useState('');
  const [saving, setSaving] = useState('');
  async function save(event: FormEvent<HTMLFormElement>, row: LegacyRow) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setSaving(row.id); rows.fail('');
    try {
      const next = await api<LegacyRow>(`legacy/${row.id}`, Object.fromEntries(data), 'PATCH');
      rows.set(rows.value!.map((item) => item.id === next.id ? next : item));
    } catch (error) { rows.fail(message(error)); } finally { setSaving(''); }
  }
  return <>
    <PageHeading title="Legacy Channel Revival" detail="Provisional inventory and manual rebrand checklist">
      <button className="button outline" disabled={!rows.value} onClick={() => writeJson(rows.value, 'legacy-cleanup-worksheet.json')}><Icon name="download" size={16} /> Export worksheet</button>
    </PageHeading>
    <Notice>The 21 supplied titles are provisional. Confirm each video ID, ownership, visibility, restrictions, and traffic in YouTube Studio before recording a decision.</Notice>
    <Panel title="Audit worksheet" action={<label className="table-filter"><span className="sr-only">Filter titles</span><input type="search" placeholder="Filter titles" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>}>
      {rows.error && <p role="alert" className="error-text">{rows.error}</p>}
      {!rows.value ? <p className="muted">Loading inventory…</p> : <div className="worksheet">{rows.value.filter((row) => row.title.toLowerCase().includes(filter.toLowerCase())).map((row) =>
        <details key={row.id}>
          <summary><span>{row.title}</span><span className="pill neutral">{legacyStatuses.find(([value]) => value === row.status)?.[1]}</span></summary>
          <form onSubmit={(event) => void save(event, row)} className="form-stack">
            <div className="field-grid"><label>Proposed action<select name="action" defaultValue={row.action}>{legacyActions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label>Worksheet status<select name="status" defaultValue={row.status}>{legacyStatuses.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              <label>Exact video ID<input name="videoId" pattern="[-A-Za-z0-9_]{11}" maxLength={11} defaultValue={row.videoId} /></label></div>
            <label>Owner evidence<textarea name="evidence" maxLength={1000} rows={3} defaultValue={row.evidence} /></label>
            <button className="button outline self-start" disabled={!!saving}>{saving === row.id ? 'Saving…' : 'Save worksheet entry'}</button>
          </form>
        </details>)}</div>}
    </Panel>
    <Panel title="Rebrand checklist"><ol className="check-list">
      <li>Verify the channel ID and current eligibility and restrictions in YouTube Studio.</li>
      <li>Review owner-supplied logo and banner crops in the <a href="#settings">Brand Kit</a>.</li>
      <li>Check handle availability and review description, verified business contact, and links.</li>
      <li>After the owner confirms, apply changes manually and save the completion evidence in the worksheet.</li>
      <li>Review the relaunch after 30 days using supported channel reports and manual creative observations.</li>
    </ol></Panel>
  </>;
}
