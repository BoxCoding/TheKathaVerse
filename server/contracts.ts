import { z } from 'zod';

export const uuid = z.uuid();
const wording = (max: number) => z.string().trim().min(1).max(max);

export const briefSchema = z.object({
  title: wording(100),
  premise: wording(2000),
  genre: z.enum(['Sci-fi thriller', 'Mystery', 'Drama', 'Horror', 'Fantasy']),
  format: z.enum(['vertical', 'landscape']),
  durationMs: z.number().int().min(30000).max(600000).multipleOf(1000),
  budgetMinor: z.number().int().min(0).max(100000000),
  language: z.enum(['Hindi / Hinglish', 'English']),
}).strict();
export type Brief = z.infer<typeof briefSchema>;

export const choicesSchema = z.object({
  variant: z.number().int().min(0).max(2),
  hooks: z.tuple([z.number().int().min(0).max(4), z.number().int().min(0).max(4), z.number().int().min(0).max(4)]),
  ending: z.number().int().min(0).max(2),
}).strict();
export type Choices = z.infer<typeof choicesSchema>;
export const defaultChoices: Choices = { variant: 0, hooks: [0, 0, 0], ending: 0 };

export const castSchema = z.object({
  name: wording(60),
  identity: wording(500),
  wardrobe: wording(140),
  voiceDirection: wording(200),
}).strict();

export const shotSchema = z.object({
  id: uuid,
  scene: z.number().int().min(1),
  title: wording(100),
  action: wording(550),
  location: wording(140),
  camera: wording(160),
  lighting: wording(140),
  performance: z.enum(['visible-speaker','off-screen','reaction-shot','no-dialogue']).optional(),
  durationMs: z.number().int().min(1000).max(120000).multipleOf(100),
  trimInMs: z.number().int().min(0).max(120000).multipleOf(100),
  line: z.object({ speaker: wording(50), spoken: wording(160), caption: wording(180),
    offsetMs: z.number().int().min(0).multipleOf(100), durationMs: z.number().int().min(500).multipleOf(100) }).strict().nullable(),
}).strict();
export type Shot = z.infer<typeof shotSchema>;

export const rules = z.object({ dialogueLevel: z.number().int().min(0).max(100), ambienceLevel: z.number().int().min(0).max(100) }).strict();
export const snapshotSchema = z.object({
  brief: briefSchema, choices: choicesSchema, cast: z.array(castSchema).length(2),
  shots: z.array(shotSchema).min(8).max(30), mix: rules,
  metadata: z.object({ title: wording(100), description: wording(4000),
    synthetic: z.boolean().nullable(), madeForKids: z.boolean().nullable(), paidPromotion: z.boolean().nullable().optional() }).strict(),
}).strict();
export type Snapshot = z.infer<typeof snapshotSchema>;

export const gates = ['direction', 'script', 'cast', 'board', 'final'] as const;
export const gateSchema = z.enum(gates);
export type Gate = z.infer<typeof gateSchema>;

export const patchSchema = z.object({
  revision: z.number().int().min(1), brief: briefSchema.optional(), choices: choicesSchema.optional(),
  cast: snapshotSchema.shape.cast.optional(), shots: snapshotSchema.shape.shots.optional(),
  mix: rules.optional(), metadata: snapshotSchema.shape.metadata.optional(),
}).strict().refine(({ revision: _, ...change }) => Object.keys(change).length > 0, 'Supply a change');

export const researchSchema = z.object({
  title: wording(140), url: z.url({ protocol: /^https?$/ }), evidence: wording(1200),
  observedAt: z.iso.date(),
}).strict();
export const legacySchema = z.object({
  status: z.enum(['REVIEW_REQUIRED', 'OWNER_CONFIRMED', 'MANUAL_ACTION_COMPLETE']),
  action: z.enum(['UNKNOWN', 'RIGHTS_REVIEW', 'PRIVATE', 'UNLISTED', 'RETAIN', 'DELETE_CANDIDATE']),
  evidence: z.string().trim().max(1000), videoId: z.string().regex(/^[\w-]{11}$/).or(z.literal('')),
}).strict().superRefine((entry, ctx) => {
  if (entry.status !== 'REVIEW_REQUIRED' && (!entry.videoId || !entry.evidence)) {
    ctx.addIssue({ code: 'custom', message: 'Enter the exact video ID and owner evidence before confirming.' });
  }
});
export const brandSchema = z.object({
  name: wording(100), handle: z.string().regex(/^@[A-Za-z0-9_.-]{3,30}$/),
  description: wording(5000), logo: uuid.nullable(), banner: uuid.nullable(),
}).strict();
