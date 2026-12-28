import { useEffect, useRef } from 'react';
import type { FormEvent, ReactNode } from 'react';
import type { Store } from '../server/store.ts';
import type { Brief, Gate } from '../server/contracts.ts';

export type Project = ReturnType<Store['detail']>;
export type ProjectCard = ReturnType<Store['list']>[number];
export type Job = NonNullable<Project['latest']>;
export type Health = { status: string; media: { ffmpeg: string | null; ffprobe: string | null; ready: boolean } };
export type Patch = Partial<Project['snapshot']>;
export type Concept = Pick<Brief, 'title' | 'premise' | 'genre'>;

const glyph = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  trend: 'M3 17l6-6 4 4 7-8 M15 7h5v5',
  write: 'M12 19H4V5h10v3 M9 14l9-9 3 3-9 9-4 1z',
  hook: 'M13 2L4 14h7l-1 8 10-12h-7z',
  script: 'M6 3h9l3 3v15H6z M10 9h5m-5 4h5m-5 4h5',
  cast: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M20 21v-2a4 4 0 0 0-2.8-3.8 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M17 3.5a4 4 0 0 1 0 7',
  universe: 'M12 2l9 5v10l-9 5-9-5V7z M3 7l9 5 9-5m-9 5v10',
  board: 'M3 5h18v14H3z M10 5v14m0-7h11',
  video: 'M4 6h12v12H4z M16 10l5-3v10l-5-3',
  editor: 'M6 3v18M12 3v18m6-18v18 M3 8h6m0 7h6m0-5h6',
  audio: 'M3 12h2m2-5v10m4-13v16m4-12v8m4-5v2h2',
  check: 'M4 5h16v15H4z M8 12l3 3 5-6',
  publish: 'M12 16V3 M7 8l5-5 5 5 M4 15v5h16v-5',
  chart: 'M4 19h16 M7 15V9m5 6V5m5 10v-4',
  agent: 'M5 4h5v5H5z M14 15h5v5h-5z M7.5 9v8.5H14 M16 4h4m-2-2v4',
  finance: 'M4 6h16v14H4z M4 6l12-3v3 M15 12h5v4h-5z',
  settings: 'M12 3v3m0 12v3M3 12h3m12 0h3 M5.5 5.5l2 2m9 9 2 2 M18.5 5.5l-2 2m-9 9-2 2 M18 12a6 6 0 1 1-12 0 6 6 0 0 1 12 0z M14 12a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  revive: 'M4 11a8 8 0 1 1 2.3 6 M4 4v7h7 M12 8v4l3 2',
  plus: 'M12 5v14M5 12h14', arrow: 'M4 12h15m-6-6 6 6-6 6', right: 'm9 6 6 6-6 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z M12 7v5l3 2',
  play: 'm8 5 11 7-11 7z', film: 'M3 4h18v16H3z M7 4v16M17 4v16M3 9h4m-4 6h4m10-6h4m-4 6h4',
  menu: 'M4 6h16M4 12h16M4 18h16', close: 'm6 6 12 12M18 6 6 18', tick: 'm5 12 4 4L19 6',
  down: 'm6 9 6 6 6-6', up: 'm6 15 6-6 6 6', download: 'M12 3v12m-5-5 5 5 5-5M4 17v4h16v-4',
  shield: 'M12 3l8 3v5c0 5-4 8-8 10-4-2-8-5-8-10V6z M9 12l2 2 4-4',
  link: 'M10 14l4-4 M8 16l-1 1a3 3 0 0 1-4-4l5-5a3 3 0 0 1 4 0m0 8a3 3 0 0 0 4 0l5-5a3 3 0 0 0-4-4l-1 1',
};

export function Icon({ name, size = 18 }: { name: keyof typeof glyph; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round"><path d={glyph[name]} /></svg>;
}

export const groups = [
  { name: 'Workspace', items: [['home', 'Command Center', 'grid'], ['trends', 'Trend Radar', 'trend'], ['writers', 'Writers’ Room', 'write'], ['hooks', 'Three-Hook Lab', 'hook'], ['script', 'Screenplay Studio', 'script']] },
  { name: 'Production', items: [['cast', 'Virtual Actor Studio', 'cast'], ['universe', 'Cinematic Universe', 'universe'], ['board', 'Storyboard Studio', 'board'], ['generation', 'Video Generation', 'video'], ['editor', 'Film Editor', 'editor'], ['audio', 'Audio Studio', 'audio']] },
  { name: 'Delivery', items: [['quality', 'Quality Control', 'check'], ['publishing', 'Publishing Studio', 'publish'], ['analytics', 'Analytics Center', 'chart'], ['agents', 'Agent Control Room', 'agent'], ['finance', 'Financial Control', 'finance']] },
  { name: 'Studio', items: [['settings', 'Settings & Brand Kit', 'settings'], ['revival', 'Legacy Revival', 'revive']] },
] as const;

export const navigation = groups.flatMap((g) => [...g.items]);
export type Page = typeof navigation[number][0];
export const nameOf = (page: Page) => navigation.find(([route]) => route === page)![1];
export const gateNames: Record<Gate, string> = { direction: 'Direction', script: 'Script & hooks', cast: 'Cast profiles', board: 'Storyboard & budget', final: 'Final film & rights' };
export const gatePages: Record<Gate, Page> = { direction: 'writers', script: 'hooks', cast: 'cast', board: 'board', final: 'quality' };

export async function api<T>(url: string, data?: unknown, method = data === undefined ? 'GET' : 'POST'): Promise<T> {
  const response = await fetch('/api/' + url, {
    method, ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const result = await response.json();
  if (!response.ok) {
    const error = new Error(result.error?.message ?? 'Studio could not complete the request.');
    if (response.status === 401) error.name = 'SessionRequired';
    throw error;
  }
  return result as T;
}

export const sec = (ms: number) => `${(ms / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })}s`;
export const at = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
export const ordinal = (n: number) => String(n).padStart(2, '0');
export const money = (minor: number) => (minor / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2, minimumFractionDigits: 0 });
export const file = (job: Job, name: string, download = false) => `/api/jobs/${job.id}/files/${name}${download ? '?download=1' : ''}`;
export function Panel({ title, action, children, className = '' }: { title: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={'panel ' + className}><header className="panel-head"><h2>{title}</h2>{action}</header>{children}</section>;
}
export function Notice({ children }: { children: ReactNode }) {
  return <div className="notice"><Icon name="shield" size={17} /><div>{children}</div></div>;
}
export function PageHeading({ title, detail, children }: { title: string; detail?: string; children?: ReactNode }) {
  return <div className="page-heading"><div><h1>{title}</h1>{detail && <p>{detail}</p>}</div>{children && <div className="heading-actions">{children}</div>}</div>;
}

export function writeJson(data: unknown, filename: string) {
  const href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(href), 10000);
}

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => { if (dialog?.open) dialog.close(); };
  }, []);
  return <dialog ref={ref} onCancel={(event) => { event.preventDefault(); onClose(); }} aria-labelledby="dialog-title">
    <div className="dialog-inner"><header className="panel-head"><h2 id="dialog-title">{title}</h2><button className="icon-button" aria-label="Close dialog" onClick={onClose}><Icon name="close" /></button></header>{children}</div>
  </dialog>;
}

const genres: Brief['genre'][] = ['Sci-fi thriller', 'Mystery', 'Drama', 'Horror', 'Fantasy'];
export function BriefForm({ brief, onSave, cta, busy }: { brief?: Partial<Brief>; onSave: (brief: Brief) => void; cta: string; busy: boolean }) {
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onSave({ title: String(form.get('title')), premise: String(form.get('premise')), genre: form.get('genre') as Brief['genre'],
      format: form.get('format') as Brief['format'], durationMs: Number(form.get('runtime')) * 1000,
      budgetMinor: Math.round(Number(form.get('budget')) * 100), language: form.get('language') as Brief['language'] });
  }
  return <form onSubmit={save} className="form-stack">
    <label>Working title<input autoFocus={cta === 'Create project'} name="title" required maxLength={100} defaultValue={brief?.title} /></label>
    <label>Original premise<textarea name="premise" required rows={4} maxLength={2000} defaultValue={brief?.premise} /></label>
    <div className="field-grid"><label>Genre<select name="genre" defaultValue={brief?.genre}>{genres.map((genre) => <option key={genre}>{genre}</option>)}</select></label>
      <label>Dialogue language<select name="language" defaultValue={brief?.language}><option>Hindi / Hinglish</option><option>English</option></select></label>
      <label>Aspect ratio<select name="format" defaultValue={brief?.format}><option value="vertical">9:16 Vertical</option><option value="landscape">16:9 Landscape</option></select></label>
      <label>Target duration (seconds)<input name="runtime" type="number" min={30} max={600} required defaultValue={(brief?.durationMs ?? 60000) / 1000} /></label>
      <label>Project ceiling (INR)<input name="budget" type="number" min={0} max={1000000} step=".01" required defaultValue={(brief?.budgetMinor ?? 0) / 100} /></label></div>
    <button className="button gold self-start" disabled={busy}>{cta}<Icon name="arrow" size={16} /></button>
  </form>;
}
