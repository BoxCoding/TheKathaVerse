import { z } from 'zod';
import { mediaHealth, render } from './media.ts';
import { Fault } from './store.ts';
import type { RenderReport, RenderSpec } from './store.ts';

const requestSchema = z.object({
  mode: z.enum(['demo', 'live']),
  format: z.enum(['vertical', 'landscape']),
  durationMs: z.number().int().min(1000).max(600000),
  referenceImages: z.number().int().min(0),
  realPerformances: z.boolean(),
}).strict();
export type MediaRequest = z.infer<typeof requestSchema>;

type Capability = {
  id: string;
  label: string;
  mode: 'demo' | 'live';
  formats: readonly MediaRequest['format'][];
  maximumDurationMs: number;
  supportsReferences: boolean;
  supportsRealPerformances: boolean;
  rightsScope: string;
  priceCurrency: 'INR';
  priceVerifiedAt: string | null;
  requiresCredentials: boolean;
};

export interface MediaAdapter {
  capability: Capability;
  estimateCost(request: MediaRequest): { currency: 'INR'; amountMinor: number; billable: boolean };
  status(): Promise<{ ready: boolean; ffmpeg: string | null; ffprobe: string | null }>;
  generate(context: { outputDir: string; spec: RenderSpec; signal: AbortSignal; progress: (percent: number) => void }): Promise<RenderReport>;
}

function validateRoute(capability: Capability, candidate: MediaRequest) {
  const request = requestSchema.parse(candidate);
  if (request.mode !== capability.mode || !capability.formats.includes(request.format)
    || request.durationMs > capability.maximumDurationMs || request.referenceImages > 0 && !capability.supportsReferences
    || request.realPerformances && !capability.supportsRealPerformances) {
    throw new Fault(422, 'UNSUPPORTED_MEDIA_ROUTE', 'This renderer cannot fulfill the requested media capabilities.');
  }
  if (capability.requiresCredentials || capability.mode === 'live') {
    throw new Fault(403, 'LIVE_PROVIDER_DISABLED', 'Live rendering requires a separately verified provider and approved spending.');
  }
  return request;
}

export const localRenderer: MediaAdapter = {
  capability: {
    id: 'local-ffmpeg', label: 'Local storyboard renderer', mode: 'demo', formats: ['vertical', 'landscape'],
    maximumDurationMs: 600000, supportsReferences: false, supportsRealPerformances: false,
    rightsScope: 'Original procedural cards and test audio cues', priceCurrency: 'INR',
    priceVerifiedAt: null, requiresCredentials: false,
  },
  estimateCost(request) {
    validateRoute(localRenderer.capability, request);
    return { currency: 'INR', amountMinor: 0, billable: false };
  },
  status: mediaHealth,
  generate({ outputDir, spec, signal, progress }) {
    localRenderer.estimateCost({ mode: 'demo', format: spec.snapshot.brief.format, referenceImages: 0, realPerformances: false,
      durationMs: spec.snapshot.shots.reduce((sum, shot) => sum + shot.durationMs, 0) });
    return render(outputDir, spec, signal, progress);
  },
};
