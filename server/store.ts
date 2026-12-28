import type { AssemblySpec } from './production.ts';
import { assemblyHash } from './production.ts';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { brandSchema, gates, legacySchema, patchSchema, snapshotSchema } from './contracts.ts';
import type { Brief, Gate, Snapshot } from './contracts.ts';
import { availableVariants, createSnapshot, hookPlan, pilotBrief, review, timeline } from './creative.ts';

export class Fault extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const now = () => new Date().toISOString();
export function hash(value: string | Buffer) {
  return createHash('sha256').update(value).digest('hex');
}
export const digest = (value: unknown) => hash(JSON.stringify(value));
const parse = <T>(json: string): T => JSON.parse(json) as T;
export const owner = 'studio-owner';

const legacySeeds = [
  'Hima das goes to final', 'मात्र 80 सेकंड में जीता गोल्ड मैडल मैच – सुशिल कुमार',
  'Rahul Aware beats in cwg2018', 'Babita Kumari breaks to Final - Gold Coast 2018',
  'विनेश फोगाट ने जीता गोल्ड', 'राहुल अवारे ने कुश्ती में जीता स्वर्ण पदक',
  'मनिका बत्रा ने जीता गोल्ड', 'बबिता फोगाट ने जीता सिल्वर मैडल', 'साइना नेहवाल ने जीता गोल्ड',
  'विकास कृष्ण ने जीता गोल्ड', 'मैरी कॉम ने जीता गोल्ड', 'पी.वी. संधू ने जीता सिल्वर मैडल',
  'Balcony decore', 'Balcony Gardening', 'Udaipur Lake', 'Top 5 drone_ Best 5 drone',
  'Thunderstorms in Delhi NCR', 'Slow motion dive', 'CHAMELEON (girgat) color change',
  'Cinematic shoot by DJI Mavic Mini', 'A Trip to Udaipur',
];

const initialBrand = {
  name: 'KathaVerse Studios', handle: '@KathaVerseOriginals', logo: null, banner: null,
  description: 'Welcome to KathaVerse Studios — Beyond Imagination. Beyond Reality.\n\nOriginal AI-assisted cinematic stories with fictional characters, suspense and emotional stakes. Explore mystery, science fiction, horror and human drama.\n\nImagine More. Feel More. Experience KathaVerse.',
};

const schema = `
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, pilot INTEGER NOT NULL CHECK (pilot IN (0,1)), revision INTEGER NOT NULL,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS one_pilot ON projects(pilot) WHERE pilot=1;
CREATE TABLE IF NOT EXISTS revisions (
  project_id TEXT REFERENCES projects(id), revision INTEGER NOT NULL, snapshot TEXT NOT NULL, recorded_at TEXT NOT NULL,
  PRIMARY KEY (project_id, revision)
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), gate TEXT NOT NULL,
  checksum TEXT NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL, recorded_at TEXT NOT NULL, revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS approval_by_project ON approvals(project_id, gate, checksum);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id), revision INTEGER NOT NULL,
  input_hash TEXT NOT NULL, spec TEXT NOT NULL, state TEXT NOT NULL, attempt INTEGER NOT NULL DEFAULT 0,
  lease TEXT, lease_until INTEGER, progress INTEGER NOT NULL DEFAULT 0, result TEXT, error TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(project_id, input_hash)
);
CREATE INDEX IF NOT EXISTS job_queue ON jobs(state, created_at);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, project_id TEXT REFERENCES projects(id), job_id TEXT REFERENCES jobs(id),
  kind TEXT NOT NULL, detail TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS legacy (
  id TEXT PRIMARY KEY, position INTEGER NOT NULL UNIQUE, title TEXT NOT NULL, record TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS assets (
  id TEXT PRIMARY KEY, media_type TEXT NOT NULL, data BLOB NOT NULL, checksum TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, entry TEXT NOT NULL, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS research (id TEXT PRIMARY KEY, entry TEXT NOT NULL, created_at TEXT NOT NULL);
`;

type ProjectRow = { id: string; pilot: number; revision: number; snapshot: string; created_at: string; updated_at: string };
type ApprovalRow = { id: string; gate: Gate; checksum: string; revision: number; actor: string; recorded_at: string; revoked_at: string | null };
export const states = ['queued', 'running', 'succeeded', 'failed', 'cancel_requested', 'cancelled'] as const;
export type JobState = typeof states[number];
export type JobRow = {
  id: string; project_id: string; revision: number; input_hash: string; spec: string; state: JobState; attempt: number;
  lease: string | null; progress: number; result: string | null; error: string | null; created_at: string; updated_at: string;
};
type Event = { id: number; project_id: string | null; job_id: string | null; kind: string; detail: string; at: string };
export type RenderReport = {
  label: string; width: number; height: number; durationMs: number; videoCodec: string; audioCodec: string;
  subtitleCodec: string; frameRate: string; items: Record<string, { checksum: string; bytes: number }>;
  costMinor: 0; isPublishable: false; mode?: 'demo' | 'assembly';
};
export type RenderSpec = { snapshot: Snapshot; pilot: boolean; approval: string; inputHash: string; assembly?: AssemblySpec };

export function jobView({ spec: _, lease: _lease, result, ...job }: JobRow) {
  return { ...job, result: result ? parse<RenderReport>(result) : null };
}

export function scopeHashes(snapshot: Snapshot) {
  const { budgetMinor, ...direction } = snapshot.brief;
  const directionHash = digest(direction);
  const storyHash = digest([directionHash, snapshot.choices, snapshot.shots.map(({ id, scene, title, location, action, line }) =>
    ({ id, scene, title, location, action, words: line && [line.speaker, line.spoken, line.caption] })).sort((a, b) => a.id.localeCompare(b.id))]);
  const castHash = digest(snapshot.cast);
  const boardHash = digest([storyHash, castHash, snapshot.shots, budgetMinor]);
  return { direction: directionHash, script: storyHash, cast: castHash, board: boardHash,
    final: digest([boardHash, snapshot.mix, snapshot.metadata]) };
}

export function renderHash(snapshot: Snapshot) {
  return digest(['local-storyboard-v1', scopeHashes(snapshot).board, snapshot.mix, snapshot.metadata]);
}

export class Store {
  dir: string;
  db: DatabaseSync;

  constructor(dir = process.env.KV_DATA_DIR ?? '.kathaverse') {
    this.dir = resolve(dir);
    mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(join(this.dir, 'studio.sqlite'));
    this.db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000');
    this.db.exec(schema);
    this.transaction(() => {
      const version = Number(this.db.prepare('PRAGMA user_version').get()?.user_version ?? 0);
      if (version > 2) throw new Error('The Studio database schema is newer than this application.');
      if (version < 2) {
        this.db.exec(readFileSync(new URL('./database/002-production.sql', import.meta.url), 'utf8'));
        this.db.exec('PRAGMA user_version=2');
      }
    });
    this.transaction(() => {
      this.db.prepare('INSERT OR IGNORE INTO settings VALUES (?, ?)').run('brand', JSON.stringify(initialBrand));
      const seed = this.db.prepare('INSERT OR IGNORE INTO legacy VALUES (?, ?, ?, ?)');
      legacySeeds.forEach((title, index) => {
        const action = index < 12 ? 'DELETE_CANDIDATE' : index === 15 ? 'RIGHTS_REVIEW' : index < 19 ? 'PRIVATE' : 'UNLISTED';
        seed.run(randomUUID(), index + 1, title, JSON.stringify({ status: 'REVIEW_REQUIRED', action, evidence: '', videoId: '' }));
      });
    });
  }

  transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  event(project: string | null, job: string | null, kind: string, detail: string) {
    this.db.prepare('INSERT INTO events (project_id,job_id,kind,detail,at) VALUES (?,?,?,?,?)').run(project, job, kind, detail, now());
  }

  create(brief: Brief, pilot = false) {
    return this.transaction(() => {
      if (pilot) {
        const existing = this.db.prepare('SELECT id FROM projects WHERE pilot=1').get();
        if (existing) return this.detail(String(existing.id));
      }
      const id = randomUUID();
      const snapshot = createSnapshot(brief, pilot);
      const time = now();
      this.db.prepare('INSERT INTO projects VALUES (?,?,?,?,?)').run(id, Number(pilot), 1, time, time);
      this.db.prepare('INSERT INTO revisions VALUES (?,?,?,?)').run(id, 1, JSON.stringify(snapshot), time);
      this.event(id, null, 'project.created', pilot ? 'Pilot project created from the original studio brief.' : 'Project created from owner brief.');
      return this.detail(id);
    });
  }

  ensurePilot() {
    return this.create(pilotBrief, true);
  }

  project(id: string) {
    const row = this.db.prepare(`SELECT p.*, r.snapshot FROM projects p JOIN revisions r
      ON p.id = r.project_id AND p.revision = r.revision WHERE p.id=?`).get(id) as ProjectRow | undefined;
    if (!row) throw new Fault(404, 'PROJECT_NOT_FOUND', 'Project unavailable.');
    return { id: row.id, pilot: !!row.pilot, revision: row.revision, createdAt: row.created_at,
      updatedAt: row.updated_at, snapshot: snapshotSchema.parse(parse(row.snapshot)) };
  }

  history(id: string) {
    this.project(id);
    return this.db.prepare('SELECT revision,recorded_at FROM revisions WHERE project_id=? ORDER BY revision DESC LIMIT 100').all(id)
      .map((row) => ({ revision:Number(row.revision), recordedAt:String(row.recorded_at) }));
  }

  restoreRevision(id: string, current: number, target: number) {
    const row = this.db.prepare('SELECT snapshot FROM revisions WHERE project_id=? AND revision=?').get(id,target);
    if (!row) throw new Fault(404, 'REVISION_NOT_FOUND', 'This revision is unavailable.');
    return this.patch(id, { revision: current, ...snapshotSchema.parse(parse(String(row.snapshot))) });
  }

  splitShot(id: string, revision: number, shotId: string, offsetMs: number) {
    const project = this.project(id);
    if (project.revision !== revision) throw new Fault(409, 'STALE_REVISION', 'Reload the current version before splitting.');
    const shots = [...project.snapshot.shots];
    const index = shots.findIndex((shot) => shot.id === shotId);
    const shot = shots[index];
    if (!shot || shots.length >= 30 || offsetMs < 1000 || shot.durationMs - offsetMs < 1000 || shot.trimInMs + offsetMs > 120000) {
      throw new Fault(422, 'SHOT_SPLIT', 'Choose a split leaving at least one second on each side of the existing clip.');
    }
    const boundary = shot.trimInMs + offsetMs;
    const line = shot.line;
    if (line && line.offsetMs < boundary && line.offsetMs + line.durationMs > boundary) {
      throw new Fault(422, 'SPLIT_DIALOGUE', 'Move the split outside the spoken line window.');
    }
    shots.splice(index,1,
      { ...shot, durationMs: offsetMs, line: line && line.offsetMs < boundary ? line : null },
      { ...shot, id:randomUUID(), title:shot.title.slice(0,92) + ' · B', trimInMs:boundary,
        durationMs:shot.durationMs-offsetMs,line:line && line.offsetMs >= boundary ? line : null });
    return this.patch(id,{ revision, shots });
  }

  approvals(id: string, snapshot: Snapshot) {
    const scope = scopeHashes(snapshot);
    const records = this.db.prepare('SELECT * FROM approvals WHERE project_id=? ORDER BY rowid DESC').all(id) as ApprovalRow[];
    return gates.map((gate) => {
      const approval = records.find((entry) => entry.gate === gate && entry.checksum === scope[gate] && !entry.revoked_at);
      return { gate, checksum: scope[gate], approval: approval ?? null,
        previous: records.find((entry) => entry.gate === gate) ?? null };
    });
  }

  detail(id: string) {
    const project = this.project(id);
    const { snapshot, pilot } = project;
    const approvals = this.approvals(id, snapshot);
    const currentHash = renderHash(snapshot);
    const jobs = this.db.prepare('SELECT * FROM jobs WHERE project_id=? ORDER BY rowid DESC LIMIT 30').all(id) as JobRow[];
    const current = this.db.prepare('SELECT * FROM jobs WHERE project_id=? AND input_hash=?').get(id, currentHash) as JobRow | undefined;
    const latest = current ? jobView(current) : null;
    const stage = !approvals[0].approval ? 'Direction review'
      : !approvals[1].approval ? 'Script review'
      : !approvals[2].approval ? 'Cast review'
      : !approvals[3].approval ? 'Storyboard review'
      : latest?.state === 'succeeded' ? 'Preview ready'
      : latest?.state === 'queued' || latest?.state === 'running' ? 'Rendering' : 'Ready to render';
    return { ...project, approvals, latest, stage, jobs: jobs.map(jobView), hooks: hookPlan(snapshot, pilot),
      timeline: timeline(snapshot.shots), review: review(snapshot, pilot), ...(pilot ? availableVariants : { variants: [], endings: [] }) };
  }

  list() {
    return (this.db.prepare('SELECT id FROM projects ORDER BY updated_at DESC LIMIT 100').all())
      .map(({ id }) => {
        const item = this.detail(String(id));
        return { id: item.id, pilot: item.pilot, revision: item.revision, stage: item.stage,
          title: item.snapshot.brief.title, genre: item.snapshot.brief.genre, format: item.snapshot.brief.format,
          durationMs: item.review.durationMs, updatedAt: item.updatedAt, approvals: item.approvals.slice(0, 4).filter((gate) => gate.approval).length };
      });
  }

  patch(id: string, input: import('zod').infer<typeof patchSchema>) {
    return this.transaction(() => {
      const project = this.project(id);
      if (project.revision !== input.revision) throw new Fault(409, 'STALE_REVISION', 'This project was changed. Reload the current version.');
      const { revision, ...changes } = input;
      const old = project.snapshot;
      const resize = changes.brief && changes.brief.durationMs !== old.brief.durationMs;
      const nextChoices = changes.choices ?? old.choices;
      let nextShots = old.shots;
      if (changes.choices && digest(changes.choices) !== digest(old.choices)) {
        const previousDraft = createSnapshot(old.brief, project.pilot, old.choices);
        const nextDraft = createSnapshot(old.brief, project.pilot, nextChoices);
        const original = this.db.prepare('SELECT snapshot FROM revisions WHERE project_id=? AND revision=1').get(id)!;
        const firstDraft = snapshotSchema.parse(parse(String(original.snapshot)));
        const draftChanges = new Map<string, Partial<Snapshot['shots'][number]>>();
        for (const [index, draft] of previousDraft.shots.entries()) {
          const originalShot = firstDraft.shots[index];
          if (!originalShot) continue;
          const updated = nextDraft.shots[index];
          const change = Object.fromEntries((['title', 'action', 'location', 'line'] as const)
            .filter((field) => digest([draft[field]]) !== digest([updated[field]]))
            .map((field) => [field, updated[field]]));
          if (Object.keys(change).length) draftChanges.set(originalShot.id, change);
        }
        nextShots = old.shots.map((shot) => {
          const change = draftChanges.get(shot.id);
          if (!change) return shot;
          const line = change.line && shot.line ? { ...change.line, offsetMs: shot.line.offsetMs,
            durationMs: shot.line.durationMs } : change.line ?? shot.line;
          return { ...shot, ...change, line };
        });
      }
      if (resize) {
        const ratio = changes.brief!.durationMs / old.brief.durationMs;
        const scale = (milliseconds: number) => Math.round(milliseconds * ratio / 100) * 100;
        nextShots = nextShots.map((shot) => ({ ...shot, durationMs: Math.max(1000, scale(shot.durationMs)),
          trimInMs: scale(shot.trimInMs), line: shot.line && { ...shot.line,
            offsetMs: scale(shot.line.offsetMs), durationMs: Math.max(500, scale(shot.line.durationMs)) } }));
      }
      const snapshot = snapshotSchema.parse({ ...old, ...changes, shots: changes.shots ?? nextShots });
      if (digest(old) === digest(snapshot)) return this.detail(id);
      const t = now();
      this.db.prepare('UPDATE projects SET revision=?,updated_at=? WHERE id=?').run(revision + 1, t, id);
      this.db.prepare('INSERT INTO revisions VALUES (?,?,?,?)').run(id, revision + 1, JSON.stringify(snapshot), t);
      const updated = scopeHashes(snapshot);
      const before = scopeHashes(old);
      for (const gate of gates.filter((key) => before[key] !== updated[key])) {
        this.db.prepare('UPDATE approvals SET revoked_at=? WHERE project_id=? AND gate=? AND revoked_at IS NULL').run(t, id, gate);
      }
      this.event(id, null, 'project.revised', `Revision ${revision + 1} saved.`);
      return this.detail(id);
    });
  }

  approve(id: string, gate: Gate, checksum: string, revision: number) {
    return this.transaction(() => {
      const project = this.project(id);
      const approvals = this.approvals(id, project.snapshot);
      const position = gates.indexOf(gate);
      const current = approvals[position];
      if (project.revision !== revision || current.checksum !== checksum) throw new Fault(409, 'STALE_APPROVAL', 'The approval target changed. Review the current version.');
      if (gate === 'final') throw new Fault(422, 'DEMO_RELEASE_BLOCKED', 'Final release requires reviewed live media and documented rights.');
      if (gate !== 'cast' && approvals.slice(0, position).some((item) => !item.approval)) {
        throw new Fault(409, 'PREREQUISITE', 'Complete the preceding review gates first.');
      }
      if (gate === 'cast' && !approvals[1].approval) throw new Fault(409, 'PREREQUISITE', 'Approve the script before locking the cast.');
      if ((gate === 'script' || gate === 'board') && review(project.snapshot, project.pilot).issues.length) throw new Fault(422, 'REVIEW_FAILED', 'Resolve the blocking timing issues in Quality Control.');
      if (!current.approval) {
        this.db.prepare('INSERT INTO approvals VALUES (?,?,?,?,?,?,?,NULL)').run(randomUUID(), id, gate, checksum, revision, owner, now());
        this.event(id, null, 'approval.granted', `${gate} approved for revision ${revision}.`);
      }
      return this.detail(id);
    });
  }

  enqueue(id: string, revision: number, assemble?: (snapshot: Snapshot) => AssemblySpec) {
    return this.transaction(() => {
      const { snapshot, pilot, revision: current } = this.project(id);
      if (revision !== current) throw new Fault(409, 'STALE_REVISION', 'Reload the current revision before rendering.');
      const approvals = this.approvals(id, snapshot).slice(0, 4);
      if (approvals.some((item) => !item.approval)) throw new Fault(409, 'APPROVAL_REQUIRED', 'Approve direction, script, cast and storyboard before rendering.');
      const assembly = assemble?.(snapshot);
      const inputHash = assembly ? assemblyHash(snapshot, assembly) : renderHash(snapshot);
      const existing = this.db.prepare('SELECT * FROM jobs WHERE project_id=? AND input_hash=?').get(id, inputHash) as JobRow | undefined;
      if (existing) return jobView(existing);
      const jobId = randomUUID();
      const spec: RenderSpec = { snapshot, pilot, approval: approvals[3].approval!.id, inputHash, ...(assembly ? { assembly } : {}) };
      const t = now();
      this.db.prepare(`INSERT INTO jobs (id,project_id,revision,input_hash,spec,state,created_at,updated_at)
        VALUES (?,?,?,?,?,'queued',?,?)`).run(jobId, id, revision, inputHash, JSON.stringify(spec), t, t);
      this.event(id, jobId, 'render.queued', assembly ? 'Production-media assembly queued.' : 'Local demo render queued. Provider spend ₹0.');
      return jobView(this.job(jobId));
    });
  }

  job(id: string) {
    const job = this.db.prepare('SELECT * FROM jobs WHERE id=?').get(id) as JobRow | undefined;
    if (!job) throw new Fault(404, 'JOB_NOT_FOUND', 'Job unavailable.');
    return job;
  }

  events(project: string | null, job: string | null, after = 0) {
    return this.db.prepare(`SELECT * FROM events WHERE id>? AND (? IS NULL OR project_id=?)
      AND (? IS NULL OR job_id=?) ORDER BY id ASC LIMIT 100`).all(after, project, project, job, job) as Event[];
  }

  claim() {
    return this.transaction(() => {
      const t = now();
      const stale = this.db.prepare(`SELECT * FROM jobs WHERE state IN ('running','cancel_requested') AND lease_until < ?`).all(Date.now()) as JobRow[];
      for (const job of stale) {
        const state = job.state === 'cancel_requested' ? 'cancelled' : job.attempt < 3 ? 'queued' : 'failed';
        this.db.prepare('UPDATE jobs SET state=?,lease=NULL,lease_until=NULL,error=?,progress=0,updated_at=? WHERE id=?')
          .run(state, state === 'failed' ? 'Worker lease expired after three attempts.' : null, t, job.id);
        this.event(job.project_id, job.id, `render.${state}`, 'Recovered an expired worker lease.');
      }
      const job = this.db.prepare("SELECT * FROM jobs WHERE state='queued' ORDER BY created_at LIMIT 1").get() as JobRow | undefined;
      if (!job) return null;
      const lease = randomUUID();
      this.db.prepare(`UPDATE jobs SET state='running',attempt=attempt+1,lease=?,lease_until=?,updated_at=? WHERE id=?`)
        .run(lease, Date.now() + 30000, t, job.id);
      this.event(job.project_id, job.id, 'render.running', `Worker claimed attempt ${job.attempt + 1}.`);
      return this.job(job.id);
    });
  }

  heartbeat(id: string, lease: string, progress: number) {
    return this.db.prepare(`UPDATE jobs SET progress=?, lease_until=?, updated_at=?
      WHERE id=? AND lease=? AND state='running' AND lease_until>=?`).run(progress, Date.now() + 30000, now(), id, lease, Date.now()).changes === 1;
  }

  finish(id: string, lease: string, report: RenderReport | null, error?: string) {
    return this.transaction(() => {
      const job = this.job(id);
      if (job.lease !== lease || !['running', 'cancel_requested'].includes(job.state)) return false;
      const state = job.state === 'cancel_requested' ? 'cancelled' : report ? 'succeeded' : 'failed';
      const success = state === 'succeeded';
      const changed = this.db.prepare(`UPDATE jobs SET state=?,result=?,error=?,progress=?,lease=NULL,lease_until=NULL,updated_at=?
        WHERE id=? AND lease=? AND lease_until>=?`)
        .run(state, success ? JSON.stringify(report) : null, state === 'failed' ? error ?? 'Render failed.' : null,
          success ? 100 : job.progress, now(), id, lease, Date.now());
      if (!changed.changes) return false;
      this.event(job.project_id, id, `render.${state}`, success ? 'FFprobe verified video, audio and English subtitle tracks.' : state === 'cancelled' ? 'Local render cancelled.' : error ?? 'Render failed.');
      return success;
    });
  }

  jobAction(id: string, action: 'cancel' | 'resume') {
    return this.transaction(() => {
      const job = this.job(id);
      let state: JobState;
      if (action === 'cancel' && ['queued', 'running'].includes(job.state)) {
        state = job.state === 'queued' ? 'cancelled' : 'cancel_requested';
      } else if (action === 'resume' && ['failed', 'cancelled'].includes(job.state) && job.attempt < 3) {
        const project = this.project(job.project_id);
        const spec = parse<RenderSpec>(job.spec);
        const expected = spec.assembly ? assemblyHash(project.snapshot, spec.assembly) : renderHash(project.snapshot);
        if (expected !== job.input_hash || this.approvals(project.id, project.snapshot).slice(0, 4).some((item) => !item.approval)) {
          throw new Fault(409, 'STALE_JOB', 'Review and render the current version.');
        }
        state = 'queued';
      } else throw new Fault(409, 'JOB_TRANSITION', 'That action is unavailable for this job.');
      this.db.prepare('UPDATE jobs SET state=?,error=NULL,updated_at=? WHERE id=?').run(state, now(), id);
      this.event(job.project_id, id, `render.${state}`, action === 'resume' ? 'Owner queued a retry.' : 'Owner requested cancellation.');
      return jobView(this.job(id));
    });
  }

  brand() {
    return brandSchema.parse(parse(String(this.db.prepare("SELECT value FROM settings WHERE name='brand'").get()?.value)));
  }

  saveBrand(brand: ReturnType<typeof brandSchema.parse>) {
    for (const id of [brand.logo, brand.banner]) if (id) this.asset(id);
    this.db.prepare("UPDATE settings SET value=? WHERE name='brand'").run(JSON.stringify(brand));
    this.event(null, null, 'brand.saved', 'Owner updated the local brand profile.');
    return this.brand();
  }

  saveAsset(mediaType: string, data: Buffer) {
    const id = randomUUID();
    this.db.prepare('INSERT INTO assets VALUES (?,?,?,?,?)').run(id, mediaType, data, hash(data), now());
    return id;
  }

  asset(id: string) {
    const asset = this.db.prepare('SELECT * FROM assets WHERE id=?').get(id) as { data: Uint8Array; media_type: string; checksum: string } | undefined;
    if (!asset) throw new Fault(404, 'ASSET_NOT_FOUND', 'Asset unavailable.');
    return asset;
  }

  legacy() {
    return this.db.prepare('SELECT * FROM legacy ORDER BY position').all().map((row) => ({ id: String(row.id),
      title: String(row.title), position: Number(row.position), verification: 'PROVISIONAL_SEED' as const,
      ...legacySchema.parse(parse(String(row.record))) }));
  }

  saveLegacy(id: string, entry: ReturnType<typeof legacySchema.parse>) {
    return this.transaction(() => {
      if (entry.videoId && this.legacy().some((row) => row.id !== id && row.videoId === entry.videoId)) {
        throw new Fault(409, 'DUPLICATE_VIDEO', 'This exact video ID is assigned to another worksheet row.');
      }
      const result = this.db.prepare('UPDATE legacy SET record=? WHERE id=?').run(JSON.stringify(entry), id);
      if (!result.changes) throw new Fault(404, 'LEGACY_NOT_FOUND', 'Worksheet row unavailable.');
      this.event(null, null, 'legacy.recorded', 'Owner recorded a local worksheet decision.');
      return this.legacy().find((row) => row.id === id)!;
    });
  }
}
