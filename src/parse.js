// Deterministic text rules. Used to (1) fill gaps the AI left, (2) power the no-AI "mock" mode,
// (3) apply simple EDIT commands without an AI call, and (4) format values for display.

export const REQUIRED = ['price', 'locality', 'areaSqft', 'bhk'];
const LABELS = { price: 'price', locality: 'locality / area name', areaSqft: 'size in sq.ft', bhk: 'number of bedrooms (BHK)' };

export function parsePrice(input) {
  const s = String(input).replace(/,/g, '').toLowerCase();
  const m = s.match(/(\d+(?:\.\d+)?)\s*(crores?|cr|lakhs?|lacs?|lac|l|k|thousand)?\b/);
  if (!m) return null;
  let v = parseFloat(m[1]);
  const u = m[2] || '';
  if (u.startsWith('cr')) v *= 1e7;
  else if (/^(l|lakh|lac)/.test(u)) v *= 1e5;
  else if (u === 'k' || u === 'thousand') v *= 1e3;
  return v > 0 ? Math.round(v) : null;
}

const AMENITIES = [
  [/\bgym\b/i, 'Gym'], [/\blift|elevator/i, 'Lift'], [/swimming|\bpool\b/i, 'Swimming pool'],
  [/24\s*[x/]\s*7\s*security|security/i, '24/7 security'], [/power\s*back\s*-?up|generator/i, 'Power backup'],
  [/club\s*house/i, 'Clubhouse'], [/\bpark\b|garden/i, 'Park / garden'], [/play\s*area|kids/i, 'Kids play area'],
  [/cctv/i, 'CCTV'], [/water\s*supply|borewell|metro\s*water/i, 'Water supply'], [/gated/i, 'Gated community'],
];

const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());

export function parseText(text) {
  const t = String(text || '');
  const out = {};
  let m;
  if ((m = t.match(/(\d+)\s*-?\s*bhk/i))) out.bhk = +m[1];
  if ((m = t.match(/(\d+)\s*(?:bath(?:room)?s?|toilets?|washrooms?)\b/i))) out.bathrooms = +m[1];
  if ((m = t.match(/(\d[\d,]*)\s*(?:sq\.?\s*ft|sqft|sft|square\s*feet|sq\.?\s*feet)/i))) out.areaSqft = +m[1].replace(/,/g, '');
  if (/ground\s*floor/i.test(t)) out.floor = 0;
  else if ((m = t.match(/(\d+)\s*(?:st|nd|rd|th)?\s*floor/i))) out.floor = +m[1];
  if ((m = t.match(/\b(north|south|east|west)(?:[\s-]?(east|west))?[\s-]*facing/i))) out.facing = cap([m[1], m[2]].filter(Boolean).join('-').toLowerCase());
  if (/\b(rent|lease|per\s*month|\/\s*month|monthly)\b/i.test(t)) out.listingType = 'Rent';
  else if (/\b(sale|sell|selling)\b/i.test(t)) out.listingType = 'Sale';
  if (/semi[\s-]?furnished/i.test(t)) out.furnishing = 'Semi-furnished';
  else if (/un[\s-]?furnished/i.test(t)) out.furnishing = 'Unfurnished';
  else if (/fully[\s-]?furnished|\bfurnished/i.test(t)) out.furnishing = 'Furnished';
  if (/no\s+(car\s*)?parking/i.test(t)) out.parking = false;
  else if (/parking/i.test(t)) out.parking = true;
  const am = AMENITIES.filter(([re]) => re.test(t)).map(([, n]) => n);
  if (am.length) out.amenities = am;
  if (/villa/i.test(t)) out.propertyType = 'Villa';
  else if (/\bplot\b|\bland\b/i.test(t)) out.propertyType = 'Plot';
  else if (/independent\s*house|individual\s*house|\bhouse\b/i.test(t)) out.propertyType = 'Independent house';
  else if (/flat|apartment|bhk/i.test(t)) out.propertyType = 'Apartment';

  const priceCtx = t.match(/(?:price|rate|cost|rent|expected|asking|₹|rs\.?|inr)[^\d\n]{0,15}(\d[\d,.]*\s*(?:crores?|cr|lakhs?|lacs?|l|k)?)/i)
    || t.match(/(\d[\d,.]*\s*(?:crores?|cr|lakhs?|lacs?))\b/i);
  if (priceCtx) out.price = parsePrice(priceCtx[1]);

  // Locality: "3BHK flat, Anna Nagar, Chennai" → first comma part without digits/property words.
  const parts = t.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
  const isPlace = (s) => /^[A-Za-z][A-Za-z .'-]{2,40}$/.test(s) && !/\b(bhk|flat|apartment|villa|house|plot|floor|bath|parking|facing|price|sale|rent|gym|lift|security|done|hello|hi|hey|thanks?|thank you|ok|okay|yes|no|please|photos?|details|kitchen|bedroom|living|hall|bathroom|balcony|exterior|dining|room|outside|front|view|furnished|semi|unfurnished|month|sqft|available)\b/i.test(s);
  const inMatch = t.match(/\b(?:in|at|near)\s+([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]+){0,3})\s*(?:,\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?))?/);
  const i = parts.findIndex(isPlace);
  if (inMatch && isPlace(inMatch[1])) {
    out.locality = inMatch[1].replace(/[.'-]+$/, '');
    if (inMatch[2] && isPlace(inMatch[2])) out.city = inMatch[2];
  } else if (i >= 0) {
    out.locality = parts[i];
    if (parts[i + 1] && isPlace(parts[i + 1])) out.city = parts[i + 1];
  }
  return out;
}

export function missingFields(l) {
  return REQUIRED.filter((k) => !(k === 'bhk' && l.propertyType === 'Plot') && (l[k] == null || l[k] === ''));
}
export const labelFor = (k) => LABELS[k] || k;

export function formatPrice(n, listingType) {
  if (!n) return 'Price on request';
  if (listingType === 'Rent') return `₹${Number(n).toLocaleString('en-IN')}/month`;
  const trim = (x) => x.toFixed(2).replace(/\.?0+$/, '');
  if (n >= 1e7) return `₹${trim(n / 1e7)} Cr`;
  if (n >= 1e5) return `₹${trim(n / 1e5)} L`;
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

export function defaultTitle(l) {
  const kind = l.propertyType || 'Home';
  const head = l.bhk && kind !== 'Plot' ? `${l.bhk}BHK ${kind}` : kind;
  return `${head}${l.locality ? ` in ${l.locality}` : ''}`.slice(0, 70);
}

export function defaultDescription(l) {
  const bits = [];
  bits.push(`${l.areaSqft ? `A ${l.areaSqft.toLocaleString('en-IN')} sq.ft` : 'A'}${l.facing ? `, ${l.facing.toLowerCase()}-facing` : ''} ${l.bhk ? `${l.bhk}BHK ` : ''}${(l.propertyType || 'home').toLowerCase()}${l.floor != null ? ` on the ${l.floor === 0 ? 'ground' : ordinal(l.floor)} floor` : ''}${l.locality ? ` in ${l.locality}${l.city ? `, ${l.city}` : ''}` : ''}.`);
  const rooms = [l.bhk && `${numWord(l.bhk)} bedroom${l.bhk > 1 ? 's' : ''}`, l.bathrooms && `${numWord(l.bathrooms)} bathroom${l.bathrooms > 1 ? 's' : ''}`, l.parking && 'dedicated car parking'].filter(Boolean);
  if (rooms.length) bits.push(`${joinList(rooms).replace(/^./, (c) => c.toUpperCase())}.`);
  if (l.amenities?.length) bits.push(`Amenities include ${joinList(l.amenities.map((a) => a.toLowerCase()))}.`);
  return bits.join(' ');
}

export const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
const numWord = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six'][n] || String(n);
const joinList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// Simple EDIT commands that need no AI: "EDIT price 1.15 Cr", "EDIT facing east", "EDIT bhk 3" ...
export function parseEdit(instruction) {
  const s = String(instruction).trim().replace(/^edit\s+/i, '');
  const m = s.match(/^(price|rent|bhk|beds?|bedrooms?|baths?|bathrooms?|area|sqft|size|floor|facing|locality|area name|title|city)\s*[:=]?\s+(.+)$/i);
  if (!m) return null;
  const key = m[1].toLowerCase();
  const val = m[2].trim();
  if (key === 'price' || key === 'rent') { const p = parsePrice(val); return p ? { price: p } : null; }
  if (/^(bhk|beds?|bedrooms?)$/.test(key)) return /^\d+$/.test(val) ? { bhk: +val } : null;
  if (/^(baths?|bathrooms?)$/.test(key)) return /^\d+$/.test(val) ? { bathrooms: +val } : null;
  if (/^(area|sqft|size)$/.test(key)) { const n = +val.replace(/[^\d]/g, ''); return n ? { areaSqft: n } : null; }
  if (key === 'floor') { if (/ground/i.test(val)) return { floor: 0 }; const n = parseInt(val, 10); return Number.isFinite(n) ? { floor: n } : null; }
  if (key === 'facing') return { facing: cap(val.replace(/\s*facing$/i, '').toLowerCase()) };
  if (key === 'locality' || key === 'area name') return { locality: val };
  if (key === 'city') return { city: val };
  if (key === 'title') return { title: val.slice(0, 70) };
  return null;
}
