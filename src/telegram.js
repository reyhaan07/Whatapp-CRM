// Telegram Bot API gateway: free, no business verification, works alongside the WhatsApp gateway.
// Telegram users are identified internally as "tg:<chat id>" so they can never collide with phone numbers;
// whatsapp.js routes every send/download for such IDs here.
import crypto from 'node:crypto';
import { config } from './config.js';

const api = (method) => `https://api.telegram.org/bot${config.telegram.token}/${method}`;
const digits = (s) => String(s || '').replace(/\D/g, '');

export const enabled = () => Boolean(config.telegram.token);
export const isTgId = (id) => String(id || '').startsWith('tg:');
export const isTgFile = (id) => String(id || '').startsWith('tgfile:');

// Telegram sends this value back in the X-Telegram-Bot-Api-Secret-Token header on every update.
// Derived from the bot token so no extra setting is needed.
export const webhookSecret = () => crypto.createHmac('sha256', config.telegram.token).update('listing-bot-webhook').digest('hex');

export function secretMatches(header) {
  if (!enabled()) return false;
  const got = Buffer.from(String(header || ''));
  const want = Buffer.from(webhookSecret());
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

// "fetch failed" hides the real reason (DNS, timeout, refused…) in err.cause; surface it in the logs.
const why = (e) => [e.message, e.cause?.code, e.cause?.message].filter(Boolean).join(' / ');

// Telegram's API servers are far from some hosting regions and connections occasionally time out.
// Retry network-level failures (the request never reached Telegram, so a retry cannot duplicate a message).
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RETRYABLE = ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EAI_AGAIN', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];
async function fetchRetry(url, options, label, tries = 4) {
  for (let i = 1; ; i++) {
    try {
      return await fetch(url, { ...options, signal: AbortSignal.timeout(30000) });
    } catch (e) {
      if (i >= tries || !RETRYABLE.includes(e.cause?.code)) throw new Error(`Telegram ${label}: network error (${why(e)})${i > 1 ? ` after ${i} tries` : ''}`);
      await sleep(1000 * 2 ** (i - 1));
    }
  }
}

async function call(method, body = {}) {
  const res = await fetchRetry(api(method), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  }, method);
  const j = await res.json().catch(() => ({}));
  if (!j.ok) throw new Error(`Telegram ${method} failed (${j.error_code || res.status}): ${j.description || 'no description'}`);
  return j.result;
}

// The bot writes WhatsApp-style *bold* and _italic_; Telegram gets the same look through HTML.
export function toHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/\*([^*\n]+)\*/g, '<b>$1</b>')
    .replace(/(^|[\s(])_([^_\n]+)_(?=[\s).,!?:]|$)/gm, '$1<i>$2</i>');
}

export const shareContactKeyboard = {
  keyboard: [[{ text: '📱 Share my phone number', request_contact: true }]],
  resize_keyboard: true,
  one_time_keyboard: true,
};
export const removeKeyboard = { remove_keyboard: true };

export async function sendText(to, body, replyMarkup) {
  const chat_id = String(to).slice(3);
  const text = String(body).slice(0, 4000);
  const base = { chat_id, ...(replyMarkup ? { reply_markup: replyMarkup } : {}) };
  try {
    return await call('sendMessage', { ...base, text: toHtml(text), parse_mode: 'HTML' });
  } catch (e) {
    if (!/parse entities/i.test(e.message)) {
      console.error(`[telegram] ❌ send failed: ${e.message}`);
      throw e;
    }
    return call('sendMessage', { ...base, text }); // formatting problem: send as plain text instead
  }
}

const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' };

export async function downloadFile(mediaId, fallbackMime = 'image/jpeg') {
  const file = await call('getFile', { file_id: String(mediaId).slice('tgfile:'.length) });
  if (!file.file_path) throw new Error('Telegram getFile returned no file_path (file too large? max 20 MB)');
  const res = await fetchRetry(`https://api.telegram.org/file/bot${config.telegram.token}/${file.file_path}`, {}, 'file download');
  if (!res.ok) throw new Error(`Telegram file download failed (${res.status})`);
  const ext = file.file_path.split('.').pop().toLowerCase();
  return { buffer: Buffer.from(await res.arrayBuffer()), mime: MIME[ext] || fallbackMime };
}

// Turn a Telegram update into the same message shape the WhatsApp webhooks produce.
export function fromTelegram(update) {
  const m = update?.message;
  if (!m?.chat || m.chat.type !== 'private') return [];
  const from = `tg:${m.chat.id}`;
  const id = `tg:${m.chat.id}:${m.message_id}`;
  const name = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(' ');
  const caption = m.caption || '';
  let msg;
  if (m.photo?.length) {
    const biggest = m.photo[m.photo.length - 1];
    msg = { type: 'image', image: { id: `tgfile:${biggest.file_id}`, mime_type: 'image/jpeg', caption } };
  } else if (m.document) {
    msg = /^image\//.test(m.document.mime_type || '')
      ? { type: 'document', document: { id: `tgfile:${m.document.file_id}`, mime_type: m.document.mime_type, caption } }
      : { type: 'unsupported' };
  } else if (m.location) {
    msg = { type: 'location', location: { latitude: m.location.latitude, longitude: m.location.longitude, name: m.venue?.title || '', address: m.venue?.address || '' } };
  } else if (m.contact) {
    msg = { type: 'contact', contact: { phone: digits(m.contact.phone_number), own: m.contact.user_id === m.from?.id } };
  } else if (typeof m.text === 'string') {
    msg = { type: 'text', text: { body: m.text } };
  } else {
    msg = { type: 'unsupported' };
  }
  return [{ from, id, name, ...msg }];
}

// On startup: point Telegram at our webhook and register the command menu.
export async function setupWebhook(attempt = 1) {
  if (!enabled() || config.dryRun) return;
  try {
    const me = await call('getMe');
    await call('setWebhook', { url: `${config.baseUrl}/telegram`, secret_token: webhookSecret(), allowed_updates: ['message'], max_connections: 10 });
    await call('setMyCommands', {
      commands: [
        { command: 'start', description: 'How it works' },
        { command: 'done', description: 'Build my website' },
        { command: 'new', description: 'List a new property' },
        { command: 'list', description: 'My websites' },
        { command: 'leads', description: 'Latest site-visit requests' },
      ],
    });
    console.log(`[telegram] ✅ bot @${me.username} ready → https://t.me/${me.username} (webhook ${config.baseUrl}/telegram)`);
  } catch (e) {
    console.warn(`[telegram] ❌ setup attempt ${attempt} failed: ${e.message}`);
    if (attempt < 6 && !/\(401\)|\(404\)/.test(e.message)) setTimeout(() => setupWebhook(attempt + 1), attempt * 10000);
    else if (/\(401\)|\(404\)/.test(e.message)) console.warn('[telegram] the bot token was rejected: copy it again from @BotFather into TELEGRAM_BOT_TOKEN');
  }
}
