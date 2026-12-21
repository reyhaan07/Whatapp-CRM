
// HTML pages: the public listing page, the home page, and the admin CRM.
import { config } from './config.js';
import { sized } from './storage.js';
import { formatPrice, formatArea, formatLocation, ordinal } from './parse.js';

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const listingUrl = (slug) => `${config.baseUrl}/p/${slug}`;

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:#101828;background:#f6f7f9;line-height:1.5}
a{color:inherit}
.wrap{max-width:1080px;margin:0 auto;padding:0 20px}
`;

function page(title, body, { head = '', css = '' } = {}) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>${head}<style>${BASE_CSS}${css}</style></head><body>${body}</body></html>`;
}

// ───────────────────────── Listing page ─────────────────────────
// Sections (per product spec): Hero (title, location badge, price, CTAs) → Quick specs bar → About →
// Gallery → Amenities → Location & Contact (map, WhatsApp/Call, Book a Site Visit). Mobile-first.

const GALLERY_ORDER = ['Exterior', 'Living room', 'Bedroom', 'Kitchen', 'Dining', 'Bathroom', 'Balcony', 'Amenities', 'View', 'Other'];

const ICON = {
  price: '<path d="M6 4h12M6 9h12M6 4c5 0 7 2 7 5s-2 5-7 5l7 7"/>',
  area: '<rect x="3.5" y="3.5" width="17" height="17" rx="2"/><path d="M3.5 9.5h17M9.5 3.5v17"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="M15.5 8.5l-2 5-5 2 2-5z"/>',
  bath: '<path d="M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z"/><path d="M6 12V6a2 2 0 0 1 4 0"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  sofa: '<path d="M4 11V8a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v3"/><path d="M3 11h18v6H3z"/><path d="M5 17v2M19 17v2"/>',
  car: '<path d="M5 16V11l2-5h10l2 5v5"/><path d="M3 16h18v3H3z"/><circle cx="7.5" cy="13" r="1"/><circle cx="16.5" cy="13" r="1"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l2.5 2.5L16 9.5"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  pin: '<path d="M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"/>',
  chat: '<path d="M4 20l1.5-4A8 8 0 1 1 9 19.5z"/>',
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="2"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
};

const icon = (name, size = 22) => `<svg class="ic" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON[name]}</svg>`;

function themeVars(design) {
  design = design || {};
  const accent = /^#[0-9a-f]{6}$/i.test(design.accent || '') ? design.accent : '#0f766e';
  const dark = design.dark === true;
  const v = dark
    ? { bg: '#0b1220', card: '#111b30', text: '#e8edf7', muted: '#97a6c2', line: '#22304f', soft: '#16233f' }
    : { bg: '#f6f7f9', card: '#ffffff', text: '#101828', muted: '#5b6b85', line: '#e4e7ec', soft: '#f1f5f9' };
  const heading = design.style === 'luxury' ? 'Georgia,"Times New Roman",serif' : 'inherit';
  const radius = design.style === 'minimal' ? '6px' : '16px';
  const shadow = design.style === 'minimal' ? 'none' : dark ? '0 10px 30px rgba(0,0,0,.35)' : '0 10px 30px rgba(16,24,40,.08)';
  return `:root{--accent:${accent};--bg:${v.bg};--card:${v.card};--text:${v.text};--muted:${v.muted};--line:${v.line};--soft:${v.soft};--heading:${heading};--r:${radius};--shadow:${shadow}}`;
}

const LISTING_CSS = `
body{background:var(--bg);color:var(--text)}
h1,h2,h3{font-family:var(--heading)}
.ic{flex:none}
.draft{background:#fef3c7;color:#92400e;text-align:center;padding:10px;font-weight:600;font-size:15px}
.nav{background:var(--card);border-bottom:1px solid var(--line)}
.nav .wrap{display:flex;justify-content:space-between;align-items:center;gap:12px;height:60px;font-weight:700}
.nav a{font-size:14px;font-weight:600;color:var(--accent);text-decoration:none}
.hero{position:relative;min-height:min(72vh,620px);display:flex;align-items:flex-end;background:#334 center/cover no-repeat}
.hero:after{content:"";position:absolute;inset:0;background:linear-gradient(to top,rgba(5,10,22,.88),rgba(5,10,22,.15) 65%)}
.hero .wrap{position:relative;z-index:1;width:100%;padding-bottom:84px;color:#fff}
.badges{display:flex;flex-wrap:wrap;gap:8px}
.badge{display:inline-flex;align-items:center;gap:6px;font-size:13px;font-weight:700;letter-spacing:.03em;padding:6px 11px;border-radius:999px;background:rgba(255,255,255,.16);backdrop-filter:blur(6px);border:1px solid rgba(255,255,255,.28)}
.badge.solid{background:var(--accent);border-color:transparent}
.hero h1{font-size:clamp(30px,6vw,56px);line-height:1.08;margin-top:14px;letter-spacing:-.01em;max-width:820px}
.hero .price{display:inline-block;margin-top:12px;font-size:clamp(24px,4.5vw,36px);font-weight:800;background:#fff;color:#101828;padding:6px 16px;border-radius:12px}
.ctas{display:flex;flex-wrap:wrap;gap:12px;margin-top:22px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;font:inherit;font-size:17px;font-weight:800;padding:14px 22px;border-radius:12px;border:0;cursor:pointer;text-decoration:none}
.btn.primary{background:var(--accent);color:#fff}
.btn.wa{background:#1fa855;color:#fff}
.btn.ghost{background:transparent;color:var(--text);border:1.5px solid var(--line)}
.specs{position:relative;z-index:2;margin-top:-56px;background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);display:grid;grid-template-columns:repeat(4,1fr)}
.spec{display:flex;gap:12px;align-items:center;padding:18px 20px;border-right:1px solid var(--line)}
.spec:last-child{border-right:0}
.spec .ic{color:var(--accent);background:var(--soft);padding:9px;width:42px;height:42px;border-radius:12px}
.spec small{display:block;font-size:12px;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;font-weight:700}
.spec b{font-size:19px}
@media(max-width:760px){.specs{grid-template-columns:1fr 1fr}.spec:nth-child(2){border-right:0}.spec:nth-child(-n+2){border-bottom:1px solid var(--line)}}
.facts{display:flex;flex-wrap:wrap;gap:10px;margin-top:18px}
.fact{display:inline-flex;align-items:center;gap:7px;font-size:15px;font-weight:600;background:var(--card);border:1px solid var(--line);padding:8px 13px;border-radius:999px}
.fact .ic{color:var(--accent)}
section{margin-top:44px}
h2{font-size:26px;margin-bottom:14px}
.about{font-size:18px;line-height:1.7;color:var(--muted);max-width:820px}
.gal{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px}
.gal figure{position:relative;border-radius:var(--r);overflow:hidden;background:var(--soft);aspect-ratio:4/3}
.gal figure.big{grid-column:span 2;grid-row:span 2}
@media(max-width:560px){.gal figure.big{grid-column:auto;grid-row:auto}}
.gal img{width:100%;height:100%;object-fit:cover;display:block;transition:transform .3s}
.gal a:hover img{transform:scale(1.03)}
.gal figcaption{position:absolute;left:10px;bottom:10px;right:10px;background:rgba(255,255,255,.94);color:#101828;font-size:13px;font-weight:700;padding:5px 9px;border-radius:8px;width:fit-content}
.amen{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:12px}
.amen div{display:flex;align-items:center;gap:10px;background:var(--card);border:1px solid var(--line);border-radius:var(--r);padding:16px;font-weight:600}
.amen .ic{color:var(--accent)}
.lc{display:grid;grid-template-columns:1.2fr 1fr;gap:22px}
@media(max-width:860px){.lc{grid-template-columns:1fr}}
.card{background:var(--card);border:1px solid var(--line);border-radius:var(--r);box-shadow:var(--shadow);padding:22px}
.map{width:100%;height:300px;border:0;border-radius:calc(var(--r) - 4px);background:var(--soft);display:block}
.loc{display:flex;gap:8px;align-items:center;margin-top:12px;font-weight:600}
.loc .ic{color:var(--accent)}
.who{display:flex;align-items:center;gap:12px;margin-bottom:16px}
.avatar{width:48px;height:48px;border-radius:50%;background:var(--accent);color:#fff;font-weight:800;font-size:20px;display:flex;align-items:center;justify-content:center}
.who small{display:block;color:var(--muted);font-size:13px}
.row{display:flex;flex-wrap:wrap;gap:10px}
.row .btn{flex:1;min-width:140px}
form label{display:block;font-size:14px;font-weight:600;margin:12px 0 6px}
form input,form textarea{width:100%;font:inherit;font-size:16px;padding:12px 14px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--text)}
.ok{background:#dcfce7;color:#14532d;border-radius:10px;padding:14px;font-weight:600;margin-bottom:8px}
.err{background:#fee2e2;color:#7f1d1d;border-radius:10px;padding:14px;font-weight:600;margin-bottom:8px}
.hp{position:absolute;left:-9999px}
footer{margin:48px 0 120px;color:var(--muted);font-size:14px;text-align:center}
.sticky{position:fixed;left:0;right:0;bottom:0;background:var(--card);border-top:1px solid var(--line);z-index:5}
.sticky .wrap{display:flex;justify-content:space-between;align-items:center;gap:10px;height:76px}
.sticky .p{font-size:22px;font-weight:800}.sticky small{display:block;font-size:12px;color:var(--muted);font-weight:600}
.sticky .row{flex:0 0 auto;flex-wrap:nowrap}.sticky .btn{min-width:0;padding:12px 16px;font-size:15px}
@media(max-width:480px){.sticky .btn span{display:none}}
`;

function orderPhotos(photos) {
  const rank = (p) => (p.hero ? -1 : GALLERY_ORDER.indexOf(p.room) === -1 ? 99 : GALLERY_ORDER.indexOf(p.room));
  return photos.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p);
}

export function listingPage(l, { preview = false, notice = '' } = {}) {
  const photos = orderPhotos((l.photos || []).map((p, i) => ({ ...p, hero: p.hero ?? i === l.heroIndex })));
  const hero = photos[0];
  const price = formatPrice(l.price, l.listingType);
  const where = formatLocation(l);
  const area = formatArea(l);
  const url = listingUrl(l.slug);
  const phone = String(l.contactPhone || (/^\d+$/.test(l.ownerPhone || '') ? l.ownerPhone : '')).replace(/\D/g, '');
  const contactName = l.contactName || l.ownerName || 'Contact';
  const waLink = `https://wa.me/${phone}?text=${encodeURIComponent(`Hi, I'm interested in "${l.title}" (${price}). ${url}`)}`;
  const config4 = l.bhk && !/plot|commercial/i.test(l.propertyType || '') ? `${l.bhk} BHK${l.propertyType ? ` ${l.propertyType}` : ''}` : l.propertyType || '—';
  const quick = [
    ['price', l.listingType === 'Rent' ? 'Rent' : 'Price', price],
    ['area', 'Area', area || '—'],
    ['home', 'Configuration', config4],
    l.facing ? ['compass', 'Facing', l.facing] : ['check', 'Status', l.possession || (l.listingType === 'Rent' ? 'For rent' : 'For sale')],
  ];
  const facts = [
    l.bathrooms && ['bath', `${l.bathrooms} Bathroom${l.bathrooms > 1 ? 's' : ''}`],
    l.floor != null && ['layers', `${l.floor === 0 ? 'Ground' : ordinal(l.floor)} floor${l.totalFloors ? ` of ${l.totalFloors}` : ''}`],
    l.furnishing && ['sofa', l.furnishing],
    l.parking === true && ['car', 'Car parking'],
    l.facing && l.possession && ['check', l.possession],
    l.rera && ['shield', `RERA: ${l.rera}`],
  ].filter(Boolean);
  const amenities = [...(l.amenities || [])];
  if (l.parking && !amenities.some((a) => /parking/i.test(a))) amenities.push('Car parking');
  const mapQ = l.location ? `${l.location.lat},${l.location.lng}` : where;
  const tag = `${l.listingType === 'Rent' ? 'FOR RENT' : 'FOR SALE'}${l.propertyType ? ` · ${l.propertyType.toUpperCase()}` : ''}`;
  const head = `
<meta name="description" content="${esc((l.description || '').slice(0, 160))}">
<meta property="og:title" content="${esc(`${l.title} · ${price}`)}">
<meta property="og:description" content="${esc([where, area].filter(Boolean).join(' · '))}">
${hero ? `<meta property="og:image" content="${esc(sized(hero.url, 1200))}">` : ''}
<meta property="og:type" content="website"><meta name="theme-color" content="${esc(l.design?.accent || '#0f766e')}">${preview ? '<meta name="robots" content="noindex">' : ''}`;

  const body = `
${preview ? '<div class="draft">Preview — not published yet. Reply OK on WhatsApp to publish.</div>' : ''}
<div class="nav"><div class="wrap"><span>${esc(l.bhk && !/plot/i.test(l.propertyType || '') ? `${l.bhk}BHK · ` : '')}${esc(l.locality || l.city || config.brandName)}</span><a href="#contact">Contact owner</a></div></div>
<header class="hero" style="background-image:url('${esc(hero ? sized(hero.url, 1800) : '')}')">
  <div class="wrap">
    <div class="badges"><span class="badge solid">${esc(tag)}</span>${where ? `<span class="badge">${icon('pin', 15)}${esc(where)}</span>` : ''}</div>
    <h1>${esc(l.title)}</h1>
    <div class="price">${esc(price)}</div>
    <div class="ctas">
      <a class="btn primary" href="#visit">${icon('calendar', 20)}Book a Site Visit</a>
      ${phone ? `<a class="btn wa" href="${esc(waLink)}" target="_blank" rel="noopener">${icon('chat', 20)}Chat on WhatsApp</a>` : ''}
    </div>
  </div>
</header>
<main class="wrap">
  <div class="specs">${quick.map(([ic, k, v]) => `<div class="spec">${icon(ic)}<div><small>${esc(k)}</small><b>${esc(v)}</b></div></div>`).join('')}</div>
  ${facts.length ? `<div class="facts">${facts.map(([ic, t]) => `<span class="fact">${icon(ic, 18)}${esc(t)}</span>`).join('')}</div>` : ''}

  <section><h2>About the property</h2><p class="about">${esc(l.description)}</p></section>

  ${photos.length ? `<section><h2>Photo gallery</h2><div class="gal">${photos.map((p, i) => `<figure${i === 0 && photos.length > 2 ? ' class="big"' : ''}><a href="${esc(sized(p.url, 2000))}" target="_blank" rel="noopener"><img loading="${i < 3 ? 'eager' : 'lazy'}" src="${esc(sized(p.url, i === 0 ? 1200 : 800))}" alt="${esc(p.caption || p.room || 'Property photo')}"></a>${p.caption || (p.room && p.room !== 'Other') ? `<figcaption>${esc(p.caption || p.room)}</figcaption>` : ''}</figure>`).join('')}</div></section>` : ''}

  ${amenities.length ? `<section><h2>Amenities &amp; highlights</h2><div class="amen">${amenities.map((a) => `<div>${icon('check')}${esc(a)}</div>`).join('')}</div></section>` : ''}

  <section id="contact"><h2>Location &amp; contact</h2>
    <div class="lc">
      <div class="card">
        ${mapQ ? `<iframe class="map" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Map" src="https://maps.google.com/maps?q=${encodeURIComponent(mapQ)}&z=14&output=embed"></iframe>` : ''}
        <div class="loc">${icon('pin', 18)}${esc(where || 'Location shared on request')}</div>
        ${mapQ ? `<p style="margin-top:8px"><a style="color:var(--accent);font-weight:700" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQ)}" target="_blank" rel="noopener">Open in Google Maps →</a></p>` : ''}
      </div>
      <div class="card">
        <div class="who"><div class="avatar">${esc(contactName.trim().charAt(0).toUpperCase() || 'C')}</div><div><b>${esc(contactName)}</b><small>${phone ? `+${esc(phone)}` : 'Contact'}</small></div></div>
        ${phone ? `<div class="row"><a class="btn wa" href="${esc(waLink)}" target="_blank" rel="noopener">${icon('chat', 20)}WhatsApp</a><a class="btn ghost" href="tel:+${esc(phone)}">${icon('phone', 20)}Call</a></div>` : ''}
        <form id="visit" method="post" action="/p/${esc(l.slug)}/enquire">
          <h3 style="margin-top:22px;font-size:20px">Book a site visit</h3>
          ${notice === 'sent' ? '<div class="ok" style="margin-top:12px">Thanks! The owner has been notified on WhatsApp and will confirm your visit.</div>' : ''}
          ${notice === 'error' ? '<div class="err" style="margin-top:12px">Please enter your name and a valid phone number.</div>' : ''}
          ${notice === 'limit' ? '<div class="err" style="margin-top:12px">Too many requests from this device. Please try again later.</div>' : ''}
          <label for="n">Your name</label><input id="n" name="name" required maxlength="80" autocomplete="name">
          <label for="ph">Phone (WhatsApp)</label><input id="ph" name="phone" required inputmode="tel" maxlength="20" placeholder="+91 98765 43210" autocomplete="tel">
          <label for="d">Preferred date</label><input id="d" name="visitDate" type="date">
          <label for="m">Message</label><textarea id="m" name="message" rows="2" maxlength="500">I'd like to visit this property.</textarea>
          <input class="hp" name="website" tabindex="-1" autocomplete="off">
          <button class="btn primary" style="margin-top:16px;width:100%" type="submit">${icon('calendar', 20)}Request site visit</button>
        </form>
      </div>
    </div>
  </section>
  <footer>Listed by the owner via WhatsApp · ${esc(config.brandName)}</footer>
</main>
<div class="sticky"><div class="wrap"><div class="p"><small>${l.listingType === 'Rent' ? 'Monthly rent' : 'Asking price'}</small>${esc(price)}</div>
  <div class="row">${phone ? `<a class="btn wa" href="${esc(waLink)}" target="_blank" rel="noopener" aria-label="Chat on WhatsApp">${icon('chat', 20)}<span>WhatsApp</span></a><a class="btn ghost" href="tel:+${esc(phone)}" aria-label="Call">${icon('phone', 20)}<span>Call</span></a>` : ''}<a class="btn primary" href="#visit" aria-label="Book a site visit">${icon('calendar', 20)}<span>Visit</span></a></div></div></div>`;
  return page(`${l.title} · ${price}`, body, { head, css: themeVars(l.design) + LISTING_CSS });
}

export function homePage(listings) {
  const cards = listings.map((l) => {
    const hero = (l.photos || []).find((p) => p.hero) || (l.photos || [])[l.heroIndex] || (l.photos || [])[0];
    return `<a class="card" href="/p/${esc(l.slug)}"><div class="im" style="background-image:url('${esc(hero ? sized(hero.url, 600) : '')}')"></div><div class="tx"><b>${esc(l.title)}</b><span>${esc(formatPrice(l.price, l.listingType))}</span></div></a>`;
  }).join('');
  const css = `header{background:#0b5f55;color:#fff;padding:48px 0}header h1{font-size:34px}header p{opacity:.85;margin-top:6px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;margin:28px 0}
.card{background:#fff;border:1px solid #e4e7ec;border-radius:14px;overflow:hidden;text-decoration:none}.card .im{height:170px;background:#ddd center/cover}
.card .tx{padding:14px}.card b{display:block}.card span{color:#16a34a;font-weight:800}`;
  return page(config.brandName, `<header><div class="wrap"><h1>${esc(config.brandName)}</h1><p>Homes listed by their owners — straight from WhatsApp.</p></div></header>
<div class="wrap">${cards ? `<div class="grid">${cards}</div>` : '<p style="margin:28px 0">No live listings yet.</p>'}</div>`, { css });
}

export function adminPage(listings, leads) {
  const counts = leads.reduce((m, l) => ((m[l.slug] = (m[l.slug] || 0) + 1), m), {});
  const fmt = (d) => (d ? new Date(d).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : '');
  const css = `body{background:#0b1220;color:#e5e9f2}h1{font-size:26px;margin:28px 0 6px}h2{font-size:19px;margin:30px 0 10px}
table{width:100%;border-collapse:collapse;background:#111b30;border-radius:12px;overflow:hidden;font-size:14px}
th,td{text-align:left;padding:11px 13px;border-bottom:1px solid #1e2b47;vertical-align:top}th{color:#8ea0c2;font-size:12px;text-transform:uppercase;letter-spacing:.06em}
.st{font-size:12px;font-weight:700;padding:3px 9px;border-radius:10px}.published{background:#063d22;color:#86efac}.draft{background:#3a2a07;color:#fde68a}
a{color:#7dd3fc}.muted{color:#8ea0c2}`;
  const rows = listings.map((l) => `<tr><td><a href="/p/${esc(l.slug)}" target="_blank">${esc(l.title)}</a><div class="muted">${esc(l.slug)}</div></td>
<td><span class="st ${esc(l.status)}">${esc(l.status)}</span></td><td>${esc(formatPrice(l.price, l.listingType))}</td>
<td>${/^\d+$/.test(l.ownerPhone || '') ? '+' : ''}${esc(l.ownerPhone)}<div class="muted">${esc(l.ownerName || '')}</div></td><td><b>${counts[l.slug] || 0}</b></td><td class="muted">${esc(fmt(l.createdAt))}</td></tr>`).join('');
  const leadRows = leads.slice(0, 200).map((d) => `<tr><td class="muted">${esc(fmt(d.createdAt))}</td><td><a href="/p/${esc(d.slug)}" target="_blank">${esc(d.slug)}</a></td>
<td>${esc(d.name)}</td><td><a href="https://wa.me/${esc(d.phone)}" target="_blank">+${esc(d.phone)}</a></td><td>${esc(d.visitDate || '')}</td><td>${esc(d.message)}</td><td class="muted">${esc(d.notified)}</td></tr>`).join('');
  return page(`Admin · ${config.brandName}`, `<div class="wrap">
<h1>${esc(config.brandName)} — CRM</h1><p class="muted">${listings.length} listings · ${leads.length} leads</p>
<h2>Listings</h2><table><tr><th>Listing</th><th>Status</th><th>Price</th><th>Owner</th><th>Leads</th><th>Created</th></tr>${rows || '<tr><td colspan="6">None yet</td></tr>'}</table>
<h2>Leads</h2><table><tr><th>When</th><th>Listing</th><th>Name</th><th>Phone</th><th>Visit</th><th>Message</th><th>Owner alert</th></tr>${leadRows || '<tr><td colspan="7">None yet</td></tr>'}</table>
<p style="margin:30px 0" class="muted">Data from ${esc(config.databaseUrl ? 'Postgres (Supabase)' : 'memory (not saved)')}.</p></div>`, { css });
}

export const notFoundPage = () => page('Not found', '<div class="wrap" style="padding:80px 20px"><h1>Listing not found</h1><p>It may have been removed.</p></div>');
