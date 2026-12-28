import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { z } from 'zod';
import { now } from './store.ts';

const digest = z.string().regex(/^[0-9a-f]{64}$/);
const manifestSchema = z.object({ schemaVersion: z.literal(1), backedUpAt: z.iso.datetime(), files: z.array(z.object({
  path: z.string().regex(/^(studio\.sqlite|production-assets\/[a-f0-9-]{36}|media\/[a-f0-9-]{36}\/\d+\/[a-z0-9.-]+)$/),
  checksum: digest, bytes: z.number().int().nonnegative(),
})) }).strict();
type Manifest = z.infer<typeof manifestSchema>;

async function checksum(path: string) {
  const hasher = createHash('sha256');
  for await (const chunk of createReadStream(path)) hasher.update(chunk);
  return hasher.digest('hex');
}

export async function backupStudio(source: string, destination: string) {
  const dest = resolve(destination);
  if (dest === resolve(source) || await stat(dest).then(() => true).catch(() => false)) throw new Error('Choose a new backup directory.');
  const staging = join(dirname(dest), '.backup-' + randomUUID());
  await mkdir(staging, { mode: 0o700 });
  const files: Manifest['files'] = [];
  try {
    const original = new DatabaseSync(join(source, 'studio.sqlite'), { readOnly: true });
    try { await backup(original, join(staging, 'studio.sqlite')); }
    finally { original.close(); }
    const snapshot = new DatabaseSync(join(staging, 'studio.sqlite'));
    const assets: { path: string; checksum: string; bytes: number }[] = [];
    try {
      for (const row of snapshot.prepare('SELECT id, checksum, size FROM production_assets').all()) {
        assets.push({ path: 'production-assets/' + z.uuid().parse(row.id), checksum: digest.parse(row.checksum), bytes: Number(row.size) });
      }
      for (const row of snapshot.prepare("SELECT id,attempt,result FROM jobs WHERE state='succeeded'").all()) {
        const id = z.uuid().parse(row.id);
        const records = JSON.parse(String(row.result)).items as Record<string, { checksum: string; bytes: number }>;
        for (const [name, info] of Object.entries(records)) {
          if (basename(name) !== name || !/^[a-z0-9.-]+$/.test(name) || name === '..' || name === '.') throw new Error('Invalid recorded artifact name.');
          assets.push({ path: `media/${id}/${Number(row.attempt)}/${name}`, checksum: digest.parse(info.checksum), bytes: info.bytes });
        }
      }
      snapshot.exec(`BEGIN IMMEDIATE;
        DELETE FROM sessions;
        DELETE FROM oauth_states;
        DELETE FROM youtube_connections;
        UPDATE publishing_jobs SET state='reconcile',session_box=NULL,result=NULL,error='Restored backup. Verify prior actions in YouTube Studio.' WHERE state IN ('queued','running','uploading');
        UPDATE provider_jobs SET state='reconcile',error='Restored backup. Reconcile provider and billing status before new generation.' WHERE state IN ('queued','dispatching','polling','polling_busy');
        COMMIT;
        PRAGMA journal_mode=DELETE;`);
      if (snapshot.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Backup SQLite integrity check failed.');
    } finally { snapshot.close(); }
    const dbPath = join(staging,'studio.sqlite');
    files.push({ path:'studio.sqlite', bytes:(await stat(dbPath)).size, checksum:await checksum(dbPath) });
    for (const asset of assets) {
      const target = join(staging,asset.path);
      await mkdir(dirname(target),{ recursive:true, mode:0o700 });
      await copyFile(join(source,asset.path),target);
      if ((await stat(target)).size !== asset.bytes || await checksum(target) !== asset.checksum) throw new Error('A recorded media file changed during backup.');
      files.push(asset);
    }
    const output = manifestSchema.parse({ schemaVersion:1,backedUpAt:now(),files });
    await writeFile(join(staging,'manifest.json'),JSON.stringify(output,null,2)+'\n',{ mode:0o600 });
    await rename(staging,dest);
    return output;
  } catch (error) { await rm(staging,{ recursive:true, force:true }); throw error; }
}

export async function verifyBackup(directory: string) {
  const manifest = manifestSchema.parse(JSON.parse(await readFile(join(directory,'manifest.json'),'utf8')));
  if (!manifest.files.some((entry) => entry.path === 'studio.sqlite')) throw new Error('The manifest does not contain a database.');
  for (const entry of manifest.files) {
    const path = join(directory,entry.path);
    if ((await stat(path)).size !== entry.bytes || await checksum(path) !== entry.checksum) throw new Error('Backup checksum verification failed.');
  }
  const db = new DatabaseSync(join(directory,'studio.sqlite'),{ readOnly:true });
  try {
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new Error('Backup SQLite integrity check failed.');
    return { files:manifest.files.length, projects:Number(db.prepare('SELECT count(*) total FROM projects').get()?.total), backedUpAt:manifest.backedUpAt };
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [action, directory] = process.argv.slice(2);
  if (!directory || !['create','verify'].includes(action)) {
    console.error('Use backup create <new-directory> or backup verify <directory>.');
    process.exitCode = 2;
  } else if (action === 'create') console.log(JSON.stringify(await backupStudio(process.env.KV_DATA_DIR ?? '.kathaverse',directory)));
  else console.log(JSON.stringify(await verifyBackup(directory)));
}
