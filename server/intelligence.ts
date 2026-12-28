import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { Fault, now } from './store.ts';
import type { Store } from './store.ts';

const text = (limit: number) => z.string().trim().min(1).max(limit);
export const intelligenceKind = z.enum(['research', 'canon', 'experiment', 'launch', 'localization', 'benchmark']);
export type IntelligenceKind = z.infer<typeof intelligenceKind>;
export const intelligenceInput = z.object({
  kind: intelligenceKind, title: text(125), evidence: text(2400),
  state: z.enum(['draft','approved','observed','archived']), date: z.iso.date(),
  relatedId: z.uuid().nullable().default(null), sourceUrl: z.url({ protocol: /^https?$/ }).nullable().default(null),
}).strict().superRefine((entry, check) => {
  if (entry.kind === 'research' && !entry.sourceUrl) check.addIssue({ code: 'custom', message: 'Research records require a permitted source link.' });
  if (entry.kind === 'benchmark' && !entry.relatedId) check.addIssue({ code: 'custom', message: 'Benchmarks require a completed provider job ID.' });
});
type RecordInput = z.infer<typeof intelligenceInput>;
export type RecordView = RecordInput & { id: string; version: number; updatedAt: string };

export function intelligence(store: Store, project: string, kind?: IntelligenceKind) {
  store.project(project);
  return store.db.prepare(`SELECT * FROM intelligence_records WHERE project_id=? AND (? IS NULL OR kind=?)
    ORDER BY rowid DESC LIMIT 200`).all(project, kind ?? null, kind ?? null).map((row): RecordView => ({
    ...JSON.parse(String(row.payload)) as RecordInput, id: String(row.id), version: Number(row.version), updatedAt: String(row.updated_at),
  }));
}
export function saveIntelligence(store: Store, project: string, input: RecordInput) {
  return store.transaction(() => {
    store.project(project);
    let version = 1;
    if (input.kind === 'benchmark') {
      const result = store.db.prepare("SELECT id FROM provider_jobs WHERE id=? AND project_id=? AND state='succeeded'").get(input.relatedId, project);
      if (!result) throw new Fault(422, 'BENCHMARK_RUN', 'Link a completed provider run from the current project.');
    } else if (input.relatedId) {
      const parent = store.db.prepare('SELECT version FROM intelligence_records WHERE id=? AND project_id=? AND kind=?').get(input.relatedId, project, input.kind);
      if (!parent) throw new Fault(422, 'INTELLIGENCE_PARENT', 'Select an earlier version from the same project.');
      version = Number(parent.version) + 1;
    }
    const id = randomUUID();
    const updatedAt = now();
    store.db.prepare('INSERT INTO intelligence_records VALUES (?,?,?,?,?,?)')
      .run(id, project, input.kind, JSON.stringify(input), version, updatedAt);
    store.event(project, null, 'studio.research_recorded', `Owner saved a ${input.kind} record, version ${version}.`);
    return { ...input, id, version, updatedAt };
  });
}
