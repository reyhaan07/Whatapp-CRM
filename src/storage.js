// Photo storage, in order of preference:
//   1. Cloudinary (optional, if its 3 env vars are set): CDN + on-the-fly resizing.
//   2. The Postgres database (default when DATABASE_URL is set): no extra account needed.
//   3. Local disk (development only: lost on Render restarts).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { v2 as cloudinary } from 'cloudinary';
import { config } from './config.js';
import { store } from './store.js';

export const uploadsDir = path.resolve('data/uploads');
const c = config.cloudinary;
const useCloud = Boolean(c.cloudName && c.apiKey && c.apiSecret);
if (useCloud) cloudinary.config({ cloud_name: c.cloudName, api_key: c.apiKey, api_secret: c.apiSecret, secure: true });

const useDb = () => !useCloud && typeof store?.putPhoto === 'function';
export const storageKind = () => (useCloud ? 'cloudinary' : useDb() ? 'database' : 'local disk');

export async function savePhoto(buffer, mime, folder) {
  if (useCloud) {
    const res = await new Promise((resolve, reject) => {
      const stream = cloudinary.uploader.upload_stream(
        { folder: `listings/${folder}`, resource_type: 'image' },
        (err, result) => (err ? reject(err) : resolve(result))
      );
      stream.end(buffer);
    });
    return { url: res.secure_url, publicId: res.public_id, mime };
  }
  if (useDb()) {
    const id = await store.putPhoto(buffer, mime);
    return { url: `${config.baseUrl}/media/${id}`, photoId: id, mime };
  }
  await fs.mkdir(uploadsDir, { recursive: true });
  const ext = mime.includes('png') ? 'png' : mime.includes('webp') ? 'webp' : 'jpg';
  const file = `${folder}-${crypto.randomUUID().slice(0, 8)}.${ext}`;
  await fs.writeFile(path.join(uploadsDir, file), buffer);
  return { url: `${config.baseUrl}/uploads/${file}`, file, mime };
}

// Resized URL for display. Only Cloudinary resizes on the fly; other backends serve the original.
export function sized(url, width) {
  if (!url || !url.includes('res.cloudinary.com')) return url;
  return url.replace('/upload/', `/upload/w_${width},c_limit,q_auto,f_jpg/`);
}

// Bytes for the AI call.
export async function loadForAI(photo) {
  if (photo.photoId && useDb()) {
    const p = await store.getPhoto(photo.photoId);
    if (p) return { buffer: p.buffer, mime: p.mime };
  }
  if (photo.file) return { buffer: await fs.readFile(path.join(uploadsDir, photo.file)), mime: photo.mime || 'image/jpeg' };
  const res = await fetch(sized(photo.url, 1024), { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`Could not load photo ${photo.url}`);
  return { buffer: Buffer.from(await res.arrayBuffer()), mime: 'image/jpeg' };
}

// GET /media/:id. Photos never change, so browsers and WhatsApp link previews can cache them forever.
export async function servePhoto(id, res) {
  if (!useDb() || !/^[0-9a-f-]{36}$/i.test(id)) return res.sendStatus(404);
  const p = await store.getPhoto(id);
  if (!p) return res.sendStatus(404);
  res.set({ 'Content-Type': p.mime, 'Content-Length': p.buffer.length, 'Cache-Control': 'public, max-age=31536000, immutable' });
  res.end(p.buffer);
}
