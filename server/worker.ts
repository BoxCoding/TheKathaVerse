import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { writeFile } from 'node:fs/promises';
import { setTimeout as sleep } from 'node:timers/promises';
import { Fault, Store } from './store.ts';
import type { JobRow, RenderSpec } from './store.ts';
import { localRenderer } from './providers.ts';
import { render } from './media.ts';
import { assetPath, verifyAssetBytes } from './production.ts';
import { workPaid } from './live-providers.ts';
import { workPublishing } from './youtube.ts';

export function attemptDir(store: Store, job: JobRow) {
  return join(store.dir, 'media', job.id, String(job.attempt));
}

export async function work(store: Store) {
  const job = store.claim();
  if (!job) return false;
  const lease = job.lease!;
  const controller = new AbortController();
  const dir = attemptDir(store, job);
  let percent = 5;
  const heartbeat = () => {
    if (!store.heartbeat(job.id, lease, percent)) controller.abort();
  };
  const timer = setInterval(heartbeat, 2000);
  try {
    const spec = JSON.parse(job.spec) as RenderSpec;
    const progress = (value: number) => {
      percent = value;
      heartbeat();
      controller.signal.throwIfAborted();
    };
    if (spec.assembly) {
      for (const asset of [...Object.values(spec.assembly.takes), ...Object.values(spec.assembly.dialogue), ...spec.assembly.beds, ...spec.assembly.references]) {
        await verifyAssetBytes(assetPath(store, asset.id), asset.size, asset.checksum);
      }
    }
    const report = spec.assembly ? await render(dir, spec, controller.signal, progress, (id) => assetPath(store, id))
      : await localRenderer.generate({ outputDir: dir, spec, signal: controller.signal, progress });
    await writeFile(join(dir, 'worker-result.json'), JSON.stringify(report));
    store.finish(job.id, lease, report);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    const friendly = error instanceof Fault ? error.message : /^(FFmpeg and FFprobe|Set KV_FONT|The render plan|FFprobe rejected)/.test(message)
      ? message : controller.signal.aborted ? 'Render stopped.' : 'A local media command failed. Check the renderer diagnostic log.';
    if (friendly === 'A local media command failed. Check the renderer diagnostic log.') {
      const engine = error as { stderr?: unknown; code?: unknown };
      await writeFile(join(dir, 'worker-diagnostic.txt'), String(engine.stderr ?? engine.code ?? 'Local media process failed.').slice(0, 4000)).catch(() => {});
    }
    store.finish(job.id, lease, null, friendly);
  } finally {
    clearInterval(timer);
  }
  return true;
}

export async function runWorker(store: Store, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      const local = await work(store);
      const publishing = await workPublishing(store);
      const paid = await workPaid(store);
      if (!local && !publishing && !paid) await sleep(600, undefined, { signal });
    } catch (error) {
      if (signal.aborted) break;
      console.error('Worker loop interrupted:', error instanceof Error ? error.name : 'unknown error');
      await sleep(1000);
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  const store = new Store();
  try { await runWorker(store, controller.signal); } finally { store.db.close(); }
}
