// Thin client for the WhatsApp Cloud API (Graph API).
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';

const graph = () => `https://graph.facebook.com/${config.wa.graphVersion}`;
const SAMPLES_DIR = path.resolve('samples');

// In DRY_RUN every outgoing call is recorded here instead of being sent.
export const outbox = [];

async function post(pathname, body) {
  if (config.dryRun) {
    outbox.push({ at: new Date().toISOString(), ...body });
    if (body.type === 'text') console.log(`[DRY_RUN] → ${body.to}: ${body.text.body.replace(/\n/g, ' ⏎ ')}`);
    else if (body.type) console.log(`[DRY_RUN] → ${body.to}: <${body.type}> ${JSON.stringify(body.template || '')}`);
    return { dryRun: true };
  }
  const res = await fetch(`${graph()}/${pathname}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.wa.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`WhatsApp API ${res.status}: ${JSON.stringify(json.error || json)}`);
  return json;
}

const messages = () => `${config.wa.phoneNumberId}/messages`;

export function sendText(to, body) {
  return post(messages(), {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'text',
    text: { body: String(body).slice(0, 4096), preview_url: true },
  });
}

// Template messages are the only kind allowed outside the 24-hour customer service window.
export function sendTemplate(to, name, lang, params = []) {
  return post(messages(), {
    messaging_product: 'whatsapp',
    to,
    type: 'template',
    template: {
      name,
      language: { code: lang },
      components: params.length
        ? [{ type: 'body', parameters: params.map((t) => ({ type: 'text', text: String(t).replace(/\s+/g, ' ').slice(0, 900) })) }]
        : [],
    },
  });
}

// Blue ticks for the owner. Failure here never matters.
export function markRead(messageId) {
  return post(messages(), { messaging_product: 'whatsapp', status: 'read', message_id: messageId }).catch(() => {});
}

// Media arrives as an ID. Step 1: ask Graph for a short-lived URL. Step 2: download it with the same token.
export async function downloadMedia(mediaId) {
  if (config.dryRun) {
    const buffer = await fs.readFile(path.join(SAMPLES_DIR, `${mediaId}.jpg`));
    return { buffer, mime: 'image/jpeg' };
  }
  const auth = { Authorization: `Bearer ${config.wa.token}` };
  const metaRes = await fetch(`${graph()}/${mediaId}`, { headers: auth, signal: AbortSignal.timeout(20000) });
  const meta = await metaRes.json().catch(() => ({}));
  if (!metaRes.ok || !meta.url) throw new Error(`Media lookup failed for ${mediaId}: ${JSON.stringify(meta.error || meta)}`);
  const bin = await fetch(meta.url, { headers: auth, signal: AbortSignal.timeout(60000) });
  if (!bin.ok) throw new Error(`Media download failed (${bin.status}) for ${mediaId}`);
  return { buffer: Buffer.from(await bin.arrayBuffer()), mime: (meta.mime_type || 'image/jpeg').split(';')[0] };
}

// Meta signs every webhook body with your App Secret. Reject anything that doesn't match.
export function verifySignature(rawBody, header) {
  if (!config.wa.appSecret) return true;
  if (!header) return false;
  const expected = 'sha256=' + crypto.createHmac('sha256', config.wa.appSecret).update(rawBody).digest('hex');
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
