// Turns the owner's photos + messages into one structured listing (JSON), and applies free-text edits.
import { config } from './config.js';
import { parseText, parseEdit, defaultTitle, defaultDescription } from './parse.js';

// Gallery order required by the spec: exterior/hero first, then living, bedrooms, kitchen, amenities.
export const ROOMS = ['Exterior', 'Living room', 'Bedroom', 'Kitchen', 'Dining', 'Bathroom', 'Balcony', 'Amenities', 'View', 'Other'];

const SYSTEM = `You turn a property owner's WhatsApp messages and photos into a listing for a real estate website in India.
Return ONLY one JSON object, no markdown, with exactly these keys:
{
 "propertyType": "Apartment" | "Independent house" | "Villa" | "Plot" | "Commercial" | "Commercial plot" | "Other" | null,
 "listingType": "Sale" | "Rent" | null,
 "bhk": number | null, "bathrooms": number | null,
 "areaValue": number | null, "areaUnit": "sq.ft" | "sq. yards" | "sq.m" | "acres" | "cents" | "grounds" | null,
 "floor": number | null (0 = ground), "totalFloors": number | null,
 "facing": string | null (e.g. "East", "North-East"), "furnishing": "Furnished" | "Semi-furnished" | "Unfurnished" | null,
 "possession": "Ready to move" | "Under construction" | "New launch" | null,
 "locality": string | null, "city": string | null, "landmark": string | null,
 "price": number | null (full rupees: "1.2 Cr" = 12000000, "85 Lakhs" = 8500000, "25k" = 25000),
 "parking": boolean | null, "amenities": string[], "rera": string | null,
 "contactName": string | null, "contactPhone": string | null (digits with country code, e.g. "919840012345"),
 "design": {"accent": "#rrggbb" | null, "dark": boolean | null, "style": "modern" | "minimal" | "luxury" | null} | null,
 "title": string (max 60 chars, e.g. "Spacious 3BHK Apartment in Anna Nagar"),
 "description": string (70-120 words, engaging professional real estate copy rewritten from the owner's notes),
 "photos": [{"index": number, "room": ${ROOMS.map((r) => `"${r}"`).join(' | ')}, "caption": string (max 8 words)}],
 "heroIndex": number
}
STRICT RULES:
- Facts (numbers, area, location, amenities, facing, furnishing, possession, parking, RERA, contact) come ONLY from the owner's text. If not stated, use null or [].
- Never invent features: no square footage, RERA numbers, prices, amenities, materials, brands, views, "modular kitchen", "vastu" or nearby places the owner did not write.
- "design" only when the owner asked for a colour, theme, dark/light mode or style; otherwise null.
- Photos may only be used to label rooms, write neutral captions ("Bright living room"), and pick the hero image.
- heroIndex = the most attractive well-lit exterior photo; if there is none, the best interior photo.
- Do not mention the price or phone numbers in the description.
- Include every photo index exactly once in "photos".`;

function userPrompt(texts, n) {
  return `Owner's messages, verbatim:\n"""\n${texts.join('\n---\n') || '(no text sent)'}\n"""\nThere are ${n} photos, indexed 0 to ${n - 1} in the order attached.`;
}

async function callOpenAI(system, text, images) {
  const content = [{ type: 'text', text }, ...images.map((im) => ({
    type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.buffer.toString('base64')}`, detail: 'low' },
  }))];
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.ai.openaiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.ai.openaiModel,
      messages: [{ role: 'system', content: system }, { role: 'user', content }],
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${JSON.stringify(j.error || j)}`);
  return j.choices?.[0]?.message?.content || '';
}

async function callAnthropic(system, text, images) {
  const okType = (m) => (['image/jpeg', 'image/png', 'image/gif', 'image/webp'].includes(m) ? m : 'image/jpeg');
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': config.ai.anthropicKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: config.ai.anthropicModel,
      max_tokens: 2000,
      system,
      messages: [{
        role: 'user',
        content: [
          ...images.map((im) => ({ type: 'image', source: { type: 'base64', media_type: okType(im.mime), data: im.buffer.toString('base64') } })),
          { type: 'text', text },
        ],
      }],
    }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Anthropic ${res.status}: ${JSON.stringify(j.error || j)}`);
  return (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

// Cohere Chat API v2 (vision models such as command-a-vision accept up to 20 images per request).
async function callCohere(system, text, images) {
  const content = [{ type: 'text', text }, ...images.map((im) => ({
    type: 'image_url', image_url: { url: `data:${im.mime};base64,${im.buffer.toString('base64')}`, detail: 'low' },
  }))];
  const res = await fetch('https://api.cohere.com/v2/chat', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.ai.cohereKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: config.ai.cohereModel,
      messages: [{ role: 'system', content: system }, { role: 'user', content: images.length ? content : text }],
      response_format: { type: 'json_object' },
    }),
    signal: AbortSignal.timeout(90000),
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Cohere ${res.status}: ${j.message || JSON.stringify(j)}`);
  return (j.message?.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
}

const callModel = (system, text, images = []) => {
  if (config.ai.provider === 'openai') return callOpenAI(system, text, images);
  if (config.ai.provider === 'cohere') return callCohere(system, text, images);
  return callAnthropic(system, text, images);
};

function parseJson(raw) {
  const s = String(raw);
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error(`AI did not return JSON: ${s.slice(0, 200)}`);
  return JSON.parse(s.slice(a, b + 1));
}

const cleanDesign = (d) => {
  const out = {};
  if (typeof d.accent === 'string' && /^#[0-9a-f]{6}$/i.test(d.accent)) out.accent = d.accent.toLowerCase();
  if (typeof d.dark === 'boolean') out.dark = d.dark;
  if (['modern', 'minimal', 'luxury'].includes(d.style)) out.style = d.style;
  return Object.keys(out).length ? out : null;
};
const num = (v) => (v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
const str = (v) => (typeof v === 'string' && v.trim() ? v.trim() : null);

// Clean whatever the model returned, then fill any gaps from the deterministic text rules.
function normalize(d, photoCount, texts) {
  const rules = parseText(texts.join('\n'));
  const l = {
    propertyType: str(d.propertyType), listingType: str(d.listingType),
    bhk: num(d.bhk), bathrooms: num(d.bathrooms), areaSqft: num(d.areaSqft),
    floor: num(d.floor), totalFloors: num(d.totalFloors),
    facing: str(d.facing), furnishing: str(d.furnishing),
    areaValue: num(d.areaValue), areaUnit: str(d.areaUnit),
    possession: str(d.possession), rera: str(d.rera), landmark: str(d.landmark),
    contactName: str(d.contactName), contactPhone: d.contactPhone ? String(d.contactPhone).replace(/\D/g, '') || null : null,
    design: d.design && typeof d.design === 'object' ? cleanDesign(d.design) : null,
    locality: str(d.locality), city: str(d.city), price: num(d.price),
    parking: typeof d.parking === 'boolean' ? d.parking : null,
    amenities: Array.isArray(d.amenities) ? [...new Set(d.amenities.map(String).map((s) => s.trim()).filter(Boolean))] : [],
    title: str(d.title), description: str(d.description),
  };
  for (const [k, v] of Object.entries(rules)) {
    if (k === 'amenities') { if (!l.amenities.length) l.amenities = v; }
    else if (k === 'design') l.design = { ...v, ...(l.design || {}) };
    else if (l[k] == null) l[k] = v;
  }
  if (l.areaValue && !l.areaUnit) l.areaUnit = 'sq.ft';
  l.areaSqft = l.areaUnit === 'sq.ft' ? l.areaValue : null;
  if (l.contactPhone && l.contactPhone.length === 10) l.contactPhone = `91${l.contactPhone}`;
  const byIndex = new Map((Array.isArray(d.photos) ? d.photos : []).map((p) => [num(p.index), p]));
  l.photoMeta = Array.from({ length: photoCount }, (_, i) => {
    const p = byIndex.get(i) || {};
    return { room: ROOMS.includes(p.room) ? p.room : 'Other', caption: str(p.caption) || '' };
  });
  const h = num(d.heroIndex);
  l.heroIndex = h != null && h >= 0 && h < photoCount ? h : 0;
  if (!l.title) l.title = defaultTitle(l);
  if (!l.description) l.description = defaultDescription(l);
  return l;
}

const roomFromCaption = (c = '') => ROOMS.find((r) => new RegExp(r.split(' ')[0], 'i').test(c)) || (/bed/i.test(c) ? 'Bedroom' : /hall|living/i.test(c) ? 'Living room' : /outside|front|building/i.test(c) ? 'Exterior' : null);

export async function extractListing({ texts, images, captions = [] }) {
  if (config.ai.provider === 'mock') {
    // No AI: rooms come from photo captions if the owner wrote any ("kitchen", "bedroom"...).
    const l = normalize({}, images.length, texts);
    l.photoMeta = l.photoMeta.map((p, i) => ({ room: roomFromCaption(captions[i]) || (i === 0 ? 'Exterior' : 'Other'), caption: captions[i] || '' }));
    return l;
  }
  const raw = await callModel(SYSTEM, userPrompt(texts, images.length), images);
  return normalize(parseJson(raw), images.length, texts);
}

const EDITABLE = ['propertyType', 'listingType', 'bhk', 'bathrooms', 'areaValue', 'areaUnit', 'floor', 'totalFloors', 'facing', 'furnishing', 'possession', 'locality', 'city', 'landmark', 'price', 'parking', 'amenities', 'rera', 'contactName', 'contactPhone', 'design', 'title', 'description'];

const EDIT_SYSTEM = `You update a property listing based on the owner's edit request.
Return ONLY a JSON object containing just the keys that change (same key names and types as the listing).
Look/theme requests go in "design": {"accent": "#rrggbb", "dark": true|false, "style": "modern"|"minimal"|"luxury"}.
If the change affects facts mentioned in "title" or "description", also return the corrected title/description.
Never add facts the owner did not state. If the request is unclear or not an edit, return {}.`;

// Returns a patch object, or null if the request couldn't be understood.
export async function applyEdit(listing, instruction) {
  const simple = parseEdit(instruction);
  if (simple) return simple;
  if (config.ai.provider === 'mock') return null;
  const current = Object.fromEntries(EDITABLE.map((k) => [k, listing[k] ?? null]));
  const raw = await callModel(EDIT_SYSTEM, `Current listing:\n${JSON.stringify(current, null, 1)}\n\nOwner's edit request: "${instruction}"`);
  const patch = parseJson(raw);
  const clean = Object.fromEntries(Object.entries(patch).filter(([k]) => EDITABLE.includes(k)));
  if ('design' in clean) clean.design = cleanDesign(clean.design || {});
  if (clean.design === null) delete clean.design;
  if ('areaValue' in clean) clean.areaSqft = (clean.areaUnit || listing.areaUnit || 'sq.ft') === 'sq.ft' ? clean.areaValue : null;
  return Object.keys(clean).length ? clean : null;
}
