import { useState } from 'react';
import type { FormEvent } from 'react';
import type { Gate, Shot } from '../server/contracts.ts';
import { at, BriefForm, Dialog, file, gateNames, gatePages, Icon, Notice, ordinal, PageHeading, Panel, sec, writeJson } from './ui.tsx';
import type { Concept, Health, Job, Page, Patch, Project } from './ui.tsx';

export type ProjectActions = {
  project: Project; busy: boolean; health?: Health;
  update: (patch: Patch) => Promise<boolean>;
  approve: (gate: Gate) => void;
  enqueue: () => void;
  jobAction: (job: Job, action: 'cancel' | 'resume') => void;
};

function Approval({ gate, project, busy, approve }: Pick<ProjectActions, 'project' | 'busy' | 'approve'> & { gate: Gate }) {
  const idx = project.approvals.findIndex((record) => record.gate === gate);
  const record = project.approvals[idx];
  const pending = project.approvals.slice(0, idx).find((entry) => !entry.approval);
  const blocked = ['script', 'board'].includes(gate) && project.review.issues.length > 0;
  return <div className="approval-box">
    <div className="tile-icon"><Icon name={record.approval ? 'tick' : 'shield'} /></div>
    <div><strong>{gateNames[gate]} review</strong><p>{record.approval ? `Approved on revision ${record.approval.revision}`
      : pending ? <>First approve <a href={'#' + gatePages[pending.gate]}>{gateNames[pending.gate]}</a>.</>
      : record.previous ? 'The scope changed. Review this version to renew approval.' : 'Approve the current version to continue.'}</p></div>
    {record.approval ? <span className="pill good">Approved</span> : <button disabled={busy || !!pending || blocked}
      onClick={() => approve(gate)} className="button gold">Approve {gate === 'board' ? 'storyboard' : gate}</button>}
    {blocked && <a href="#quality" className="text-link">Review timing issues</a>}
  </div>;
}

export function Writers({ concepts, onNew, ...actions }: ProjectActions & { concepts: Concept[]; onNew: (concept?: Concept) => void }) {
  const { project, update, busy } = actions;
  const [edit, setEdit] = useState(false);
  return <>
    <PageHeading title="Writers’ Room" detail={project.snapshot.brief.title}>
      <a className="button outline" href={`/api/projects/${project.id}/screenplay.txt`}><Icon name="download" size={16} /> Screenplay</a>
      <button className="button gold" onClick={() => setEdit(true)}><Icon name="write" size={16} /> Edit brief</button>
    </PageHeading>
    <Panel title="Production brief" action={<span className="pill neutral">Revision {project.revision}</span>}>
      <p className="lede">{project.snapshot.brief.premise}</p>
      <div className="inline-meta"><span>{project.snapshot.brief.genre}</span><span>{project.snapshot.brief.language}</span><span>{sec(project.review.durationMs)}</span></div>
      <Approval {...actions} gate="direction" />
    </Panel>
    {project.variants.length > 0 && <Panel title="Story approaches"><div className="choice-grid">{project.variants.map((variant, index) =>
      <article key={variant.title} className={'choice ' + (index === project.snapshot.choices.variant ? 'selected' : '')}>
        <h3>{variant.title}</h3><p>{variant.approach}</p>
        <button disabled={busy || index === project.snapshot.choices.variant} className="button outline" onClick={() => void update({ choices: { ...project.snapshot.choices, variant: index } })}>
          {index === project.snapshot.choices.variant ? 'Selected' : 'Use approach'}</button>
      </article>)}</div></Panel>}
    {project.endings.length > 0 && <Panel title="Alternative endings"><div className="choice-grid">{project.endings.map((ending, index) =>
      <article key={ending.title} className={'choice ' + (index === project.snapshot.choices.ending ? 'selected' : '')}>
        <h3>{ending.title}</h3><p>{ending.action}</p>
        <button disabled={busy || index === project.snapshot.choices.ending} className="button outline" onClick={() => void update({ choices: { ...project.snapshot.choices, ending: index } })}>
          {index === project.snapshot.choices.ending ? 'Selected' : 'Use ending'}</button>
      </article>)}</div></Panel>}
    <Panel title="Original concept library" action={<span className="pill neutral">{concepts.length} concepts</span>}>
      <div className="choice-grid">{concepts.map((concept) => <article key={concept.title} className="choice">
        <span className="sub-label">{concept.genre}</span><h3>{concept.title}</h3><p>{concept.premise}</p>
        <button className="button text" onClick={() => onNew(concept)}>Create from concept <Icon name="arrow" size={15} /></button>
      </article>)}</div>
    </Panel>
    {edit && <Dialog title="Edit production brief" onClose={() => setEdit(false)}>
      <BriefForm brief={project.snapshot.brief} busy={busy} cta="Save brief" onSave={(brief) => { void update({ brief }).then((saved) => { if (saved) setEdit(false); }); }} />
    </Dialog>}
  </>;
}

export function Hooks(actions: ProjectActions) {
  const { project, update, busy } = actions;
  const duration = project.review.durationMs;
  return <>
    <PageHeading title="Three-Hook Lab" detail={`Curiosity and payoff · ${project.snapshot.brief.title}`} />
    <Panel title="Narrative timeline" action={<span className="pill neutral">{sec(duration)}</span>}>
      <div className="hook-ruler">{project.hooks.map((hook) => <a key={hook.number} href={`#hook-${hook.number}`}
        onClick={(event) => { event.preventDefault(); document.getElementById(`hook-${hook.number}`)?.scrollIntoView({ behavior: 'smooth' }); }}
        style={{ left: `clamp(16px, ${100 * hook.startMs / duration}%, calc(100% - 16px))` }} aria-label={`Jump to hook ${hook.number}`}>H{hook.number}</a>)}</div>
      <div className="hook-stops">{project.hooks.map((hook) => <article key={hook.number}>
        <span className="sub-label">{at(hook.startMs)} · {hook.name}</span><h3>{hook.shot}</h3>
        <p>{hook.question}</p><p className="small">Payoff at {at(hook.payoffMs)} · {hook.payoff}</p>
      </article>)}</div>
    </Panel>
    {project.hooks.map((hook) => <section key={hook.number} id={`hook-${hook.number}`} className="panel">
      <header className="panel-head"><h2>H{hook.number} · {hook.name}</h2><span className="pill neutral">{hook.emotion}</span></header>
      {!hook.alternatives.length && <p className="muted">Customize this turn in the <a href="#script">Screenplay Studio</a>.</p>}
      <div className="choice-grid">{hook.alternatives.map((option, i) => <article className={'choice ' + (hook.current === i ? 'selected' : '')} key={option.title}>
        <h3>{option.title}</h3><p>{option.visual}</p><p className="line">“{option.dialogue}”</p><p className="small">{option.sound}</p>
        <details><summary>Review notes</summary><p>{option.rationale} {option.risk}</p></details>
        <button disabled={busy || hook.current === i} className="button outline" onClick={() => {
          const hooks = [...project.snapshot.choices.hooks] as Project['snapshot']['choices']['hooks'];
          hooks[hook.number - 1] = i;
          void update({ choices: { ...project.snapshot.choices, hooks } });
        }}>{hook.current === i ? 'Selected' : 'Use alternative'}</button>
      </article>)}</div>
    </section>)}
    <Approval {...actions} gate="script" />
  </>;
}

function ShotForm({ shot, onSave, busy }: { shot: Shot; onSave: (shot: Shot) => void; busy: boolean }) {
  const [hasLine, setHasLine] = useState(!!shot.line);
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (key: string) => String(data.get(key));
    const ms = (key: string) => Math.round(Number(data.get(key)) * 1000);
    onSave({ ...shot, title: text('title'), action: text('action'), location: text('location'), camera: text('camera'), lighting: text('lighting'),
      durationMs: ms('duration'), trimInMs: ms('trim'), performance: text('performance') as Shot['performance'], line: hasLine ? { speaker: text('speaker'), spoken: text('spoken'),
        caption: text('caption'), offsetMs: ms('offset'), durationMs: ms('read') } : null });
  }
  return <form onSubmit={apply} className="form-stack shot-form">
    <div className="field-grid">
      <label>Shot title<input name="title" defaultValue={shot.title} required maxLength={100} /></label>
      <label>Scene location<input name="location" defaultValue={shot.location} required maxLength={140} /></label>
      <label>Camera<input name="camera" defaultValue={shot.camera} required maxLength={160} /></label>
      <label>Lighting<input name="lighting" defaultValue={shot.lighting} required maxLength={140} /></label>
      <label>Source trim-in (seconds)<input name="trim" type="number" required min={0} max={120} step=".1" defaultValue={shot.trimInMs / 1000} /></label>
      <label>Cut duration (seconds)<input name="duration" type="number" required min={1} max={120} step=".1" defaultValue={shot.durationMs / 1000} /></label>
      <label>Performance coverage<select name="performance" defaultValue={shot.performance ?? (shot.line ? 'visible-speaker' : 'no-dialogue')}>
        <option value="visible-speaker">Visible speaker</option><option value="off-screen">Off-screen dialogue</option>
        <option value="reaction-shot">Reaction shot</option><option value="no-dialogue">No dialogue</option>
      </select></label>
    </div>
    <label>Action<textarea name="action" rows={3} required maxLength={550} defaultValue={shot.action} /></label>
    <label className="inline-check"><input type="checkbox" checked={hasLine} onChange={(event) => setHasLine(event.target.checked)} /> Dialogue and caption</label>
    {hasLine && <>
      <div className="field-grid"><label>Speaker<input name="speaker" required maxLength={50} defaultValue={shot.line?.speaker} /></label>
        <label>Dialogue starts at (source seconds)<input name="offset" type="number" required min={0} step=".1" defaultValue={(shot.line?.offsetMs ?? 0) / 1000} /></label>
        <label>Estimated spoken seconds<input name="read" type="number" required min={0.5} step=".1" defaultValue={(shot.line?.durationMs ?? 2000) / 1000} /></label></div>
      <label>Spoken line<input name="spoken" required maxLength={160} defaultValue={shot.line?.spoken} /></label>
      <label>English caption<input name="caption" required maxLength={180} defaultValue={shot.line?.caption} /></label>
    </>}
    <button className="button gold self-start" disabled={busy}>Save shot</button>
  </form>;
}

function ShotList({ project, busy, update, controls }: Pick<ProjectActions, 'project' | 'busy' | 'update'> & { controls: boolean }) {
  const [selected, setSelected] = useState<Shot | null>(null);
  function move(index: number, delta: number) {
    const shots = [...project.snapshot.shots];
    [shots[index], shots[index + delta]] = [shots[index + delta], shots[index]];
    void update({ shots });
  }
  return <>
    <div className="shot-list">{project.timeline.map((shot, index) => <article key={shot.id} className="shot-row">
      <span className="shot-chip" style={{ backgroundColor: shot.color }}><Icon name="film" size={16} />{ordinal(index + 1)}</span>
      <div><strong>{shot.title}</strong><p>{at(shot.startMs)}–{at(shot.endMs)} · {shot.location}</p><p>{shot.action}</p>
        {shot.line && <p className="line">{shot.line.speaker} · “{shot.line.spoken}”</p>}</div>
      <div className="shot-controls">
        {controls && <><button className="icon-button" aria-label={`Move ${shot.title} earlier`} disabled={busy || index === 0} onClick={() => move(index, -1)}><Icon name="up" size={16} /></button>
          <button className="icon-button" aria-label={`Move ${shot.title} later`} disabled={busy || index === project.timeline.length - 1} onClick={() => move(index, 1)}><Icon name="down" size={16} /></button></>}
        <button className="button text" aria-label={`Edit ${shot.title}`} onClick={() => setSelected(shot)}><Icon name="write" size={16} /> Edit</button>
      </div>
    </article>)}</div>
    {selected && <Dialog title={`Edit shot · ${selected.title}`} onClose={() => setSelected(null)}>
      <ShotForm shot={selected} busy={busy} onSave={(value) => {
        void update({ shots: project.snapshot.shots.map((shot) => shot.id === value.id ? value : shot) }).then((saved) => { if (saved) setSelected(null); });
      }} />
    </Dialog>}
  </>;
}

export function Script({ project, busy, update, approve }: ProjectActions) {
  return <>
    <PageHeading title="Screenplay Studio" detail={`${project.snapshot.brief.language} dialogue · English captions`}>
      <a className="button outline" href={`/api/projects/${project.id}/captions.srt`}><Icon name="download" size={16} /> Draft SRT</a>
      <a className="button gold" href={`/api/projects/${project.id}/screenplay.txt`}><Icon name="download" size={16} /> Screenplay</a>
    </PageHeading>
    <Panel title={project.snapshot.brief.title} action={<span className="pill neutral">{project.timeline.length} shots</span>}>
      <ShotList project={project} busy={busy} update={update} controls={false} />
    </Panel>
    <Approval project={project} busy={busy} approve={approve} gate="script" />
  </>;
}

export function Cast(actions: ProjectActions) {
  const { project, busy, update } = actions;
  return <>
    <PageHeading title="Virtual Actor Studio" detail="Fictional cast profiles and performance direction" />
    <div className="choice-grid two">{project.snapshot.cast.map((actor, index) => <Panel key={index} title={actor.name} action={<span className="pill neutral">Fictional</span>}>
      <form key={project.revision} className="form-stack" onSubmit={(event) => {
        event.preventDefault();
        const form = new FormData(event.currentTarget);
        const cast = project.snapshot.cast.map((existing, i) => i !== index ? existing : {
          name: String(form.get('name')), identity: String(form.get('identity')), wardrobe: String(form.get('wardrobe')), voiceDirection: String(form.get('voiceDirection')),
        });
        void update({ cast });
      }}>
        <label>Character name<input name="name" defaultValue={actor.name} required maxLength={60} /></label>
        <label>Character identity<textarea name="identity" rows={4} defaultValue={actor.identity} required maxLength={500} /></label>
        <label>Wardrobe<input name="wardrobe" defaultValue={actor.wardrobe} required maxLength={140} /></label>
        <label>Voice direction<textarea name="voiceDirection" rows={3} defaultValue={actor.voiceDirection} required maxLength={200} /></label>
        <button className="button outline self-start" disabled={busy}>Save profile</button>
      </form>
    </Panel>)}</div>
    <Notice>Select original, authorized character references below to lock media to these profiles.</Notice>
    <Approval {...actions} gate="cast" />
  </>;
}

export function Board(actions: ProjectActions) {
  const { project, busy, update } = actions;
  return <>
    <PageHeading title="Storyboard Studio" detail={`${project.timeline.length} shots · ${sec(project.review.durationMs)} planned cut`}>
      <button className="button outline" onClick={() => writeJson(project.timeline, 'shot-list.json')}><Icon name="download" size={16} /> Shot list</button>
      <a className="button gold" href="#editor"><Icon name="arrow" size={16} /> Film editor</a>
    </PageHeading>
    <Panel title="Shot plan"><ShotList project={project} busy={busy} update={update} controls /></Panel>
    <Approval {...actions} gate="board" />
  </>;
}

export function JobStatus({ job, busy, jobAction }: { job: Job; busy: boolean; jobAction: ProjectActions['jobAction'] }) {
  return <div className="job-status">
    <div className="panel-head"><div><strong>{job.state.replaceAll('_', ' ')}</strong><p>Render · revision {job.revision} · attempt {job.attempt} of 3</p></div><span className="pill neutral">{job.progress}%</span></div>
    <progress value={job.progress} max={100} aria-label="Render progress" />
    {job.error && <p className="error-text" role="alert">{job.error}</p>}
    {['queued', 'running'].includes(job.state) && <button className="button outline" disabled={busy} onClick={() => jobAction(job, 'cancel')}>Cancel render</button>}
    {['failed', 'cancelled'].includes(job.state) && job.attempt < 3 && <button className="button outline" disabled={busy} onClick={() => jobAction(job, 'resume')}>Retry render</button>}
  </div>;
}

function Mix({ project, busy, update }: ProjectActions) {
  return <form className="form-stack" key={project.revision} onSubmit={(event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    void update({ mix: { dialogueLevel: Number(data.get('dialogue')), ambienceLevel: Number(data.get('ambience')) } });
  }}>
    <div className="field-grid">
      <label>Dialogue timing cues (%)<input name="dialogue" type="number" defaultValue={project.snapshot.mix.dialogueLevel} min={0} max={100} required /></label>
      <label>Ambience (%)<input name="ambience" type="number" defaultValue={project.snapshot.mix.ambienceLevel} min={0} max={100} required /></label>
    </div><button className="button outline self-start" disabled={busy}>Save mix</button>
  </form>;
}

export function Editor(actions: ProjectActions) {
  const { project, enqueue, health, busy, update, jobAction } = actions;
  const latest = project.latest;
  const rendered = latest?.state === 'succeeded' ? latest : null;
  const missing = project.approvals.slice(0, 4).find((gate) => !gate.approval);
  return <>
    <PageHeading title="Film Editor" detail={`${project.snapshot.brief.title} · ${sec(project.review.durationMs)}`}>
      {rendered ? <a className="button gold" href={file(rendered, 'kathaverse-export.tar.gz', true)}><Icon name="download" size={16} /> Export bundle</a>
        : <button className="button gold" disabled={busy || !!missing || !health?.media.ready || !!latest} onClick={enqueue}><Icon name="play" size={16} /> Render preview</button>}
    </PageHeading>
    <Panel title="Local preview" action={<span className="pill">Demo</span>}>
      {rendered ? <><div className="player"><video controls playsInline preload="metadata" aria-label="Demo storyboard preview">
        <source src={file(rendered, 'preview.mp4')} type="video/mp4" /><track kind="captions" label="English" srcLang="en" src={file(rendered, 'captions.vtt')} default />
      </video></div><div className="inline-meta"><span>{rendered.result!.width} × {rendered.result!.height}</span><span>{sec(rendered.result!.durationMs)}</span><span>H.264 · AAC · English captions</span></div>
      <div className="button-row"><a className="button outline" href={file(rendered, 'preview.mp4', true)}>Download MP4</a>
        <a className="button outline" href={file(rendered, 'captions.srt', true)}>Download SRT</a>
        <a className="button outline" href={file(rendered, 'storyboard.html', true)}>Storyboard</a></div></>
        : <>{latest ? <JobStatus job={latest} busy={busy} jobAction={jobAction} /> : <div className="preview-empty"><Icon name="film" size={28} /><strong>Preview awaiting render</strong></div>}
          {missing && <Notice>Approve <a href={'#' + gatePages[missing.gate]}>{gateNames[missing.gate]}</a> to render this revision.</Notice>}
          {health && !health.media.ready && <Notice>Install FFmpeg and FFprobe or configure their local paths to enable rendering.</Notice>}</>}
    </Panel>
    <Panel title="Edit timeline" action={<span className="pill neutral">{project.timeline.length} shots</span>}>
      <div className="clip-strip" aria-label="Video track">{project.timeline.map((shot) =>
        <span key={shot.id} title={shot.title + ' · ' + sec(shot.durationMs)} style={{ flexGrow: shot.durationMs, backgroundColor: shot.color }}>{ordinal(shot.index + 1)}</span>)}</div>
      <ShotList project={project} busy={busy} update={update} controls />
    </Panel>
    <Panel title="Audio mix"><Mix {...actions} /></Panel>
  </>;
}

export function Audio(actions: ProjectActions) {
  const { project } = actions;
  const latest = project.latest?.state === 'succeeded' ? project.latest : null;
  return <>
    <PageHeading title="Audio Studio" detail="Storyboard audio and caption timing" />
    <Notice>The storyboard preview uses timing cues. Import authorized production audio or request a synthetic voice audition below.</Notice>
    <Panel title="Stem levels"><Mix {...actions} /></Panel>
    <Panel title="Audio stems">{latest ? <div className="stem-grid">{(['dialogue-cues.wav', 'ambience.wav'] as const).map((name) => <div key={name}>
      <h3>{name === 'ambience.wav' ? 'Ambience' : 'Dialogue timing cues'}</h3>
      <audio controls preload="metadata" src={file(latest, name)} />
      <a className="button text" href={file(latest, name, true)}><Icon name="download" size={16} /> Download WAV</a>
    </div>)}</div> : <p className="muted">Render a preview in the <a href="#editor">Film Editor</a> to audition the stems.</p>}</Panel>
  </>;
}

export function Quality({ project }: ProjectActions) {
  return <>
    <PageHeading title="Quality Control" detail="Timing evidence, technical verification, and release blockers" />
    <Panel title="Creative checklist" action={<span className={project.review.issues.length ? 'pill warn' : 'pill good'}>{project.review.issues.length ? `${project.review.issues.length} timing issues` : 'Timing checks passed'}</span>}>
      {project.review.issues.length > 0 && <ul className="check-list blockers">{project.review.issues.map((issue) => <li key={issue}>{issue}</li>)}</ul>}
      <ul className="check-list">{project.review.notes.map((note) => <li key={note}>{note}</li>)}</ul>
    </Panel>
    <Panel title="Technical verification">
      {project.latest?.result ? <div className="metric-list"><div><span>Resolution</span><strong>{project.latest.result.width} × {project.latest.result.height}</strong></div>
        <div><span>Verified duration</span><strong>{sec(project.latest.result.durationMs)}</strong></div>
        <div><span>Video / audio / subtitles</span><strong>{project.latest.result.videoCodec} / {project.latest.result.audioCodec} / {project.latest.result.subtitleCodec}</strong></div></div>
        : <p className="muted">FFprobe results will appear after the current revision renders.</p>}
    </Panel>
    <Panel title="Storyboard preview release review" action={<span className="pill warn">Demo blocked</span>}><ul className="check-list blockers">
      {project.review.releaseBlockers.map((issue) => <li key={issue}>{issue}</li>)}</ul>
    </Panel>
  </>;
}

export const productionPages: Partial<Record<Page, (actions: ProjectActions) => React.JSX.Element>> = {
  hooks: Hooks, script: Script, cast: Cast, board: Board, editor: Editor, audio: Audio, quality: Quality,
};
