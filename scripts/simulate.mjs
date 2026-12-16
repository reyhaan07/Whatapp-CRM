// End-to-end test without WhatsApp. Start the server with DRY_RUN=true first:
//   DRY_RUN=true AI_PROVIDER=mock npm start      (in one terminal)
//   npm run simulate                              (in another)
// It sends fake webhook events (photos from ./samples, texts, DONE, OK…) and prints the bot's replies.
const BASE = process.env.SIM_BASE || `http://localhost:${process.env.PORT || 3000}`;
const OWNER = process.env.SIM_FROM || '919999900001';
let seq = 0;

const wrap = (messages) => ({
  object: 'whatsapp_business_account',
  entry: [{ id: 'WABA', changes: [{ field: 'messages', value: {
    messaging_product: 'whatsapp',
    metadata: { display_phone_number: '15550000000', phone_number_id: process.env.WHATSAPP_PHONE_NUMBER_ID || 'SIM' },
    contacts: [{ profile: { name: 'Ravi (simulated)' }, wa_id: OWNER }],
    messages,
  } }] }],
});
const msg = (type, body, id = `wamid.SIM${Date.now()}${seq++}`) => ({ from: OWNER, id, timestamp: `${Math.floor(Date.now() / 1000)}`, type, [type]: body });
// --twilio: post the same messages the way Twilio does (form fields to /twilio) instead of Meta's JSON.
const TWILIO = process.argv.includes('--twilio') || process.env.SIM_CHANNEL === 'twilio';
const toTwilioForm = (m) => {
  const f = { MessageSid: m.id, From: `whatsapp:+${OWNER}`, To: 'whatsapp:+14155238886', ProfileName: 'Ravi (simulated)', NumMedia: '0', Body: '' };
  if (m.type === 'text') f.Body = m.text.body;
  if (m.type === 'image') Object.assign(f, { NumMedia: '1', MediaContentType0: m.image.mime_type, MediaUrl0: `https://api.twilio.com/2010-04-01/Accounts/ACsim/Messages/${m.id}/Media/${m.image.id}`, Body: m.image.caption || '' });
  return new URLSearchParams(f);
};
const send = (...messages) => (TWILIO
  ? Promise.all(messages.map((m) => fetch(`${BASE}/twilio`, { method: 'POST', body: toTwilioForm(m) })))
  : fetch(`${BASE}/webhook`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(wrap(messages)) }));
const outbox = async () => (await fetch(`${BASE}/dev/outbox`)).json();

let seen = 0;
async function replies(label, expect = 1, timeout = 8000) {
  const t0 = Date.now();
  let box = await outbox();
  while (box.filter((m) => m.status !== 'read').length < box.slice(0, seen).filter((m) => m.status !== 'read').length + expect && Date.now() - t0 < timeout) { await new Promise((r) => setTimeout(r, 150)); box = await outbox(); }
  await new Promise((r) => setTimeout(r, 300));
  box = await outbox();
  console.log(`\n━━━ ${label}`);
  for (const m of box.slice(seen).filter((m) => m.status !== 'read')) console.log(m.type === 'text' ? `🤖 → +${m.to}\n${m.text.body}` : `🤖 → +${m.to} [${m.type}] ${JSON.stringify(m.template || m.status || '')}`);
  seen = box.length;
  return box;
}

const health = await fetch(`${BASE}/healthz`).then((r) => r.json()).catch(() => null);
if (!health?.dryRun) { console.error(`Server at ${BASE} is not running with DRY_RUN=true.`); process.exit(1); }
console.log(`Simulating via ${TWILIO ? 'Twilio (/twilio)' : 'Meta (/webhook)'} → server channel: ${health.channel}`);

// 4 photos arrive at the same instant, as they do from a real phone
await Promise.all([
  send(msg('image', { id: 'ext', mime_type: 'image/jpeg', caption: 'Front elevation' })),
  send(msg('image', { id: 'liv', mime_type: 'image/jpeg', caption: 'Living room' })),
  send(msg('image', { id: 'kit', mime_type: 'image/jpeg', caption: 'Kitchen' })),
  send(msg('image', { id: 'bed', mime_type: 'image/jpeg', caption: 'Master bedroom' })),
]);
await replies('Owner sent 4 photos at once (expect ONE reply, not four)', 1);

await send(msg('text', { body: '3BHK flat, Anna Nagar, Chennai\n1450 sq.ft · 2 bath · 2nd floor\nCar parking, ready to move. Contact: Ravi 98400 12345' }));
await replies('Owner sent details (no price on purpose)');

await send(msg('text', { body: 'DONE' }));
await replies('DONE → bot must ask for the missing mandatory field (price)', 2);

await send(msg('text', { body: 'Price 1.2 Cr. East facing. Gym, lift, 24/7 security' }));
const box = await replies('Owner answered → site deployed immediately, exact "Live" message', 2);
const slug = (box.at(-1).text.body.match(/\/p\/([a-z0-9-]+)/) || [])[1];

const priceMsg = msg('text', { body: 'Change price to 85 Lakhs' });
await send(priceMsg);
await replies('Natural-language edit after going live');

await send(msg('text', { body: 'Make the theme dark blue' }));
await replies('Design edit');

await send(msg('image', { id: 'ext', mime_type: 'image/jpeg', caption: 'Swimming pool' }));
await replies('New photo after going live is added to the same site');

await send(priceMsg); // Meta/Twilio re-deliver the same message id
await replies('Duplicate delivery of the same message (expect no reply)', 1, 1500);

const form = new URLSearchParams({ name: 'Priya S', phone: '98765 43212', visitDate: '2026-12-19', message: 'Can I visit on Saturday at 11 AM?' });
const r = await fetch(`${BASE}/p/${slug}/enquire`, { method: 'POST', body: form, redirect: 'manual' });
console.log(`\n━━━ Buyer booked a site visit → HTTP ${r.status} ${r.headers.get('location')}`);
await replies('Lead alert to owner');

await send(msg('text', { body: 'New property' }));
await replies('"New property" starts a fresh listing');

await send(msg('text', { body: 'LIST' }));
await replies('LIST');

console.log(`\n✅ Done. Open ${BASE}/p/${slug} to see the generated website.`);
