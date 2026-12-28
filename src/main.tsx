import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { Brief, Gate } from '../server/contracts.ts';
import { Home } from './home.tsx';
import { FinalQuality, LiveAnalytics, LivePublishing, MediaLibrary, PlanningRecords, ProductionCut, ProviderWorkbench, TimelineVersions, VerifiedInventory } from './live-studio.tsx';
import { productionPages, Writers } from './production.tsx';
import type { ProjectActions } from './production.tsx';
import { Agents, Analytics, Finance, Generation, Publishing, Revival, Settings, Trends, Universe } from './workspace.tsx';
import { api, BriefForm, Dialog, groups, Icon, nameOf, navigation } from './ui.tsx';
import type { Concept, Health, Job, Page, Patch, Project, ProjectCard } from './ui.tsx';
import './styles.css';

type Session = { authenticated: boolean; passwordRequired: boolean; mode: 'demo' };
const route = (): Page => {
  const page = location.hash.slice(1);
  return navigation.find(([key]) => key === page)?.[0] ?? 'home';
};
const errorMessage = (e: unknown) => e instanceof Error ? e.message : 'Studio could not complete the request.';
const workspacePages = { trends: Trends, universe: Universe, generation: Generation, publishing: Publishing,
  analytics: Analytics, agents: Agents, finance: Finance, settings: Settings, revival: Revival };

function BrandMark() {
  return <span className="brandmark" aria-hidden="true"><Icon name="film" size={20} /></span>;
}

function App() {
  const [session, setSession] = useState<Session>();
  const [projects, setProjects] = useState<ProjectCard[]>([]);
  const [project, setProject] = useState<Project>();
  const [concepts, setConcepts] = useState<Concept[]>([]);
  const [health, setHealth] = useState<Health>();
  const [selected, select] = useState('');
  const [page, setPage] = useState<Page>(route);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [create, setCreate] = useState<Partial<Brief> | null>(null);

  function onError(e: unknown) {
    if (e instanceof Error && e.name === 'SessionRequired') void api<Session>('auth/session').then(setSession).catch(() => {});
    setError(errorMessage(e));
  }
  async function open(password: string, passwordRequired: boolean) {
    setBusy(true);
    setError('');
    try {
      await api('auth/login', { password });
      setSession({ authenticated: true, passwordRequired, mode: 'demo' });
    } catch (e) { setError(errorMessage(e)); } finally { setBusy(false); }
  }

  useEffect(() => {
    let live = true;
    void api<Session>('auth/session').then((next) => {
      if (!live) return;
      setSession(next);
      if (!next.authenticated && !next.passwordRequired) void open('', false);
    }).catch((e: unknown) => { if (live) setError(errorMessage(e)); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const change = () => {
      setPage(route()); setMobileOpen(false); setNotice(''); window.scrollTo(0, 0);
    };
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);

  useEffect(() => {
    if (!session?.authenticated) return;
    let live = true;
    const getHealth = () => { void api<Health>('health').then((value) => { if (live) setHealth(value); }).catch(() => {}); };
    void api<ProjectCard[]>('projects').then((items) => {
      if (!live) return;
      setProjects(items);
      const saved = localStorage.getItem('kv-project');
      if (items.length) select(items.some((item) => item.id === saved) ? saved! : items[0].id);
    }).catch(onError);
    void api<Concept[]>('concepts').then((items) => { if (live) setConcepts(items); }).catch(onError);
    getHealth();
    const timer = setInterval(getHealth, 15000);
    return () => { live = false; clearInterval(timer); };
  }, [session?.authenticated]);

  useEffect(() => {
    if (!selected || !session?.authenticated) return;
    let live = true;
    localStorage.setItem('kv-project', selected);
    if (project?.id !== selected) {
      setProject(undefined);
      void api<Project>(`projects/${selected}`).then((value) => { if (live) setProject(value); }).catch(onError);
    }
    return () => { live = false; };
  }, [selected, session?.authenticated]);

  const activeJob = project?.latest;
  const watchId = activeJob && ['queued', 'running', 'cancel_requested'].includes(activeJob.state) ? activeJob.id : null;
  useEffect(() => {
    if (!watchId) return;
    const connection = new EventSource(`/api/jobs/${watchId}/events`);
    connection.onmessage = (event) => {
      const job: Job = JSON.parse(event.data);
      setProject((old) => !old || old.latest?.id !== job.id ? old : { ...old, latest: job,
        stage: job.state === 'succeeded' ? 'Preview ready' : job.state === 'failed' || job.state === 'cancelled' ? 'Ready to render' : 'Rendering',
        jobs: old.jobs.map((entry) => entry.id === job.id ? job : entry) });
      if (['succeeded', 'failed', 'cancelled'].includes(job.state)) {
        connection.close();
        void api<ProjectCard[]>('projects').then(setProjects).catch(onError);
      }
    };
    return () => connection.close();
  }, [watchId]);

  async function perform(action: () => Promise<void>, message: string) {
    setError(''); setNotice(''); setBusy(true);
    try { await action(); setNotice(message); return true; }
    catch (e) { onError(e); return false; }
    finally { setBusy(false); }
  }

  async function signOut() {
    await perform(async () => {
      await api('auth/logout', {});
      setProject(undefined); select(''); setSession({ ...session!, authenticated: false });
    }, '');
  }

  async function accept(value: Project) {
    setProject(value);
    setProjects(await api<ProjectCard[]>('projects'));
  }

  async function createFilm(brief: Brief) {
    const done = await perform(async () => {
      const value = await api<Project>('projects', brief);
      await accept(value); select(value.id); location.hash = 'writers';
    }, 'Project created.');
    if (done) setCreate(null);
  }

  async function refresh(id: string) {
    await accept(await api<Project>(`projects/${id}`));
  }

  const actions: ProjectActions | undefined = project ? {
    project, busy, health,
    update: (patch: Patch) => perform(async () => {
      await accept(await api<Project>(`projects/${project.id}`, { revision: project.revision, ...patch }, 'PATCH'));
    }, 'Revision saved.'),
    approve: (gate: Gate) => { void perform(async () => {
      const approval = project.approvals.find((item) => item.gate === gate)!;
      await accept(await api<Project>(`projects/${project.id}/approvals`, { gate, checksum: approval.checksum, revision: project.revision }));
    }, 'Approval recorded.'); },
    enqueue: () => { void perform(async () => {
      await api(`projects/${project.id}/render`, { revision: project.revision });
      await refresh(project.id);
    }, 'Preview queued.'); },
    jobAction: (job: Job, action) => { void perform(async () => {
      await api(`jobs/${job.id}/${action}`, {});
      await refresh(project.id);
    }, action === 'cancel' ? 'Cancellation requested.' : 'Render queued again.'); },
  } : undefined;

  if (!session?.authenticated) return <main className="login-view"><section>
    <BrandMark /><h1>KathaVerse Studio</h1><p>{session ? 'Open the local owner workspace.' : 'Connecting to the studio…'}</p>
    {error && <p className="error-text" role="alert">{error}</p>}
    {session && <form className="form-stack" onSubmit={(event) => {
      event.preventDefault();
      void open(String(new FormData(event.currentTarget).get('password') ?? ''), session.passwordRequired);
    }}>
      {session.passwordRequired && <label>Owner password<input name="password" type="password" autoComplete="current-password" required /></label>}
      <button className="button gold" disabled={busy}>{busy ? 'Opening…' : 'Open Studio'}<Icon name="arrow" size={16} /></button>
    </form>}
  </section></main>;

  const View = productionPages[page] ?? workspacePages[page as keyof typeof workspacePages];
  return <div className="shell">
    <a className="skip" href="#main-content" onClick={(event) => { event.preventDefault(); document.getElementById('main-content')?.focus(); }}>Skip to content</a>
    {mobileOpen && <button className="nav-scrim" aria-label="Close navigation" onClick={() => setMobileOpen(false)} />}
    <aside className={'sidebar ' + (mobileOpen ? 'mobile-open' : '')} aria-label="Studio navigation">
      <a className="brand" href="#home"><BrandMark /><span><strong>KathaVerse</strong><small>FILM STUDIO</small></span></a>
      <nav>{groups.map((group) => <div className="nav-group" key={group.name}>
        <div className="nav-label">{group.name}</div>
        {group.items.map(([key, label, icon]) => <a key={key} href={'#' + key} aria-current={page === key ? 'page' : undefined}
          className={'nav-link ' + (page === key ? 'active' : '')}><Icon name={icon} size={16} /><span>{label}</span></a>)}
      </div>)}</nav>
      <div className="sidebar-foot"><span className="signal" /> Local workspace <span>V3.0</span></div>
    </aside>
    <div className="working">
      <header className="topbar"><div className="crumbs">
        <button className="icon-button mobile-menu" aria-label="Open navigation" aria-expanded={mobileOpen} onClick={() => setMobileOpen(!mobileOpen)}><Icon name="menu" /></button>
        <span className="crumb-prefix">Studio workspace</span><Icon name="right" size={13} /><strong>{nameOf(page)}</strong>
      </div><div className="top-actions">
        <span className="mode-pill"><span /> Demo mode</span>
        <label className="project-picker"><span className="sr-only">Active project</span><select value={selected}
          onChange={(event) => { select(event.target.value); setError(''); setNotice(''); }} disabled={busy || !projects.length}>
          {projects.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
        </select></label>
        <button className="owner-avatar" title="Sign out of local session" aria-label="Sign out" onClick={() => void signOut()} disabled={busy}>KV</button>
      </div></header>
      <main id="main-content" tabIndex={-1} className="content">
        {error && !create && <div role="alert" className="alert error-text">{error}<button className="icon-button" aria-label="Dismiss error" onClick={() => setError('')}><Icon name="close" size={15} /></button></div>}
        <div className="sr-only" role="status">{notice}</div>
        {project && actions ? page === 'home' ? <Home project={project} projects={projects} health={health} onSelect={select} onNew={() => setCreate({})} />
          : page === 'writers' ? <><Writers {...actions} concepts={concepts} onNew={(concept) => setCreate(concept ?? {})} />
            <ProviderWorkbench key={project.id + "writer"} project={project} operation="writer" onApplied={(next) => { void accept(next); }} /><ProviderWorkbench key={project.id + "critic"} project={project} operation="critic" /></>
          : View ? <div className="workspace-view" key={project.id + ':' + page}>
            <View {...actions} />
            {page === 'cast' && <><MediaLibrary project={project} allowed={['reference']} /><ProviderWorkbench project={project} operation="reference" /></>}
            {page === 'generation' && <><MediaLibrary project={project} allowed={['take','reference']} /><ProviderWorkbench project={project} operation="take" />
              <PlanningRecords project={project} kinds={['benchmark']} title="Provider benchmark evidence" /></>}
            {page === 'editor' && <><TimelineVersions project={project} accept={(next) => { void accept(next); }} /><ProductionCut project={project} /></>}
            {page === 'audio' && <><MediaLibrary project={project} allowed={['dialogue','ambience','foley','music']} />
              <ProviderWorkbench project={project} operation="dialogue" />
              <PlanningRecords project={project} kinds={['localization']} title="Dubbing and pronunciation review" /></>}
            {page === 'quality' && <FinalQuality project={project} />}
            {page === 'publishing' && <LivePublishing project={project} />}
            {page === 'analytics' && <><LiveAnalytics /><PlanningRecords project={project} kinds={['experiment']} title="Creative experiments" /></>}
            {page === 'finance' && <ProviderWorkbench project={project} ledger />}
            {page === 'trends' && <><ProviderWorkbench project={project} operation="research" /><PlanningRecords project={project} kinds={['research']} title="Research and reference analysis" /></>}
            {page === 'universe' && <PlanningRecords project={project} kinds={['canon']} title="Versioned series and episode notes" />}
            {page === 'revival' && <><VerifiedInventory /><PlanningRecords project={project} kinds={['launch']} title="30 / 60 / 90 day relaunch plan" /></>}
          </div> : null
          : <p className="muted" role="status">Loading projects…</p>}
      </main>
    </div>
    {create && <Dialog title="New project" onClose={() => { setCreate(null); setError(''); }}>
      {error && <p role="alert" className="error-text">{error}</p>}
      <BriefForm brief={create} cta="Create project" busy={busy} onSave={(brief) => void createFilm(brief)} />
    </Dialog>}
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
