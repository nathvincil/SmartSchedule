import { Storage } from '@google-cloud/storage';
import { createHash, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';

// Only the validated promotional video is shared. No bucket ACL, application
// user upload, or account permission is changed. Each object is immutable.
export class FirebaseMediaHost {
  constructor({ bucket, storage = new Storage(), fetchImpl = fetch }) {
    this.bucket = storage.bucket(bucket);
    this.bucketName = bucket;
    this.fetch = fetchImpl;
  }
  async ensure(asset) {
    if (!/^[a-f0-9]{24}$/.test(asset.id)) throw new Error('Invalid marketing asset ID.');
    const bytes = await readFile(asset.file);
    if (!bytes.length || bytes.length > 50 * 1024 * 1024) throw new Error('Marketing video must be between 1 byte and 50 MB.');
    const sha256 = createHash('sha256').update(bytes).digest('hex');
    const name = `marketing/instagram/${asset.id}/${sha256}.mp4`;
    const file = this.bucket.file(name);
    let metadata;
    try { [metadata] = await file.getMetadata(); }
    catch (error) { if (Number(error.code) !== 404) throw new Error('Cannot read marketing media storage. Check Google credentials and bucket access.'); }
    if (!metadata) {
      try {
        await file.save(bytes, {
          resumable: false,
          validation: 'crc32c',
          preconditionOpts: { ifGenerationMatch: 0 },
          metadata: {
            contentType: 'video/mp4',
            cacheControl: 'public, max-age=31536000, immutable',
            metadata: { fastiSha256: sha256, firebaseStorageDownloadTokens: randomUUID() },
          },
        });
      } catch (error) {
        if (Number(error.code) !== 412) throw new Error('Cannot upload marketing media. Check Google credentials and bucket access.');
      }
      try { [metadata] = await file.getMetadata(); }
      catch { throw new Error('Cannot verify uploaded marketing media.'); }
    }
    const token = metadata.metadata?.firebaseStorageDownloadTokens?.split(',')[0];
    if (metadata.metadata?.fastiSha256 !== sha256 || Number(metadata.size) !== bytes.length || !token) throw new Error('Marketing media storage integrity check failed.');
    const url = `https://firebasestorage.googleapis.com/v0/b/${encodeURIComponent(this.bucketName)}/o/${encodeURIComponent(name)}?alt=media&token=${encodeURIComponent(token)}`;
    let response;
    try { response = await this.fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(15000), redirect: 'error' }); }
    catch { throw new Error('Uploaded marketing video is not publicly reachable yet.'); }
    if (!response.ok || Number(response.headers.get('content-length')) !== bytes.length || !response.headers.get('content-type')?.startsWith('video/')) throw new Error('Uploaded marketing video failed public reachability verification.');
    return url;
  }
}
