// The conversation: one session per owner phone number.
//
//   idle → collecting (photos / text / location) → DONE → building
//        → awaiting_info (asks until price, area and location are known; loops back to building)
//        → live  (site published at once; any later message edits it, new photos are added)
//   "New property" / NEW starts again from idle.
//   With REQUIRE_APPROVAL=true the bot stops at a preview and publishes on OK.
import crypto from 'node:crypto';
import { config } from './config.js';
import { store } from './store.js';
import * as wa from './whatsapp.js';
import { isTgId, shareContactKeyboard, removeKeyboard } from './telegram.js';
import { savePhoto, loadForAI } from './storage.js';
import { extractListing, applyEdit } from './ai.js';
import { missingFields, labelFor, formatPrice, formatArea, formatLocation } from './parse.js';
import { listingUrl } from './render.js';

const requireApproval = () => process.env.REQUIRE_APPROVAL === 'true';

const HELP = `👋 Hi! I turn your property photos into a website.

1️⃣ Send the *photos* (up to ${config.maxPhotos})
2️⃣ Send the *details*: price, area (sq. ft.), location, BHK/type, amenities, contact
   _Optional: design wishes, e.g. "dark blue theme"_
3️⃣ Type *DONE*

*LIST* your sites · *LEADS* enquiries · *New property* start another`;

const newSession = (phone, prev = {}) => ({
  phone, status: 'idle', photos: [], texts: [], location: null, slug: null, lastSlug: prev.lastSlug || prev.slug || null,
  sharedPhone: prev.sharedPhone || '',
});

// WhatsApp users are their phone number; Telegram users ("tg:<chat id>") have none unless they share it.
const ownerNumber = (s) => s.sharedPhone || (isTgId(s.phone) ? '' : s.phone);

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

  const blocked = isTgId(from)
    ? config.telegram.allowedIds.length && !config.telegram.allowedIds.includes(from.slice(3))
    : config.allowedNumbers.length && !config.allowedNumbers.includes(from);
  if (blocked) {
    if (isTgId(from)) console.warn(`[telegram] blocked chat ${from.slice(3)} (not in TELEGRAM_ALLOWED_IDS)`);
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
  if (msg.type === 'contact') return onContact(s, msg.contact);
  if (msg.type === 'interactive' || msg.type === 'button') {
    const t = msg.interactive?.button_reply?.title || msg.button?.text || '';
    return onText(s, t);
  }
  await wa.sendText(from, 'I can read *photos*, *text* and *location pins*. Please send those 🙂');
}

async function onContact(s, c) {
  if (!c.own || !c.phone) return wa.sendText(s.phone, 'Please tap *📱 Share my phone number* to share your own number.');
  s.sharedPhone = c.phone;
  await store.saveSession(s);
  const l = s.slug && (await store.getListing(s.slug));
  if (l && l.ownerPhone === s.phone && !l.contactPhone) await store.updateListing(l.slug, { contactPhone: c.phone });
  return wa.sendText(s.phone, `✅ Saved +${c.phone}. Buyers can call or WhatsApp you from your website.`, removeKeyboard);
}

const startCollecting = (s) => Object.assign(s, newSession(s.phone, s), { ownerName: s.ownerName, status: 'collecting' });

async function onPhoto(s, media) {
  const to = s.phone;
  if (s.status === 'building') return wa.sendText(to, '⏳ Still building your website — one moment.');
  if (s.status === 'live' || s.status === 'preview') return addPhotoToSite(s, media);
  if (s.status !== 'collecting' && s.status !== 'awaiting_info') startCollecting(s);
  if (s.photos.length >= config.maxPhotos) {
    if (!s.limitWarned) { s.limitWarned = true; await store.saveSession(s); await wa.sendText(to, `That's the maximum of ${config.maxPhotos} photos — extra ones are skipped.`); }
    return;
  }
  const { buffer, mime } = await wa.downloadMedia(media.id);
  const saved = await savePhoto(buffer, mime, to.slice(-4));
  s.photos.push({ ...saved, caption: media.caption || '' });
  if (media.caption) s.texts.push(media.caption);
  await store.saveSession(s);
  if (s.photos.length === 1 && s.status === 'collecting') {
    await wa.sendText(to, '📸 Got it! Keep sending photos, then the details (price, area, location…), then type *DONE*.');
  }
}

async function addPhotoToSite(s, media) {
  const l = await store.getListing(s.slug);
  if (!l) return;
  const { buffer, mime } = await wa.downloadMedia(media.id);
  const saved = await savePhoto(buffer, mime, s.phone.slice(-4));
  const room = roomFromText(media.caption) || 'Other';
  const updated = await store.updateListing(l.slug, { photos: [...l.photos, { ...saved, room, caption: media.caption || '' }] });
  await wa.sendText(s.phone, `📸 Photo added (${updated.photos.length} total)\n🔗 ${listingUrl(l.slug)}`);
}

const roomFromText = (c = '') => (/exterior|outside|front|building|elevation/i.test(c) ? 'Exterior' : /living|hall|lounge/i.test(c) ? 'Living room'
  : /bed/i.test(c) ? 'Bedroom' : /kitchen/i.test(c) ? 'Kitchen' : /bath|toilet|wash/i.test(c) ? 'Bathroom' : /dining/i.test(c) ? 'Dining'
    : /balcony/i.test(c) ? 'Balcony' : /pool|gym|club|park|garden|amenit/i.test(c) ? 'Amenities' : null);

async function onLocation(s, loc) {
  s.location = { lat: loc.latitude, lng: loc.longitude, name: loc.name || '', address: loc.address || '' };
  if (s.status === 'idle') s.status = 'collecting';
  await store.saveSession(s);
  if (s.slug && (s.status === 'live' || s.status === 'preview')) {
    await store.updateListing(s.slug, { location: s.location });
    return wa.sendText(s.phone, `📍 Map location updated\n🔗 ${listingUrl(s.slug)}`);
  }
  await wa.sendText(s.phone, '📍 Location saved — it will show on the map.');
}

async function onText(s, body) {
  const to = s.phone;
  const t = body.trim();
  const cmd = t.toUpperCase().replace(/[^A-Z ]/g, ' ').replace(/\s+/g, ' ').trim();

  if (['HI', 'HELLO', 'HEY', 'HELP', 'START', 'MENU'].includes(cmd)) {
    const progress = s.status === 'collecting' ? `\n\nSo far: ${s.photos.length} photo(s), ${s.texts.length} message(s). Type *DONE* when finished.`
      : s.status === 'live' ? `\n\nYour current site: ${listingUrl(s.slug)} — send any change to update it.` : '';
    const askPhone = isTgId(to) && !s.sharedPhone;
    return wa.sendText(to, HELP + progress + (askPhone ? '\n\n📱 Tap *Share my phone number* below so buyers can call you.' : ''), askPhone ? shareContactKeyboard : undefined);
  }
  if (['NEW', 'NEW PROPERTY', 'NEW LISTING', 'RESET', 'START OVER'].includes(cmd)) {
    await store.saveSession({ ...newSession(to, s), ownerName: s.ownerName });
    return wa.sendText(to, `🆕 New property — send the photos and details, then type *DONE*.`);
  }
  if (cmd === 'LIST') return sendList(s);
  if (cmd === 'LEADS') return sendLeads(s);
  if (s.status === 'building') return wa.sendText(to, '⏳ Still building your website — one moment.');

  if (s.status === 'live') {
    if (cmd === 'DONE') return wa.sendText(to, `✅ Your site is already live:\n🔗 ${listingUrl(s.slug)}\n\nSend any change to update it, or *New property* to list another one.`);
    return edit(s, s.slug, t);
  }
  if (s.status === 'preview') {
    if (['OK', 'PUBLISH', 'YES', 'CONFIRM', 'GO LIVE'].includes(cmd)) return publish(s);
    return edit(s, s.slug, t);
  }
  if (s.status === 'awaiting_info') {
    s.texts.push(t);
    await store.saveSession(s);
    return build(s);
  }

  // idle or collecting
  if (cmd === 'DONE') {
    if (!s.photos.length) return wa.sendText(to, 'Please send at least *one photo* of the property first 📸');
    return build(s);
  }
  if (s.status === 'idle') startCollecting(s);
  s.texts.push(t);
  await store.saveSession(s);
  return wa.sendText(to, s.photos.length
    ? '✅ Noted. Send anything else, then type *DONE*.'
    : '✅ Noted. Now send the photos, then type *DONE*.');
}

async function build(s) {
  const to = s.phone;
  const firstTry = s.status !== 'awaiting_info';
  s.status = 'building';
  await store.saveSession(s);
  await wa.sendText(to, firstTry ? `⏳ Got ${s.photos.length} photo(s) and your details — building your website…` : '⏳ Thanks! Building your website…');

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

  // Price, area and location are mandatory: keep asking (one short message) until they arrive.
  const missing = missingFields(data);
  if (missing.length) {
    s.status = 'awaiting_info';
    await store.saveSession(s);
    const list = missing.map((k) => `*${labelFor(k)}*`);
    const joined = list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}` : list[0];
    return wa.sendText(to, `Almost there 🙂 Please send the ${joined} so I can build your site.`);
  }

  const slug = s.slug || makeSlug(data);
  const { photoMeta, heroIndex, ...fields } = data;
  const photos = s.photos.map((p, i) => ({ ...p, ...(photoMeta[i] || { room: 'Other', caption: '' }), hero: i === heroIndex }));
  const now = new Date().toISOString();
  const listing = {
    ...fields, slug, photos, location: s.location,
    contactName: fields.contactName || s.ownerName || '', contactPhone: fields.contactPhone || ownerNumber(s),
    ownerPhone: to, ownerName: s.ownerName,
    status: requireApproval() ? 'draft' : 'published', updatedAt: now,
    ...(requireApproval() ? {} : { publishedAt: now }),
  };
  if (await store.getListing(slug)) await store.updateListing(slug, listing);
  else await store.createListing({ ...listing, createdAt: now });

  s.slug = slug;
  s.lastSlug = slug;
  if (requireApproval()) {
    s.status = 'preview';
    await store.saveSession(s);
    return wa.sendText(to, `👀 *Preview ready*\n🔗 ${listingUrl(slug)}\n\nReply *OK* to publish, or send any change (e.g. "Change price to 85 Lakhs").`);
  }
  s.status = 'live';
  await store.saveSession(s);
  await wa.sendText(to, liveMessage(listing));
  if (!listing.contactPhone) {
    await wa.sendText(to, '📱 Your site has no contact number yet. Send e.g. "Contact Ravi 98400 12345" so buyers can call you.', isTgId(to) ? shareContactKeyboard : undefined);
  }
}

// Exact confirmation format from the product spec.
function liveMessage(l) {
  return `✅ *Your Property Website is Live!*

🏡 *Property:* ${l.title}
📍 *Location:* ${formatLocation(l) || '—'}
💰 *Price:* ${formatPrice(l.price, l.listingType)}
📐 *Area:* ${formatArea(l) || '—'}
📸 *Photos Added:* ${l.photos.length}

🔗 *Live Website Link:* ${listingUrl(l.slug)}

_Reply with any changes (e.g., "Change price to 85 Lakhs" or "Make the theme dark blue") and I will update the site instantly._`;
}

async function publish(s) {
  const l = await store.updateListing(s.slug, { status: 'published', publishedAt: new Date().toISOString() });
  s.status = 'live';
  await store.saveSession(s);
  await wa.sendText(s.phone, liveMessage(l));
}

const FIELD_LABELS = {
  price: 'Price', areaValue: 'Area', bhk: 'BHK', bathrooms: 'Bathrooms', floor: 'Floor', facing: 'Facing', furnishing: 'Furnishing',
  possession: 'Status', locality: 'Location', city: 'City', landmark: 'Landmark', title: 'Title', description: 'Description',
  amenities: 'Amenities', rera: 'RERA', contactName: 'Contact name', contactPhone: 'Contact number', propertyType: 'Type',
  listingType: 'Listing', parking: 'Parking', design: 'Theme',
};

async function edit(s, slug, instruction) {
  const l = await store.getListing(slug);
  if (!l || l.ownerPhone !== s.phone) return wa.sendText(s.phone, 'I could not find that listing. Send *LIST* to see yours.');
  let patch;
  try { patch = await applyEdit(l, instruction); } catch (e) { console.error('[edit]', e); }
  if (!patch) {
    return wa.sendText(s.phone, `🤔 I couldn't apply that change. Try:\n• Change price to 85 Lakhs\n• Make the theme dark blue\n• Change area to 2400 sq ft\n• Contact Ravi 98400 12345\n\nOr send *New property* to list another one.`);
  }
  if (patch.design) patch.design = { ...(l.design || {}), ...patch.design };
  const updated = await store.updateListing(slug, patch);
  const shown = Object.keys(patch).filter((k) => FIELD_LABELS[k] && !['description', 'areaUnit', 'areaSqft'].includes(k)).map((k) => {
    const v = k === 'price' ? formatPrice(updated.price, updated.listingType) : k === 'areaValue' ? formatArea(updated)
      : k === 'design' ? 'updated' : k === 'contactPhone' ? `+${patch[k]}` : Array.isArray(patch[k]) ? patch[k].join(', ') : patch[k];
    return `${FIELD_LABELS[k]}: ${v}`;
  });
  await wa.sendText(s.phone, `✅ *Updated!*${shown.length ? `\n${shown.join('\n')}` : ''}\n🔗 ${listingUrl(slug)}${updated.status === 'draft' ? '\n\nReply *OK* to publish.' : ''}`);
}

async function sendList(s) {
  const mine = await store.listListings({ ownerPhone: s.phone });
  if (!mine.length) return wa.sendText(s.phone, 'You have no listings yet. Send photos to create one 📸');
  const leads = await store.listLeads({ slug: mine.map((l) => l.slug) });
  const lines = mine.slice(0, 10).map((l, i) => {
    const n = leads.filter((d) => d.slug === l.slug).length;
    return `${i + 1}. ${l.title} — ${formatPrice(l.price, l.listingType)} (${l.status === 'published' ? 'live' : 'draft'}, ${n} lead${n === 1 ? '' : 's'})\n${listingUrl(l.slug)}`;
  });
  return wa.sendText(s.phone, `🏠 *Your listings*\n\n${lines.join('\n\n')}`);
}

async function sendLeads(s) {
  const mine = await store.listListings({ ownerPhone: s.phone });
  const leads = mine.length ? await store.listLeads({ slug: mine.map((l) => l.slug) }) : [];
  if (!leads.length) return wa.sendText(s.phone, 'No enquiries yet. Share your listing link to get some!');
  const title = Object.fromEntries(mine.map((l) => [l.slug, l.title]));
  return wa.sendText(s.phone, `📬 *Latest enquiries*\n\n${leads.slice(0, 5).map((d) => `• ${d.name} · +${d.phone}${d.visitDate ? ` · visit ${d.visitDate}` : ''}\n  ${title[d.slug] || d.slug}\n  "${d.message}"`).join('\n\n')}`);
}

function makeSlug(l) {
  const base = [l.bhk && !/plot/i.test(l.propertyType || '') && `${l.bhk}bhk`, l.propertyType && l.propertyType !== 'Apartment' ? l.propertyType : '', l.locality || l.city]
    .filter(Boolean).join('-').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 50) || 'property';
  return `${base}-${crypto.randomBytes(3).toString('hex')}`;
}

// ---- Leads (called from the website's "Book a Site Visit" form) ----
const DAY = 24 * 3600 * 1000;
export async function notifyOwner(listing, lead) {
  const owner = listing.ownerPhone;
  const contact = await store.getContact(owner);
  const inWindow = contact && Date.now() - contact.lastInboundAt < DAY - 10 * 60 * 1000;
  try {
    if (inWindow || isTgId(owner)) {
      await wa.sendText(owner, `🔔 *New site-visit request* · ${listing.title}\n👤 ${lead.name} · +${lead.phone}${lead.visitDate ? `\n📅 ${lead.visitDate}` : ''}\n💬 "${lead.message}"\n\nTap to chat: https://wa.me/${lead.phone}`);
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
