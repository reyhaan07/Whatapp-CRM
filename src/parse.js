// Deterministic text rules. Used to (1) fill gaps the AI left, (2) power the no-AI "mock" mode,
// (3) apply common edits ("Change price to 85 Lakhs", "Make the theme dark blue") without an AI call,
// and (4) format values for display.

// Mandatory before a site is generated (photos are checked separately: at least 1).
export const REQUIRED = ['price', 'area', 'location'];
const LABELS = { price: 'price', area: 'area (sq. ft. / sq. yards)', location: 'location (locality, city or landmark)' };

const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const num = (s) => Number(String(s).replace(/,/g, ''));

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

// Area in the unit the owner used. sq.ft is the default unit for display and the specs bar.
const AREA_UNITS = [
  [/sq\.?\s*(?:ft|feet)|sqft|sft|square\s*f(?:ee|oo)t/i, 'sq.ft'],
  [/sq\.?\s*(?:yards?|yds?)|square\s*yards?|gaj/i, 'sq. yards'],
  [/sq\.?\s*m(?:eters?|tr?s?)?\b|square\s*met(?:er|re)s?/i, 'sq.m'],
  [/acres?/i, 'acres'], [/cents?/i, 'cents'], [/grounds?/i, 'grounds'],
];
export function parseArea(text) {
  for (const [re, unit] of AREA_UNITS) {
    const m = String(text).match(new RegExp(`(\\d[\\d,]*(?:\\.\\d+)?)\\s*(?:${re.source})`, 'i'));
    if (m) return { areaValue: num(m[1]), areaUnit: unit };
  }
  return null;
}

const AMENITIES = [
  [/\bgym\b/i, 'Gym'], [/\blift|elevator/i, 'Lift'], [/swimming|\bpool\b/i, 'Swimming pool'],
  [/24\s*[x/]\s*7\s*security|security/i, '24/7 security'], [/power\s*back\s*-?up|generator/i, 'Power backup'],
  [/club\s*house/i, 'Clubhouse'], [/\bpark\b|garden/i, 'Park / garden'], [/play\s*area|kids/i, 'Kids play area'],
  [/cctv/i, 'CCTV'], [/water\s*supply|borewell|metro\s*water/i, 'Water supply'], [/gated/i, 'Gated community'],
  [/covered\s*parking/i, 'Covered parking'], [/modular\s*kitchen/i, 'Modular kitchen'],
];

// Theme colours owners can ask for ("Make the theme dark blue").
const COLORS = {
  'dark blue': '#1e3a8a', navy: '#1e3a8a', 'navy blue': '#1e3a8a', 'royal blue': '#1d4ed8', 'sky blue': '#0284c7', blue: '#1d4ed8',
  'dark green': '#14532d', 'emerald': '#047857', green: '#15803d', teal: '#0f766e', 'sea green': '#0f766e',
  maroon: '#7f1d1d', 'dark red': '#7f1d1d', red: '#b91c1c', orange: '#c2410c', gold: '#a16207', golden: '#a16207', yellow: '#a16207',
  purple: '#6d28d9', violet: '#6d28d9', pink: '#be185d', brown: '#7c2d12', black: '#111827', grey: '#4b5563', gray: '#4b5563',
};
// Design instructions only count when the owner is clearly talking about the look of the site.
const DESIGN_CONTEXT = /\b(theme|colou?r|style|design|look|dark\s*mode|light\s*mode|minimal(?:ist)?|luxury|premium|modern|classic|elegant)\b/i;

export function parseDesign(text) {
  const t = String(text || '');
  if (!DESIGN_CONTEXT.test(t)) return null;
  const d = {};
  const name = Object.keys(COLORS).sort((a, b) => b.length - a.length).find((c) => new RegExp(`\\b${c}\\b`, 'i').test(t));
  if (name) d.accent = COLORS[name];
  const hex = t.match(/#([0-9a-f]{6})\b/i);
  if (hex) d.accent = `#${hex[1].toLowerCase()}`;
  if (/\bdark\s*(mode|theme|background)\b|\bblack\s*(theme|background)\b/i.test(t)) d.dark = true;
  if (/\blight\s*(mode|theme|background)\b|\bwhite\s*(theme|background)\b/i.test(t)) d.dark = false;
  if (/\bminimal(ist)?\b|\bclean\b|\bsimple\b/i.test(t)) d.style = 'minimal';
  else if (/\bluxury|premium|elegant|classic\b/i.test(t)) d.style = 'luxury';
  else if (/\bmodern\b/i.test(t)) d.style = 'modern';
  return Object.keys(d).length ? d : null;
}

export function parseText(text) {
  const t = String(text || '');
  const out = {};
  let m;
  if ((m = t.match(/(\d+)\s*-?\s*bhk/i))) out.bhk = +m[1];
  if ((m = t.match(/(\d+)\s*(?:bath(?:room)?s?|toilets?|washrooms?)\b/i))) out.bathrooms = +m[1];
  const area = parseArea(t);
  if (area) Object.assign(out, area);
  if (/ground\s*floor/i.test(t)) out.floor = 0;
  else if ((m = t.match(/(\d+)\s*(?:st|nd|rd|th)?\s*floor/i))) out.floor = +m[1];
  if ((m = t.match(/\b(north|south|east|west)(?:[\s-]?(east|west))?[\s-]*facing/i))) out.facing = cap([m[1], m[2]].filter(Boolean).join('-').toLowerCase());
  if (/\b(rent|lease|per\s*month|\/\s*month|monthly)\b/i.test(t)) out.listingType = 'Rent';
  else if (/\b(sale|sell|selling|resale)\b/i.test(t)) out.listingType = 'Sale';
  if (/ready\s*to\s*move|ready\s*possession/i.test(t)) out.possession = 'Ready to move';
  else if (/under\s*construction/i.test(t)) out.possession = 'Under construction';
  else if (/new\s*launch|pre[\s-]?launch/i.test(t)) out.possession = 'New launch';
  if (/semi[\s-]?furnished/i.test(t)) out.furnishing = 'Semi-furnished';
  else if (/un[\s-]?furnished/i.test(t)) out.furnishing = 'Unfurnished';
  else if (/fully[\s-]?furnished|\bfurnished/i.test(t)) out.furnishing = 'Furnished';
  if (/no\s+(car\s*)?parking/i.test(t)) out.parking = false;
  else if (/parking/i.test(t)) out.parking = true;
  const am = AMENITIES.filter(([re]) => re.test(t)).map(([, n]) => n);
  if (am.length) out.amenities = [...new Set(am)];
  if ((m = t.match(/\bRERA\s*(?:reg(?:istration)?\.?\s*)?(?:no\.?|number|id)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{5,})/i))) out.rera = m[1].toUpperCase();

  if (/\bcommercial|office\s*space|\bshop\b|showroom|warehouse/i.test(t)) out.propertyType = /plot|land/i.test(t) ? 'Commercial plot' : 'Commercial';
  else if (/villa/i.test(t)) out.propertyType = 'Villa';
  else if (/\bplot\b|\bland\b/i.test(t)) out.propertyType = 'Plot';
  else if (/independent\s*house|individual\s*house|\bhouse\b/i.test(t)) out.propertyType = 'Independent house';
  else if (/flat|apartment|bhk/i.test(t)) out.propertyType = 'Apartment';

  const priceCtx = t.match(/(?:price|rate|cost|rent|expected|asking|₹|rs\.?|inr)[^\d\n]{0,15}(\d[\d,.]*\s*(?:crores?|cr|lakhs?|lacs?|l|k)?)/i)
    || t.match(/(\d[\d,.]*\s*(?:crores?|cr|lakhs?|lacs?))\b/i);
  if (priceCtx) out.price = parsePrice(priceCtx[1]);

  // Contact person/number if the owner gave one ("Contact: Ravi 98400 12345").
  if ((m = t.match(/(?:\+?91[\s-]?)?\b([6-9]\d{4}[\s-]?\d{5})\b/))) out.contactPhone = `91${m[1].replace(/\D/g, '')}`;
  if ((m = t.match(/\b(?:[Cc]ontact|[Cc]all|[Aa]gent|[Oo]wner|[Aa]sk for)\s*(?:person)?\s*[:\-–]?\s*(?:mr\.?|ms\.?|mrs\.?)?\s*([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)/))) out.contactName = m[1];

  // Location: "in Anna Nagar, Chennai" or the first comma part that looks like a place name.
  const STOP = /\b(bhk|flat|apartment|villa|house|plot|floor|bath|parking|facing|price|sale|rent|gym|lift|security|done|hello|hi|hey|thanks?|thank you|ok|okay|yes|no|please|photos?|details|kitchen|bedroom|living|hall|bathroom|balcony|exterior|dining|room|outside|front|view|furnished|semi|unfurnished|month|sqft|available|ready|move|construction|commercial|contact|call|theme|colou?r|rera|gated|community|amenities|new|property|lakhs?|crores?)\b/i;
  const isPlace = (s) => /^[A-Za-z][A-Za-z .'-]{2,40}$/.test(s) && !STOP.test(s);
  const parts = t.split(/[\n,·|]/).map((s) => s.trim()).filter(Boolean);
  const inMatch = t.match(/\b(?:in|at|near)\s+([A-Z][A-Za-z.'-]*(?:\s+[A-Z][A-Za-z.'-]+){0,3})\s*(?:,\s*([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+)?))?/);
  const i = parts.findIndex(isPlace);
  if (inMatch && isPlace(inMatch[1])) {
    out.locality = inMatch[1].replace(/[.'-]+$/, '');
    if (inMatch[2] && isPlace(inMatch[2])) out.city = inMatch[2];
  } else if (i >= 0) {
    out.locality = parts[i];
    if (parts[i + 1] && isPlace(parts[i + 1])) out.city = parts[i + 1];
  }
  const design = parseDesign(t);
  if (design) out.design = design;
  return out;
}

const hasArea = (l) => Boolean(l.areaValue || l.areaSqft);
export function missingFields(l) {
  return REQUIRED.filter((k) => (k === 'area' ? !hasArea(l) : k === 'location' ? !(l.locality || l.city || l.landmark) : l[k] == null || l[k] === ''));
}
export const labelFor = (k) => LABELS[k] || k;

const trim2 = (x) => x.toFixed(2).replace(/\.?0+$/, '');
export function formatPrice(n, listingType) {
  if (!n) return 'Price on request';
  if (listingType === 'Rent') return `₹${Number(n).toLocaleString('en-IN')}/month`;
  if (n >= 1e7) { const v = trim2(n / 1e7); return `₹${v} ${v === '1' ? 'Crore' : 'Crores'}`; }
  if (n >= 1e5) { const v = trim2(n / 1e5); return `₹${v} ${v === '1' ? 'Lakh' : 'Lakhs'}`; }
  return `₹${Number(n).toLocaleString('en-IN')}`;
}

export function formatArea(l) {
  const value = l.areaValue ?? l.areaSqft;
  if (!value) return '';
  return `${Number(value).toLocaleString('en-IN')} ${l.areaUnit || 'sq.ft'}`;
}

export const formatLocation = (l) => [l.landmark && `Near ${l.landmark}`, l.locality, l.city].filter(Boolean).join(', ');

export function defaultTitle(l) {
  const kind = l.propertyType || 'Home';
  const head = l.bhk && !/plot|commercial/i.test(kind) ? `${l.bhk}BHK ${kind}` : kind;
  return `${head}${l.locality ? ` in ${l.locality}` : l.city ? ` in ${l.city}` : ''}`.slice(0, 70);
}

export function defaultDescription(l) {
  const bits = [];
  const area = formatArea(l);
  bits.push(`${area ? `A ${area}` : 'A'}${l.facing ? `, ${l.facing.toLowerCase()}-facing` : ''} ${l.bhk && !/plot/i.test(l.propertyType || '') ? `${l.bhk}BHK ` : ''}${(l.propertyType || 'home').toLowerCase()}${l.floor != null ? ` on the ${l.floor === 0 ? 'ground' : ordinal(l.floor)} floor` : ''}${formatLocation(l) ? ` in ${formatLocation(l)}` : ''}.`);
  const rooms = [l.bhk && `${numWord(l.bhk)} bedroom${l.bhk > 1 ? 's' : ''}`, l.bathrooms && `${numWord(l.bathrooms)} bathroom${l.bathrooms > 1 ? 's' : ''}`, l.parking && 'dedicated car parking'].filter(Boolean);
  if (rooms.length) bits.push(`${joinList(rooms).replace(/^./, (c) => c.toUpperCase())}.`);
  if (l.amenities?.length) bits.push(`Amenities include ${joinList(l.amenities.map((a) => a.toLowerCase()))}.`);
  if (l.possession) bits.push(`${l.possession}.`);
  return bits.join(' ');
}

export const ordinal = (n) => `${n}${['th', 'st', 'nd', 'rd'][(n % 100 - 20) % 10] || ['th', 'st', 'nd', 'rd'][n % 100] || 'th'}`;
const numWord = (n) => ['zero', 'one', 'two', 'three', 'four', 'five', 'six'][n] || String(n);
const joinList = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

// Edits without AI. Accepts "EDIT price 1.15 Cr", "Change price to 85 Lakhs", "Update facing to east",
// "Set floor 3", "Make the theme dark blue", "Dark mode", "Contact 98400 12345" ...
export function parseEdit(instruction) {
  const raw = String(instruction).trim();
  const design = parseDesign(raw);
  if (design && /\b(theme|colou?r|style|design|look|mode)\b/i.test(raw)) return { design };
  const s = raw.replace(/^(?:please\s+)?(?:edit|change|update|set|make|correct|modify)\s+/i, '').replace(/^(?:the|my)\s+/i, '');
  const m = s.match(/^(price|rent|bhk|beds?|bedrooms?|baths?|bathrooms?|area|sqft|size|floor|facing|locality|location|area name|title|city|status|possession|rera(?: number| no\.?)?|contact(?: number| phone)?|phone|landmark)\s*(?:to|as|is|=|:|-)?\s+(.+?)\.?$/i);
  if (!m) return null;
  const key = m[1].toLowerCase();
  const val = m[2].trim();
  if (key === 'price' || key === 'rent') { const p = parsePrice(val); return p ? { price: p } : null; }
  if (/^(bhk|beds?|bedrooms?)$/.test(key)) return /^\d+/.test(val) ? { bhk: parseInt(val, 10) } : null;
  if (/^(baths?|bathrooms?)$/.test(key)) return /^\d+/.test(val) ? { bathrooms: parseInt(val, 10) } : null;
  if (/^(area|sqft|size)$/.test(key)) {
    const a = parseArea(val) || (/\d/.test(val) ? { areaValue: num(val.match(/[\d,.]+/)[0]), areaUnit: 'sq.ft' } : null);
    return a ? { ...a, areaSqft: a.areaUnit === 'sq.ft' ? a.areaValue : null } : null;
  }
  if (key === 'floor') { if (/ground/i.test(val)) return { floor: 0 }; const n = parseInt(val, 10); return Number.isFinite(n) ? { floor: n } : null; }
  if (key === 'facing') return { facing: cap(val.replace(/\s*facing$/i, '').toLowerCase().trim().replace(/\s+/g, '-')) };
  if (key === 'locality' || key === 'location' || key === 'area name') return { locality: val };
  if (key === 'city') return { city: val };
  if (key === 'landmark') return { landmark: val };
  if (key === 'title') return { title: val.slice(0, 70) };
  if (key === 'status' || key === 'possession') {
    const v = val.toLowerCase();
    return { possession: /ready/.test(v) ? 'Ready to move' : /under/.test(v) ? 'Under construction' : /launch/.test(v) ? 'New launch' : /sold/.test(v) ? 'Sold' : val.replace(/^./, (c) => c.toUpperCase()) };
  }
  if (key.startsWith('rera')) return { rera: val.toUpperCase() };
  if (key.startsWith('contact') || key === 'phone') {
    const p = val.match(/(?:\+?91[\s-]?)?([6-9]\d{4}[\s-]?\d{5})/);
    const name = val.replace(/(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}/, '').replace(/[,:-]/g, ' ').trim();
    const patch = {};
    if (p) patch.contactPhone = `91${p[1].replace(/\D/g, '')}`;
    if (name && /^[A-Za-z .]{2,40}$/.test(name)) patch.contactName = name;
    return Object.keys(patch).length ? patch : null;
  }
  return null;
}
