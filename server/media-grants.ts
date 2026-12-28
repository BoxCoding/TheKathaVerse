import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { Fault } from './store.ts';

const claims = z.object({ project: z.uuid(), asset: z.uuid(), checksum: z.string().regex(/^[0-9a-f]{64}$/), expires: z.number().int() }).strict();
type Target = Omit<z.infer<typeof claims>, 'expires'>;

export function sharingKey(value = process.env.KV_MEDIA_SIGNING_KEY) {
  const key = value ? Buffer.from(value, 'base64') : null;
  return key?.length === 32 ? key : null;
}
const signature = (key: Buffer, payload: string) => createHmac('sha256', key).update('kathaverse:asset-download:v1:').update(payload).digest();

export function mediaGrant(key: Buffer, target: Target, clock = Date.now()) {
  const record = claims.parse({ ...target, expires: clock + 5 * 60000 });
  const encoded = Buffer.from(JSON.stringify(record)).toString('base64url');
  return { token: encoded + '.' + signature(key, encoded).toString('base64url'), expires: new Date(record.expires).toISOString() };
}
export function verifyMediaGrant(key: Buffer | null, token: string, expected: Target, clock = Date.now()) {
  if (!key || token.length > 800) throw new Fault(403, 'MEDIA_GRANT', 'This media link is unavailable or expired.');
  const [encoded, proof, invalid] = token.split('.');
  if (!encoded || !proof || invalid !== undefined || !/^[A-Za-z0-9_-]{43}$/.test(proof)) throw new Fault(403, 'MEDIA_GRANT', 'This media link is unavailable or expired.');
  const supplied = Buffer.from(proof,'base64url');
  const trusted = signature(key, encoded);
  if (trusted.length !== supplied.length || !timingSafeEqual(supplied,trusted)) throw new Fault(403, 'MEDIA_GRANT', 'This media link is unavailable or expired.');
  let grant: z.infer<typeof claims>;
  try { grant = claims.parse(JSON.parse(Buffer.from(encoded,'base64url').toString())); }
  catch { throw new Fault(403, 'MEDIA_GRANT', 'This media link is unavailable or expired.'); }
  if (grant.project !== expected.project || grant.asset !== expected.asset || grant.checksum !== expected.checksum || grant.expires <= clock) {
    throw new Fault(403, 'MEDIA_GRANT', 'This media link is unavailable or expired.');
  }
}
