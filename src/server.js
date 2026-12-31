import crypto from 'node:crypto';
import dns from 'node:dns';
import net from 'node:net';
import express from 'express';
import { config, checkConfig } from './config.js';
import { initStore, store } from './store.js';
import { migrateOnce } from './migrate.js';
import * as wa from './whatsapp.js';
import * as tg from './telegram.js';
import { uploadsDir, storageKind, servePhoto } from './storage.js';
import { handleMessage, enqueue, notifyOwner } from './bot.js';
import { listingPage, homePage, adminPage, notFoundPage } from './render.js';

// Some hosts have no outbound IPv6; trying IPv4 first avoids "fetch failed" on APIs that publish both.
dns.setDefaultResultOrder('ipv4first');
// Node's "Happy Eyeballs" gives each address only 250 ms before trying the next; distant APIs (Telegram from
// Singapore) can need longer, which shows up as ETIMEDOUT. Use the IPv4 address with the normal connect timeout.
net.setDefaultAutoSelectFamily(false);

const { errors, warnings } = checkConfig();
warnings.forEach((w) => console.warn(`⚠️  ${w}`));
if (errors.length) {
  errors.forEach((e) => console.error(`❌ ${e}`));
  console.error('Fix the settings in .env (see .env.example) and restart.');
  process.exit(1);
}
// Connect to the database in the background and keep retrying: if it is down (e.g. a paused Supabase project),
// the server stays up and answers 503, so Telegram / Meta / Twilio re-deliver the messages once it is back,
// instead of the process crash-looping and the bot going silent.
const DB_HINTS = {
  '28P01': 'The password in DATABASE_URL does not match the database user password (ALTER ROLE listingbot PASSWORD ...). Re-type both.',
  XX000: 'Supabase could not find this user/project: the user part must be listingbot.<project-ref>.',
  ENOTFOUND: 'Supabase could not find this project. If it is a free project, it may be PAUSED after 7 idle days: restore it in the Supabase dashboard.',
  ETIMEDOUT: 'Could not reach the database host (check the host and port 5432).',
};
let dbReady = false;
let dbAttempt = 0;
async function connectStore() {
  dbAttempt++;
  try {
    await initStore();
    console.log(`✅ Database ready (store: ${store.kind}${store.host ? ` @ ${store.host}` : ''})${dbAttempt > 1 ? ` after ${dbAttempt} attempts` : ''}`);
    if (config.migrateFromUrl && store.pool) {
      try {
        const r = await migrateOnce(store.pool, config.migrateFromUrl);
        console.log(r.skipped ? `[migrate] data was already copied from ${r.from}; nothing to do` : `[migrate] ✅ copied existing data from ${r.from}: ${JSON.stringify(r.copied)}`);
      } catch (e) {
        console.error(`[migrate] ❌ could not copy data from the old database: ${e.message}. The bot runs on the new database; the copy is retried on the next restart.`);
      }
    }
    dbReady = true;
  } catch (e) {
    if (dbAttempt === 1 || dbAttempt % 10 === 0) {
      console.error(`❌ Database connection failed (attempt ${dbAttempt}): ${e.message}`);
      console.error(`   ${DB_HINTS[e.code] || 'Check DATABASE_URL.'} Retrying every 30 s; the bot answers 503 until then.`);
    }
    setTimeout(connectStore, 30000);
  }
}
await connectStore();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  if (dbReady || req.path === '/healthz') return next();
  res.set('Retry-After', '30').status(503).send('Starting up, please retry shortly.');
});

// ---------- WhatsApp webhook ----------
// GET: one-time handshake when you click "Verify and save" in the Meta dashboard.
app.get('/webhook', (req, res) => {
  const ok = req.query['hub.mode'] === 'subscribe' && req.query['hub.verify_token'] === config.wa.verifyToken && config.wa.verifyToken;
  if (ok) return res.status(200).send(req.query['hub.challenge']);
  res.sendStatus(403);
});

// POST: every incoming message. Raw body is needed to check Meta's signature.
// We answer 200 immediately and do the slow work afterwards; Meta retries if we are slow,
// and duplicates are dropped by markProcessed(message.id).
app.post('/webhook', express.raw({ type: '*/*', limit: '3mb' }), (req, res) => {
  if (!wa.verifySignature(req.body, req.get('x-hub-signature-256'))) {
    console.warn(`[webhook] ❌ rejected a Meta delivery: signature ${req.get('x-hub-signature-256') ? 'does not match WHATSAPP_APP_SECRET' : 'header missing'} (check the App secret in Render)`);
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  let payload;
  try { payload = JSON.parse(req.body.toString('utf8')); } catch { return; }
  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      if (config.wa.phoneNumberId && v.metadata?.phone_number_id && v.metadata.phone_number_id !== config.wa.phoneNumberId) continue;
      for (const st of v.statuses || []) if (st.status === 'failed') console.warn('[whatsapp] delivery failed:', JSON.stringify(st.errors || st));
      const name = v.contacts?.[0]?.profile?.name;
      if (v.messages?.length) console.log(`[webhook] ${v.messages.length} message(s) from +${v.messages[0].from} (${v.messages.map((m) => m.type).join(', ')})`);
      for (const msg of v.messages || []) dispatch(msg, name);
    }
  }
});

// Shared by both gateways: drop duplicates, then run each phone's messages strictly in order.
function dispatch(msg, name) {
  (async () => {
    if (!(await store.markProcessed(msg.id))) return;
    await enqueue(msg.from, () => handleMessage(msg, name));
  })().catch((e) => {
    console.error('[webhook] error handling message', msg.id, e);
    wa.sendText(msg.from, '😕 Something went wrong on our side. Please try again in a minute.').catch(() => {});
  });
}

// Twilio webhook (Sandbox or Twilio-registered number). Set this URL in Twilio as "When a message comes in" (POST).
// Twilio signs the exact public URL + form fields, so BASE_URL must match the URL configured in Twilio.
app.post('/twilio', express.urlencoded({ extended: false, limit: '100kb' }), (req, res) => {
  const body = req.body || {};
  if (!config.dryRun && !wa.verifyTwilioSignature(`${config.baseUrl}/twilio`, body, req.get('x-twilio-signature'))) {
    console.warn('[twilio] rejected request with bad/missing signature (check BASE_URL and TWILIO_AUTH_TOKEN)');
    return res.sendStatus(403);
  }
  res.type('text/xml').send('<Response></Response>'); // empty TwiML: we reply asynchronously via the API
  if (config.channel !== 'twilio') return console.warn('[twilio] message received but WHATSAPP_PROVIDER is not twilio; ignored');
  for (const msg of wa.fromTwilio(body)) dispatch(msg, body.ProfileName);
});

// Telegram webhook. Registered automatically at startup (setWebhook) when TELEGRAM_BOT_TOKEN is set;
// Telegram proves each delivery with the secret header we gave it.
app.post('/telegram', express.json({ limit: '1mb' }), (req, res) => {
  if (!tg.enabled()) return res.sendStatus(404);
  if (!config.dryRun && !tg.secretMatches(req.get('x-telegram-bot-api-secret-token'))) {
    console.warn('[telegram] rejected an update with a wrong/missing secret header');
    return res.sendStatus(401);
  }
  res.sendStatus(200);
  const msgs = tg.fromTelegram(req.body);
  if (msgs.length) console.log(`[telegram] message from ${msgs[0].from} (${msgs[0].type})`);
  for (const msg of msgs) dispatch(msg, msg.name);
});

// ---------- Public website ----------
app.use('/uploads', express.static(uploadsDir, { maxAge: '30d', fallthrough: false }));
app.get('/media/:id', (req, res) => servePhoto(req.params.id, res));

app.get('/', async (req, res) => {
  res.send(homePage(await store.listListings({ status: 'published' })));
});

app.get('/p/:slug', async (req, res) => {
  const l = await store.getListing(req.params.slug);
  if (!l) return res.status(404).send(notFoundPage());
  res.send(listingPage(l, { preview: l.status !== 'published', notice: req.query.sent ? 'sent' : req.query.err ? String(req.query.err) : '' }));
});

// Enquiry form → lead saved → owner alerted on WhatsApp.
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  arr.push(now);
  hits.set(ip, arr);
  if (hits.size > 10000) hits.clear();
  return arr.length > 5;
}

app.post('/p/:slug/enquire', express.urlencoded({ extended: false, limit: '10kb' }), async (req, res) => {
  const l = await store.getListing(req.params.slug);
  if (!l) return res.status(404).send(notFoundPage());
  const back = (q) => res.redirect(303, `/p/${encodeURIComponent(l.slug)}?${q}#visit`);
  const { name = '', phone = '', message = '', website = '', visitDate = '' } = req.body || {};
  if (website) return back('sent=1'); // honeypot: bots fill hidden fields
  if (rateLimited(req.ip)) return back('err=limit');
  let digits = String(phone).replace(/\D/g, '');
  if (digits.length === 10) digits = `91${digits}`; // Indian number typed without country code
  const cleanName = String(name).trim().slice(0, 80);
  if (!cleanName || digits.length < 10 || digits.length > 15) return back('err=error');
  const lead = { id: crypto.randomUUID(), slug: l.slug, name: cleanName, phone: digits, message: String(message).trim().slice(0, 500), visitDate: /^\d{4}-\d{2}-\d{2}$/.test(visitDate) ? visitDate : '', createdAt: new Date().toISOString() };
  lead.notified = l.status === 'published' ? await notifyOwner(l, lead) : 'preview (not sent)';
  await store.addLead(lead);
  back('sent=1');
});

// ---------- Admin CRM (password protected) ----------
app.get('/admin', async (req, res) => {
  if (!config.adminPassword) return res.status(404).send('Set ADMIN_PASSWORD to enable the admin dashboard.');
  const [, b64 = ''] = (req.get('authorization') || '').split(' ');
  const pass = Buffer.from(b64, 'base64').toString().split(':').slice(1).join(':');
  const a = Buffer.from(crypto.createHash('sha256').update(pass).digest('hex'));
  const b = Buffer.from(crypto.createHash('sha256').update(config.adminPassword).digest('hex'));
  if (!crypto.timingSafeEqual(a, b)) return res.set('WWW-Authenticate', 'Basic realm="admin"').status(401).send('Login required');
  const [listings, leads] = await Promise.all([store.listListings(), store.listLeads()]);
  res.send(adminPage(listings, leads));
});

// /healthz?db=1 also runs a query: the scheduled keep-alive uses it so a free Supabase project never counts as idle.
app.get('/healthz', async (req, res) => {
  let db = dbReady ? 'ok' : 'connecting';
  if (dbReady && req.query.db) db = await store.ping().then(() => 'ok', (e) => `error: ${e.message}`);
  // Plain /healthz stays 200 while the process is alive (Render's health check); ?db=1 reports the database.
  res.status(req.query.db && db !== 'ok' ? 503 : 200).json({ ok: db === 'ok', db, channel: config.channel, store: store?.kind, photos: storageKind(), ai: config.ai.provider, telegram: tg.enabled(), dryRun: config.dryRun });
});

// ---------- Dev helpers (DRY_RUN only) ----------
if (config.dryRun) {
  app.get('/dev/outbox', (req, res) => res.json(wa.outbox));
}

app.use((err, req, res, next) => {
  console.error('[http]', err);
  res.status(500).send('Something went wrong.');
});

app.listen(config.port, () => {
  wa.ensureMetaWebhookRouting();
  tg.setupWebhook();
  console.log(`✅ ${config.brandName} running on ${config.baseUrl}  (channel: ${config.channel}, store: ${dbReady ? store.kind : 'connecting…'}, photos: ${storageKind()}, AI: ${config.ai.provider}${config.dryRun ? ', DRY_RUN' : ''})`);
  if (tg.enabled()) console.log(`   Telegram webhook URL: ${config.baseUrl}/telegram`);
  console.log(config.channel === 'twilio' ? `   Twilio webhook URL: ${config.baseUrl}/twilio` : `   Webhook URL for Meta: ${config.baseUrl}/webhook`);
});
