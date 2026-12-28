import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { api, at, gateNames, gatePages, Icon, money, Panel, PageHeading, ordinal, sec } from './ui.tsx';
import type { Health, Project, ProjectCard } from './ui.tsx';

function Stat({ icon, label, value, detail }: { icon: 'film' | 'hook' | 'check' | 'finance'; label: string; value: ReactNode; detail: string }) {
  return <article className="stat"><div className="stat-label"><span className="tile-icon"><Icon name={icon} size={17} /></span>{label}</div><strong>{value}</strong><p>{detail}</p></article>;
}

export function Home({ project, projects, health, onNew, onSelect }: { project: Project; projects: ProjectCard[]; health?: Health; onNew: () => void; onSelect: (id: string) => void }) {
  const [ledger, setLedger] = useState<{ reservedMinor: number; settledMinor: number }>();
  useEffect(() => {
    let mounted = true;
    setLedger(undefined);
    void api<{ ledger: { reservedMinor: number; settledMinor: number } }>(`projects/${project.id}/providers`)
      .then(({ ledger: value }) => { if (mounted) setLedger(value); }).catch(() => {});
    return () => { mounted = false; };
  }, [project.id]);
  const { brief } = project.snapshot;
  const progress = project.approvals.slice(0, 4).filter((gate) => gate.approval).length;
  const pending = project.approvals.slice(0, 4).find((gate) => !gate.approval);
  const workflow = [
    ...project.approvals.slice(0, 4).map((gate) => ({ label: gateNames[gate.gate], link: gatePages[gate.gate], done: !!gate.approval })),
    { label: 'Preview & export', link: 'editor', done: project.latest?.state === 'succeeded' },
  ];
  return <>
    <PageHeading title="Command Center" detail="Projects, approvals, and production progress">
      <button className="button gold" onClick={onNew}><Icon name="plus" size={17} /> New project</button>
    </PageHeading>
    <section className={'feature ' + (project.pilot ? 'feature-pilot' : '')} aria-labelledby="project-title">
      <div className="feature-content">
        <span className="feature-label"><span />{project.pilot ? 'Studio pilot' : 'Active project'}</span>
        <h2 id="project-title">{brief.title}</h2>
        <p>{project.pilot ? 'When a call comes from tomorrow, Arjun gets one more chance to pick up today.' : brief.premise}</p>
        <div className="feature-meta"><span>{brief.genre}</span><span><Icon name="clock" size={14} />{sec(project.review.durationMs)}</span><span>{brief.format === 'vertical' ? '9:16 Vertical' : '16:9 Landscape'}</span></div>
        <div className="feature-actions">
          <a href={'#' + (pending ? gatePages[pending.gate] : 'editor')} className="button gold"><Icon name={pending ? 'arrow' : 'play'} size={16} />{pending ? 'Open project' : 'Open preview'}</a>
          <a href="#hooks" className="button ghost"><Icon name="hook" size={15} /> View hooks</a>
        </div>
      </div>
      {project.pilot && <span className="art-caption">Pilot concept art</span>}
    </section>
    <div className="stat-grid" aria-label="Workspace overview">
      <Stat icon="film" label="Projects" value={projects.length} detail={projects.length === 1 ? '1 active studio pilot' : 'In the local workspace'} />
      <Stat icon="hook" label="Planned hooks" value={project.hooks.length} detail="Opening, escalation, payoff" />
      <Stat icon="check" label="Review gates" value={<>{progress}<small> / 4</small></>} detail="Approved for preview" />
      <Stat icon="finance" label="Provider spend" value={ledger ? money(ledger.settledMinor) : "—"} detail={ledger ? money(ledger.reservedMinor) + " reserved" : "Ledger unavailable"} />
    </div>
    <div className="dashboard-grid">
      <Panel title="Production workflow" action={<span className="pill neutral">Revision {project.revision}</span>}>
        <div className="stepper">{workflow.map((step, i) => {
          const next = workflow.findIndex((item) => !item.done) === i;
          return <a key={step.label} href={'#' + step.link} className={'step' + (step.done ? ' complete' : next ? ' next' : '')}>
            <span className="step-count">{step.done ? <Icon name="tick" size={15} /> : ordinal(i + 1)}</span><span>{step.label}</span>
            {next && <Icon name="right" size={15} />}
          </a>;
        })}</div>
      </Panel>
      <Panel title="Studio status">
        <div className="status-row"><div><span>Current stage</span><strong>{project.stage}</strong></div><Icon name="film" /></div>
        <div className="status-row"><div><span>Render engine</span><strong>{health ? health.media.ready ? 'FFmpeg ready' : 'FFmpeg unavailable' : 'Checking tools…'}</strong></div><span className={health?.media.ready ? 'signal' : 'signal waiting'} /></div>
        <div className="status-row"><div><span>Next narrative turn</span><strong>{at(project.hooks[1].startMs)} · {project.hooks[1].name}</strong></div><Icon name="hook" /></div>
      </Panel>
    </div>
    <Panel title="Projects" action={<button className="button text" onClick={onNew}>Create project <Icon name="plus" size={15} /></button>}>
      <div className="project-list">{projects.map((item) => <button key={item.id} className="project-row" onClick={() => onSelect(item.id)} aria-current={item.id === project.id ? 'true' : undefined}>
        <span className={'project-thumb ' + (item.pilot ? 'pilot-thumb' : '')}>{!item.pilot && <Icon name="film" size={20} />}</span>
        <span className="project-name"><strong>{item.title}</strong><span>{item.genre} · {sec(item.durationMs)} · Revision {item.revision}</span></span>
        <span className="pill neutral">{item.stage}</span><Icon name="right" size={17} />
      </button>)}</div>
    </Panel>
  </>;
}
