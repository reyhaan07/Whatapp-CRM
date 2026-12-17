// WhatsApp client with two interchangeable gateways:
//   meta   → WhatsApp Cloud API (Graph API), webhook at /webhook
//   twilio → Twilio's WhatsApp API (incl. the free Sandbox), webhook at /twilio
// The bot only calls sendText / sendTemplate / markRead / downloadMedia and never cares which one is active.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from './config.js';
import * as tg from './telegram.js';

const SAMPLES_DIR = path.resolve('samples');
const isTwilio = () => config.channel === 'twilio';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// In DRY_RUN every outgoing call is recorded here instead of being sent.
export const outbox = [];
function record(entry) {
  outbox.push({ at: new Date().toISOString(), channel: config.channel, ...entry });
  if (entry.type === 'text') console.log(`[DRY_RUN] → ${entry.to}: ${entry.text.body.replace(/\n/g, ' ⏎ ')}`);
  else if (entry.type) console.log(`[DRY_RUN] → ${entry.to}: <${entry.type}> ${JSON.stringify(entry.template || '')}`);
  return { dryRun: true };
}

// ───────────────────────── Meta (Cloud API) ─────────────────────────
const graph = () => `https://graph.facebook.com/${config.wa.graphVersion}`;
const metaMessages = () => `${config.wa.phoneNumberId}/messages`;

async function metaPost(pathname, body) {
  if (config.dryRun) return record(body);
  const res = await fetch(`${graph()}/${pathname}`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.wa.token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`WhatsApp API ${res.status}: ${JSON.stringify(json.error || json)}`);
    console.error(`[whatsapp] ❌ send failed: ${err.message}`);
    throw err;
  }
  return json;
}

// ───────────────────────── Twilio ─────────────────────────
const twilioAuth = () => 'Basic ' + Buffer.from(`${config.twilio.accountSid}:${config.twilio.authToken}`).toString('base64');
// The Sandbox accepts one message every ~3 s; sending faster fails. Own approved senders have no such limit.
const twilioGap = () => (config.dryRun ? 0 : Number(process.env.TWILIO_MIN_GAP_MS) || (config.twilio.from.endsWith('+14155238886') ? 3100 : 0));
let sendChain = Promise.resolve();
let lastSend = 0;

function twilioSend(to, params, recordAs) {
  const run = sendChain.then(async () => {
    const wait = lastSend + twilioGap() - Date.now();
    if (wait > 0) await sleep(wait);
    lastSend = Date.now();
    if (config.dryRun) return record({ to, ...recordAs });
    const body = new URLSearchParams({ From: config.twilio.from, To: `whatsapp:+${to}`, ...params });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${config.twilio.accountSid}/Messages.json`, {
      method: 'POST',
      headers: { Authorization: twilioAuth(), 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(20000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Twilio ${res.status} (code ${json.code}): ${json.message || JSON.stringify(json)}`);
    return json;
  });
  sendChain = run.catch(() => {});
  return run;
}

// Twilio posts form fields; turn them into the same message shape the Meta webhook gives us.
export function fromTwilio(b) {
  const from = String(b.From || '').replace(/\D/g, '');
  const id = b.MessageSid || b.SmsMessageSid || crypto.randomUUID();
  if (!from) return [];
  if (b.Latitude && b.Longitude) {
    return [{ from, id, type: 'location', location: { latitude: Number(b.Latitude), longitude: Number(b.Longitude), name: b.Label || '', address: b.Address || '' } }];
  }
  const out = [];
  const n = Number(b.NumMedia) || 0;
  for (let i = 0; i < n; i++) {
    const mime = String(b[`MediaContentType${i}`] || '');
    const url = b[`MediaUrl${i}`];
    if (!url) continue;
    if (mime.startsWith('image/')) out.push({ from, id: `${id}:${i}`, type: 'image', image: { id: url, mime_type: mime, caption: i === 0 ? b.Body || '' : '' } });
    else out.push({ from, id: `${id}:${i}`, type: 'unsupported' });
  }
  if (!n && (b.Body || b.ButtonText)) out.push({ from, id, type: 'text', text: { body: b.Body || b.ButtonText } });
  return out;
}

// Twilio signs: base64(HMAC-SHA1(authToken, fullUrl + each POST param name+value sorted by name)).
export function verifyTwilioSignature(url, params, header) {
  if (!config.twilio.authToken || !header) return false;
  const data = url + Object.keys(params).sort().map((k) => k + params[k]).join('');
  const expected = crypto.createHmac('sha1', config.twilio.authToken).update(Buffer.from(data, 'utf8')).digest('base64');
  const a = Buffer.from(expected);
  const b = Buffer.from(header);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ───────────────────────── Shared interface ─────────────────────────
export function sendText(to, body, telegramKeyboard) {
  const text = String(body);
  if (tg.isTgId(to)) return config.dryRun ? Promise.resolve(record({ to, type: 'text', text: { body: text }, keyboard: telegramKeyboard })) : tg.sendText(to, text, telegramKeyboard);
  if (isTwilio()) return twilioSend(to, { Body: text.slice(0, 1600) }, { type: 'text', text: { body: text.slice(0, 1600) } });
  return metaPost(metaMessages(), {
    messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text',
    text: { body: text.slice(0, 4096), preview_url: true },
  });
}

// Template messages are the only kind allowed outside the 24-hour customer service window.
// Meta: template name + language. Twilio: an approved Content Template SID (TWILIO_LEAD_CONTENT_SID).
export function sendTemplate(to, name, lang, params = []) {
  const clean = params.map((t) => String(t).replace(/\s+/g, ' ').slice(0, 900));
  if (isTwilio()) {
    if (!config.twilio.leadContentSid) return Promise.reject(new Error('TWILIO_LEAD_CONTENT_SID is not set'));
    const vars = JSON.stringify(Object.fromEntries(clean.map((v, i) => [String(i + 1), v])));
    return twilioSend(to, { ContentSid: config.twilio.leadContentSid, ContentVariables: vars }, { type: 'template', template: { contentSid: config.twilio.leadContentSid, vars } });
  }
  return metaPost(metaMessages(), {
    messaging_product: 'whatsapp', to, type: 'template',
    template: {
      name, language: { code: lang },
      components: clean.length ? [{ type: 'body', parameters: clean.map((text) => ({ type: 'text', text })) }] : [],
    },
  });
}

export const templateConfigured = () => (isTwilio() ? Boolean(config.twilio.leadContentSid) : Boolean(config.wa.leadTemplate));

// Blue ticks for the owner (Meta only; Twilio has no equivalent). Failure here never matters.
export function markRead(messageId) {
  if (isTwilio() || tg.isTgId(messageId)) return Promise.resolve();
  return metaPost(metaMessages(), { messaging_product: 'whatsapp', status: 'read', message_id: messageId }).catch(() => {});
}

// Meta gives a media ID (look up a short-lived URL, then download with the token).
// Twilio gives the media URL directly (download with Basic auth; Twilio redirects to the file).
export async function downloadMedia(mediaId) {
  if (config.dryRun) {
    const name = String(mediaId).replace(/^tgfile:/, '').split('/').pop();
    return { buffer: await fs.readFile(path.join(SAMPLES_DIR, `${name}.jpg`)), mime: 'image/jpeg' };
  }
  if (tg.isTgFile(mediaId)) return tg.downloadFile(mediaId);
  if (isTwilio()) {
    const res = await fetch(mediaId, { headers: { Authorization: twilioAuth() }, redirect: 'follow', signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error(`Twilio media download failed (${res.status})`);
    return { buffer: Buffer.from(await res.arrayBuffer()), mime: (res.headers.get('content-type') || 'image/jpeg').split(';')[0] };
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

// ───────────────────────── Meta webhook routing self-check ─────────────────────────
// Incoming "messages" webhooks go to the app's callback URL unless the WhatsApp Business Account (WABA) or the
// phone number carries an override_callback_uri (e.g. Meta's dashboard test-webhook viewer). On startup we log the
// current routing, then re-subscribe the app to the WABA without parameters (which removes a WABA-level override)
// and clear any phone-number-level override, so messages reach this server.
export async function ensureMetaWebhookRouting() {
  const waba = process.env.WHATSAPP_WABA_ID;
  if (isTwilio() || config.dryRun || !waba) return;
  const auth = { Authorization: `Bearer ${config.wa.token}` };
  const get = async (url) => (await fetch(url, { headers: auth, signal: AbortSignal.timeout(15000) })).json().catch(() => ({}));
  const post = async (url, body) => (await fetch(url, {
    method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000),
  })).json().catch(() => ({}));
  const summarize = (j) => JSON.stringify((j.data || []).map((a) => ({ app: a.whatsapp_business_api_data?.name, override: a.override_callback_uri || null })).concat(j.error ? [{ error: j.error.message }] : []));
  try {
    const subs = `${graph()}/${waba}/subscribed_apps`;
    console.log(`[meta] WABA ${waba} subscriptions before: ${summarize(await get(subs))}`);
    const r = await post(subs);
    console.log(`[meta] re-subscribed app to WABA (clears WABA override): ${JSON.stringify(r.error ? { error: r.error.message } : r)}`);
    console.log(`[meta] WABA subscriptions now: ${summarize(await get(subs))}`);
    const phone = await get(`${graph()}/${config.wa.phoneNumberId}?fields=webhook_configuration,display_phone_number`);
    const phoneOverride = phone.webhook_configuration?.phone_number || phone.webhook_configuration?.override_callback_uri || null;
    console.log(`[meta] phone ${phone.display_phone_number || config.wa.phoneNumberId} webhook_configuration: ${JSON.stringify(phone.webhook_configuration || phone.error?.message || null)}`);
    if (phoneOverride) {
      const c = await post(`${graph()}/${config.wa.phoneNumberId}`, { webhook_configuration: { override_callback_uri: '' } });
      console.log(`[meta] cleared phone-number override: ${JSON.stringify(c.error ? { error: c.error.message } : c)}`);
    }
  } catch (e) {
    console.warn(`[meta] webhook routing check failed: ${e.message}`);
  }
}
