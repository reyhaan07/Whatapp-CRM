// The conversation: one session per owner phone number.
// idle → collecting (photos/text) → DONE → building → [awaiting_info] → preview → OK → published (session back to idle)
import crypto from 'node:crypto';
import { config } from './config.js';
import { store } from './store.js';
import * as wa from './whatsapp.js';
import { savePhoto, loadForAI } from './storage.js';
import { extractListing, applyEdit } from './ai.js';
import { missingFields, labelFor, formatPrice, ordinal } from './parse.js';
import { listingUrl } from './render.js';

const HELP = `👋 Hi! I turn your property photos into a website.

1️⃣ Send your *photos* (up to ${config.maxPhotos})
2️⃣ Send the *details*: BHK, size (sq.ft), price, locality, floor, facing, amenities
3️⃣ Type *DONE*

Other commands: *LIST* (your listings) · *LEADS* (latest enquiries) · *NEW* (start over)`;

const newSession = (phone, prev = {}) => ({
  phone, status: 'idle', photos: [], texts: [], location: null, slug: null, askedOnce: false, lastSlug: prev.lastSlug || null,
});

// Per-phone queue: WhatsApp delivers each photo as a separate webhook, often at the same instant.
// Processing one phone's messages strictly in order avoids two handlers overwriting the same session.
const queues = new Map();
export function enqueue(phone, fn) {
  const prev = queues.get(phone) || Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  queues.set(phone, run);
  run.finally(() => { if (queues.get(phone) === run) queues.delete(phone); }).catch(() => {});
  return run;
}

export async function handleMessage(msg, profileName) {
  const from = msg.from;
  await store.touchContact(from, profileName);

  if (config.allowedNumbers.length && !config.allowedNumbers.includes(from)) {
    await wa.sendText(from, 'Sorry, this service is invite-only. Please contact the administrator to get access.');
    return;
  }
  wa.markRead(msg.id);

  const s = (await store.getSession(from)) || newSession(from);
  s.ownerName = profileName || s.ownerName || '';

  const isImageDoc = msg.type === 'document' && /^image\//.test(msg.document?.mime_type || '');
  if (msg.type === 'image' || isImageDoc) return onPhoto(s, msg.type === 'image' ? msg.image : msg.document);
  if (msg.type === 'text') return onText(s, msg.text.body || '');
  if (msg.type === 'location') return onLocation(s, msg.location);
  if (msg.type === 'interactive' || msg.type === 'button') {
    const t = msg.interactive?.button_reply?.title || msg.button?.text || '';
    return onText(s, t);
  }
  await wa.sendText(from, 'I can read *photos*, *text* and *location pins*. Please send those 🙂');
}

async function onPhoto(s, media) {
  const to = s.phone;
  if (s.status === 'building') return wa.sendText(to, '⏳ Still building your website — one moment.');
  if (s.status === 'preview' || s.status === 'awaiting_info') {
    if (s.status === 'preview') return addPhotoToDraft(s, media);
  } else if (s.status !== 'collecting') {
    Object.assign(s, newSession(to, s), { ownerName: s.ownerName, status: 'collecting' });
  }
  if (s.photos.length >= config.maxPhotos) {
    if (!s.limitWarned) { s.limitWarned = true; await store.saveSession(s); await wa.sendText(to, `That's the maximum of ${config.maxPhotos} photos — extra ones are skipped. Send the details, then *DONE*.`); }
    return;
  }
  const { buffer, mime } = await wa.downloadMedia(media.id);
  const saved = await savePhoto(buffer, mime, to.slice(-4));
  s.photos.push({ ...saved, caption: media.caption || '' });
  if (media.caption) s.texts.push(media.caption);
  await store.saveSession(s);
  if (s.photos.length === 1 && s.status === 'collecting') {
    await wa.sendText(to, `📸 Got it! Keep sending photos, then the details (BHK, size, price, locality…), then type *DONE*.`);
  }
}

async function addPhotoToDraft(s, media) {
  const l = await store.getListing(s.slug);
  if (!l) return;
  const { buffer, mime } = await wa.downloadMedia(media.id);
  const saved = await savePhoto(buffer, mime, s.phone.slice(-4));
  await store.updateListing(l.slug, { photos: [...l.photos, { ...saved, room: 'Other', caption: media.caption || '' }] });
  await wa.sendText(s.phone, `➕ Photo added to your preview: ${listingUrl(l.slug)}`);
}

async function onLocation(s, loc) {
  s.location = { lat: loc.latitude, lng: loc.longitude, name: loc.name || '', address: loc.address || '' };
  if (s.status === 'idle') s.status = 'collecting';
  await store.saveSession(s);
  if (s.slug && s.status === 'preview') await store.updateListing(s.slug, { location: s.location });
  await wa.sendText(s.phone, '📍 Location saved — it will show on the map.');
}

async function onText(s, body) {
  const to = s.phone;
  const t = body.trim();
  const cmd = t.toUpperCase().replace(/[^A-Z ]/g, '').trim();

  if (['HI', 'HELLO', 'HEY', 'HELP', 'START', 'MENU'].includes(cmd)) {
    const progress = s.status === 'collecting' ? `\n\nSo far: ${s.photos.length} photo(s), ${s.texts.length} message(s). Type *DONE* when finished.` : '';
    return wa.sendText(to, HELP + progress);
  }
  if (cmd === 'NEW' || cmd === 'RESET') {
    await store.saveSession({ ...newSession(to, s), ownerName: s.ownerName });
    return wa.sendText(to, `🆕 Starting a new listing.\n\n${HELP}`);
  }
  if (cmd === 'LIST') return sendList(s);
  if (cmd === 'LEADS') return sendLeads(s);
  if (s.status === 'building') return wa.sendText(to, '⏳ Still building your website — one moment.');

  if (s.status === 'preview') {
    if (['OK', 'PUBLISH', 'YES', 'CONFIRM'].includes(cmd)) return publish(s);
    if (/^edit\b/i.test(t)) return edit(s, s.slug, t);
    return wa.sendText(to, `Reply *OK* to publish, *EDIT <change>* to change something (e.g. EDIT price 1.15 Cr), or *NEW* to start over.\n\nPreview: ${listingUrl(s.slug)}`);
  }

  if (s.status === 'awaiting_info') {
    s.texts.push(t);
    await store.saveSession(s);
    return build(s);
  }

  // idle or collecting
  if (/^edit\b/i.test(t) && s.status === 'idle' && s.lastSlug) return edit(s, s.lastSlug, t);
  if (cmd === 'DONE') {
    if (!s.photos.length) return wa.sendText(to, 'Please send at least one photo of the property first 📸');
    return build(s);
  }
  if (s.status === 'idle') Object.assign(s, newSession(to, s), { ownerName: s.ownerName, status: 'collecting' });
  s.texts.push(t);
  await store.saveSession(s);
  return wa.sendText(to, s.photos.length
    ? '✅ Noted. Send anything else, then type *DONE*.'
    : '✅ Noted. Now send the photos, then type *DONE*.');
}

async function build(s) {
  const to = s.phone;
  s.status = 'building';
  await store.saveSession(s);
  if (!s.askedOnce) await wa.sendText(to, `⏳ Got ${s.photos.length} photo(s) and your details. Building your website…`);
  else await wa.sendText(to, '⏳ Thanks! Updating your website…');

  let data;
  try {
    const images = await Promise.all(s.photos.slice(0, config.ai.maxImages).map(loadForAI));
    data = await extractListing({ texts: s.texts, images, captions: s.photos.map((p) => p.caption) });
  } catch (err) {
    console.error('[build] failed for', to, err);
    s.status = 'collecting';
    await store.saveSession(s);
    return wa.sendText(to, '😕 Sorry, something went wrong while building. Type *DONE* to try again.');
  }

  const missing = missingFields(data);
  if (missing.length && !s.askedOnce) {
    s.status = 'awaiting_info';
    s.askedOnce = true;
    await store.saveSession(s);
    const optional = [!data.facing && 'facing direction', !data.amenities.length && 'amenities'].filter(Boolean);
    return wa.sendText(to, `Quick question 🙂 Please send: *${missing.map(labelFor).join(', ')}*${optional.length ? `\n(Optional: ${optional.join(', ')})` : ''}`);
  }

  const slug = s.slug || makeSlug(data);
  const { photoMeta, ...fields } = data;
  const photos = s.photos.map((p, i) => ({ ...p, ...(photoMeta[i] || { room: 'Other', caption: '' }) }));
  const now = new Date().toISOString();
  const listing = { ...fields, slug, photos, location: s.location, ownerPhone: to, ownerName: s.ownerName, status: 'draft', updatedAt: now };
  if (await store.getListing(slug)) await store.updateListing(slug, listing);
  else await store.createListing({ ...listing, createdAt: now });

  s.status = 'preview';
  s.slug = slug;
  await store.saveSession(s);
  const still = missingFields(data);
  await wa.sendText(to, `👀 *Preview ready*\n${listingUrl(slug)}\n\n${summary(listing)}${still.length ? `\n\n⚠️ Not found: ${still.map(labelFor).join(', ')} — add with EDIT.` : ''}\n\nReply *OK* to publish, or *EDIT <change>* (e.g. EDIT price 1.15 Cr).`);
}

async function publish(s) {
  const l = await store.updateListing(s.slug, { status: 'published', publishedAt: new Date().toISOString() });
  await store.saveSession({ ...newSession(s.phone, { lastSlug: s.slug }), ownerName: s.ownerName });
  await wa.sendText(s.phone, `🎉 Your listing is live!\n${listingUrl(l.slug)}\n\nShare this link anywhere. Buyer enquiries will come to you here on WhatsApp.\n\n*NEW* = list another property · *EDIT <change>* = update this one · *LEADS* = enquiries`);
}

async function edit(s, slug, instruction) {
  const l = await store.getListing(slug);
  if (!l || l.ownerPhone !== s.phone) return wa.sendText(s.phone, 'I could not find that listing. Send *LIST* to see yours.');
  let patch;
  try { patch = await applyEdit(l, instruction); } catch (e) { console.error('[edit]', e); }
  if (!patch) return wa.sendText(s.phone, "I didn't understand that edit. Examples:\nEDIT price 1.15 Cr\nEDIT facing North-East\nEDIT floor 3\nEDIT title Sunny 3BHK near the park");
  const updated = await store.updateListing(slug, patch);
  const shown = Object.keys(patch).filter((k) => !['description'].includes(k)).map((k) => `${k}: ${k === 'price' ? formatPrice(patch.price, updated.listingType) : Array.isArray(patch[k]) ? patch[k].join(', ') : patch[k]}`);
  await wa.sendText(s.phone, `✅ Updated${shown.length ? ` — ${shown.join(' · ')}` : ''}\n${listingUrl(slug)}${updated.status === 'draft' ? '\n\nReply *OK* to publish.' : ''}`);
}

async function sendList(s) {
  const mine = await store.listListings({ ownerPhone: s.phone });
  if (!mine.length) return wa.sendText(s.phone, 'You have no listings yet. Send photos to create one 📸');
  const leads = await store.listLeads({ slug: mine.map((l) => l.slug) });
  const lines = mine.slice(0, 10).map((l, i) => `${i + 1}. ${l.title} — ${formatPrice(l.price, l.listingType)} (${l.status === 'published' ? 'live' : 'draft'}, ${((n) => `${n} lead${n === 1 ? '' : 's'}`)(leads.filter((d) => d.slug === l.slug).length)})\n${listingUrl(l.slug)}`);
  return wa.sendText(s.phone, `🏠 Your listings:\n\n${lines.join('\n\n')}`);
}

async function sendLeads(s) {
  const mine = await store.listListings({ ownerPhone: s.phone });
  const leads = mine.length ? await store.listLeads({ slug: mine.map((l) => l.slug) }) : [];
  if (!leads.length) return wa.sendText(s.phone, 'No enquiries yet. Share your listing link to get some!');
  const title = Object.fromEntries(mine.map((l) => [l.slug, l.title]));
  return wa.sendText(s.phone, `📬 Latest enquiries:\n\n${leads.slice(0, 5).map((d) => `• ${d.name} · +${d.phone}\n  ${title[d.slug] || d.slug}\n  "${d.message}"`).join('\n\n')}`);
}

function summary(l) {
  return [
    `🏠 ${l.title}`,
    `💰 ${formatPrice(l.price, l.listingType)}`,
    [l.bhk && `${l.bhk} BHK`, l.bathrooms && `${l.bathrooms} bath`, l.areaSqft && `${l.areaSqft} sq.ft`, l.floor != null && `${l.floor === 0 ? 'ground' : ordinal(l.floor)} floor`, l.facing && `${l.facing} facing`].filter(Boolean).join(' · '),
    l.amenities?.length ? `✨ ${l.amenities.join(', ')}` : '',
    `📷 ${l.photos.length} photo(s)`,
  ].filter(Boolean).join('\n');
}

function makeSlug(l) {
  const base = [l.bhk && `${l.bhk}bhk`, l.propertyType && l.propertyType !== 'Apartment' ? l.propertyType : '', l.locality]
    .filter(Boolean).join('-').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'home';
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

// ---- Leads (called from the website's enquiry form) ----
const DAY = 24 * 3600 * 1000;
export async function notifyOwner(listing, lead) {
  const owner = listing.ownerPhone;
  const contact = await store.getContact(owner);
  const inWindow = contact && Date.now() - contact.lastInboundAt < DAY - 10 * 60 * 1000;
  try {
    if (inWindow) {
      await wa.sendText(owner, `🔔 *New enquiry* · ${listing.title}\n${lead.name} · +${lead.phone}\n"${lead.message}"\n\nTap to chat: https://wa.me/${lead.phone}`);
      return 'sent';
    }
    if (wa.templateConfigured()) {
      await wa.sendTemplate(owner, config.wa.leadTemplate, config.wa.leadTemplateLang, [listing.title, lead.name, `+${lead.phone}`, lead.message || '-']);
      return 'sent (template)';
    }
    console.warn(`[lead] owner ${owner} is outside the 24h window and no lead template is configured; lead saved only`);
    return 'saved only (no template)';
  } catch (e) {
    console.error('[lead] notify failed', e.message);
    return 'failed';
  }
}
